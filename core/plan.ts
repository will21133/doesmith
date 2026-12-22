// From factors and a design to a run sheet, and advice on which design to choose.
import { UserError, newId, type Design, type Factor, type Project, type Run } from './model.ts';
import { aliases, arraysFor, BBD_CENTER, CCD_CUBE, ccdAlpha, decode, defaultFraction, fraction, fractionSizes, generate, modelTerms, type DesignSpec, type Point } from './design.ts';
import { codeRun, designMatrix } from './terms.ts';
import { rng, shuffle } from './random.ts';

export function checkFactors(factors: Factor[]) {
  if (!factors.length) throw new UserError('Add at least one factor.', '请至少添加一个因素。');
  // T (temperature) and t (time) are different names
  const names = factors.map((f) => f.name.trim());
  const dup = factors.find((_, i) => names.indexOf(names[i]) !== i);
  if (dup) throw new UserError(`Two factors are named “${dup.name}”.`, `有两个因素都叫“${dup.name}”。`);
  for (const f of factors) {
    if (f.type === 'numeric') {
      const l = f.levels.map(Number);
      if (f.levels.length && l.some((v) => !Number.isFinite(v))) throw new UserError(`The settings of ${f.name} must be numbers.`, `${f.name} 的水平必须是数字。`);
      if (new Set(l).size !== l.length) throw new UserError(`${f.name} has the same setting twice.`, `${f.name} 有重复的水平。`);
      if (!(f.low < f.high)) throw new UserError(`The low setting of ${f.name} must be below the high setting.`, `${f.name} 的低水平必须小于高水平。`);
    } else {
      if (f.levels.length < 2) throw new UserError(`${f.name} needs at least two categories.`, `${f.name} 至少需要两个类别。`);
      if (new Set(f.levels.map(String)).size !== f.levels.length) throw new UserError(`${f.name} has the same category twice.`, `${f.name} 有重复的类别。`);
    }
  }
}

/** Listed settings of numeric factors define their coding range. */
export const normalise = (f: Factor): Factor => (f.type === 'numeric' && f.levels.length > 1 ? { ...f, low: Math.min(...f.levels.map(Number)), high: Math.max(...f.levels.map(Number)) } : f);

/** An orthogonal array compares settings as categories (each level its own effect), as textbooks do. */
export const asCategories = (f: Factor): Factor => (f.type === 'numeric' && f.levels.length > 2 ? { ...f, type: 'categorical' } : f);
/** The number behind such a category, for a new design; real categories hold text. */
export const asNumbers = (f: Factor): Factor => (f.type === 'categorical' && f.levels.length > 1 && f.levels.every((l) => typeof l === 'number') ? normalise({ ...f, type: 'numeric' }) : f);

const tidy = (v: number) => Number(v.toPrecision(10));

export function makeRuns(given: Factor[], d0: Design): { factors: Factor[]; runs: Run[]; design: Design } {
  const factors = given.map(asNumbers);
  checkFactors(factors);
  const d = complete(factors, d0);
  const usesLevels = d.kind === 'full' || d.kind === 'array';
  const fs = factors.map((f) => (usesLevels ? normalise(f) : f.type === 'numeric' ? { ...f, levels: [] } : f));
  const pts = generate(fs, d as DesignSpec);
  const runs = toRuns(fs, pts, d.seed);
  return { factors: d.kind === 'array' ? fs.map(asCategories) : fs, runs, design: d };
}

/** Write down what was left to defaults, so that the project says exactly which design it holds. */
function complete(factors: Factor[], d: Design): Design {
  const k = factors.length;
  if (d.kind === 'fractional') {
    const runs = d.runs ?? defaultFraction(k);
    return runs === 1 << k ? { ...d, kind: 'full', runs: undefined } : { ...d, runs };
  }
  if (d.kind === 'array' && !d.array) return { ...d, array: arraysFor(factors.map((f) => f.levels.length || 2))[0]?.info.id };
  return d;
}

// ---------- More runs for an experiment that has begun ----------

