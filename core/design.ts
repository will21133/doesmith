// Experimental designs in coded units: factorial, fractional factorial, Plackett–Burman, central composite,
// Box–Behnken, orthogonal arrays and D-optimal.
import { UserError, type Factor } from './model.ts';
import { rng } from './random.ts';
import { chol, cholInverse, mat, type Mat } from './linalg.ts';
import { designMatrix, parseTerm, type Term } from './terms.ts';

export type PointType = 'factorial' | 'center' | 'axial' | 'edge' | 'array' | 'optimal' | 'user';
export interface Point {
  /** Coded value for numeric factors (−1 … 1, axial beyond), level index for factors with listed levels */
  x: number[];
  type: PointType;
  block: number;
}

export const LETTERS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ'; // I is reserved for the identity
export const letter = (i: number) => LETTERS[i];

const bits = (k: number) => Array.from({ length: 1 << k }, (_, r) => Array.from({ length: k }, (_2, j) => ((r >> j) & 1 ? 1 : -1)));

// ---------- Two-level fractions ----------

/** Generators with the highest resolution (minimum aberration): [factors, runs] → generated factors. */
const GENERATORS: Record<string, string[]> = {
  '3,4': ['AB'],
  '4,8': ['ABC'],
  '5,8': ['AB', 'AC'],
  '5,16': ['ABCD'],
  '6,8': ['AB', 'AC', 'BC'],
  '6,16': ['ABC', 'BCD'],
  '6,32': ['ABCDE'],
  '7,8': ['AB', 'AC', 'BC', 'ABC'],
  '7,16': ['ABC', 'BCD', 'ACD'],
  '7,32': ['ABCD', 'ABDE'],
  '7,64': ['ABCDEF'],
  '8,16': ['BCD', 'ACD', 'ABC', 'ABD'],
  '8,32': ['ABC', 'ABD', 'BCDE'],
  '8,64': ['ABCD', 'ABEF'],
  '9,16': ['ABC', 'BCD', 'ACD', 'ABD', 'ABCD'],
  '9,32': ['BCDE', 'ACDE', 'ABDE', 'ABCE'],
  '9,64': ['ABCD', 'ACEF', 'CDEF'],
  '10,16': ['ABC', 'BCD', 'ACD', 'ABD', 'ABCD', 'AB'],
  '10,32': ['ABCD', 'ABCE', 'ABDE', 'ACDE', 'BCDE'],
  '10,64': ['BCDF', 'ACDF', 'ABDE', 'ABCE'],
  '11,16': ['ABC', 'BCD', 'ACD', 'ABD', 'ABCD', 'AB', 'AC'],
  '11,32': ['ABC', 'BCD', 'CDE', 'ACD', 'ADE', 'BDE'],
};

export interface Fraction {
  k: number;
  runs: number;
  generators: string[];
  resolution: number;
  /** All words of the defining relation, shortest first */
  words: string[];
}
const maskOf = (w: string) => [...w].reduce((m, c) => m ^ (1 << LETTERS.indexOf(c)), 0);
const wordOf = (m: number) => [...LETTERS].filter((_, i) => m & (1 << i)).join('');
const bitCount = (m: number) => {
  let c = 0;
  for (; m; m &= m - 1) c++;
  return c;
};

export function fraction(k: number, runs: number, generators?: string[]): Fraction {
  if (runs === 1 << k) return { k, runs, generators: [], resolution: Infinity, words: [] };
  const g = generators ?? GENERATORS[`${k},${runs}`];
  if (!g) throw new UserError(`No two-level fraction with ${runs} runs for ${k} factors. Available: ${fractionSizes(k).join(', ')} runs.`, `${k} 个因素没有 ${runs} 次试验的二水平部分析因设计。可选：${fractionSizes(k).join('、')} 次。`);
  const base = k - g.length;
  const gens = g.map((w, i) => maskOf(w) ^ (1 << (base + i)));
  const words: number[] = [];
  for (let s = 1; s < 1 << gens.length; s++) {
    let m = 0;
    gens.forEach((x, i) => {
      if (s & (1 << i)) m ^= x;
    });
    words.push(m);
  }
  words.sort((a, b) => bitCount(a) - bitCount(b) || a - b);
  return { k, runs, generators: g.map((w, i) => `${letter(base + i)} = ${w}`), resolution: bitCount(words[0]), words: words.map(wordOf) };
}

