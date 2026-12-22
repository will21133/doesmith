// Model terms: products of powers of factors, written with letters (A, AB, A², …), and their columns in a regression.
import { UserError, type Factor, type Run } from './model.ts';
import { mat, type Mat } from './linalg.ts';

/** Exponent of each factor */
export type Term = number[];

export const LETTERS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ';

export const termName = (t: Term): string => t.map((e, i) => (e ? LETTERS[i] + (e > 1 ? (e === 2 ? '²' : e === 3 ? '³' : `^${e}`) : '') : '')).join('');
export const termId = (t: Term): string => t.map((e, i) => (e ? LETTERS[i] + (e > 1 ? `^${e}` : '') : '')).join('');
export const termLabel = (t: Term, f: Factor[]): string =>
  t
    .map((e, i) => (e ? f[i].name + (e > 1 ? (e === 2 ? '²' : '³') : '') : ''))
    .filter(Boolean)
    .join(' × ');
export const order = (t: Term) => t.reduce((a, b) => a + b, 0);

/** Read "A", "AB", "A^2", "A2B", "A²", "A*B" or factor names joined with * or ×. */
export function parseTerm(s: string, factors: Factor[]): Term {
  const out: Term = factors.map(() => 0);
  const src = s.trim();
  const bad = (): never => {
    throw new UserError(`Unknown term “${s}”. Use the letters of the factors (${factors.map((f, i) => `${LETTERS[i]} = ${f.name}`).join(', ')}), e.g. A, AB, A^2.`, `看不懂模型项“${s}”。请使用因素的字母（${factors.map((f, i) => `${LETTERS[i]} = ${f.name}`).join('，')}），例如 A、AB、A^2。`);
  };
  if (!src) return bad();
  const byName = src.split(/\s*[*×·:]\s*/).map((p) => {
    const m = p.match(/^(.*?)(?:\^([23])|([²³]))?$/)!;
    const exact = factors.findIndex((f) => f.name === m[1].trim());
    const i = exact >= 0 ? exact : factors.findIndex((f) => f.name.toLowerCase() === m[1].trim().toLowerCase());
    return i < 0 ? null : ([i, m[2] ? Number(m[2]) : m[3] === '²' ? 2 : m[3] === '³' ? 3 : 1] as const);
  });
  if (byName.every(Boolean)) {
    byName.forEach((x) => (out[x![0]] += x![1]));
  } else {
    const t = src.toUpperCase().replace(/[\s*×·:]/g, '').replace(/²/g, '^2').replace(/³/g, '^3');
    let at = 0;
    for (const m of t.matchAll(/([A-Z])(?:\^?([23]))?/g)) {
      if (m.index !== at) bad();
      at = m.index + m[0].length;
      const i = LETTERS.indexOf(m[1]);
      if (i < 0 || i >= factors.length) bad();
      out[i] += m[2] ? Number(m[2]) : 1;
    }
    if (at !== t.length) bad();
  }
  if (order(out) > 3 && out.some((e) => e > 1)) bad();
  factors.forEach((f, i) => {
    if (f.type === 'categorical' && out[i] > 1) throw new UserError(`${f.name} is a category, so it cannot be squared.`, `${f.name} 是分类因素，不能取平方。`);
  });
  return out;
}

/** Number of columns a term needs. */
export const termDf = (t: Term, f: Factor[]) => t.reduce((n, e, i) => (e && f[i].type === 'categorical' ? n * (f[i].levels.length - 1) : n), 1);

/** Columns of one term at a point (categories in sum coding). */
export function termValues(t: Term, f: Factor[], x: number[]): number[] {
  let out = [1];
  t.forEach((e, i) => {
    if (!e) return;
    if (f[i].type === 'numeric') out = out.map((v) => v * x[i] ** e);
    else {
      const L = f[i].levels.length;
      const c = Array.from({ length: L - 1 }, (_, j) => (x[i] === j ? 1 : x[i] === L - 1 ? -1 : 0));
      out = out.flatMap((v) => c.map((w) => v * w));
    }
  });
  return out;
}

/** Intercept and the columns of all terms. */
export function designMatrix(factors: Factor[], terms: Term[], pts: number[][]): Mat {
  const p = 1 + terms.reduce((s, t) => s + termDf(t, factors), 0);
  const X = mat(pts.length, p);
  pts.forEach((x, r) => {
    let c = 0;
    X.a[r * p + c++] = 1;
    for (const t of terms) for (const v of termValues(t, factors, x)) X.a[r * p + c++] = v;
  });
  return X;
}

/** Coded settings of a run; categories become level indexes. */
export function codeRun(factors: Factor[], r: Pick<Run, 'x'>): number[] {
  return factors.map((f) => {
    const v = r.x[f.id];
    if (f.type === 'categorical') {
      const i = f.levels.findIndex((l) => String(l) === String(v));
      if (i < 0) throw new UserError(`“${v}” is not a level of ${f.name}.`, `“${v}”不是 ${f.name} 的水平。`);
      return i;
    }
    if (v === '' || !Number.isFinite(Number(v))) throw new UserError(`“${v}” is not a number, but ${f.name} is a numeric factor.`, `${f.name} 是数值因素，“${v}”不是数字。`);
    return (Number(v) - (f.low + f.high) / 2) / ((f.high - f.low) / 2);
  });
}

/** Lower-order terms that must accompany these ones (a model with AB needs A and B). */
export function withHierarchy(terms: Term[]): Term[] {
  const have = new Map(terms.map((t) => [termId(t), t]));
  const queue = [...terms];
  while (queue.length) {
    const t = queue.pop()!;
    t.forEach((e, i) => {
      if (!e) return;
      const s = [...t];
      s[i]--;
      if (order(s) && !have.has(termId(s))) (have.set(termId(s), s), queue.push(s));
    });
  }
  return sortTerms([...have.values()]);
}

/** A, B, C, AB, AC, BC, A², B², … */
export function sortTerms(l: Term[]): Term[] {
  const key = (t: Term) => {
    const o = order(t);
    const pure = t.filter(Boolean).length === 1 ? 1 : 0;
    return [o, pure, ...t.map((e, i) => (e ? i : 99)).filter((i) => i < 99)];
  };
  return [...l].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? -1) !== (y[i] ?? -1)) return (x[i] ?? -1) - (y[i] ?? -1);
    return 0;
  });
}
