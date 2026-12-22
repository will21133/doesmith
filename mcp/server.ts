// DOEsmith MCP server: planning and analysing experiments for AI assistants.
// The person sees the same run sheet, models and optimum in the app.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute } from 'node:path';
import { APP_VERSION, UserError, designSchema, emptyProject, findResponse, goalSchema, newId, responseSchema, type Design, type Factor, type Goal, type Project, type Response } from '../core/model.ts';
import { asNumbers, designInfo, fromTable, makeRuns, options } from '../core/plan.ts';
import { ARRAYS } from '../core/design.ts';
import { backwardSelect, boxCox, defaultModel, fitResponse, lenth, modelSummary, predict, termsOf, type Fit } from '../core/regress.ts';
import { modelTerms } from '../core/design.ts';
import { canonical, optimize, rangeAnalysis } from '../core/analysis.ts';
import { LETTERS, codeRun, parseTerm, termId, termName, withHierarchy } from '../core/terms.ts';
import { advice, designName, equations, reportText, tables, type Table } from '../core/report.ts';
import { Store } from '../app/store.ts';
import { DATA_EXT, importTable } from '../app/importers.ts';
import { EXPORT_KINDS, makeExport } from '../app/exporters.ts';
import { saveFile } from '../app/server.ts';

const r4 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toPrecision(5)));
const rp = (v: number | null | undefined) => (v === null || v === undefined ? null : v < 0.0001 ? '<0.0001' : Number(v.toFixed(4)));

