// Least squares for designed experiments: ANOVA with partial sums of squares, lack of fit, diagnostics,
// term selection, transformations and effects of two-level designs.
import { UserError, type Factor, type Project, type Response, type Run } from './model.ts';
import { mat, matVec, type Mat } from './linalg.ts';
import { pfUpper, pt, qt, qnorm } from './dist.ts';
import { codeRun, designMatrix, order, parseTerm, sortTerms, termDf, termId, termName, termValues, withHierarchy, type Term } from './terms.ts';
import { decode, modelTerms } from './design.ts';

export type Transform = Response['transform'];
export const forward: Record<Transform, (y: number) => number> = { none: (y) => y, sqrt: Math.sqrt, ln: Math.log, log10: Math.log10, inverse: (y) => 1 / y, square: (y) => y * y };
export const backward: Record<Transform, (z: number) => number> = { none: (z) => z, sqrt: (z) => z * z, ln: Math.exp, log10: (z) => 10 ** z, inverse: (z) => 1 / z, square: (z) => Math.sqrt(Math.max(0, z)) };

export interface AnovaRow {
  key: string;
  label: string;
  ss: number;
  df: number;
  ms: number | null;
  f: number | null;
  p: number | null;
}
export interface Coef {
  /** Term id; "1" for the intercept, "block" for blocks */
  term: string;
  label: string;
  est: number;
  se: number | null;
  t: number | null;
  p: number | null;
  lo: number | null;
  hi: number | null;
  vif: number | null;
}
export interface Fit {
  terms: Term[];
  /** Terms left out because the design cannot separate them from others */
  dropped: Term[];
  n: number;
  coefs: Coef[];
  anova: AnovaRow[];
  /** Residual standard deviation, mean, coefficient of variation in % */
  sd: number | null;
  mean: number;
  cv: number | null;
  r2: number;
  r2adj: number | null;
  r2pred: number | null;
  press: number | null;
  adeqPrecision: number | null;
  aicc: number | null;
  dfResidual: number;
  dfPure: number;
  lofP: number | null;
  transform: Transform;
  runs: RunDiag[];
  /** (XᵀX)⁻¹ of intercept and terms after sweeping out blocks */
  C: Mat;
  beta: Float64Array;
  blocks: number;
  /** Centre points of a two-level design against its other runs: one test for curvature, not tied to a factor */
  curvature: { est: number; p: number | null } | null;
}
export interface RunDiag {
  run: string;
  order: number;
  std: number;
  actual: number;
  predicted: number;
  residual: number;
  leverage: number;
  /** Internally and externally studentised residuals */
  student: number | null;
  rstudent: number | null;
  cook: number | null;
}

/** QR by Householder with column checks: solves least squares and reports columns that depend on earlier ones. */
function leastSquares(X: Mat, y: Float64Array): { keep: number[]; beta: Float64Array; inv: Mat; rss: number; fitted: Float64Array; hat: Float64Array } {
  const n = X.r;
  const keep: number[] = [];
  const Q: Float64Array[] = [];
  const R: number[][] = [];
  for (let c = 0; c < X.c; c++) {
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) v[i] = X.a[i * X.c + c];
    let norm0 = 0;
    for (let i = 0; i < n; i++) norm0 += v[i] ** 2;
    const r: number[] = Q.map(() => 0);
    // Modified Gram–Schmidt, twice for accuracy
    for (let rep = 0; rep < 2; rep++)
      Q.forEach((q, k) => {
        let d = 0;
        for (let i = 0; i < n; i++) d += q[i] * v[i];
        r[k] += d;
        for (let i = 0; i < n; i++) v[i] -= d * q[i];
      });
    let norm = 0;
    for (let i = 0; i < n; i++) norm += v[i] ** 2;
    if (!(norm > 1e-10 * norm0) || norm0 === 0) continue;
    norm = Math.sqrt(norm);
    Q.push(v.map((x) => x / norm));
    R.push([...r, norm]);
    keep.push(c);
  }
  const p = keep.length;
  const z = Q.map((q) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += q[i] * y[i];
    return s;
  });
  // R[c] holds column c of the upper triangle
  const beta = new Float64Array(p);
  for (let i = p - 1; i >= 0; i--) {
    let s = z[i];
    for (let c = i + 1; c < p; c++) s -= R[c][i] * beta[c];
    beta[i] = s / R[i][i];
  }
  const Ri = mat(p, p);
  for (let c = 0; c < p; c++) {
    Ri.a[c * p + c] = 1 / R[c][c];
    for (let i = c - 1; i >= 0; i--) {
      let s = 0;
      for (let k = i + 1; k <= c; k++) s += R[k][i] * Ri.a[k * p + c];
      Ri.a[i * p + c] = -s / R[i][i];
    }
  }
  const inv = mat(p, p);
  for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) for (let k = Math.max(i, j); k < p; k++) inv.a[i * p + j] += Ri.a[i * p + k] * Ri.a[j * p + k];
  const fitted = new Float64Array(n);
  const hat = new Float64Array(n);
  Q.forEach((q, k) => {
    for (let i = 0; i < n; i++) {
      fitted[i] += q[i] * z[k];
      hat[i] += q[i] ** 2;
    }
  });
  let rss = 0;
  for (let i = 0; i < n; i++) rss += (y[i] - fitted[i]) ** 2;
  return { keep, beta, inv, rss, fitted, hat };
}

