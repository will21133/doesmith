// What to do with a fitted model: range analysis of orthogonal arrays, optimum by desirability,
// stationary point of a quadratic surface, and curves for plots.
import { UserError, type Factor, type Goal, type Project, type Response } from './model.ts';
import { eigenSym, inverse, mat, matVec } from './linalg.ts';
import { LETTERS, codeRun, order, termId } from './terms.ts';
import { decode, code } from './design.ts';
import { fitResponse, predict, predictMean, prepare, type Fit, type Prediction } from './regress.ts';
import { rng } from './random.ts';

// ---------- Range analysis (main effects by level) ----------

export type SN = 'larger' | 'smaller' | 'nominal';
export interface RangeRow {
  factor: string;
  letter: string;
  levels: { label: string; n: number; sum: number; mean: number; sn: number | null }[];
  range: number;
  rank: number;
  /** Level with the best mean for the goal */
  best: string | null;
}
export function rangeAnalysis(p: Project, r: Response): { rows: RangeRow[]; goal: Goal['kind']; order: string; best: string; balanced: boolean } {
  const d = prepare(p, r);
  const goal = r.goal.kind;
  const want = goal === 'min' ? -1 : goal === 'max' ? 1 : 0;
  let balanced = true;
  const rows: RangeRow[] = p.factors.map((f, i) => {
    const by = new Map<string, number[]>();
    const labels = f.levels.length ? f.levels.map(String) : [...new Set(d.runs.map((q) => String(q.x[f.id])))].sort((a, b) => Number(a) - Number(b));
    labels.forEach((l) => by.set(l, []));
    d.runs.forEach((q, k) => by.get(String(q.x[f.id]))?.push(d.y[k]));
    const levels = [...by].filter(([, v]) => v.length).map(([label, v]) => {
      const sum = v.reduce((a, b) => a + b, 0);
      const n = v.length;
      const sn = want > 0 ? (v.every((y) => y !== 0) ? -10 * Math.log10(v.reduce((a, y) => a + 1 / y ** 2, 0) / n) : null) : want < 0 ? (v.some((y) => y !== 0) ? -10 * Math.log10(v.reduce((a, y) => a + y ** 2, 0) / n) : null) : null;
      return { label, n, sum, mean: sum / n, sn };
    });
    if (new Set(levels.map((l) => l.n)).size > 1) balanced = false;
    const means = levels.map((l) => l.mean);
    const range = Math.max(...means) - Math.min(...means);
    let best: string | null = null;
    if (want) best = levels.reduce((a, b) => (want * b.mean > want * a.mean ? b : a)).label;
    else if (goal === 'target' && r.goal.target !== undefined) best = levels.reduce((a, b) => (Math.abs(b.mean - r.goal.target!) < Math.abs(a.mean - r.goal.target!) ? b : a)).label;
    return { factor: f.name, letter: LETTERS[i], levels, range, rank: 0, best };
  });
  const sorted = [...rows].sort((a, b) => b.range - a.range);
  sorted.forEach((x, i) => (x.rank = i + 1));
  return { rows, goal, order: sorted.map((x) => x.letter).join(' > '), best: rows.every((x) => x.best) ? rows.map((x) => `${x.letter}: ${x.best}`).join(', ') : '', balanced };
}

// ---------- Stationary point ----------

export interface Canonical {
  /** Coded and real settings of the stationary point */
  coded: number[];
  actual: number[];
  value: number;
  eigen: number[];
  /** Directions of the axes (rows of coded units) */
  vectors: number[][];
  kind: 'maximum' | 'minimum' | 'saddle' | 'ridge';
  /** Whether it lies within the studied region (cube or axial distance) */
  inside: boolean;
}
export function canonical(f: Fit, factors: Factor[]): Canonical | null {
  if (factors.some((x) => x.type !== 'numeric') || f.terms.some((t) => order(t) > 2) || !f.terms.some((t) => t.includes(2))) return null;
  const k = factors.length;
  const b = new Float64Array(k);
  const B = mat(k, k);
  let at = 1;
  for (const t of f.terms) {
    const c = f.beta[at++];
    const i = t.findIndex((e) => e > 0);
    if (order(t) === 1) b[i] = c;
    else if (t[i] === 2) B.a[i * k + i] = c;
    else {
      const j = t.findIndex((e, q) => q > i && e > 0);
      B.a[i * k + j] = B.a[j * k + i] = c / 2;
    }
  }
  const inv = inverse(B);
  if (!inv) return null;
  const xs = Array.from(matVec(inv, b), (v) => -v / 2);
  const e = eigenSym(B);
  const mx = Math.max(...e.values.map(Math.abs));
  const kind = e.values.some((v) => Math.abs(v) < 0.02 * mx) ? 'ridge' : e.values.every((v) => v < 0) ? 'maximum' : e.values.every((v) => v > 0) ? 'minimum' : 'saddle';
  const reach = Math.max(1, ...f.runs.map(() => 1));
  return { coded: xs, actual: xs.map((v, i) => decode(factors[i], v)), value: predictMean(f, factors, xs), eigen: e.values, vectors: Array.from({ length: k }, (_, c) => Array.from({ length: k }, (_2, r) => e.vectors.a[r * k + c])), kind, inside: xs.every((v) => Math.abs(v) <= reach + 1e-9) };
}