export type Extra = 'center' | 'axial' | 'foldover' | 'confirm';
/** Runs to add after the existing ones. All but confirmation runs form a new block, because they are made later. */
export function addRuns(p: Project, what: Extra, o: { count?: number; settings?: Record<string, number | string>; alpha?: number; seed?: number; /** Fold-over on this factor only (id) */ factor?: string } = {}): Run[] {
  if (!p.runs.length) throw new UserError('Create a design first.', '请先生成设计。');
  const F = p.factors;
  const last = Math.max(...p.runs.map((r) => r.order));
  const std = Math.max(...p.runs.map((r) => r.std));
  const block = Math.max(...p.runs.map((r) => r.block)) + 1;
  const base = p.runs.filter((r) => r.type !== 'confirm');
  const make = (x: number[][], type: Run['type'], b: number): Run[] => {
    const seq = shuffle(x.map((_, i) => i), rng(o.seed ?? last * 7 + 1));
    const at = new Map(seq.map((i, k) => [i, k + 1]));
    return x.map((c, i): Run => ({ id: newId(), std: std + i + 1, order: last + at.get(i)!, block: b, type, x: Object.fromEntries(F.map((f, j) => [f.id, f.type === 'categorical' ? f.levels[c[j]] : tidy(decode(f, c[j]))])) })).sort((a, b2) => a.order - b2.order);
  };
  const count = o.count ?? (what === 'confirm' ? 4 : 3);
  if (what === 'confirm') {
    if (!o.settings) throw new UserError('Say at which settings the confirmation runs are made.', '请说明在什么条件下做验证试验。');
    const c = codeRun(F, { x: o.settings });
    return make(Array.from({ length: count }, () => c), 'confirm', p.runs[p.runs.length - 1].block);
  }
  if (what === 'center') {
    if (F.some((f) => f.type !== 'numeric')) throw new UserError('Centre points can be added when all factors are numeric.', '所有因素都是数值时才能追加中心点。');
    return make(Array.from({ length: count }, () => F.map(() => 0)), 'center', block);
  }
  const coded = base.map((r) => codeRun(F, r));
  if (what === 'axial') {
    if (F.some((f) => f.type !== 'numeric')) throw new UserError('Axial runs need numeric factors only.', '轴点只能用于数值因素。');
    if (base.some((r) => r.type === 'axial')) throw new UserError('This design already has axial runs.', '这个设计已经有轴点。');
    if (F.length > 8) throw new UserError('Too many factors: optimise the few that matter in a new design.', '因素太多：请另做一个只含重要因素的设计来优化。');
    const a = o.alpha ?? 1;
    const pts = F.flatMap((_, i) => [-a, a].map((s) => F.map((_2, j) => (j === i ? s : 0))));
    const mid = Array.from({ length: count }, () => F.map(() => 0));
    return make([...pts, ...mid], 'axial', block).map((r) => (F.every((f) => Math.abs(Number(r.x[f.id]) - (f.low + f.high) / 2) < 1e-9) ? { ...r, type: 'center' as const } : r));
  }
  // Fold-over: every run with all signs reversed separates main effects from two-factor interactions
  if (!['fractional', 'pb'].includes(p.design?.kind ?? '')) throw new UserError('Fold-over runs belong to a fractional factorial or Plackett–Burman design.', '折叠试验只适用于部分析因设计或 Plackett–Burman 设计。');
  const twoLevel = coded.filter((_, i) => base[i].type === 'factorial' && base[i].block === 0);
  const one = o.factor === undefined ? -1 : F.findIndex((f) => f.id === o.factor);
  const folded = twoLevel.map((c) => flip(F, c, one));
  const have = new Set(coded.map((c) => c.join()));
  if (folded.every((c) => have.has(c.join())))
    throw one < 0
      ? new UserError('Reversing every factor gives the runs you already have: in this design main effects are already clear of two-factor interactions. To separate interactions from each other, fold over on one factor.', '把所有因素都反过来，得到的正是已经做过的试验：这个设计的主效应本来就不与二因素交互混杂。要把交互作用彼此分开，请只对一个因素做折叠。')
      : new UserError(`Fold-over on ${F[one].name} gives runs you already have.`, `对 ${F[one].name} 折叠得到的是已经做过的试验。`);
  return make(folded, 'factorial', block);
}
const flip = (F: Factor[], c: number[], one: number) => c.map((v, i) => (one >= 0 && i !== one ? v : F[i].type === 'categorical' ? F[i].levels.length - 1 - v : v === 0 ? 0 : -v));