export interface FitInput {
  factors: Factor[];
  /** Coded points */
  x: number[][];
  y: number[];
  block: number[];
  runs?: Pick<Run, 'id' | 'order' | 'std'>[];
  terms: Term[];
  transform?: Transform;
  noCurvature?: boolean;
}

/** Two settings for every numeric factor, plus runs at the middle of all: the middle shows curvature, but not of which factor. */
function centreRuns(factors: Factor[], x: number[][]): boolean[] | null {
  const num = factors.map((f, i) => (f.type === 'numeric' ? i : -1)).filter((i) => i >= 0);
  if (!num.length) return null;
  const mid = x.map((q) => num.every((i) => Math.abs(q[i]) < 1e-9));
  if (!mid.some(Boolean) || mid.every(Boolean)) return null;
  return x.every((q, r) => mid[r] || num.every((i) => Math.abs(Math.abs(q[i]) - 1) < 1e-6)) ? mid : null;
}

export function fitTerms(o: FitInput): Fit {
  const mid = centreRuns(o.factors, o.x);
  const squares = o.terms.filter((t) => t.some((e, i) => e > 1 && o.factors[i].type === 'numeric'));
  // A², B², … have the same column in such a design: none of them can be estimated
  if (mid && squares.length && o.factors.filter((f) => f.type === 'numeric').length > 1) {
    const f = fitTerms({ ...o, terms: o.terms.filter((t) => !squares.includes(t)) });
    return { ...f, dropped: sortTerms([...f.dropped, ...squares]) };
  }
  // Tests of the factors must not suffer from curvature, so it gets a row of its own
  if (mid && !squares.length && !o.noCurvature) return solve(o, mid) ?? solve(o, null)!;
  return solve(o, null)!;
}