/** The smallest fraction that keeps main effects clear of two-factor interactions, else the smallest. */
export function defaultFraction(k: number): number {
  const s = fractionSizes(k);
  return s.find((n) => fraction(k, n).resolution >= 4) ?? s[0];
}

export function fractionSizes(k: number): number[] {
  const out = Object.keys(GENERATORS).filter((x) => x.startsWith(`${k},`)).map((x) => Number(x.split(',')[1]));
  if (k <= 7) out.push(1 << k);
  return [...new Set(out)].sort((a, b) => a - b);
}

/** Effects that cannot be told apart, up to two-factor interactions: "A" → ["BD", "CE"]. */
export function aliases(f: Fraction): { effect: string; with: string[] }[] {
  const masks: number[] = [];
  for (let i = 0; i < f.k; i++) masks.push(1 << i);
  for (let i = 0; i < f.k; i++) for (let j = i + 1; j < f.k; j++) masks.push((1 << i) | (1 << j));
  const seen = new Set<number>();
  const out: { effect: string; with: string[] }[] = [];
  for (const m of masks) {
    if (seen.has(m)) continue;
    const al = f.words.map((w) => maskOf(w) ^ m).filter((x) => bitCount(x) <= 2 && x);
    al.forEach((x) => seen.add(x));
    seen.add(m);
    out.push({ effect: wordOf(m), with: al.sort((a, b) => bitCount(a) - bitCount(b) || a - b).map(wordOf) });
  }
  return out;
}

function fractionPoints(k: number, runs: number): number[][] {
  const f = fraction(k, runs);
  const base = k - f.generators.length;
  return (bits(base) as number[][]).map((r) => {
    const x = [...r];
    for (const g of f.generators) x.push([...g.split(' = ')[1]].reduce((p, c) => p * r[LETTERS.indexOf(c)], 1));
    return x;
  });
}

const PB: Record<number, string> = { 12: '++-+++---+-', 20: '++--++++-+-+----++-', 24: '+++++-+-++--++--+-+----' };
export function plackettBurman(k: number, runs = 12): number[][] {
  const s = PB[runs];
  if (!s) throw new UserError('Plackett–Burman designs have 12, 20 or 24 runs.', 'Plackett–Burman 设计有 12、20 或 24 次试验。');
  if (k > runs - 1) throw new UserError(`A ${runs}-run Plackett–Burman design has room for at most ${runs - 1} factors.`, `${runs} 次的 Plackett–Burman 设计最多安排 ${runs - 1} 个因素。`);
  const n = runs - 1;
  const rows = Array.from({ length: n }, (_, r) => Array.from({ length: k }, (_2, c) => (s[(c - r + n * 2) % n] === '+' ? 1 : -1)));
  rows.push(new Array(k).fill(-1));
  return rows;
}

// ---------- Response surface designs ----------

const BBD: Record<number, number[][]> = {
  3: [[0, 1], [0, 2], [1, 2]],
  4: [[0, 1], [2, 3], [0, 3], [1, 2], [0, 2], [1, 3]],
  5: [[0, 1], [2, 3], [1, 4], [0, 2], [3, 4], [1, 2], [0, 3], [2, 4], [0, 4], [1, 3]],
  6: [[0, 1, 3], [1, 2, 4], [2, 3, 5], [0, 3, 4], [1, 4, 5], [0, 2, 5]],
  7: [[3, 4, 5], [0, 5, 6], [1, 4, 6], [0, 1, 3], [2, 3, 6], [0, 2, 4], [1, 2, 5]],
};
export const BBD_CENTER: Record<number, number> = { 3: 5, 4: 5, 5: 6, 6: 6, 7: 6 };
export function boxBehnken(k: number): number[][] {
  const g = BBD[k];
  if (!g) throw new UserError('Box–Behnken designs need 3 to 7 numeric factors.', 'Box–Behnken 设计需要 3 到 7 个数值因素。');
  return g.flatMap((set) =>
    bits(set.length).map((b) => {
      const x = new Array(k).fill(0);
      set.forEach((f, i) => (x[f] = b[i]));
      return x;
    }),
  );
}