// ---------- Optimum ----------

/** Derringer–Suich desirability of one value, from 0 (unacceptable) to 1 (ideal). */
export function desirability(g: Goal, y: number, lo: number, hi: number): number {
  const L = g.low ?? lo;
  const H = g.high ?? hi;
  const w = g.weight;
  if (g.kind === 'none') return 1;
  // A range may be open on one side
  if (g.kind === 'range') return y >= (g.low ?? -Infinity) && y <= (g.high ?? Infinity) ? 1 : 0;
  if (g.kind === 'max') return y <= L ? 0 : y >= H ? 1 : ((y - L) / (H - L)) ** w;
  if (g.kind === 'min') return y >= H ? 0 : y <= L ? 1 : ((H - y) / (H - L)) ** w;
  const T = g.target ?? (L + H) / 2;
  if (y < L || y > H) return 0;
  return y === T ? 1 : y < T ? ((y - L) / (T - L)) ** w : ((H - y) / (H - T)) ** w;
}

export interface Solution {
  /** Real settings by factor id */
  x: Record<string, number | string>;
  coded: number[];
  desirability: number;
  responses: { id: string; name: string; prediction: Prediction; desirability: number }[];
}
/** A goal that cannot work, in words; null when it is fine. */
export function goalProblem(r: Pick<Response, 'name' | 'goal'>, lo: number, hi: number): UserError | null {
  const g = r.goal;
  if (g.kind === 'none') return null;
  if (g.kind === 'range' && g.low === undefined && g.high === undefined) return new UserError(`${r.name}: enter at least one limit.`, `${r.name}：请至少填写一个界限。`);
  if (g.kind === 'range' && (g.low === undefined || g.high === undefined)) return null;
  const L = g.low ?? lo;
  const H = g.high ?? hi;
  if (L >= H) return new UserError(`${r.name}: the smaller limit (${L}) must be below the larger one (${H}).`, `${r.name}：较小的界限（${L}）必须小于较大的界限（${H}）。`);
  if (g.kind === 'target' && g.target !== undefined && (g.target < L || g.target > H)) return new UserError(`${r.name}: the target ${g.target} lies outside the limits ${L}–${H}.`, `${r.name}：目标值 ${g.target} 不在范围 ${L}–${H} 之内。`);
  return null;
}

export interface Optimum {
  /** Factors that no model used here depends on: their setting is free */
  free: string[];
  /** Factors whose permitted settings reach beyond the experiment */
  beyond: string[];
  solutions: Solution[];
  /** Best run actually measured, by the same criterion */
  bestRun: { order: number; confirm: boolean; desirability: number; values: { name: string; value: number }[] } | null;
  fits: Map<string, Fit>;
}

/** Range of the results used in the analysis: the default limits of a goal. */
export function goalLimits(p: Pick<Project, 'runs'>, r: Response): [number, number] {
  const v = p.runs.filter((q) => !q.excluded && q.type !== 'confirm').map((q) => r.values[q.id]).filter((x): x is number => typeof x === 'number');
  return v.length ? [Math.min(...v), Math.max(...v)] : [0, 1];
}