function solve(o: FitInput, mid: boolean[] | null): Fit | null {
  const tr = o.transform ?? 'none';
  const raw = o.y;
  if (tr !== 'none') {
    const bad = raw.some((v) => (tr === 'square' || tr === 'sqrt' ? v < 0 : v <= 0));
    if (bad) throw new UserError(`This transformation needs ${tr === 'sqrt' || tr === 'square' ? 'non-negative' : 'positive'} values.`, `这种变换要求数值${tr === 'sqrt' || tr === 'square' ? '非负' : '为正'}。`);
  }
  const y = Float64Array.from(raw, forward[tr]);
  const n = y.length;
  if (n < 2) throw new UserError('Enter at least two results first.', '请至少先填两个结果。');
  const blocksUsed = [...new Set(o.block)].sort((a, b) => a - b);
  const nb = blocksUsed.length;
  const terms = sortTerms(o.terms);
  const Xm = designMatrix(o.factors, terms, o.x);
  // Order of columns: intercept, blocks (sum coding), curvature, terms
  const nc = mid ? 1 : 0;
  const p0 = Xm.c + nb - 1 + nc;
  const X = mat(n, p0);
  for (let r = 0; r < n; r++) {
    X.a[r * p0] = 1;
    const b = blocksUsed.indexOf(o.block[r]);
    for (let k = 0; k < nb - 1; k++) X.a[r * p0 + 1 + k] = b === k ? 1 : b === nb - 1 ? -1 : 0;
    if (mid) X.a[r * p0 + nb] = mid[r] ? 1 : 0;
    for (let c = 1; c < Xm.c; c++) X.a[r * p0 + nb - 1 + nc + c] = Xm.a[r * Xm.c + c];
  }
  const colTerm: number[] = [-1, ...new Array(nb - 1).fill(-2), ...(mid ? [-3] : [])];
  terms.forEach((t, i) => {
    for (let k = 0; k < termDf(t, o.factors); k++) colTerm.push(i);
  });
  const ls = leastSquares(X, y);
  const lost = new Set(colTerm.map((_, c) => c).filter((c) => !ls.keep.includes(c)).map((c) => colTerm[c]));
  // Centre points in a block of their own cannot be told from that block
  if (mid && lost.has(-3)) return null;
  if (lost.size) {
    // Refit without the terms that cannot be estimated
    const ok = terms.filter((_, i) => !lost.has(i));
    const f = fitTerms({ ...o, terms: ok });
    return { ...f, dropped: sortTerms([...f.dropped, ...terms.filter((_, i) => lost.has(i))]) };
  }
  const p = p0;
  const dfE = n - p;
  const mse = dfE > 0 ? ls.rss / dfE : null;
  const mean = y.reduce((a, b) => a + b, 0) / n;
  const sst = y.reduce((s, v) => s + (v - mean) ** 2, 0);
  // Blocks alone, so that R² and the model test describe the factors
  let ssBlock = 0;
  if (nb > 1)
    for (const b of blocksUsed) {
      const g = Array.from(y).filter((_, i) => o.block[i] === b);
      const m = g.reduce((a, c) => a + c, 0) / g.length;
      ssBlock += g.length * (m - mean) ** 2;
    }
  const F = (ss: number, df: number) => {
    const ms = df ? ss / df : null;
    const f = ms !== null && mse !== null && mse > 0 ? ms / mse : null;
    return { ss, df, ms, f, p: f === null ? null : pfUpper(f, df, dfE) };
  };
  const anova: AnovaRow[] = [];
  // Partial sum of squares: βᵀ (C_tt)⁻¹ β
  const partial = (cols: number[]) => {
    const k = cols.length;
    const M = mat(k, k);
    cols.forEach((a, i) => cols.forEach((b, j) => (M.a[i * k + j] = ls.inv.a[a * p + b])));
    const b = Float64Array.from(cols, (c) => ls.beta[c]);
    // Solve by elimination
    const A = Array.from({ length: k }, (_, i) => [...Array.from({ length: k }, (_2, j) => M.a[i * k + j]), b[i]]);
    for (let c = 0; c < k; c++) {
      let q = c;
      for (let r = c; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[q][c])) q = r;
      [A[c], A[q]] = [A[q], A[c]];
      for (let r = 0; r < k; r++) if (r !== c) {
        const f = A[r][c] / A[c][c];
        for (let j = c; j <= k; j++) A[r][j] -= f * A[c][j];
      }
    }
    return b.reduce((s, v, i) => s + (v * A[i][k]) / A[i][i], 0);
  };
  const ssCurve = mid ? partial([nb]) : 0;
  const ssModel = Math.max(0, sst - ssBlock - ssCurve - ls.rss);
  const dfModel = p - nb - nc;
  if (nb > 1) anova.push({ key: 'block', label: 'Block', ...F(ssBlock, nb - 1), f: null, p: null });
  if (dfModel) anova.push({ key: 'model', label: 'Model', ...F(ssModel, dfModel) });
  terms.forEach((t, i) => {
    const cols = colTerm.map((v, c) => (v === i ? c : -1)).filter((c) => c >= 0);
    anova.push({ key: termId(t), label: termName(t), ...F(partial(cols), cols.length) });
  });
  // Pure error from runs with the same settings (and block)
  const groups = new Map<string, number[]>();
  o.x.forEach((x, i) => {
    const k = `${o.block[i]}|${x.map((v) => v.toFixed(5)).join()}`;
    groups.set(k, [...(groups.get(k) ?? []), y[i]]);
  });
  let ssPure = 0;
  let dfPure = 0;
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const m = g.reduce((a, b) => a + b, 0) / g.length;
    ssPure += g.reduce((s, v) => s + (v - m) ** 2, 0);
    dfPure += g.length - 1;
  }
  let lofP: number | null = null;
  const curve = mid ? F(ssCurve, 1) : null;
  if (curve) anova.push({ key: 'curvature', label: 'Curvature', ...curve });
  anova.push({ key: 'residual', label: 'Residual', ss: ls.rss, df: dfE, ms: mse, f: null, p: null });
  if (dfPure > 0 && dfE - dfPure > 0) {
    const ssL = Math.max(0, ls.rss - ssPure);
    const dfL = dfE - dfPure;
    const f = ssPure > 1e-12 * Math.max(1e-300, sst) ? ssL / dfL / (ssPure / dfPure) : null;
    lofP = f === null ? null : pfUpper(f, dfL, dfPure);
    anova.push({ key: 'lof', label: 'Lack of fit', ss: ssL, df: dfL, ms: ssL / dfL, f, p: lofP });
    anova.push({ key: 'pure', label: 'Pure error', ss: ssPure, df: dfPure, ms: ssPure / dfPure, f: null, p: null });
  }
  anova.push({ key: 'total', label: 'Total', ss: sst, df: n - 1, ms: null, f: null, p: null });

  const tc = dfE > 0 ? qt(0.975, dfE) : null;
  const coefs: Coef[] = [];
  let within = 0;
  for (let c = 0; c < p; c++) {
    const ti = colTerm[c];
    within = c && colTerm[c - 1] === ti ? within + 1 : 0;
    const se = mse !== null ? Math.sqrt(mse * ls.inv.a[c * p + c]) : null;
    const t = se ? ls.beta[c] / se : null;
    // Variance inflation: how much correlation with other columns widens the interval
    let vif: number | null = null;
    if (ti >= 0) {
      let m = 0;
      for (let r = 0; r < n; r++) m += X.a[r * p + c] / n;
      let s = 0;
      for (let r = 0; r < n; r++) s += (X.a[r * p + c] - m) ** 2;
      vif = s * ls.inv.a[c * p + c];
    }
    const df = ti >= 0 ? termDf(terms[ti], o.factors) : 1;
    coefs.push({
      term: ti === -1 ? '1' : ti === -2 ? 'block' : ti === -3 ? 'curvature' : termId(terms[ti]),
      label: ti === -1 ? 'Intercept' : ti === -2 ? `Block ${within + 1}` : ti === -3 ? 'Curvature' : termName(terms[ti]) + (df > 1 ? `[${within + 1}]` : ''),
      est: ls.beta[c],
      se,
      t,
      p: t === null ? null : 2 * pt(-Math.abs(t), dfE),
      lo: se !== null && tc !== null ? ls.beta[c] - tc * se : null,
      hi: se !== null && tc !== null ? ls.beta[c] + tc * se : null,
      vif,
    });
  }
  let press: number | null = 0;
  const runs: RunDiag[] = o.x.map((_, i) => {
    const h = Math.min(1, ls.hat[i]);
    const e = y[i] - ls.fitted[i];
    if (1 - h < 1e-9) press = null;
    else if (press !== null) press += (e / (1 - h)) ** 2;
    const student = mse && 1 - h > 1e-9 ? e / Math.sqrt(mse * (1 - h)) : null;
    const s2 = mse !== null && dfE > 1 && 1 - h > 1e-9 ? (ls.rss - e ** 2 / (1 - h)) / (dfE - 1) : null;
    return {
      run: o.runs?.[i]?.id ?? String(i),
      order: o.runs?.[i]?.order ?? i + 1,
      std: o.runs?.[i]?.std ?? i + 1,
      actual: y[i],
      predicted: ls.fitted[i],
      residual: e,
      leverage: h,
      student,
      rstudent: s2 !== null && s2 > 0 ? e / Math.sqrt(s2 * (1 - h)) : null,
      cook: student !== null ? (student ** 2 * h) / (p * (1 - h)) : null,
    };
  });
  const base = ssModel + ls.rss;
  const lo = Math.min(...ls.fitted);
  const hi = Math.max(...ls.fitted);
  const lik = dfE > 0 && ls.rss > 0 ? n * Math.log(ls.rss / n) + n + n * Math.log(2 * Math.PI) : null;
  const k = p + 1;
  // Prediction ignores blocks (their effects average to zero), so keep intercept and term columns
  const idx = [0, ...colTerm.map((v, c) => (v >= 0 ? c : -1)).filter((c) => c >= 0)];
  const C = mat(idx.length, idx.length);
  idx.forEach((a, i) => idx.forEach((b, j) => (C.a[i * idx.length + j] = ls.inv.a[a * p + b])));
  return {
    terms,
    dropped: [],
    n,
    coefs,
    anova,
    sd: mse === null ? null : Math.sqrt(mse),
    mean,
    cv: mse === null || !mean ? null : (100 * Math.sqrt(mse)) / Math.abs(mean),
    r2: base > 0 ? 1 - ls.rss / base : 1,
    r2adj: mse !== null && base > 0 ? 1 - mse / (base / (dfE + dfModel)) : null,
    r2pred: press !== null && base > 0 ? 1 - press / base : null,
    press,
    adeqPrecision: mse ? (hi - lo) / Math.sqrt((p * mse) / n) : null,
    aicc: lik !== null && n - k - 1 > 0 ? lik + 2 * k + (2 * k * (k + 1)) / (n - k - 1) : null,
    dfResidual: dfE,
    dfPure,
    lofP,
    transform: tr,
    runs,
    C,
    beta: Float64Array.from(idx, (c) => ls.beta[c]),
    blocks: nb,
    curvature: curve ? { est: ls.beta[nb], p: curve.p } : null,
  };
}