export const CCD_CUBE: Record<number, number> = { 2: 4, 3: 8, 4: 16, 5: 16, 6: 32, 7: 64, 8: 64 };
export function ccdAlpha(k: number, kind: 'rotatable' | 'face' | 'practical', cube = CCD_CUBE[k]): number {
  return kind === 'face' ? 1 : kind === 'practical' ? Math.sqrt(Math.sqrt(k)) : cube ** 0.25;
}
export function centralComposite(k: number, alpha: number): { cube: number[][]; axial: number[][] } {
  if (!CCD_CUBE[k]) throw new UserError('Central composite designs need 2 to 8 numeric factors.', '中心复合设计需要 2 到 8 个数值因素。');
  const axial: number[][] = [];
  for (let i = 0; i < k; i++)
    for (const s of [-alpha, alpha]) {
      const x = new Array(k).fill(0);
      x[i] = s;
      axial.push(x);
    }
  return { cube: fractionPoints(k, CCD_CUBE[k]), axial };
}

// ---------- Orthogonal arrays (level indexes from 0) ----------

export interface ArrayInfo {
  id: string;
  runs: number;
  /** Levels of each column */
  levels: number[];
}
const same = (l: number, c: number) => new Array(c).fill(l) as number[];
export const ARRAYS: ArrayInfo[] = [
  { id: 'L4', runs: 4, levels: same(2, 3) },
  { id: 'L8', runs: 8, levels: same(2, 7) },
  { id: 'L9', runs: 9, levels: same(3, 4) },
  { id: 'L12', runs: 12, levels: same(2, 11) },
  { id: 'L16', runs: 16, levels: same(2, 15) },
  { id: "L16'", runs: 16, levels: same(4, 5) },
  { id: 'L18', runs: 18, levels: [2, ...same(3, 7)] },
  { id: 'L25', runs: 25, levels: same(5, 6) },
  { id: 'L27', runs: 27, levels: same(3, 13) },
];
const L18 = '11111111 11222222 11333333 12112233 12223311 12331122 13121323 13232131 13313212 21133221 21211332 21322113 22123132 22231213 22312321 23132312 23213123 23321231';
const L27 = [[1, 0, 0], [0, 1, 0], [1, 1, 0], [1, 2, 0], [0, 0, 1], [1, 0, 1], [1, 0, 2], [0, 1, 1], [1, 1, 1], [1, 2, 2], [0, 1, 2], [1, 2, 1], [1, 1, 2]];
/** Multiplication in the field with four elements */
const mul4 = (a: number, b: number) => (a && b ? ((a - 1 + b - 1) % 3) + 1 : 0);

export function orthogonalArray(id: string): number[][] {
  if (id === 'L18') return L18.split(' ').map((r) => [...r].map((c) => Number(c) - 1));
  if (id === 'L12') return plackettBurman(11, 12).map((r) => r.map((v) => (v > 0 ? 0 : 1))).reverse();
  if (id === 'L4' || id === 'L8' || id === 'L16') {
    const m = { L4: 2, L8: 3, L16: 4 }[id];
    const n = 1 << m;
    // Column c uses the binary digits of c; its first digit is the slowest-changing factor
    return Array.from({ length: n }, (_, r) =>
      Array.from({ length: n - 1 }, (_2, c) => {
        let v = 0;
        for (let b = 0; b < m; b++) if ((c + 1) & (1 << b)) v ^= (r >> (m - 1 - b)) & 1;
        return v;
      }),
    );
  }
  if (id === 'L9') return Array.from({ length: 9 }, (_, r) => [Math.floor(r / 3), r % 3, (Math.floor(r / 3) + r) % 3, (Math.floor(r / 3) * 2 + r) % 3]);
  if (id === 'L27') return Array.from({ length: 27 }, (_, r) => L27.map(([a, b, c]) => (a * Math.floor(r / 9) + b * (Math.floor(r / 3) % 3) + c * (r % 3)) % 3));
  if (id === "L16'") return Array.from({ length: 16 }, (_, r) => {
    const a = r >> 2;
    const b = r & 3;
    return [a, b, a ^ b, a ^ mul4(2, b), a ^ mul4(3, b)];
  });
  if (id === 'L25') return Array.from({ length: 25 }, (_, r) => {
    const a = Math.floor(r / 5);
    const b = r % 5;
    return [a, b, ...[1, 2, 3, 4].map((m) => (m * a + b) % 5)];
  });
  throw new UserError(`Unknown array ${id}. Available: ${ARRAYS.map((x) => x.id).join(', ')}.`, `没有正交表 ${id}。可选：${ARRAYS.map((x) => x.id).join('、')}。`);
}