export function optimize(p: Project, count = 5): Optimum {
  const used = p.responses.filter((r) => r.goal.kind !== 'none');
  if (!used.length) throw new UserError('Choose a goal for at least one response: maximise, minimise, a target, or a range.', '请至少为一个响应设定目标：最大、最小、目标值或范围。');
  const fits = new Map<string, Fit>();
  for (const r of used) {
    const f = fitResponse(p, r);
    if (!f.terms.length) throw new UserError(`The model of ${r.name} has no terms, so its settings do not matter.`, `${r.name} 的模型里没有任何项，设置不影响结果。`);
    fits.set(r.id, f);
    const bad = goalProblem(r, ...goalLimits(p, r));
    if (bad) throw bad;
  }
  const F = p.factors;
  // Allowed settings in coded units; categories and listed settings are tried one by one
  const range = F.map((f): [number, number] => {
    const l = p.limits[f.id];
    if (f.type === 'categorical') return [0, 0];
    if (l?.fixed !== undefined) return [code(f, Number(l.fixed)), code(f, Number(l.fixed))];
    return [l?.low !== undefined ? code(f, l.low) : -1, l?.high !== undefined ? code(f, l.high) : 1];
  });
  F.forEach((f, i) => {
    if (range[i][0] > range[i][1]) throw new UserError(`The limits of ${f.name} are reversed.`, `${f.name} 的范围上下限颠倒了。`);
  });
  const discrete = F.map((f) => {
    if (f.type !== 'categorical') return null;
    const fix = p.limits[f.id]?.fixed;
    const all = f.levels.map((_, i) => i);
    return fix !== undefined ? all.filter((i) => String(f.levels[i]) === String(fix)) : all;
  });
  const lims = new Map(used.map((r) => [r.id, goalLimits(p, r)]));
  const total = (x: number[]) => {
    let s = 0;
    let w = 0;
    for (const r of used) {
      const [lo, hi] = lims.get(r.id)!;
      const d = desirability(r.goal, predictMean(fits.get(r.id)!, F, x), lo, hi);
      if (d <= 0) return 0;
      s += r.goal.importance * Math.log(d);
      w += r.goal.importance;
    }
    return Math.exp(s / w);
  };
  /** Smooth guide where everything is unacceptable or already ideal: distance towards the goals. */
  const guide = (x: number[]) => {
    let s = 0;
    for (const r of used) {
      const [lo, hi] = lims.get(r.id)!;
      const y = predictMean(fits.get(r.id)!, F, x);
      const g = r.goal;
      const L = g.low ?? lo;
      const H = g.high ?? hi;
      const span = g.kind === 'range' ? hi - lo || 1 : H - L;
      const T = g.kind === 'max' ? H : g.kind === 'min' ? L : g.kind === 'target' ? (g.target ?? (L + H) / 2) : Math.min(g.high ?? Infinity, Math.max(g.low ?? -Infinity, y));
      const over = g.kind === 'max' ? Math.max(0, T - y) : g.kind === 'min' ? Math.max(0, y - T) : Math.abs(y - T);
      s -= (g.importance * over) / span;
      // Beyond the ideal limit more is still slightly better
      if (g.kind === 'max') s += 1e-3 * Math.max(0, (y - T) / span);
      if (g.kind === 'min') s += 1e-3 * Math.max(0, (T - y) / span);
      // Among equally good settings prefer those well inside the limits
      if (g.kind === 'range' && over === 0) s += (5e-3 * Math.min((g.high ?? Infinity) - y, y - (g.low ?? -Infinity), span)) / span;
    }
    return s;
  };
  const score = (x: number[]) => total(x) * 1000 + guide(x);
  const matters = F.map((_, i) => [...fits.values()].some((f) => f.terms.some((t) => t[i])));
  let combos: (number | null)[][] = [[]];
  discrete.forEach((d, i) => (combos = combos.flatMap((c) => (d ? (matters[i] ? d : d.slice(0, 1)).map((v) => [...c, v]) : [[...c, null]]))));
  if (combos.length > 400) throw new UserError('Too many combinations of categories to search.', '分类因素的组合太多，无法搜索。');
  const free = F.map((f, i) => (matters[i] && f.type !== 'categorical' && range[i][1] > range[i][0] ? i : -1)).filter((i) => i >= 0);
  const rand = rng(11);
  const found: { x: number[]; d: number; s: number }[] = [];
  const starts = Math.max(4, Math.ceil((free.length ? 18 : 1) / combos.length));
  for (const c of combos)
    for (let s = 0; s < (free.length ? starts : 1); s++) {
      const x = F.map((_, i) => (c[i] !== null ? c[i]! : s === 0 || !matters[i] ? (range[i][0] + range[i][1]) / 2 : range[i][0] + rand() * (range[i][1] - range[i][0])));
      let best = score(x);
      // Pattern search: robust for the small, bounded and possibly flat problems here
      let step = 0.5;
      while (step > 1e-5 && free.length) {
        let moved = false;
        const dirs: number[][] = [];
        for (const i of free) for (const sg of [1, -1]) dirs.push(F.map((_, j) => (j === i ? sg : 0)));
        for (let q = 0; q < free.length; q++) dirs.push(F.map((_, j) => (free.includes(j) ? rand() * 2 - 1 : 0)));
        for (const dir of dirs) {
          const y = x.map((v, i) => (free.includes(i) ? Math.min(range[i][1], Math.max(range[i][0], v + step * dir[i])) : v));
          const sc = score(y);
          if (sc > best + 1e-12) {
            best = sc;
            y.forEach((v, i) => (x[i] = v));
            moved = true;
          }
        }
        if (!moved) step /= 2;
      }
      found.push({ x, d: total(x), s: best });
    }
  found.sort((a, b) => b.s - a.s);
  const solutions: Solution[] = [];
  for (const q of found) {
    if (solutions.some((s) => s.coded.every((v, i) => Math.abs(v - q.x[i]) < (F[i].type === 'categorical' ? 0.5 : 0.08)))) continue;
    solutions.push({
      coded: q.x,
      desirability: q.d,
      x: Object.fromEntries(F.map((f, i) => [f.id, f.type === 'categorical' ? f.levels[q.x[i]] : decode(f, q.x[i])])),
      responses: p.responses.filter((r) => fits.has(r.id)).map((r) => {
        const pr = predict(fits.get(r.id)!, F, q.x);
        const [lo, hi] = lims.get(r.id)!;
        return { id: r.id, name: r.name, prediction: pr, desirability: desirability(r.goal, pr.mean, lo, hi) };
      }),
    });
    if (solutions.length >= count) break;
  }
  let bestRun: Optimum['bestRun'] = null;
  for (const run of p.runs) {
    if (run.excluded || used.some((r) => typeof r.values[run.id] !== 'number')) continue;
    let s = 0;
    let w = 0;
    for (const r of used) {
      const [lo, hi] = lims.get(r.id)!;
      s += r.goal.importance * Math.log(Math.max(1e-300, desirability(r.goal, r.values[run.id]!, lo, hi)));
      w += r.goal.importance;
    }
    const d = Math.exp(s / w);
    if (!bestRun || d > bestRun.desirability) bestRun = { order: run.order, confirm: run.type === 'confirm', desirability: d < 1e-50 ? 0 : d, values: used.map((r) => ({ name: r.name, value: r.values[run.id]! })) };
  }
  return { solutions, bestRun, fits, free: F.filter((_, i) => !matters[i]).map((f) => f.name), beyond: F.filter((f, i) => matters[i] && f.type === 'numeric' && (range[i][0] < -1 - 1e-9 || range[i][1] > 1 + 1e-9)).map((f) => f.name) };
}