// ---------- From a project ----------

export interface Prepared {
  factors: Factor[];
  runs: Run[];
  x: number[][];
  y: number[];
  block: number[];
}
export function prepare(p: Project, r: Response): Prepared {
  if (!p.runs.length) throw new UserError('Create a design or import runs first.', '请先生成设计或导入试验数据。');
  const runs = [...p.runs].sort((a, b) => a.order - b.order).filter((x) => !x.excluded && x.type !== 'confirm' && r.values[x.id] !== null && r.values[x.id] !== undefined);
  if (runs.length < 2) throw new UserError(`Enter the results of ${r.name} first.`, `请先填写 ${r.name} 的结果。`);
  if (runs.every((q) => r.values[q.id] === r.values[runs[0].id])) throw new UserError(`All results of ${r.name} are the same (${r.values[runs[0].id]}), so there is nothing to explain.`, `${r.name} 的所有结果都相同（${r.values[runs[0].id]}），没有可以分析的差异。`);
  return { factors: p.factors, runs, x: runs.map((q) => codeRun(p.factors, q)), y: runs.map((q) => r.values[q.id]!), block: runs.map((q) => q.block) };
}

/** Distinct settings of each factor in the runs decide what a model can contain. */
export function defaultModel(p: Project): 'linear' | '2fi' | 'quadratic' {
  const k = p.design?.kind;
  // Axial runs added to a screening design make curvature estimable
  if (k !== 'array' && p.runs.some((r) => r.type === 'axial')) return 'quadratic';
  if (k === 'pb' || k === 'array') return 'linear';
  if (k === 'fractional' || k === 'full') {
    const three = p.factors.every((f) => f.type === 'categorical' || f.levels.length > 2);
    return k === 'full' && three && p.factors.some((f) => f.type === 'numeric') ? 'quadratic' : '2fi';
  }
  if (k === 'optimal') return p.design!.model ?? 'quadratic';
  return 'quadratic';
}