/** Arrays that fit the factors' numbers of levels, smallest first, with the column for each factor. */
export function arraysFor(levels: number[]): { info: ArrayInfo; columns: number[] }[] {
  const out: { info: ArrayInfo; columns: number[] }[] = [];
  for (const info of ARRAYS) {
    const free = info.levels.map((_, i) => i);
    const columns: number[] = [];
    let ok = true;
    for (const l of levels) {
      const at = free.findIndex((c) => info.levels[c] === l);
      if (at < 0) {
        ok = false;
        break;
      }
      columns.push(free[at]);
      free.splice(at, 1);
    }
    if (ok) out.push({ info, columns });
  }
  return out;
}

// ---------- D-optimal ----------

/** D-optimal exact design by exchanging runs with candidates (several random starts). */
export function dOptimal(factors: Factor[], terms: Term[], runs: number, seed: number, lackOfFit = 0, replicates = 0): { points: number[][]; dEfficiency: number } {
  const quad = terms.some((t) => t.some((e) => e > 1));
  let cand: number[][] = [[]];
  for (const f of factors) {
    const lv = f.type === 'categorical' ? f.levels.map((_, i) => i) : quad ? [-1, -0.5, 0, 0.5, 1] : [-1, 0, 1];
    if (cand.length * lv.length > 6000) throw new UserError('Too many factors for an optimal design. Use up to about 6.', '因素太多，无法计算最优设计，请不要超过约 6 个。');
    cand = cand.flatMap((c) => lv.map((v) => [...c, v]));
  }
  const X = designMatrix(factors, terms, cand);
  const p = X.c;
  const base = runs - lackOfFit - replicates;
  if (base < p) throw new UserError(`The model has ${p} coefficients, so at least ${p + lackOfFit + replicates} runs are needed.`, `模型有 ${p} 个系数，至少需要 ${p + lackOfFit + replicates} 次试验。`);
  const rand = rng(seed);
  const row = (i: number) => X.a.subarray(i * p, (i + 1) * p);
  let best: { idx: number[]; ld: number } | null = null;
  for (let start = 0; start < 8; start++) {
    const idx = Array.from({ length: base }, () => Math.floor(rand() * cand.length));
    let M = info(X, idx, 1e-6);
    for (let pass = 0; pass < 60; pass++) {
      let changed = false;
      for (let r = 0; r < idx.length; r++) {
        const l = chol(M);
        if (!l) break;
        const D = cholInverse(l);
        const xi = row(idx[r]);
        const Dxi = vec(D, xi);
        const di = dot(xi, Dxi);
        let gain = 1e-9;
        let to = -1;
        for (let c = 0; c < cand.length; c++) {
          const xj = row(c);
          const dj = quadForm(D, xj);
          const dij = dot(xj, Dxi);
          const delta = dj - (di * dj - dij * dij) - di;
          if (delta > gain) (gain = delta), (to = c);
        }
        if (to >= 0) {
          idx[r] = to;
          M = info(X, idx, 1e-6);
          changed = true;
        }
      }
      if (!changed) break;
    }
    const l = chol(info(X, idx, 0));
    if (!l) continue;
    let ld = 0;
    for (let i = 0; i < p; i++) ld += 2 * Math.log(l.a[i * p + i]);
    if (!best || ld > best.ld + 1e-9) best = { idx, ld };
  }
  if (!best) throw new UserError('No design was found for this model.', '没有找到适合这个模型的设计。');
  const points = best.idx.map((i) => cand[i]);
  // Extra distinct points to check the model, then repeats to estimate error
  const used = new Set(best.idx);
  for (let e = 0; e < lackOfFit; e++) {
    let far = -1;
    let dist = -1;
    cand.forEach((c, i) => {
      if (used.has(i)) return;
      const d = Math.min(...points.map((q) => q.reduce((s, v, j) => s + (v - c[j]) ** 2, 0)));
      if (d > dist) (dist = d), (far = i);
    });
    if (far < 0) break;
    used.add(far);
    points.push(cand[far]);
  }
  const lev = best.idx.map((i, r) => r).sort(() => rand() - 0.5);
  for (let e = 0; e < replicates; e++) points.push(points[lev[e % lev.length]]);
  return { points, dEfficiency: Math.exp(best.ld / p) / base };
}
function info(X: Mat, idx: number[], ridge: number): Mat {
  const p = X.c;
  const M = mat(p, p);
  for (const i of idx) for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) M.a[a * p + b] += X.a[i * p + a] * X.a[i * p + b];
  for (let a = 0; a < p; a++) M.a[a * p + a] += ridge;
  return M;
}
const dot = (x: ArrayLike<number>, y: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * y[i];
  return s;
};
const vec = (D: Mat, x: ArrayLike<number>) => {
  const o = new Float64Array(D.r);
  for (let i = 0; i < D.r; i++) for (let j = 0; j < D.c; j++) o[i] += D.a[i * D.c + j] * x[j];
  return o;
};
const quadForm = (D: Mat, x: ArrayLike<number>) => {
  let s = 0;
  const p = D.c;
  for (let i = 0; i < p; i++) {
    let t = 0;
    for (let j = 0; j < p; j++) t += D.a[i * p + j] * x[j];
    s += x[i] * t;
  }
  return s;
};