// ---------- Where all limits are met ----------

/** Limits a person has set; the default limits of a goal are only the range of the results. */
export const setLimits = (r: Response): { low?: number; high?: number } => {
  const g = r.goal;
  if (g.kind === 'max') return g.low !== undefined ? { low: g.low } : {};
  if (g.kind === 'min') return g.high !== undefined ? { high: g.high } : {};
  if (g.kind === 'target' || g.kind === 'range') return { ...(g.low !== undefined ? { low: g.low } : {}), ...(g.high !== undefined ? { high: g.high } : {}) };
  return {};
};
/** 0: a limit is missed on average; 1: all are met on average; 2: also by 95% of single runs. */
export function meets(p: Project, fits: Map<string, Fit>, x: number[]): 0 | 1 | 2 {
  let out: 0 | 1 | 2 = 2;
  for (const r of p.responses) {
    const f = fits.get(r.id);
    const { low = -Infinity, high = Infinity } = setLimits(r);
    if (!f || (low === -Infinity && high === Infinity)) continue;
    const q = predict(f, p.factors, x);
    if (q.mean < low || q.mean > high) return 0;
    if (!q.pi || q.pi[0] < low || q.pi[1] > high) out = 1;
  }
  return out;
}
export interface Overlay {
  /** [row of b][column of a] */
  ok: number[][];
  lines: { response: string; text: string; z: number[][]; level: number }[];
}
/** For the overlay plot: two numeric factors, the others held at `at`. */
export function overlay(p: Project, fits: Map<string, Fit>, a: number, b: number, at: number[], n = 61): Overlay | null {
  const rs = p.responses.filter((r) => fits.has(r.id) && Object.keys(setLimits(r)).length);
  if (!rs.length) return null;
  const g = Array.from({ length: n }, (_, j) => -1 + (2 * j) / (n - 1));
  const pt = (xa: number, yb: number) => at.map((v, i) => (i === a ? xa : i === b ? yb : v));
  return {
    ok: g.map((yb) => g.map((xa) => meets(p, fits, pt(xa, yb)))),
    lines: rs.flatMap((r) => {
      const z = g.map((yb) => g.map((xa) => predictMean(fits.get(r.id)!, p.factors, pt(xa, yb))));
      const l = setLimits(r);
      return [...(l.low !== undefined ? [{ response: r.id, text: `${r.name} ≥ ${l.low}`, z, level: l.low }] : []), ...(l.high !== undefined ? [{ response: r.id, text: `${r.name} ≤ ${l.high}`, z, level: l.high }] : [])];
    }),
  };
}
/** How far each numeric factor can move, the others kept, before a limit is missed. */
export function windows(p: Project, fits: Map<string, Fit>, x: number[]): { factor: string; unit: string; average: [number, number]; safe: [number, number] | null }[] {
  if (![...p.responses].some((r) => fits.has(r.id) && Object.keys(setLimits(r)).length) || meets(p, fits, x) === 0) return [];
  return p.factors.flatMap((f, i) => {
    if (f.type !== 'numeric') return [];
    const reach = (want: number, sg: 1 | -1) => {
      let v = x[i];
      const end = sg > 0 ? Math.max(1, x[i]) : Math.min(-1, x[i]);
      const step = (sg * 2) / 400;
      while (sg > 0 ? v + step <= end + 1e-9 : v + step >= end - 1e-9) {
        if (meets(p, fits, x.map((q, j) => (j === i ? v + step : q))) < want) return v;
        v += step;
      }
      return end;
    };
    const span = (want: number): [number, number] => [decode(f, reach(want, -1)), decode(f, reach(want, 1))];
    return [{ factor: f.name, unit: f.unit, average: span(1), safe: meets(p, fits, x) === 2 ? span(2) : null }];
  });
}