export function termsOf(p: Project, r: Response): Term[] {
  if (r.terms) return sortTerms(r.terms.map((t) => parseTerm(t, p.factors)));
  return modelTerms(p.factors, defaultModel(p));
}

export function fitResponse(p: Project, r: Response): Fit {
  const d = prepare(p, r);
  return fitTerms({ factors: d.factors, x: d.x, y: d.y, block: d.block, runs: d.runs, terms: termsOf(p, r), transform: r.transform });
}

// ---------- Prediction ----------

export interface Prediction {
  mean: number;
  /** Standard error of the mean, on the scale of the transformed response */
  se: number | null;
  /** 95% intervals for the mean and for one new run, in original units */
  ci: [number, number] | null;
  pi: [number, number] | null;
}
/** `mean`: the interval for the average of that many new runs instead of a single one */
export function predict(f: Fit, factors: Factor[], x: number[], level = 0.95, mean = 1): Prediction {
  const row = [1, ...f.terms.flatMap((t) => termValues(t, factors, x))];
  let m = 0;
  row.forEach((v, i) => (m += v * f.beta[i]));
  const back = backward[f.transform];
  if (f.sd === null || f.dfResidual <= 0) return { mean: back(m), se: null, ci: null, pi: null };
  const Cx = matVec(f.C, row);
  let h = 0;
  row.forEach((v, i) => (h += v * Cx[i]));
  const se = f.sd * Math.sqrt(Math.max(0, h));
  const sp = f.sd * Math.sqrt(1 / mean + Math.max(0, h));
  const t = qt(1 - (1 - level) / 2, f.dfResidual);
  const iv = (s: number): [number, number] => {
    const a = back(m - t * s);
    const b = back(m + t * s);
    return a < b ? [a, b] : [b, a];
  };
  return { mean: back(m), se, ci: iv(se), pi: iv(sp) };
}
/** Just the predicted value, for plots and optimisation. */
export function predictMean(f: Fit, factors: Factor[], x: number[]): number {
  let m = f.beta[0];
  let i = 1;
  for (const t of f.terms) for (const v of termValues(t, factors, x)) m += v * f.beta[i++];
  return backward[f.transform](m);
}