/** Whether a fold-over on all factors brings new runs; otherwise only one on a single factor helps. */
export function foldHelps(p: Project): 'all' | 'one' | null {
  if (!['fractional', 'pb'].includes(p.design?.kind ?? '')) return null;
  try {
    addRuns(p, 'foldover');
    return 'all';
  } catch {
    return p.factors.some((f) => { try { return !!addRuns(p, 'foldover', { factor: f.id }); } catch { return false; } }) ? 'one' : null;
  }
}

/** What the later factorial runs are: a fold-over on all factors, on one factor (its index), or repeats. */
export function foldKind(p: Pick<Project, 'factors' | 'runs'>): 'all' | 'repeat' | number | null {
  const F = p.factors;
  const set = (l: number[][]) => [...new Set(l.map((c) => c.join()))].sort().join(';');
  const of = (later: boolean) => p.runs.filter((r) => r.type === 'factorial' && r.block > 0 === later).map((r) => codeRun(F, r));
  const [a, b] = [of(false), of(true)];
  if (!b.length) return null;
  const added = set(b);
  if (added === set(a)) return 'repeat';
  if (added === set(a.map((c) => flip(F, c, -1)))) return 'all';
  const i = F.findIndex((_, k) => added === set(a.map((c) => flip(F, c, k))));
  return i < 0 ? null : i;
}

// ---------- A filled-in run sheet ----------

/** Results from a table that is this project's own run sheet: null when it is not. */
export function fillFromTable(p: Project, columns: { name: string; values: (number | string | null)[] }[]): { cells: { response: string; run: string; value: number | null }[]; responses: string[]; runs: number } | null {
  if (!p.runs.length) return null;
  const plain = (s: string) => s.replace(/\s*[([（][^)\]）]*[)\]）]\s*$/, '').trim().toLowerCase();
  const col = (n: string) => columns.find((c) => c.name.trim() === n) ?? columns.find((c) => plain(c.name) === n.trim().toLowerCase());
  const run = columns.find((c) => /^(run|次序|试验次序|run order)$/i.test(c.name.trim()));
  const fc = p.factors.map((f) => col(f.name));
  if (!run || fc.some((c) => !c)) return null;
  const rows: { i: number; id: string }[] = [];
  for (let i = 0; i < run.values.length; i++) {
    const n = Number(String(run.values[i] ?? '').match(/^\s*(\d+)/)?.[1] ?? NaN);
    const r = p.runs.find((q) => q.order === n);
    if (!r) continue;
    const same = p.factors.every((f, j) => {
      const v = fc[j]!.values[i];
      return f.type === 'categorical' ? String(v).trim() === String(r.x[f.id]) : Math.abs(Number(v) - Number(r.x[f.id])) <= 1e-4 * Math.max(1e-9, f.high - f.low);
    });
    if (!same) return null;
    rows.push({ i, id: r.id });
  }
  if (rows.length < Math.min(2, p.runs.length)) return null;
  const cells: { response: string; run: string; value: number | null }[] = [];
  const responses: string[] = [];
  for (const q of p.responses) {
    const c = col(q.name);
    if (!c) continue;
    const got = rows.filter((r) => typeof c.values[r.i] === 'number');
    if (!got.length) continue;
    responses.push(q.name);
    for (const r of got) cells.push({ response: q.id, run: r.id, value: c.values[r.i] as number });
  }
  return { cells, responses, runs: rows.length };
}