// ---------- One entry point ----------

export interface DesignSpec {
  kind: 'full' | 'fractional' | 'pb' | 'ccd' | 'bbd' | 'array' | 'optimal' | 'custom';
  /** Two-level runs (fractional, pb), or runs of an optimal design */
  runs?: number;
  replicates?: number;
  centerPoints?: number;
  alpha?: 'rotatable' | 'face' | 'practical';
  /** Orthogonal array, e.g. L9 */
  array?: string;
  /** Model the optimal design should estimate */
  model?: 'linear' | '2fi' | 'quadratic';
  blocks?: number;
  seed: number;
}

export function generate(factors: Factor[], d: DesignSpec): Point[] {
  const k = factors.length;
  if (!k) throw new UserError('Add factors first.', '请先添加因素。');
  const numeric = factors.map((f) => f.type === 'numeric');
  const allNumeric = numeric.every(Boolean);
  const need = (what: string, zh: string) => {
    if (!allNumeric) throw new UserError(`${what} needs numeric factors only. Use a full factorial or an optimal design when some factors are categories.`, `${zh}只能用于数值因素。含有分类因素时请用全因子设计或最优设计。`);
  };
  const two = (what: string, zh: string) => {
    if (factors.some((f) => f.type === 'categorical' && f.levels.length !== 2)) throw new UserError(`${what} needs factors with two levels.`, `${zh}要求每个因素都是两个水平。`);
  };
  /** ±1 for a two-level category becomes its level index */
  const twoLevel = (r: number[]) => r.map((v, i) => (numeric[i] ? v : v > 0 ? 1 : 0));
  /** Middle of the numeric factors, n times for every combination of categories */
  const centers = (n: number, block = 0): Point[] => {
    if (!n) return [];
    if (!numeric.some(Boolean)) throw new UserError('Centre points need at least one numeric factor. Use replicates to measure error.', '中心点至少需要一个数值因素。请用重复试验来估计误差。');
    let combos: number[][] = [[]];
    factors.forEach((f, i) => (combos = combos.flatMap((c) => (numeric[i] ? [[...c, 0]] : f.levels.map((_, j) => [...c, j])))));
    if (combos.length > 16) throw new UserError(`Centre points are needed for each of the ${combos.length} combinations of categories; that is too many. Use replicates instead.`, `每种分类组合都需要中心点，共 ${combos.length} 种，太多了。请改用重复试验。`);
    return combos.flatMap((x) => Array.from({ length: n }, () => ({ x, type: 'center' as const, block })));
  };
  const rep = <T,>(l: T[], n: number) => Array.from({ length: Math.max(1, n) }, () => l).flat();
  switch (d.kind) {
    case 'full': {
      let rows: number[][] = [[]];
      for (let i = k - 1; i >= 0; i--) {
        const f = factors[i];
        const lv = f.type === 'categorical' ? f.levels.map((_, j) => j) : f.levels.length ? f.levels.map((v) => code(f, Number(v))) : [-1, 1];
        if (rows.length * lv.length > 1024) throw new UserError('A full factorial of these factors has more than 1024 runs. Use a fractional, Box–Behnken or optimal design.', '这些因素的全因子设计超过 1024 次试验，请改用部分析因、Box–Behnken 或最优设计。');
        rows = rows.flatMap((r) => lv.map((v) => [v, ...r]));
      }
      const pts: Point[] = rep(rows, d.replicates ?? 1).map((x) => ({ x, type: 'factorial', block: 0 }));
      const c = centers(d.centerPoints ?? 0);
      return withBlocks([...pts, ...c], d.blocks ?? 1, d.replicates ?? 1, rows.length);
    }
    case 'fractional':
    case 'pb': {
      two(d.kind === 'pb' ? 'A Plackett–Burman design' : 'A two-level fractional factorial', d.kind === 'pb' ? 'Plackett–Burman 设计' : '二水平部分析因设计');
      const rows = d.kind === 'pb' ? plackettBurman(k, d.runs ?? ([12, 20, 24].find((n) => n > k) ?? 24)) : fractionPoints(k, d.runs ?? defaultFraction(k));
      return withBlocks([...rep(rows.map(twoLevel), d.replicates ?? 1).map((x) => ({ x, type: 'factorial' as const, block: 0 })), ...centers(d.centerPoints ?? 0)], d.blocks ?? 1, d.replicates ?? 1, rows.length);
    }
    case 'ccd': {
      need('A central composite design', '中心复合设计');
      const a = ccdAlpha(k, d.alpha ?? 'rotatable');
      const { cube, axial } = centralComposite(k, a);
      const n0 = d.centerPoints ?? (k === 2 ? 5 : 6);
      // Two blocks: factorial part and axial part, centre points split between them
      const blocked = (d.blocks ?? 1) > 1;
      const c1 = blocked ? Math.ceil(n0 / 2) : n0;
      return [
        ...cube.map((x) => ({ x, type: 'factorial' as const, block: 0 })),
        ...(blocked ? centers(c1, 0) : []),
        ...axial.map((x) => ({ x, type: 'axial' as const, block: blocked ? 1 : 0 })),
        ...(blocked ? centers(n0 - c1, 1) : centers(n0)),
      ];
    }
    case 'bbd': {
      need('A Box–Behnken design', 'Box–Behnken 设计');
      return [...boxBehnken(k).map((x) => ({ x, type: 'edge' as const, block: 0 })), ...centers(d.centerPoints ?? BBD_CENTER[k])];
    }
    case 'array': {
      const lv = factors.map((f) => (f.levels.length ? f.levels.length : 2));
      const fits = arraysFor(lv);
      const pick = d.array ? fits.find((x) => x.info.id === d.array) : fits[0];
      if (!pick) {
        const l = [...new Set(lv)].join('/');
        throw new UserError(
          d.array ? `${d.array} does not fit ${k} factors with ${lv.join(', ')} levels.${fits.length ? ` These do: ${fits.map((x) => x.info.id).join(', ')}.` : ''}` : `No orthogonal array here fits ${k} factors with ${l} levels. Use the same number of levels for all factors (2, 3, 4 or 5), or a full factorial or optimal design.`,
          d.array ? `${d.array} 安排不下 ${k} 个因素（水平数 ${lv.join('、')}）。${fits.length ? `可用：${fits.map((x) => x.info.id).join('、')}。` : ''}` : `没有适合 ${k} 个 ${l} 水平因素的正交表。请让所有因素水平数相同（2、3、4 或 5），或改用全因子或最优设计。`,
        );
      }
      const rows = orthogonalArray(pick.info.id).map((r) => pick.columns.map((c, i) => (factors[i].type === 'numeric' ? (factors[i].levels.length ? code(factors[i], Number(factors[i].levels[r[c]])) : r[c] ? 1 : -1) : r[c])));
      return rep(rows, d.replicates ?? 1).map((x) => ({ x, type: 'array' as const, block: 0 }));
    }
    case 'optimal': {
      const terms = modelTerms(factors, d.model ?? 'quadratic');
      const p = designMatrix(factors, terms, [new Array(k).fill(0)]).c;
      const runs = d.runs ?? p + 10;
      const extra = Math.max(0, runs - p);
      const r = Math.min(5, Math.floor(extra / 2));
      return dOptimal(factors, terms, runs, d.seed, Math.min(5, extra - r), r).points.map((x) => ({ x, type: 'optimal' as const, block: 0 }));
    }
    case 'custom':
      return [];
  }
}