// ---------- Choosing a model ----------

export interface ModelStep {
  model: 'mean' | 'linear' | '2fi' | 'quadratic' | 'cubic';
  /** Extra terms compared with the row above */
  df: number;
  seqF: number | null;
  seqP: number | null;
  lofP: number | null;
  sd: number | null;
  r2: number;
  r2adj: number | null;
  r2pred: number | null;
  aicc: number | null;
  aliased: boolean;
  suggested?: boolean;
}
/** Which order of polynomial the data support: each row adds terms to the one above. */
export function modelSummary(p: Project, r: Response): ModelStep[] {
  const d = prepare(p, r);
  const steps: ModelStep[] = [];
  let prev: Fit | null = null;
  for (const model of ['mean', 'linear', '2fi', 'quadratic', 'cubic'] as const) {
    const terms = modelTerms(p.factors, model);
    if (model === 'quadratic' && !p.factors.some((f) => f.type === 'numeric')) continue;
    if (model === '2fi' && p.factors.length < 2) continue;
    let f: Fit;
    try {
      f = fitTerms({ ...d, terms, transform: r.transform, runs: d.runs });
    } catch {
      break;
    }
    const aliased = f.dropped.length > 0;
    const extra = prev ? prev.dfResidual - f.dfResidual : 0;
    let seqF: number | null = null;
    let seqP: number | null = null;
    if (prev && extra > 0 && f.sd) {
      const rss = (q: Fit) => q.anova.find((a) => a.key === 'residual')!.ss;
      seqF = Math.max(0, rss(prev) - rss(f)) / extra / f.sd ** 2;
      seqP = pfUpper(seqF, extra, f.dfResidual);
    }
    if (prev && extra === 0) continue;
    steps.push({ model, df: extra, seqF, seqP, lofP: f.lofP, sd: f.sd, r2: f.r2, r2adj: f.r2adj, r2pred: f.r2pred, aicc: f.aicc, aliased });
    prev = f;
  }
  // The highest order whose terms matter and that the design can estimate
  let best = steps[0];
  for (const s of steps) if (!s.aliased && s.seqP !== null && s.seqP < 0.05) best = s;
  if (best) best.suggested = true;
  return steps;
}

export interface Selection {
  terms: Term[];
  steps: { removed: string; value: number }[];
}
/** Backward elimination that keeps the hierarchy: by p value, or while AICc improves. */
export function backwardSelect(p: Project, r: Response, how: 'p' | 'aicc', alpha = 0.1): Selection {
  const d = prepare(p, r);
  const fitted = (t: Term[]) => fitTerms({ ...d, terms: t, transform: r.transform, runs: d.runs });
  let f = fitted(termsOf(p, r));
  let terms = f.terms;
  const steps: Selection['steps'] = [];
  for (;;) {
    // A term can go when no other term contains it
    const free = terms.filter((t) => !terms.some((u) => u !== t && t.every((e, i) => e <= u[i])));
    if (!free.length) break;
    if (how === 'p') {
      if (f.sd === null) throw new UserError('There are no degrees of freedom left to test terms. Remove some terms by hand, or use the half-normal plot of effects.', '没有剩余自由度来检验各项。请手动删去一些项，或使用效应的半正态图。');
      const rows = free.map((t) => ({ t, p: f.anova.find((a) => a.key === termId(t))!.p ?? 1 })).sort((a, b) => b.p - a.p);
      if (rows[0].p <= alpha) break;
      terms = terms.filter((t) => t !== rows[0].t);
      steps.push({ removed: termName(rows[0].t), value: rows[0].p });
      f = fitted(terms);
    } else {
      const now = f.aicc ?? Infinity;
      let best: { t: Term; f: Fit } | null = null;
      for (const t of free) {
        const g = fitted(terms.filter((u) => u !== t));
        if ((g.aicc ?? Infinity) < (best?.f.aicc ?? now)) best = { t, f: g };
      }
      // Without an AICc (too few degrees of freedom) drop the smallest effect first
      if (!best && f.aicc === null) {
        const s = free.map((t) => ({ t, ss: f.anova.find((a) => a.key === termId(t))!.ss })).sort((a, b) => a.ss - b.ss)[0];
        best = { t: s.t, f: fitted(terms.filter((u) => u !== s.t)) };
      }
      if (!best) break;
      terms = terms.filter((u) => u !== best!.t);
      f = best.f;
      steps.push({ removed: termName(best.t), value: f.aicc ?? NaN });
    }
    if (!terms.length) break;
  }
  return { terms: withHierarchy(terms), steps };
}

