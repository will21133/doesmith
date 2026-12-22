// Project format of DOEsmith (.doesmith, JSON) and the changes that can be applied to it.
import { z } from 'zod';

export const APP_VERSION = '0.1.1';
export const FILE_EXT = '.doesmith';

/** An error whose message is meant for the user (English and Chinese). */
export class UserError extends Error {
  zh?: string;
  status?: number;
  constructor(message: string, zh?: string) {
    super(message);
    this.zh = zh;
  }
}

const id = z.string().min(1).max(64);

export const factorSchema = z.object({
  id,
  name: z.string().min(1).max(100),
  unit: z.string().max(40).default(''),
  type: z.enum(['numeric', 'categorical']),
  /** Numeric: the settings coded −1 and +1 */
  low: z.number().default(-1),
  high: z.number().default(1),
  /** Categories, or the listed settings of a numeric factor (full factorial, orthogonal array) */
  levels: z.array(z.union([z.number(), z.string().max(100)])).max(12).default([]),
});
export type Factor = z.infer<typeof factorSchema>;

export const designSchema = z.object({
  kind: z.enum(['full', 'fractional', 'pb', 'ccd', 'bbd', 'array', 'optimal', 'custom']),
  runs: z.number().int().min(2).max(1024).optional(),
  replicates: z.number().int().min(1).max(20).optional(),
  centerPoints: z.number().int().min(0).max(50).optional(),
  alpha: z.enum(['rotatable', 'face', 'practical']).optional(),
  array: z.string().max(10).optional(),
  model: z.enum(['linear', '2fi', 'quadratic']).optional(),
  blocks: z.number().int().min(1).max(20).optional(),
  seed: z.number().int().min(1).max(2147483646).default(1),
});
export type Design = z.infer<typeof designSchema>;

export const runSchema = z.object({
  id,
  /** Standard order and randomised run order, from 1 */
  std: z.number().int(),
  order: z.number().int(),
  block: z.number().int().default(0),
  /** confirm: made at the chosen settings to test the prediction, never used to fit the model */
  type: z.enum(['factorial', 'center', 'axial', 'edge', 'array', 'optimal', 'user', 'confirm']),
  /** Settings in real units by factor id */
  x: z.record(z.string(), z.union([z.number(), z.string()])),
  excluded: z.boolean().optional(),
  note: z.string().max(1000).optional(),
});
export type Run = z.infer<typeof runSchema>;

export const goalSchema = z.object({
  kind: z.enum(['none', 'max', 'min', 'target', 'range']),
  low: z.number().optional(),
  high: z.number().optional(),
  target: z.number().optional(),
  /** Shape of the desirability between the limits; 1 = straight */
  weight: z.number().min(0.1).max(10).default(1),
  importance: z.number().int().min(1).max(5).default(3),
});
export type Goal = z.infer<typeof goalSchema>;

export const responseSchema = z.object({
  id,
  name: z.string().min(1).max(100),
  unit: z.string().max(40).default(''),
  /** Measured values by run id */
  values: z.record(z.string(), z.number().nullable()).default({}),
  /** Terms by letters (A, AB, A^2); absent = the default model of the design */
  terms: z.array(z.string().max(20)).max(200).optional(),
  /** How the terms were chosen, when they were not chosen by hand */
  selection: z.object({ how: z.enum(['p', 'aicc']), alpha: z.number().optional(), removed: z.array(z.string().max(20)).max(200) }).optional(),
  transform: z.enum(['none', 'sqrt', 'ln', 'log10', 'inverse', 'square']).default('none'),
  goal: goalSchema.prefault({ kind: 'none' }),
});
export type Response = z.infer<typeof responseSchema>;