export function toRuns(fs: Factor[], pts: Point[], seed: number): Run[] {
  const rand = rng(seed);
  const blocks = [...new Set(pts.map((p) => p.block))].sort((a, b) => a - b);
  // Random order within blocks
  const seq = blocks.flatMap((b) => shuffle(pts.map((_, i) => i).filter((i) => pts[i].block === b), rand));
  const at = new Map(seq.map((i, k) => [i, k + 1]));
  return pts
    .map((p, i): Run => ({ id: newId(), std: i + 1, order: at.get(i)!, block: p.block, type: p.type, x: Object.fromEntries(fs.map((f, j) => [f.id, f.type === 'categorical' ? f.levels[p.x[j]] : tidy(decode(f, p.x[j]))])) }))
    .sort((a, b) => a.order - b.order);
}

export interface Option {
  design: Design;
  title: { en: string; zh: string };
  runs: number;
  why: { en: string; zh: string };
  recommended?: boolean;
}

/** Designs that fit these factors, the most sensible first. */
export function options(given: Factor[], goal: 'screen' | 'optimise' | 'compare', seed = 1): Option[] {
  const factors = given.map(asNumbers);
  const k = factors.length;
  const num = factors.every((f) => f.type === 'numeric');
  const two = factors.every((f) => f.type === 'numeric' || f.levels.length === 2);
  const lv = factors.map((f) => (f.levels.length ? f.levels.length : 2));
  const out: Option[] = [];
  const add = (design: Omit<Design, 'seed'>, title: [string, string], why: [string, string], runs?: number) => {
    let n = runs;
    if (n === undefined)
      try {
        n = generate(factors.map(normalise), { ...design, seed } as DesignSpec).length;
      } catch {
        return;
      }
    out.push({ design: { ...design, seed }, title: { en: title[0], zh: title[1] }, why: { en: why[0], zh: why[1] }, runs: n });
  };
  if (goal === 'optimise') {
    if (num && k >= 3 && k <= 7) add({ kind: 'bbd', centerPoints: BBD_CENTER[k] }, ['Box–Behnken', 'Box–Behnken 设计'], ['Few runs for a full quadratic model, and no run has all factors at their extremes at once.', '用较少的试验拟合完整二次模型，且不会出现所有因素同时取极端值的试验。']);
    if (num && k >= 2 && k <= 8) {
      add({ kind: 'ccd', alpha: 'rotatable', centerPoints: k === 2 ? 5 : 6 }, ['Central composite, rotatable', '中心复合设计（可旋转）'], [`Five settings per factor; the axial runs go beyond your range (to ±${ccdAlpha(k, 'rotatable').toFixed(2)} in coded units), so check that they are feasible.`, `每个因素 5 个水平；轴点会超出你的范围（编码 ±${ccdAlpha(k, 'rotatable').toFixed(2)}），请确认可以实施。`]);
      add({ kind: 'ccd', alpha: 'face', centerPoints: k === 2 ? 5 : 6 }, ['Central composite, face-centred', '中心复合设计（面心）'], ['Three settings per factor and never outside your range.', '每个因素 3 个水平，不会超出你的范围。']);
    }
    add({ kind: 'optimal', model: 'quadratic' }, ['D-optimal, quadratic model', 'D-最优设计（二次模型）'], ['Works with categories, and you can choose the number of runs. Includes a few extra points to check the model and repeats to measure error.', '可以包含分类因素，试验次数可以自己定；含少量用于检验模型的附加点和重复点。']);
  } else if (goal === 'screen') {
    if (two)
      for (const n of fractionSizes(k)) {
        if (n > 64) continue;
        if (n === 1 << k) add({ kind: 'full' }, [`Full factorial 2^${k}`, `全因子设计 2^${k}`], ['Every combination: all interactions can be estimated.', '所有组合都做，可以估计全部交互作用。'], n);
        else {
          const f = fraction(k, n);
          const roman = ['', '', '', 'III', 'IV', 'V', 'VI', 'VII'][f.resolution] ?? String(f.resolution);
          add(
            { kind: 'fractional', runs: n },
            [`Fractional factorial, ${n} runs (resolution ${roman})`, `部分析因设计，${n} 次（分辨度 ${roman}）`],
            f.resolution === 3 ? ['Main effects are mixed up with two-factor interactions: only for a first look.', '主效应与二因素交互混杂，只适合初步筛选。'] : f.resolution === 4 ? ['Main effects are clear; two-factor interactions are mixed up with each other.', '主效应清楚；二因素交互之间互相混杂。'] : ['Main effects and two-factor interactions are clear.', '主效应和二因素交互都清楚。'],
          );
        }
      }
    if (two && k >= 5) for (const n of [12, 20, 24]) if (k <= n - 1 && k > n - 12) add({ kind: 'pb', runs: n }, [`Plackett–Burman, ${n} runs`, `Plackett–Burman 设计，${n} 次`], ['Many factors in few runs. Main effects only; interactions partly bias them.', '用很少的试验考察很多因素。只看主效应，交互会部分干扰。']);
  }
  if (goal !== 'optimise') {
    for (const { info } of arraysFor(lv).slice(0, 2)) add({ kind: 'array', array: info.id }, [`Orthogonal array ${info.id}`, `正交试验 ${info.id}`], [`${info.runs} runs compare the settings of every factor fairly.${info.levels.length === k ? ' No column is left over to estimate error: repeat the design or choose a larger array for significance tests.' : ''}`, `${info.runs} 次试验即可均衡比较各因素的水平。${info.levels.length === k ? '没有空列估计误差：若要检验显著性，请重复试验或选更大的正交表。' : ''}`]);
    const n = lv.reduce((a, b) => a * b, 1);
    if (!(goal === 'screen' && two) && n <= 256) add({ kind: 'full' }, ['Full factorial', '全因子设计'], ['Every combination of settings.', '所有水平组合都做。'], n);
  }
  const rec = goal === 'optimise' ? out[0] : goal === 'screen' ? (out.find((o) => o.design.kind === 'full' && o.runs <= 16) ?? out.find((o) => /resolution (IV|V|VI|VII)/.test(o.title.en)) ?? out[0]) : out[0];
  if (rec) rec.recommended = true;
  return out;
}