// ---------- Box–Cox ----------

export function boxCox(p: Project, r: Response): { lambda: number; lo: number; hi: number; curve: { l: number; v: number }[]; advice: Transform } | null {
  const d = prepare(p, r);
  if (d.y.some((v) => v <= 0)) return null;
  const n = d.y.length;
  const gm = Math.exp(d.y.reduce((s, v) => s + Math.log(v), 0) / n);
  const terms = termsOf(p, r);
  let dfE = 0;
  const f = (l: number) => {
    const z = d.y.map((v) => (Math.abs(l) < 1e-9 ? gm * Math.log(v) : (v ** l - 1) / (l * gm ** (l - 1))));
    const g = fitTerms({ ...d, y: z, terms, runs: d.runs });
    dfE = g.dfResidual;
    return Math.log(Math.max(1e-300, g.anova.find((a) => a.key === 'residual')!.ss));
  };
  const curve: { l: number; v: number }[] = [];
  for (let l = -3; l <= 3.0001; l += 0.1) curve.push({ l: Math.round(l * 100) / 100, v: f(l) });
  if (dfE < 1) return null;
  const best = curve.reduce((a, b) => (b.v < a.v ? b : a));
  const lim = best.v + Math.log(1 + qt(0.975, dfE) ** 2 / dfE);
  const inside = curve.filter((c) => c.v <= lim);
  const lo = inside[0].l;
  const hi = inside[inside.length - 1].l;
  const cand: [Transform, number][] = [['none', 1], ['sqrt', 0.5], ['ln', 0], ['inverse', -1], ['square', 2]];
  // When 1 is outside the interval some transformation helps: the usual one closest to the best power
  const advice: Transform = lo <= 1 && hi >= 1 ? 'none' : cand.slice(1).sort((a, b) => Math.abs(a[1] - best.l) - Math.abs(b[1] - best.l))[0][0];
  return { lambda: best.l, lo, hi, curve, advice };
}

// ---------- Effects of two-level designs ----------

export interface EffectRow {
  term: string;
  label: string;
  effect: number;
  /** Share of the total sum of squares */
  share: number;
  /** Expected half-normal quantile */
  q: number;
  significant: boolean;
}
/** Effects with Lenth's margin of error: usable without repeated runs. */
export function lenth(f: Fit, factors: Factor[]): { rows: EffectRow[]; pse: number; me: number } | null {
  const single = f.terms.filter((t) => termDf(t, factors) === 1);
  if (single.length < 3) return null;
  const total = f.anova.find((a) => a.key === 'total')!.ss || 1;
  const rows = single.map((t) => {
    const c = f.coefs.find((x) => x.term === termId(t))!;
    return { term: termId(t), label: termName(t), effect: 2 * c.est, share: f.anova.find((a) => a.key === termId(t))!.ss / total };
  });
  const med = (l: number[]) => {
    const s = [...l].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const abs = rows.map((r) => Math.abs(r.effect));
  const s0 = 1.5 * med(abs);
  const pse = 1.5 * med(abs.filter((v) => v < 2.5 * s0));
  const me = qt(0.975, rows.length / 3) * pse;
  const sorted = [...rows].sort((a, b) => Math.abs(a.effect) - Math.abs(b.effect));
  const m = rows.length;
  return { pse, me, rows: sorted.map((r, i) => ({ ...r, q: qnorm(0.5 + (0.5 * (i + 0.5)) / m), significant: Math.abs(r.effect) > me })).reverse() };
}

/** Factors in a term that stands out for any response (p < α, or beyond Lenth's margin without error). */
export function activeFactors(p: Project, alpha = p.alphaLevel): string[] {
  const on = new Set<number>();
  for (const r of p.responses) {
    try {
      const f = fitResponse(p, r);
      const keys = f.sd !== null ? f.anova.filter((a) => a.p !== null && a.p < alpha).map((a) => a.key) : (lenth(f, p.factors)?.rows.filter((x) => x.significant).map((x) => x.term) ?? []);
      for (const t of f.terms) if (keys.includes(termId(t))) t.forEach((e, i) => e && on.add(i));
    } catch {
      /* no results yet */
    }
  }
  return p.factors.filter((_, i) => on.has(i)).map((f) => f.id);
}

/** Main effects and two-factor interactions that the runs made cannot tell apart, whatever the design: "AB" → ["CE", "FG"]. */
export function confounding(p: Pick<Project, 'factors' | 'runs'>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const F = p.factors;
  const k = F.length;
  const runs = p.runs.filter((r) => !r.excluded && r.type !== 'confirm' && r.type !== 'center');
  if (k < 2 || k > 12 || runs.length < 4) return out;
  const x = runs.map((r) => codeRun(F, r));
  // Only for two-level parts: with more levels nothing is an exact copy
  const two = F.map((f, i) => termDf(F.map((_, j) => (j === i ? 1 : 0)), F) === 1 && new Set(x.map((q) => q[i].toFixed(4))).size === 2);
  const cols: { t: Term; v: number[] }[] = [];
  const add = (t: Term) => {
    const v = x.map((q) => termValues(t, F, q)[0]);
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    const c = v.map((a) => a - m);
    const s = Math.sqrt(c.reduce((a, b) => a + b * b, 0));
    if (s > 1e-9) cols.push({ t, v: c.map((a) => a / s) });
  };
  for (let i = 0; i < k; i++) if (two[i]) add(F.map((_, j) => (j === i ? 1 : 0)));
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) if (two[i] && two[j]) add(F.map((_, l) => (l === i || l === j ? 1 : 0)));
  for (let a = 0; a < cols.length; a++)
    for (let b = 0; b < cols.length; b++) {
      if (a === b) continue;
      if (Math.abs(cols[a].v.reduce((s, v, i) => s + v * cols[b].v[i], 0)) > 0.9999) out.set(termId(cols[a].t), [...(out.get(termId(cols[a].t)) ?? []), termId(cols[b].t)]);
    }
  return out;
}