export const projectSchema = z.object({
  app: z.literal('doesmith'),
  format: z.number().int().default(1),
  version: z.string().default(APP_VERSION),
  name: z.string().min(1).max(200),
  notes: z.string().max(100000).default(''),
  factors: z.array(factorSchema).max(24).default([]),
  design: designSchema.nullable().default(null),
  runs: z.array(runSchema).max(2000).default([]),
  responses: z.array(responseSchema).max(30).default([]),
  /** Settings the optimum may use, by factor id: a range, or a fixed value */
  limits: z.record(z.string(), z.object({ low: z.number().optional(), high: z.number().optional(), fixed: z.union([z.number(), z.string()]).optional() })).default({}),
  alphaLevel: z.number().min(0.001).max(0.5).default(0.05),
  /** What was kept the same in all runs, in words */
  constants: z.string().max(2000).default(''),
  /** Planning: smallest change worth finding and scatter between repeats, in units of the response */
  power: z.object({ signal: z.number().positive(), noise: z.number().positive(), /** The response meant; default the first */ response: id.optional() }).nullable().default(null),
});
export type Project = z.infer<typeof projectSchema>;

export const newId = () => crypto.randomUUID().slice(0, 13);

export function newFactor(i: number, zh = false, type: Factor['type'] = 'numeric'): Factor {
  return { id: newId(), name: `${zh ? '因素' : 'Factor'} ${i + 1}`, unit: '', type, low: type === 'numeric' ? 10 : -1, high: type === 'numeric' ? 20 : 1, levels: type === 'categorical' ? (zh ? ['甲', '乙'] : ['Type 1', 'Type 2']) : [] };
}
export function newResponse(i: number, zh = false): Response {
  return responseSchema.parse({ id: newId(), name: `${zh ? '响应' : 'Response'} ${i + 1}` });
}

export function emptyProject(name = 'New project', zh = false): Project {
  return { app: 'doesmith', format: 1, version: APP_VERSION, name, notes: '', factors: [newFactor(0, zh), newFactor(1, zh), newFactor(2, zh)], design: null, runs: [], responses: [newResponse(0, zh)], limits: {}, alphaLevel: 0.05, constants: '', power: null };
}

/** Drop values of runs that no longer exist and fill what a damaged file lacks. */
function repair(p: Project): Project {
  const rid = new Set(p.runs.map((r) => r.id));
  const responses = p.responses.map((r) => (Object.keys(r.values).every((k) => rid.has(k)) ? r : { ...r, values: Object.fromEntries(Object.entries(r.values).filter(([k]) => rid.has(k))) }));
  // An orthogonal array compares listed settings as categories
  if (p.design?.kind === 'array' && p.factors.some((f) => f.type === 'numeric' && f.levels.length > 2)) p = { ...p, factors: p.factors.map((f) => (f.type === 'numeric' && f.levels.length > 2 ? { ...f, type: 'categorical' } : f)) };
  return { ...p, responses: responses.some((r, i) => r !== p.responses[i]) ? responses : p.responses };
}

export function parseProject(raw: unknown): Project {
  if (raw && typeof raw === 'object' && (raw as any).app && (raw as any).app !== 'doesmith') throw new UserError('This is not a DOEsmith project.', '这不是 DOEsmith 项目。');
  if (raw && typeof raw === 'object' && Number((raw as any).format) > 1) throw new UserError('This project was made with a newer version of DOEsmith.', '这个项目由更新版本的 DOEsmith 创建。');
  const r = projectSchema.safeParse(raw);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new UserError(`The project is not valid (${i?.path.join('.')}: ${i?.message}).`, `项目内容无效（${i?.path.join('.')}：${i?.message}）。`);
  }
  const p = r.data;
  for (const run of p.runs) for (const f of p.factors) if (run.x[f.id] === undefined) throw new UserError(`Run ${run.order} has no setting for ${f.name}.`, `第 ${run.order} 次试验缺少 ${f.name} 的取值。`);
  return repair(p);
}

// ---------- Changes ----------

export const changeSchema = z.object({
  set: z
    .object({ name: z.string().min(1).max(200), notes: z.string().max(100000), alphaLevel: z.number().min(0.001).max(0.5), limits: projectSchema.shape.limits.unwrap(), constants: z.string().max(2000), power: projectSchema.shape.power.unwrap() })
    .partial()
    .optional(),
  /** Factors, design and runs belong together and are replaced together */
  plan: z.object({ factors: z.array(factorSchema), design: designSchema.nullable(), runs: z.array(runSchema) }).optional(),
  responses: z.array(responseSchema).optional(),
  removeResponses: z.array(id).optional(),
  /** Single measured values; null clears */
  cells: z.array(z.object({ response: id, run: id, value: z.number().nullable() })).optional(),
  /** Changes to single runs (excluded, note) */
  runs: z.array(z.object({ id, excluded: z.boolean().optional(), note: z.string().max(1000).optional() })).optional(),
});
export type Change = z.infer<typeof changeSchema>;