export interface DesignInfo {
  runs: number;
  coefficients: number;
  /** Degrees of freedom left for lack of fit and pure error */
  dfLof: number;
  dfPure: number;
  resolution?: number;
  generators?: string[];
  aliases?: { effect: string; with: string[] }[];
  alpha?: number;
}
export function designInfo(q: Pick<Project, 'factors' | 'design' | 'runs'>, model: 'linear' | '2fi' | 'quadratic'): DesignInfo {
  const p = { ...q, runs: q.runs.filter((r) => r.type !== 'confirm') };
  const d = p.design;
  const terms = modelTerms(p.factors, model);
  const coefficients = designMatrix(p.factors, terms, [p.factors.map(() => 0)]).c;
  const keys = new Set(p.runs.map((r) => p.factors.map((f) => r.x[f.id]).join('|')));
  const out: DesignInfo = { runs: p.runs.length, coefficients, dfPure: p.runs.length - keys.size, dfLof: Math.max(0, keys.size - coefficients) };
  if (d?.kind === 'fractional' && d.runs && d.runs < 1 << p.factors.length) {
    const f = fraction(p.factors.length, d.runs);
    out.resolution = f.resolution;
    out.generators = f.generators;
    out.aliases = aliases(f).filter((a) => a.with.length);
  }
  if (d?.kind === 'ccd') out.alpha = ccdAlpha(p.factors.length, d.alpha ?? 'rotatable', CCD_CUBE[p.factors.length]);
  return out;
}