// ---------- Equation in real units ----------

/** Polynomial in actual units per combination of categories: exponents → coefficient. */
export function actualEquation(f: Fit, factors: Factor[]): { when: string; terms: { term: Term; coef: number }[] }[] {
  const cats = factors.map((x, i) => (x.type === 'categorical' && f.terms.some((t) => t[i]) ? i : -1)).filter((i) => i >= 0);
  let combos: number[][] = [[]];
  for (const c of cats) combos = combos.flatMap((q) => factors[c].levels.map((_, l) => [...q, l]));
  if (combos.length > 24) return [];
  return combos.map((lv) => {
    const poly = new Map<string, { term: Term; coef: number }>();
    const add = (t: Term, v: number) => {
      const k = t.join();
      const e = poly.get(k);
      if (e) e.coef += v;
      else poly.set(k, { term: t, coef: v });
    };
    add(factors.map(() => 0), f.beta[0]);
    let at = 1;
    for (const t of f.terms) {
      const x = factors.map((fa, i) => (fa.type === 'categorical' ? (cats.includes(i) ? lv[cats.indexOf(i)] : 0) : 1));
      const vals = termValues(t, factors, x);
      let c = 0;
      vals.forEach((v) => (c += v * f.beta[at++]));
      // Expand ((x − m) / h)^e for every numeric factor in the term
      let parts: { term: Term; coef: number }[] = [{ term: factors.map(() => 0), coef: c }];
      t.forEach((e, i) => {
        if (!e || factors[i].type === 'categorical') return;
        const m = (factors[i].low + factors[i].high) / 2;
        const h = (factors[i].high - factors[i].low) / 2;
        const bin = [1, e, e === 2 ? 1 : 3, 1];
        const next: typeof parts = [];
        for (const q of parts)
          for (let j = 0; j <= e; j++) {
            const nt = [...q.term];
            nt[i] += j;
            next.push({ term: nt, coef: (q.coef * bin[j] * (-m) ** (e - j)) / h ** e });
          }
        parts = next;
      });
      parts.forEach((q) => add(q.term, q.coef));
    }
    const list = [...poly.values()].filter((q) => order(q.term) === 0 || q.coef !== 0);
    const sorted = [list.find((q) => order(q.term) === 0)!, ...sortTerms(list.filter((q) => order(q.term)).map((q) => q.term)).map((t) => poly.get(t.join())!)];
    return { when: cats.map((c, i) => `${factors[c].name} = ${factors[c].levels[lv[i]]}`).join(', '), terms: sorted };
  });
}

export { decode };