export const isEmptyChange = (c: Change) => !(c.set && Object.keys(c.set).length) && !c.plan && !c.responses?.length && !c.removeResponses?.length && !c.cells?.length && !c.runs?.length;

/** Apply a change; returns the new project and the change that undoes it. */
export function applyChange(p: Project, c: Change): { project: Project; inverse: Change } {
  let next: Project = { ...p };
  const inverse: Change = {};
  if (c.set) {
    inverse.set = Object.fromEntries(Object.keys(c.set).map((k) => [k, (p as any)[k]])) as Change['set'];
    next = { ...next, ...c.set };
  }
  const keep: Response[] = [];
  const touch = (rid: string) => {
    const r = p.responses.find((x) => x.id === rid);
    if (r && !keep.includes(r)) keep.push(r);
  };
  const added: string[] = [];
  if (c.plan) {
    inverse.plan = { factors: p.factors, design: p.design, runs: p.runs };
    next = { ...next, factors: c.plan.factors, design: c.plan.design, runs: c.plan.runs };
    // Values of runs that disappear must come back with undo
    const left = new Set(c.plan.runs.map((r) => r.id));
    for (const r of p.responses) if (Object.keys(r.values).some((k) => !left.has(k))) touch(r.id);
  }
  if (c.responses?.length) {
    const up = new Map(c.responses.map((r) => [r.id, r]));
    for (const r of c.responses) p.responses.some((x) => x.id === r.id) ? touch(r.id) : added.push(r.id);
    next.responses = [...next.responses.map((r) => up.get(r.id) ?? r), ...c.responses.filter((r) => !p.responses.some((x) => x.id === r.id))];
  }
  if (c.removeResponses?.length) {
    c.removeResponses.forEach(touch);
    next.responses = next.responses.filter((r) => !c.removeResponses!.includes(r.id));
  }
  if (c.cells?.length) {
    const back: NonNullable<Change['cells']> = [];
    const by = new Map<string, Record<string, number | null>>();
    for (const x of c.cells) {
      const r = next.responses.find((q) => q.id === x.response);
      if (!r) continue;
      if (!by.has(r.id)) by.set(r.id, { ...r.values });
      back.push({ response: r.id, run: x.run, value: r.values[x.run] ?? null });
      by.get(r.id)![x.run] = x.value;
    }
    next.responses = next.responses.map((r) => (by.has(r.id) ? { ...r, values: by.get(r.id)! } : r));
    if (back.length) inverse.cells = back;
  }
  if (c.runs?.length) {
    const up = new Map(c.runs.map((r) => [r.id, r]));
    inverse.runs = next.runs.filter((r) => up.has(r.id)).map((r) => ({ id: r.id, excluded: !!r.excluded, note: r.note ?? '' }));
    next.runs = next.runs.map((r) => {
      const u = up.get(r.id);
      return u ? { ...r, ...(u.excluded !== undefined ? { excluded: u.excluded } : {}), ...(u.note !== undefined ? { note: u.note } : {}) } : r;
    });
  }
  if (keep.length) inverse.responses = keep;
  if (added.length) inverse.removeResponses = added;
  return { project: repair(next), inverse };
}

export function findResponse(p: Project, ref?: string): Response {
  if (!p.responses.length) throw new UserError('The project has no response yet.', '项目里还没有响应。');
  if (!ref) {
    if (p.responses.length > 1) throw new UserError(`Say which response: ${p.responses.map((r) => r.name).join(', ')}.`, `请指明响应：${p.responses.map((r) => r.name).join('、')}。`);
    return p.responses[0];
  }
  const r = p.responses.find((x) => x.id === ref || x.name === ref) ?? p.responses.find((x) => x.name.toLowerCase() === ref.trim().toLowerCase());
  if (!r) throw new UserError(`No response named “${ref}”. Responses: ${p.responses.map((x) => x.name).join(', ')}.`, `没有叫“${ref}”的响应。现有：${p.responses.map((x) => x.name).join('、')}。`);
  return r;
}