// ---------- Curves for plots ----------

/** Fitted values over one factor, with the others held at the given coded point. */
export function profile(f: Fit, factors: Factor[], i: number, at: number[], n = 41, reach = 1): { x: number; y: number; lo: number | null; hi: number | null }[] {
  const pts = factors[i].type === 'categorical' ? factors[i].levels.map((_, j) => j) : Array.from({ length: n }, (_, j) => -reach + (2 * reach * j) / (n - 1));
  return pts.map((v) => {
    const x = [...at];
    x[i] = v;
    const p = predict(f, factors, x);
    return { x: v, y: p.mean, lo: p.ci?.[0] ?? null, hi: p.ci?.[1] ?? null };
  });
}

/** Grid of fitted values over two numeric factors: z[row of b][column of a]. */
export function surface(f: Fit, factors: Factor[], a: number, b: number, at: number[], n = 41, reach = 1): { xs: number[]; ys: number[]; z: number[][]; min: number; max: number } {
  const g = Array.from({ length: n }, (_, j) => -reach + (2 * reach * j) / (n - 1));
  let min = Infinity;
  let max = -Infinity;
  const z = g.map((yb) =>
    g.map((xa) => {
      const x = [...at];
      x[a] = xa;
      x[b] = yb;
      const v = predictMean(f, factors, x);
      if (v < min) min = v;
      if (v > max) max = v;
      return v;
    }),
  );
  return { xs: g, ys: g, z, min, max };
}

/** "Nice" values between min and max. */
export function ticks(min: number, max: number, n = 6): number[] {
  // Differences that are only rounding noise are no range
  if (!(max - min > 1e-9 * Math.max(Math.abs(min), Math.abs(max)))) return [min];
  const raw = (max - min) / n;
  const e = 10 ** Math.floor(Math.log10(raw));
  const s = [1, 2, 2.5, 5, 10].map((v) => v * e).find((v) => v >= raw * 0.999)!;
  const out: number[] = [];
  for (let v = Math.ceil(min / s - 1e-9) * s; v <= max + 1e-9 * s; v += s) out.push(Math.abs(v) < s * 1e-9 ? 0 : Number(v.toPrecision(12)));
  return out;
}