export function createMcpServer(store: Store): McpServer {
  const server = new McpServer(
    { name: 'doesmith', version: APP_VERSION },
    {
      instructions: `DOEsmith plans and analyses designed experiments, like Design-Expert or the DOE part of Minitab: factorial and fractional factorial, Plackett–Burman, orthogonal arrays (Taguchi, L4–L27), Box–Behnken, central composite and D-optimal designs; ANOVA, response surfaces and optimisation of one or several responses.
Before the experiment: ask what can be varied (factors with feasible low and high settings, units, or categories), what is measured (responses), the aim, and how many runs are affordable → suggest_designs → create_project → create_design → export the run sheet. The person then does the runs in the random order given.
After the experiment: enter_results (or import_runs for a finished table) → model_summary → fit_model (and reduce_model) → check the warnings → optimize → suggest confirmation runs at the optimum → report or export.
Never invent results: only enter values the person gives you. Factors are lettered A, B, C … (I is skipped) in the order of the project; terms are written A, AB, A^2.
Good practice: extreme settings must be safe and feasible, also in combination; keep the random order; centre points or repeats are needed to test lack of fit; predictions outside the studied range are guesses; an optimum is a prediction until confirmed by new runs. In resolution III and IV fractions some effects are mixed up (aliased): say so.`,
    },
  );
  const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 1) }] });
  const wrap =
    <A,>(fn: (a: A) => Promise<unknown> | unknown) =>
    async (a: A) => {
      try {
        return ok(await fn(a));
      } catch (e) {
        const text = e instanceof UserError ? (e.message === 'Project not found.' ? 'Project not found. Call list_projects to see the names and ids.' : e.message) : `Unexpected error: ${(e as Error)?.message ?? e}`;
        return { isError: true, content: [{ type: 'text' as const, text }] };
      }
    };

  // ---------- Helpers ----------

  const open = (ref: string): { id: string; p: Project } => {
    if (store.exists(ref)) return { id: ref, p: store.read(ref) };
    const all = store.list();
    const hit = all.filter((x) => x.name === ref);
    const near = hit.length ? hit : all.filter((x) => x.name.toLowerCase() === ref.trim().toLowerCase());
    if (near.length === 1) return { id: near[0].id, p: store.read(near[0].id) };
    if (near.length > 1) throw new UserError(`Several projects are named “${ref}”. Use the id: ${near.map((x) => x.id).join(', ')}.`);
    throw new UserError(`No project “${ref}”. Projects: ${all.map((x) => `${x.name} (${x.id})`).slice(0, 20).join('; ') || 'none yet; call create_project'}.`);
  };
  const project = z.string().describe('Project name or id');
  const response = z.string().optional().describe('Response name; may be left out when there is only one');
  const factorIn = z.object({
    name: z.string().min(1).max(100),
    unit: z.string().max(40).optional(),
    low: z.number().optional().describe('Numeric factor: low setting'),
    high: z.number().optional().describe('Numeric factor: high setting'),
    levels: z.array(z.union([z.number(), z.string()])).max(12).optional().describe('Categories, or 3 or more settings of a numeric factor for a full factorial or orthogonal array'),
  });
  type FactorIn = z.infer<typeof factorIn>;
  const toFactor = (f: FactorIn): Factor => {
    const base = { id: newId(), name: f.name.trim(), unit: f.unit ?? '' };
    if (f.levels?.length) {
      if (f.levels.length < 2) throw new UserError(`${f.name} needs at least two levels.`);
      const nums = f.levels.map((v) => (typeof v === 'number' ? v : NaN));
      if (nums.every(Number.isFinite)) return { ...base, type: 'numeric', low: Math.min(...nums), high: Math.max(...nums), levels: nums };
      return { ...base, type: 'categorical', low: -1, high: 1, levels: f.levels.map(String) };
    }
    if (f.low === undefined || f.high === undefined) throw new UserError(`Give low and high for ${f.name}, or levels for a category.`);
    if (f.low >= f.high) throw new UserError(`${f.name}: low (${f.low}) must be below high (${f.high}).`);
    return { ...base, type: 'numeric', low: f.low, high: f.high, levels: [] };
  };
  const unitName = (x: { name: string; unit: string }) => (x.unit ? `${x.name} (${x.unit})` : x.name);
  const factorsOut = (p: Project) => p.factors.map((f, i) => ({ letter: LETTERS[i], name: f.name, unit: f.unit || undefined, ...(f.type === 'numeric' || asNumbers(f).type === 'numeric' ? { low: f.low, high: f.high, ...(f.levels.length ? { settings: f.levels } : {}) } : { categories: f.levels }) }));
  const sheet = (p: Project) =>
    [...p.runs].sort((a, b) => a.order - b.order).map((r) => ({
      run: r.order,
      ...(new Set(p.runs.map((x) => x.block)).size > 1 ? { block: r.block + 1 } : {}),
      ...(r.type === 'center' ? { centre: true } : {}),
      ...Object.fromEntries(p.factors.map((f) => [f.name, r.x[f.id]])),
      ...Object.fromEntries(p.responses.map((q) => [q.name, q.values[r.id] ?? null])),
      ...(r.excluded ? { excluded: true } : {}),
      ...(r.note ? { note: r.note } : {}),
    }));
  const fitOut = (p: Project, r: Response, f: Fit) => {
    const e = equations(p, r, f);
    const label = (k: string) => {
      const i = f.terms.findIndex((t) => termId(t) === k);
      return i >= 0 && f.terms[i].reduce((a, b) => a + b, 0) === 1 ? `${termName(f.terms[i])} (${p.factors[f.terms[i].findIndex((x) => x)].name})` : undefined;
    };
    return {
      response: unitName(r),
      runs_used: f.n,
      ...(f.transform !== 'none' ? { transform: f.transform } : {}),
      statistics: { r2: r4(f.r2), r2_adjusted: r4(f.r2adj), r2_predicted: r4(f.r2pred), std_dev: r4(f.sd), mean: r4(f.mean), cv_percent: r4(f.cv), adequate_precision: r4(f.adeqPrecision) },
      anova: f.anova.map((a) => ({ source: label(a.key) ?? a.label, ss: r4(a.ss), df: a.df, ...(a.f !== null ? { f: r4(a.f), p: rp(a.p) } : {}) })),
      coefficients_coded: Object.fromEntries(f.coefs.map((c) => [c.label, c.se === null ? r4(c.est) : `${r4(c.est)} ± ${r4(c.se)}`])),
      equation_coded: e.coded,
      equation_real_units: e.actual.length === 1 ? e.actual[0].text : e.actual.map((a) => `${a.when}: ${a.text}`),
      warnings: advice(p, r, f).map((a) => `${a.level === 'warn' ? 'warning' : 'note'}: ${a.en}`),
    };
  };
  const tableText = (t: Table) => `${t.title}\n${t.rows.map((r) => r.join(' | ')).join('\n')}${t.note ? `\n${t.note}` : ''}`;
  const settings = (p: Project, s: Record<string, number | string>): number[] => {
    const out = p.factors.map((f, i) => {
      const keys = Object.keys(s);
      const k = keys.find((x) => x === f.name) ?? keys.find((x) => !p.factors.some((g) => g.name === x) && (x.toLowerCase() === f.name.toLowerCase() || x.toUpperCase() === LETTERS[i]));
      if (k === undefined) throw new UserError(`Give a setting for ${f.name}. Factors: ${p.factors.map((x) => x.name).join(', ')}.`);
      return codeRun([f], { x: { [f.id]: s[k] } })[0];
    });
    const extra = Object.keys(s).find((x) => !p.factors.some((f, i) => x.toLowerCase() === f.name.toLowerCase() || x.toUpperCase() === LETTERS[i]));
    if (extra) throw new UserError(`“${extra}” is not a factor. Factors: ${p.factors.map((x) => x.name).join(', ')}.`);
    return out;
  };

  // ---------- Projects and designs ----------

  server.registerTool('list_projects', { description: 'DOEsmith projects on this computer, newest first, with the number of finished runs.', inputSchema: {}, annotations: { readOnlyHint: true } }, wrap(() => store.list().map((x) => ({ id: x.id, name: x.name, design: x.design, factors: x.factors, responses: x.responses, runs: x.runs, runs_with_results: x.done, modified: new Date(x.modified).toISOString() }))));

  server.registerTool(
    'suggest_designs',
    {
      description: 'Designs that fit the factors and the aim, with the number of runs and what each can and cannot tell. Use before create_design. Nothing is saved.',
      inputSchema: { factors: z.array(factorIn).min(1).max(24), aim: z.enum(['screen', 'optimise', 'compare']).describe('screen: find the factors that matter among many; optimise: find the best settings of 2–7 important factors (curvature); compare: rank listed settings of each factor'), max_runs: z.number().int().optional().describe('Runs the person can afford') },
      annotations: { readOnlyHint: true },
    },
    wrap(({ factors, aim, max_runs }: { factors: FactorIn[]; aim: 'screen' | 'optimise' | 'compare'; max_runs?: number }) => {
      const fs = factors.map(toFactor);
      const all = options(fs, aim);
      const fit = max_runs ? all.filter((o) => o.runs <= max_runs) : all;
      const out = (l: typeof all) => l.map((o) => ({ design: o.title.en, runs: o.runs, why: o.why.en, ...(o.recommended ? { recommended: true } : {}), create_with: Object.fromEntries(Object.entries(o.design).filter(([k]) => k !== 'seed').map(([k, v]) => [k === 'centerPoints' ? 'center_points' : k, v])) }));
      return { designs: out(fit), ...(max_runs && !fit.length ? { note: `Nothing fits ${max_runs} runs. The smallest: ${[...all].sort((a, b) => a.runs - b.runs)[0]?.title.en ?? 'none'} (${[...all].sort((a, b) => a.runs - b.runs)[0]?.runs ?? '–'} runs). Fewer factors need fewer runs.` } : {}), ...(!all.length ? { note: 'No standard design fits. Use the same number of levels for all factors, or kind "optimal".' } : {}), remember: aim === 'optimise' ? 'If there are more than about 5 factors, screen first.' : undefined };
    }),
  );

  server.registerTool(
    'create_project',
    {
      description: 'Create a project with its factors and responses. Then create_design (a new experiment) or import_runs (results that exist already).',
      inputSchema: { name: z.string().min(1).max(200), factors: z.array(factorIn).max(24).optional(), responses: z.array(z.object({ name: z.string().min(1).max(100), unit: z.string().max(40).optional() })).max(30).optional(), notes: z.string().max(5000).optional() },
    },
    wrap(({ name, factors, responses, notes }: { name: string; factors?: FactorIn[]; responses?: { name: string; unit?: string }[]; notes?: string }) => {
      if (store.list().some((x) => x.name === name)) throw new UserError(`A project named “${name}” already exists. Use it, or choose another name.`);
      const p = { ...emptyProject(name), factors: (factors ?? []).map(toFactor), responses: (responses ?? [{ name: 'Response 1' }]).map((r) => responseSchema.parse({ id: newId(), name: r.name, unit: r.unit ?? '' })), notes: notes ?? '' };
      const id = store.create(p);
      return { id, name, factors: factorsOut(p), responses: p.responses.map(unitName) };
    }),
  );

  server.registerTool(
    'create_design',
    {
      description: `Generate the runs in random order. Replaces an existing design, so results already entered are lost: refused in that case unless replace_results is true.
kind: full (all combinations), fractional (two-level fraction, needs runs), pb (Plackett–Burman, 12/20/24 runs), ccd (central composite), bbd (Box–Behnken, 3–7 factors), array (orthogonal array: ${ARRAYS.map((a) => a.id).join(', ')}), optimal (D-optimal, any mix of factors, choose runs and model).`,
      inputSchema: {
        project,
        kind: z.enum(['full', 'fractional', 'pb', 'ccd', 'bbd', 'array', 'optimal']),
        runs: z.number().int().optional().describe('fractional, pb and optimal'),
        center_points: z.number().int().min(0).max(50).optional().describe('Repeats at the middle settings: they measure error and reveal curvature. Defaults: ccd 5–6, bbd 5–6, others 0'),
        replicates: z.number().int().min(1).max(20).optional(),
        alpha: z.enum(['rotatable', 'face', 'practical']).optional().describe('ccd: rotatable goes beyond the low/high range, face stays inside'),
        array: z.string().optional().describe('array: e.g. L9; default the smallest that fits'),
        model: z.enum(['linear', '2fi', 'quadratic']).optional().describe('optimal: the model to estimate; default quadratic'),
        blocks: z.number().int().min(1).max(20).optional().describe('full, fractional, pb: as many blocks as replicates; ccd: 2'),
        seed: z.number().int().min(1).optional().describe('For a repeatable random order'),
        replace_results: z.boolean().optional(),
      },
      annotations: { destructiveHint: true },
    },
    wrap((a: { project: string; kind: Design['kind']; runs?: number; center_points?: number; replicates?: number; alpha?: Design['alpha']; array?: string; model?: Design['model']; blocks?: number; seed?: number; replace_results?: boolean }) => {
      const { id, p } = open(a.project);
      if (!p.factors.length) throw new UserError('The project has no factors. Create it again with factors, or use set_factors.');
      const has = p.responses.reduce((s, r) => s + Object.values(r.values).filter((v) => v !== null).length, 0);
      if (has && !a.replace_results) throw new UserError(`The project already has ${has} results; a new design would delete them. Create a new project, or pass replace_results: true if the person agrees.`);
      const d = designSchema.parse({ kind: a.kind, ...(a.runs ? { runs: a.runs } : {}), ...(a.center_points !== undefined ? { centerPoints: a.center_points } : {}), ...(a.replicates ? { replicates: a.replicates } : {}), ...(a.alpha ? { alpha: a.alpha } : {}), ...(a.array ? { array: a.array } : {}), ...(a.model ? { model: a.model } : {}), ...(a.blocks ? { blocks: a.blocks } : {}), seed: a.seed ?? Math.floor(Math.random() * 1e6) + 1 });
      const r = makeRuns(p.factors, d);
      const next = store.change(id, { plan: { factors: r.factors, design: d, runs: r.runs } }).project;
      const info = designInfo(next, defaultModel(next));
      const out = r.runs.some((q) => p.factors.some((f) => f.type === 'numeric' && (Number(q.x[f.id]) < f.low - 1e-9 || Number(q.x[f.id]) > f.high + 1e-9)));
      const neg = r.runs.some((q) => p.factors.some((f) => f.type === 'numeric' && f.low >= 0 && Number(q.x[f.id]) < 0));
      return {
        design: designName(next, 'en'),
        runs: info.runs,
        coefficients_of_default_model: info.coefficients,
        df_for_lack_of_fit: info.dfLof,
        df_for_pure_error: info.dfPure,
        ...(info.resolution ? { resolution: info.resolution, generators: info.generators, mixed_up_effects: info.aliases!.slice(0, 20).map((x) => `${x.effect} = ${x.with.join(' = ')}`) } : {}),
        notes: [
          ...(neg ? ['Some axial runs have negative settings, which may be impossible: use alpha "face" or a narrower range.'] : out ? ['The axial runs go beyond the low/high settings. Ask whether they are feasible and safe; otherwise use alpha "face".'] : []),
          ...(info.dfPure === 0 ? ['No repeated runs: lack of fit cannot be tested, and error is judged from the leftover terms.'] : []),
          ...(info.dfPure + info.dfLof === 0 ? ['Every run is used by the model: no degrees of freedom for error. Add centre points or replicates, or judge effects with Lenth\'s method.'] : []),
        ],
        run_sheet: sheet(next),
      };
    }),
  );

  server.registerTool(
    'set_factors',
    { description: 'Replace the factors of a project that has no results yet. The design must then be created again.', inputSchema: { project, factors: z.array(factorIn).min(1).max(24) } },
    wrap(({ project: ref, factors }: { project: string; factors: FactorIn[] }) => {
      const { id, p } = open(ref);
      if (p.responses.some((r) => Object.values(r.values).some((v) => v !== null))) throw new UserError('This project has results. Create a new project for other factors.');
      const next = store.change(id, { plan: { factors: factors.map(toFactor), design: null, runs: [] } }).project;
      return { factors: factorsOut(next), next: 'create_design' };
    }),
  );

  server.registerTool(
    'import_runs',
    {
      description: `Import a finished experiment from a table (absolute path of a ${DATA_EXT.map((x) => '.' + x).join(', ')} file: one row per run, one column per factor and response). Without factor_columns it only lists the columns. Replaces the runs of the project.`,
      inputSchema: { project, path: z.string(), factor_columns: z.array(z.string()).optional(), response_columns: z.array(z.string()).optional() },
    },
    wrap((a: { project: string; path: string; factor_columns?: string[]; response_columns?: string[] }) => {
      const { id, p } = open(a.project);
      if (!isAbsolute(a.path)) throw new UserError('Give the absolute path of the file, e.g. /Users/me/runs.xlsx or C:\\\\Users\\\\me\\\\runs.xlsx.');
      const ext = extname(a.path).slice(1).toLowerCase();
      if (!DATA_EXT.includes(ext)) throw new UserError(`DOEsmith reads ${DATA_EXT.map((x) => '.' + x).join(', ')} files, not .${ext}.`);
      if (!existsSync(a.path) || !statSync(a.path).isFile()) throw new UserError(`No file at ${a.path}.`);
      const cols = importTable(basename(a.path), readFileSync(a.path));
      if (!a.factor_columns?.length) return { columns: cols.map((c) => { const u = [...new Set(c.values.filter((v) => v !== null))]; return { name: c.name, rows: c.values.length, different_values: u.length, examples: u.slice(0, 6) }; }), next: 'Call again with factor_columns (settings) and response_columns (measurements). Leave out run numbers.' };
      if (p.responses.some((r) => Object.values(r.values).some((v) => v !== null))) throw new UserError('This project already has results. Import into a new project.');
      const t = fromTable(cols, a.factor_columns, a.response_columns ?? []);
      const rs = t.responses.map((r) => { const m = r.name.match(/^(.*?)\s*[([（]([^)\]）]+)[)\]）]\s*$/); return responseSchema.parse({ id: newId(), name: (m?.[1] || r.name).slice(0, 100), unit: (m?.[2] ?? '').slice(0, 40), values: r.values }); });
      const next = store.change(id, { plan: { factors: t.factors, design: { kind: 'custom', seed: 1 }, runs: t.runs }, ...(rs.length ? { responses: rs, removeResponses: p.responses.map((x) => x.id) } : {}) }).project;
      return { runs: next.runs.length, factors: factorsOut(next), responses: next.responses.map(unitName), note: 'low and high are the settings coded −1 and +1 (the inner pair for a central composite design). Next: fit_model.' };
    }),
  );

  server.registerTool(
    'get_project',
    { description: 'Factors, design, responses with their goals and models, and the run sheet with the results so far.', inputSchema: { project }, annotations: { readOnlyHint: true } },
    wrap(({ project: ref }: { project: string }) => {
      const { id, p } = open(ref);
      return { id, name: p.name, notes: p.notes || undefined, design: designName(p, 'en'), factors: factorsOut(p), responses: p.responses.map((r) => ({ name: r.name, unit: r.unit || undefined, results: Object.values(r.values).filter((v) => v !== null).length, model: p.runs.length ? termsOf(p, r).map(termName).join(', ') || 'mean only' : undefined, transform: r.transform, goal: r.goal.kind === 'none' ? undefined : r.goal })), run_sheet: sheet(p) };
    }),
  );

  server.registerTool(
    'enter_results',
    {
      description: 'Enter measured values the person has given you. Runs are identified by their run number in the run sheet.',
      inputSchema: { project, results: z.array(z.object({ run: z.number().int(), response: z.string().optional(), value: z.number().nullable().describe('null clears') })).min(1).max(5000) },
    },
    wrap(({ project: ref, results }: { project: string; results: { run: number; response?: string; value: number | null }[] }) => {
      const { id, p } = open(ref);
      if (!p.runs.length) throw new UserError('Create a design first.');
      const cells = results.map((x) => {
        const run = p.runs.find((r) => r.order === x.run);
        if (!run) throw new UserError(`There is no run ${x.run}; runs go from 1 to ${p.runs.length}. Nothing was saved.`);
        return { response: findResponse(p, x.response).id, run: run.id, value: x.value };
      });
      const next = store.change(id, { cells }).project;
      return { entered: cells.length, still_missing: next.responses.map((r) => ({ response: r.name, runs: next.runs.filter((q) => typeof q.type === 'string' && (r.values[q.id] === null || r.values[q.id] === undefined)).map((q) => q.order).sort((a, b) => a - b) })).filter((x) => x.runs.length) };
    }),
  );

  server.registerTool(
    'exclude_run',
    { description: 'Leave a run out of the analysis (or bring it back), with the reason. Only for a known problem with that run, never just because it does not fit.', inputSchema: { project, run: z.number().int(), exclude: z.boolean(), reason: z.string().min(3).max(500) } },
    wrap(({ project: ref, run, exclude, reason }: { project: string; run: number; exclude: boolean; reason: string }) => {
      const { id, p } = open(ref);
      const q = p.runs.find((r) => r.order === run);
      if (!q) throw new UserError(`There is no run ${run}.`);
      store.change(id, { runs: [{ id: q.id, excluded: exclude, note: reason }] });
      return { run, excluded: exclude };
    }),
  );

  server.registerTool(
    'set_responses',
    { description: 'Add a response, or change its unit or goal for optimize. Goals: max, min, target (with target, low, high), range (low, high), none. For max and min, low and high say where the desirability starts and is complete; default: the range of the results.', inputSchema: { project, response: z.string(), unit: z.string().max(40).optional(), goal: z.enum(['none', 'max', 'min', 'target', 'range']).optional(), low: z.number().optional(), high: z.number().optional(), target: z.number().optional(), importance: z.number().int().min(1).max(5).optional().describe('1–5, default 3') } },
    wrap((a: { project: string; response: string; unit?: string; goal?: Goal['kind']; low?: number; high?: number; target?: number; importance?: number }) => {
      const { id, p } = open(a.project);
      const old = p.responses.find((r) => r.name.toLowerCase() === a.response.trim().toLowerCase());
      if (a.goal === 'target' && (a.target === undefined || a.low === undefined || a.high === undefined)) throw new UserError('A target needs target, low and high (the limits you would still accept).');
      if (a.goal === 'range' && (a.low === undefined || a.high === undefined)) throw new UserError('A range needs low and high.');
      const goal = a.goal ? goalSchema.parse({ kind: a.goal, ...(a.low !== undefined ? { low: a.low } : {}), ...(a.high !== undefined ? { high: a.high } : {}), ...(a.target !== undefined ? { target: a.target } : {}), importance: a.importance ?? old?.goal.importance ?? 3 }) : (old?.goal ?? goalSchema.parse({ kind: 'none' }));
      const r: Response = { ...(old ?? responseSchema.parse({ id: newId(), name: a.response.trim() })), ...(a.unit !== undefined ? { unit: a.unit } : {}), goal };
      // A placeholder without results makes room for the first real response
      const blank = !old ? p.responses.filter((x) => /^(Response|响应) 1$/.test(x.name) && !Object.values(x.values).some((v) => v !== null)).map((x) => x.id) : [];
      store.change(id, { responses: [r], ...(blank.length ? { removeResponses: blank } : {}) });
      return { response: unitName(r), goal: r.goal, added: !old };
    }),
  );

  // ---------- Analysis ----------

  server.registerTool(
    'model_summary',
    { description: 'Which order of model the results support: linear, with two-factor interactions, quadratic or cubic, with sequential tests, lack of fit and predicted R². For orthogonal arrays use range_analysis.', inputSchema: { project, response }, annotations: { readOnlyHint: true } },
    wrap(({ project: ref, response: name }: { project: string; response?: string }) => {
      const { p } = open(ref);
      const r = findResponse(p, name);
      const s = modelSummary(p, r);
      return { response: unitName(r), models: s.map((x) => ({ model: x.model, added_terms_df: x.df || undefined, sequential_p: rp(x.seqP), lack_of_fit_p: rp(x.lofP), r2_adjusted: r4(x.r2adj), r2_predicted: r4(x.r2pred), aicc: r4(x.aicc), ...(x.aliased ? { aliased: 'the design cannot estimate all of its terms' } : {}), ...(x.suggested ? { suggested: true } : {}) })), current_model: termsOf(p, r).map(termName).join(', ') };
    }),
  );

  server.registerTool(
    'fit_model',
    {
      description: 'Analysis of variance, coefficients, equations and fit statistics of a response. Optionally sets the model first (saved in the project): a standard order, or a list of terms such as ["A","B","AB","A^2"]; lower-order terms are added so that the model stays hierarchical.',
      inputSchema: { project, response, model: z.enum(['linear', '2fi', 'quadratic', 'cubic']).optional(), terms: z.array(z.string()).max(100).optional(), transform: z.enum(['none', 'sqrt', 'ln', 'log10', 'inverse', 'square']).optional() },
    },
    wrap((a: { project: string; response?: string; model?: 'linear' | '2fi' | 'quadratic' | 'cubic'; terms?: string[]; transform?: Response['transform'] }) => {
      const { id, p } = open(a.project);
      let r = findResponse(p, a.response);
      if (a.model || a.terms || a.transform) {
        const t = a.terms ? withHierarchy(a.terms.map((x) => parseTerm(x, p.factors))) : a.model ? modelTerms(p.factors, a.model) : null;
        r = { ...r, ...(t ? { terms: t.map(termId) } : {}), ...(a.transform ? { transform: a.transform } : {}) };
        fitResponse(p, r);
        store.change(id, { responses: [r] });
      }
      const f = fitResponse(p, r);
      const l = f.dfResidual === 0 ? lenth(f, p.factors) : null;
      return { ...fitOut(p, r, f), ...(l ? { effects_by_lenth: { margin_of_error: r4(l.me), effects: l.rows.slice(0, 20).map((x) => ({ effect: x.label, size: r4(x.effect), stands_out: x.significant })) } } : {}) };
    }),
  );

  server.registerTool(
    'reduce_model',
    { description: 'Backward elimination: removes the least useful terms one by one while keeping the model hierarchical, saves the reduced model and returns it. Report that the model was reduced and how.', inputSchema: { project, response, criterion: z.enum(['p', 'aicc']).optional().describe('p (default): remove terms with p above alpha; aicc: remove while AICc improves (also works without error degrees of freedom)'), alpha: z.number().min(0.001).max(0.5).optional().describe('Default 0.10') } },
    wrap((a: { project: string; response?: string; criterion?: 'p' | 'aicc'; alpha?: number }) => {
      const { id, p } = open(a.project);
      const r = findResponse(p, a.response);
      const s = backwardSelect(p, r, a.criterion ?? 'p', a.alpha ?? 0.1);
      const next = { ...r, terms: s.terms.map(termId) };
      store.change(id, { responses: [next] });
      return { removed: s.steps.map((x) => `${x.removed} (${(a.criterion ?? 'p') === 'p' ? 'p' : 'AICc'} = ${r4(x.value)})`), ...fitOut(p, next, fitResponse(p, next)) };
    }),
  );

  server.registerTool(
    'diagnostics',
    { description: 'Residuals, leverage, outlier statistics and Cook\'s distance per run, and the Box–Cox recommendation for a transformation.', inputSchema: { project, response }, annotations: { readOnlyHint: true } },
    wrap(({ project: ref, response: name }: { project: string; response?: string }) => {
      const { p } = open(ref);
      const r = findResponse(p, name);
      const f = fitResponse(p, r);
      const b = boxCox(p, r);
      return { response: unitName(r), runs: f.runs.map((x) => ({ run: x.order, actual: r4(x.actual), predicted: r4(x.predicted), residual: r4(x.residual), leverage: r4(x.leverage), studentised: r4(x.rstudent ?? x.student), cook: r4(x.cook) })), look_at: { outliers: f.runs.filter((x) => Math.abs(x.rstudent ?? 0) > 3.5).map((x) => x.order), influential: f.runs.filter((x) => (x.cook ?? 0) > 1).map((x) => x.order) }, box_cox: b ? { best_lambda: b.lambda, interval_95: [b.lo, b.hi], recommendation: b.advice === 'none' ? 'no transformation needed' : `try transform "${b.advice}"` } : 'needs positive results and degrees of freedom for error' };
    }),
  );

  server.registerTool(
    'range_analysis',
    { description: 'Classic analysis of orthogonal arrays: sum (K) and mean (k) of the results at each setting, range R, order of importance and best setting of every factor, with signal-to-noise ratios. Set the goal of the response (max or min) first with set_responses.', inputSchema: { project, response }, annotations: { readOnlyHint: true } },
    wrap(({ project: ref, response: name }: { project: string; response?: string }) => {
      const { p } = open(ref);
      const r = findResponse(p, name);
      const a = rangeAnalysis(p, r);
      return { response: unitName(r), goal: a.goal === 'none' ? 'none: set max or min to get the best settings' : a.goal, factors: a.rows.map((x) => ({ factor: `${x.letter} ${x.factor}`, levels: x.levels.map((l) => ({ setting: l.label, n: l.n, K: r4(l.sum), k: r4(l.mean), ...(l.sn !== null ? { sn_ratio: r4(l.sn) } : {}) })), R: r4(x.range), rank: x.rank, best: x.best ?? undefined })), order_of_importance: a.order, best_combination: a.best || undefined, note: `${a.balanced ? '' : 'Settings were not used equally often; rely on fit_model. '}The range ignores random error and interactions: use fit_model for significance, and confirm the best combination with a run if it was not among the runs.` };
    }),
  );

  server.registerTool(
    'predict',
    { description: 'Predicted responses with 95% confidence interval (mean) and prediction interval (one new run) at given settings.', inputSchema: { project, settings: z.record(z.string(), z.union([z.number(), z.string()])).describe('Setting of every factor in real units, by factor name or letter, e.g. {"Temperature": 215, "Speed": 60}') }, annotations: { readOnlyHint: true } },
    wrap(({ project: ref, settings: s }: { project: string; settings: Record<string, number | string> }) => {
      const { p } = open(ref);
      const x = settings(p, s);
      const far = p.factors.filter((f, i) => f.type === 'numeric' && Math.abs(x[i]) > 1 + 1e-9).map((f) => f.name);
      return { predictions: p.responses.filter((r) => Object.values(r.values).filter((v) => v !== null).length > 1).map((r) => { const q = predict(fitResponse(p, r), p.factors, x); return { response: unitName(r), mean: r4(q.mean), ci_95: q.ci?.map(r4) ?? null, pi_95: q.pi?.map(r4) ?? null }; }), ...(far.length ? { warning: `Outside the low/high range of ${far.join(', ')}: extrapolation.` } : {}) };
    }),
  );

  server.registerTool(
    'optimize',
    {
      description: 'Best settings within the studied range for the goals of the responses (set them with set_responses first), by overall desirability (0–1). Also gives the stationary point of a quadratic surface. Factor limits given here are saved.',
      inputSchema: { project, limits: z.record(z.string(), z.object({ low: z.number().optional(), high: z.number().optional(), fixed: z.union([z.number(), z.string()]).optional() })).optional().describe('Restrict factors by name, e.g. {"Temperature": {"high": 220}, "Material": {"fixed": "PLA"}}') },
    },
    wrap((a: { project: string; limits?: Project['limits'] }) => {
      const o0 = open(a.project);
      let p = o0.p;
      if (a.limits) {
        const lim: Project['limits'] = {};
        for (const [k, v] of Object.entries(a.limits)) {
          const f = p.factors.find((x) => x.name === k) ?? p.factors.find((x, i) => x.name.toLowerCase() === k.toLowerCase() || LETTERS[i] === k.toUpperCase());
          if (!f) throw new UserError(`“${k}” is not a factor. Factors: ${p.factors.map((x) => x.name).join(', ')}.`);
          if (f.type === 'categorical' && v.fixed !== undefined && !f.levels.some((l) => String(l) === String(v.fixed))) throw new UserError(`${f.name} has the categories ${f.levels.join(', ')}.`);
          lim[f.id] = v;
        }
        p = store.change(o0.id, { set: { limits: lim } }).project;
      }
      const o = optimize(p);
      const weak = p.responses.filter((r) => o.fits.has(r.id)).flatMap((r) => advice(p, r, o.fits.get(r.id)!).filter((x) => x.level === 'warn').map((x) => `${r.name}: ${x.en}`));
      const zero = o.solutions[0]?.desirability === 0;
      return {
        ...(zero ? { note: 'No settings meet all goals at once (desirability 0). The list shows the closest compromise; relax the limits or drop a goal.' } : {}),
        solutions: o.solutions.map((s) => ({ settings: Object.fromEntries(p.factors.map((f) => [unitName(f), typeof s.x[f.id] === 'number' ? r4(s.x[f.id] as number) : s.x[f.id]])), desirability: r4(s.desirability), predicted: s.responses.map((q) => ({ response: q.name, mean: r4(q.prediction.mean), pi_95: q.prediction.pi?.map(r4) ?? null, desirability: r4(q.desirability) })) })),
        best_run_so_far: o.bestRun ? { run: o.bestRun.order, desirability: r4(o.bestRun.desirability), results: o.bestRun.values } : undefined,
        stationary_points: p.responses.filter((r) => o.fits.has(r.id)).map((r) => ({ r, c: canonical(o.fits.get(r.id)!, p.factors) })).filter((x) => x.c).map(({ r, c }) => ({ response: r.name, kind: c!.kind, settings: Object.fromEntries(p.factors.map((f, i) => [f.name, r4(c!.actual[i])])), value: r4(c!.value), inside_studied_range: c!.inside })),
        ...(weak.length ? { model_warnings: weak } : {}),
        next: 'Do 3–5 confirmation runs at the chosen settings; their mean should lie within the prediction interval.',
      };
    }),
  );

  // ---------- Output ----------

  server.registerTool(
    'report',
    { description: 'A methods-and-results paragraph for each response and, on request, all tables as text, in English or Chinese.', inputSchema: { project, response, language: z.enum(['en', 'zh']).optional(), tables: z.boolean().optional() }, annotations: { readOnlyHint: true } },
    wrap((a: { project: string; response?: string; language?: 'en' | 'zh'; tables?: boolean }) => {
      const { p } = open(a.project);
      const lang = a.language ?? 'en';
      const rs = a.response ? [findResponse(p, a.response)] : p.responses.filter((r) => Object.values(r.values).filter((v) => v !== null).length > 1);
      if (!rs.length) throw new UserError('There are no results yet.');
      return rs.flatMap((r) => [reportText(p, r, lang), ...(a.tables ? tables(p, r, lang).map(tableText) : [])]).join('\n\n');
    }),
  );

  server.registerTool(
    'export',
    { description: 'Save a file to the export folder (Downloads by default) and return its path: runsheet-xlsx or runsheet-docx (to take to the lab and fill in), docx (report with all tables), xlsx (all tables), csv (runs and results), r (R script that repeats the analysis), project.', inputSchema: { project, kind: z.enum(EXPORT_KINDS as [string, ...string[]]), language: z.enum(['en', 'zh']).optional() } },
    wrap(({ project: ref, kind, language }: { project: string; kind: string; language?: 'en' | 'zh' }) => {
      const { p } = open(ref);
      const f = makeExport(p, kind as (typeof EXPORT_KINDS)[number], { lang: language ?? 'en' });
      return { saved: saveFile(f.fileName, f.data).path, ...(kind === 'docx' ? { note: 'The Word file made here has no pictures; exporting from the app adds the plots.' } : {}) };
    }),
  );
  return server;
}