/** Replicates become blocks when there is one block per replicate; otherwise runs are split evenly after randomisation. */
function withBlocks(pts: Point[], blocks: number, replicates: number, size: number): Point[] {
  if (blocks <= 1) return pts;
  if (blocks === replicates) {
    let c = 0;
    return pts.map((p, i) => ({ ...p, block: p.type === 'center' ? c++ % blocks : Math.floor(i / size) }));
  }
  throw new UserError('Blocks are available when each block holds one full replicate: use as many blocks as replicates. For a central composite design use 2 blocks.', '目前每个区组要容纳一次完整重复：区组数请等于重复数。中心复合设计可用 2 个区组。');
}

export const mid = (f: Factor) => (f.low + f.high) / 2;
export const half = (f: Factor) => (f.high - f.low) / 2;
export const code = (f: Factor, v: number) => (v - mid(f)) / half(f);
export const decode = (f: Factor, c: number) => mid(f) + c * half(f);

/** Terms of a standard polynomial model; categories get main effects and interactions only. */
export function modelTerms(factors: Factor[], model: 'mean' | 'linear' | '2fi' | 'quadratic' | 'cubic'): Term[] {
  const k = factors.length;
  const out: Term[] = [];
  const t = (...idx: number[]): Term => {
    const e = new Array(k).fill(0);
    idx.forEach((i) => e[i]++);
    return e;
  };
  const num = (i: number) => factors[i].type === 'numeric';
  if (model === 'mean') return out;
  for (let i = 0; i < k; i++) out.push(t(i));
  if (model === 'linear') return out;
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) out.push(t(i, j));
  if (model === '2fi') return out;
  for (let i = 0; i < k; i++) if (num(i)) out.push(t(i, i));
  if (model === 'quadratic') return out;
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) for (let l = j + 1; l < k; l++) out.push(t(i, j, l));
  for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) if (i !== j && num(i)) out.push(t(i, i, j));
  for (let i = 0; i < k; i++) if (num(i)) out.push(t(i, i, i));
  return out;
}
export { parseTerm };

/** Average prediction variance and other properties, for judging a design before running it. */
export function evaluateDesign(factors: Factor[], pts: number[][], terms: Term[]): { p: number; dfResidual: number; dfPure: number; estimable: boolean; vif: { term: string; vif: number }[]; leverageMax: number } | null {
  const X = designMatrix(factors, terms, pts);
  const M = info(X, pts.map((_, i) => i), 0);
  const l = chol(M, 1e-9);
  const keys = new Set(pts.map((x) => x.map((v) => v.toFixed(6)).join()));
  const dfPure = pts.length - keys.size;
  if (!l) return { p: X.c, dfResidual: pts.length - X.c, dfPure, estimable: false, vif: [], leverageMax: 1 };
  const D = cholInverse(l);
  let mx = 0;
  for (let i = 0; i < pts.length; i++) mx = Math.max(mx, quadForm(D, X.a.subarray(i * X.c, (i + 1) * X.c)));
  return { p: X.c, dfResidual: pts.length - X.c, dfPure, estimable: true, vif: [], leverageMax: mx };
}