/** Existing results from a table: which columns are factors, which are responses. */
export function fromTable(columns: { name: string; values: (number | string | null)[] }[], factorNames: string[], responseNames: string[]): { factors: Factor[]; runs: Run[]; responses: { name: string; values: Record<string, number | null> }[] } {
  const col = (n: string) => {
    const c = columns.find((x) => x.name === n) ?? columns.find((x) => x.name.toLowerCase() === n.trim().toLowerCase());
    if (!c) throw new UserError(`No column “${n}”. Columns: ${columns.map((x) => x.name).join(', ')}.`, `没有“${n}”这一列。现有的列：${columns.map((x) => x.name).join('、')}。`);
    return c;
  };
  if (!factorNames.length) throw new UserError('Choose at least one factor column.', '请至少选择一列作为因素。');
  const fc = factorNames.map(col);
  const rc = responseNames.map(col);
  const n = columns[0]?.values.length ?? 0;
  const factors: Factor[] = fc.map((c) => {
    const v = c.values.filter((x) => x !== null);
    if (v.length < n) throw new UserError(`${c.name} has empty cells. Every run needs a setting for every factor.`, `${c.name} 有空单元格。每次试验都需要每个因素的取值。`);
    const numeric = v.every((x) => typeof x === 'number');
    const u = [...new Set(v)];
    if (u.length < 2) throw new UserError(`${c.name} has the same value in every run.`, `${c.name} 在每次试验中都相同。`);
    const m = c.name.match(/^(.*?)\s*[([（]([^)\]）]+)[)\]）]\s*$/);
    const base = { id: newId(), name: (m?.[1] || c.name).slice(0, 100), unit: (m?.[2] ?? '').slice(0, 40) };
    if (!numeric) {
      if (u.length > 12) throw new UserError(`${c.name} has ${u.length} categories; at most 12 are supported.`, `${c.name} 有 ${u.length} 个类别，最多支持 12 个。`);
      return { ...base, type: 'categorical', low: -1, high: 1, levels: u.map(String) };
    }
    const nums = (u as number[]).sort((a, b) => a - b);
    let [low, high] = [nums[0], nums[nums.length - 1]];
    // Five settings that are symmetric around the middle: a central composite design, so code the inner pair ±1
    if (nums.length === 5 && Math.abs(nums[2] - (low + high) / 2) < 0.02 * (high - low) && Math.abs(nums[1] + nums[3] - low - high) < 0.04 * (high - low)) [low, high] = [nums[1], nums[3]];
    return { ...base, type: 'numeric', low, high, levels: [] };
  });
  const runs: Run[] = Array.from({ length: n }, (_, i) => ({ id: newId(), std: i + 1, order: i + 1, block: 0, type: 'user', x: Object.fromEntries(factors.map((f, j) => [f.id, f.type === 'categorical' ? String(fc[j].values[i]) : fc[j].values[i]!])) }));
  const responses = rc.map((c) => {
    if (c.values.some((v) => typeof v === 'string')) throw new UserError(`${c.name} contains text, so it cannot be a response.`, `${c.name} 里有文字，不能作为响应。`);
    return { name: c.name, values: Object.fromEntries(runs.map((r, i) => [r.id, c.values[i] as number | null])) };
  });
  return { factors, runs, responses };
}

// ---------- The next experiment ----------

/** A new experiment with some of the factors; the others are written down as constants. */
export function followUp(p: Project, keep: string[], held: Record<string, number | string>): Pick<Project, 'factors' | 'constants' | 'responses' | 'power'> {
  const factors = p.factors.filter((f) => keep.includes(f.id)).map(asNumbers).map((f) => ({ ...f, id: newId() }));
  if (!factors.length) throw new UserError('Keep at least one factor.', '请至少保留一个因素。');
  const rest = p.factors.filter((f) => !keep.includes(f.id));
  const missing = rest.find((f) => held[f.id] === undefined || held[f.id] === '');
  if (missing) throw new UserError(`Say at which setting ${missing.name} is held.`, `请填写 ${missing.name} 固定在什么水平。`);
  return {
    factors,
    constants: [p.constants.trim(), rest.map((f) => `${f.name} ${held[f.id]}${f.unit ? ` ${f.unit}` : ''}`).join(', ')].filter(Boolean).join('; '),
    responses: p.responses.map((r) => ({ id: newId(), name: r.name, unit: r.unit, values: {}, transform: 'none' as const, goal: r.goal })),
    power: p.power,
  };
}