/** Line segments of a contour at one level (marching squares), in grid coordinates 0 … n − 1. */
export function contour(z: number[][], level: number): [number, number][][] {
  const n = z.length;
  const m = z[0].length;
  const segs: [[number, number], [number, number]][] = [];
  // A level that hits grid values exactly would split the line there: shift it by a hair
  if (z.some((r) => r.includes(level))) level += 1e-6 * Math.max(Math.abs(level), ...z.map((r) => Math.max(...r.map(Math.abs))));
  const cut = (a: number, b: number) => (level - a) / (b - a);
  for (let r = 0; r < n - 1; r++)
    for (let c = 0; c < m - 1; c++) {
      const [a, b, d, e] = [z[r][c], z[r][c + 1], z[r + 1][c + 1], z[r + 1][c]];
      const pts: [number, number][] = [];
      if (a < level !== b < level) pts.push([c + cut(a, b), r]);
      if (b < level !== d < level) pts.push([c + 1, r + cut(b, d)]);
      if (e < level !== d < level) pts.push([c + cut(e, d), r + 1]);
      if (a < level !== e < level) pts.push([c, r + cut(a, e)]);
      if (pts.length === 2) segs.push([pts[0], pts[1]]);
      else if (pts.length === 4) {
        const mid = (a + b + d + e) / 4 < level;
        if (mid === a < level) segs.push([pts[0], pts[1]], [pts[2], pts[3]]);
        else segs.push([pts[0], pts[3]], [pts[1], pts[2]]);
      }
    }
  // Join segments into lines so that labels and smooth strokes are possible
  const key = (p: [number, number]) => `${p[0].toFixed(9)},${p[1].toFixed(9)}`;
  const at = new Map<string, number[]>();
  segs.forEach((s, i) => s.forEach((p) => at.set(key(p), [...(at.get(key(p)) ?? []), i])));
  const done = new Set<number>();
  const lines: [number, number][][] = [];
  segs.forEach((s, i) => {
    if (done.has(i)) return;
    done.add(i);
    const line: [number, number][] = [s[0], s[1]];
    for (const end of [1, 0])
      for (;;) {
        const tip = end ? line[line.length - 1] : line[0];
        const nx = (at.get(key(tip)) ?? []).find((j) => !done.has(j));
        if (nx === undefined) break;
        done.add(nx);
        const o = key(segs[nx][0]) === key(tip) ? segs[nx][1] : segs[nx][0];
        if (end) line.push(o);
        else line.unshift(o);
      }
    lines.push(line);
  });
  return lines;
}

export const factorAt = (f: Fit, t: string) => f.terms.findIndex((x) => termId(x) === t);

// ---------- Confirmation runs ----------

export interface Confirmation {
  settings: Record<string, number | string>;
  runs: number[];
  responses: { name: string; values: number[]; mean: number; predicted: number; /** Interval for the mean of this many runs */ interval: [number, number] | null; inside: boolean | null; /** Interval for single runs, and how many of them lie in it */ single: [number, number] | null; within: number; /** Runs that meet the limits set for the response; null without limits */ meet: number | null }[];
}
/** Confirmation runs grouped by settings, against what the models predict there. */
export function confirmations(p: Project): Confirmation[] {
  const by = new Map<string, typeof p.runs>();
  for (const r of p.runs) if (r.type === 'confirm' && !r.excluded) {
    const k = p.factors.map((f) => r.x[f.id]).join('|');
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  return [...by.values()].map((runs) => ({
    settings: Object.fromEntries(p.factors.map((f) => [f.name, runs[0].x[f.id]])),
    runs: runs.map((r) => r.order),
    responses: p.responses.flatMap((r) => {
      const values = runs.map((q) => r.values[q.id]).filter((v): v is number => typeof v === 'number');
      if (!values.length) return [];
      try {
        const q = predict(fitResponse(p, r), p.factors, codeRun(p.factors, runs[0]), 0.95, values.length);
        const mean = values.reduce((a, b) => a + b, 0) / values.length;
        const one = predict(fitResponse(p, r), p.factors, codeRun(p.factors, runs[0])).pi;
        const { low, high } = setLimits(r);
        return [{ name: r.name, values, mean, predicted: q.mean, interval: q.pi, inside: q.pi ? mean >= q.pi[0] && mean <= q.pi[1] : null, single: one, within: one ? values.filter((v) => v >= one[0] && v <= one[1]).length : values.length, meet: low === undefined && high === undefined ? null : values.filter((v) => v >= (low ?? -Infinity) && v <= (high ?? Infinity)).length }];
      } catch {
        return [];
      }
    }),
  }));
}
