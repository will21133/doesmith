// Dense matrix helpers for small symmetric problems (row-major Float64Array).

export interface Mat {
  r: number;
  c: number;
  a: Float64Array;
}

export const mat = (r: number, c: number): Mat => ({ r, c, a: new Float64Array(r * c) });
export const fromRows = (rows: number[][]): Mat => {
  const m = mat(rows.length, rows[0]?.length ?? 0);
  rows.forEach((row, i) => row.forEach((v, j) => (m.a[i * m.c + j] = v)));
  return m;
};
export const toRows = (m: Mat): number[][] => Array.from({ length: m.r }, (_, i) => Array.from(m.a.subarray(i * m.c, (i + 1) * m.c)));
export const eye = (n: number): Mat => {
  const m = mat(n, n);
  for (let i = 0; i < n; i++) m.a[i * n + i] = 1;
  return m;
};
export const clone = (m: Mat): Mat => ({ r: m.r, c: m.c, a: m.a.slice() });

export function mul(x: Mat, y: Mat): Mat {
  const m = mat(x.r, y.c);
  for (let i = 0; i < x.r; i++)
    for (let k = 0; k < x.c; k++) {
      const v = x.a[i * x.c + k];
      if (v === 0) continue;
      const yo = k * y.c;
      const mo = i * y.c;
      for (let j = 0; j < y.c; j++) m.a[mo + j] += v * y.a[yo + j];
    }
  return m;
}

export function transpose(x: Mat): Mat {
  const m = mat(x.c, x.r);
  for (let i = 0; i < x.r; i++) for (let j = 0; j < x.c; j++) m.a[j * x.r + i] = x.a[i * x.c + j];
  return m;
}

/** Rows and columns picked by index. */
export function pick(x: Mat, ri: number[], ci: number[] = ri): Mat {
  const m = mat(ri.length, ci.length);
  for (let i = 0; i < ri.length; i++) for (let j = 0; j < ci.length; j++) m.a[i * ci.length + j] = x.a[ri[i] * x.c + ci[j]];
  return m;
}

/** Cholesky factor L (lower) or null when the matrix is not positive definite. */
export function chol(x: Mat, tol = 0): Mat | null {
  const n = x.r;
  const l = mat(n, n);
  for (let j = 0; j < n; j++) {
    let d = x.a[j * n + j];
    for (let k = 0; k < j; k++) d -= l.a[j * n + k] ** 2;
    if (!(d > tol * Math.abs(x.a[j * n + j])) || !(d > 0)) return null;
    const s = Math.sqrt(d);
    l.a[j * n + j] = s;
    for (let i = j + 1; i < n; i++) {
      let v = x.a[i * n + j];
      for (let k = 0; k < j; k++) v -= l.a[i * n + k] * l.a[j * n + k];
      l.a[i * n + j] = v / s;
    }
  }
  return l;
}

export const cholLogdet = (l: Mat): number => {
  let s = 0;
  for (let i = 0; i < l.r; i++) s += Math.log(l.a[i * l.r + i]);
  return 2 * s;
};

/** Inverse of the matrix whose Cholesky factor is l. */
export function cholInverse(l: Mat): Mat {
  const n = l.r;
  const inv = mat(n, n);
  const y = new Float64Array(n);
  for (let c = 0; c < n; c++) {
    y.fill(0);
    for (let i = c; i < n; i++) {
      let v = i === c ? 1 : 0;
      for (let k = c; k < i; k++) v -= l.a[i * n + k] * y[k];
      y[i] = v / l.a[i * n + i];
    }
    for (let i = n - 1; i >= 0; i--) {
      let v = y[i];
      for (let k = i + 1; k < n; k++) v -= l.a[k * n + i] * inv.a[k * n + c];
      inv.a[i * n + c] = v / l.a[i * n + i];
    }
  }
  return inv;
}

/** Inverse and log-determinant of a symmetric positive definite matrix, or null. */
export function spdInverse(x: Mat): { inv: Mat; logdet: number } | null {
  const l = chol(x);
  return l ? { inv: cholInverse(l), logdet: cholLogdet(l) } : null;
}

/** General inverse by Gauss–Jordan with partial pivoting, or null when singular. */
export function inverse(x: Mat): Mat | null {
  const n = x.r;
  const a = x.a.slice();
  const b = eye(n);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(a[i * n + c]) > Math.abs(a[p * n + c])) p = i;
    const pv = a[p * n + c];
    if (!(Math.abs(pv) > 1e-12)) return null;
    if (p !== c)
      for (let j = 0; j < n; j++) {
        [a[c * n + j], a[p * n + j]] = [a[p * n + j], a[c * n + j]];
        [b.a[c * n + j], b.a[p * n + j]] = [b.a[p * n + j], b.a[c * n + j]];
      }
    for (let j = 0; j < n; j++) {
      a[c * n + j] /= pv;
      b.a[c * n + j] /= pv;
    }
    for (let i = 0; i < n; i++) {
      if (i === c) continue;
      const f = a[i * n + c];
      if (f === 0) continue;
      for (let j = 0; j < n; j++) {
        a[i * n + j] -= f * a[c * n + j];
        b.a[i * n + j] -= f * b.a[c * n + j];
      }
    }
  }
  return b;
}

/** Eigenvalues (descending) and eigenvectors (columns) of a symmetric matrix, by Jacobi rotations. */
export function eigenSym(x: Mat): { values: number[]; vectors: Mat } {
  const n = x.r;
  const a = x.a.slice();
  const v = eye(n);
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    let diag = 0;
    for (let i = 0; i < n; i++) {
      diag += a[i * n + i] ** 2;
      for (let j = i + 1; j < n; j++) off += a[i * n + j] ** 2;
    }
    if (off <= 1e-26 * (diag || 1)) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        if (apq === 0) continue;
        const th = (a[q * n + q] - a[p * n + p]) / (2 * apq);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p];
          const akq = a[k * n + q];
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k];
          const aqk = a[q * n + k];
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v.a[k * n + p];
          const vkq = v.a[k * n + q];
          v.a[k * n + p] = c * vkp - s * vkq;
          v.a[k * n + q] = s * vkp + c * vkq;
        }
      }
  }
  const idx = Array.from({ length: n }, (_, i) => i).sort((i, j) => a[j * n + j] - a[i * n + i]);
  const vec = mat(n, n);
  idx.forEach((k, c) => {
    for (let i = 0; i < n; i++) vec.a[i * n + c] = v.a[i * n + k];
  });
  return { values: idx.map((k) => a[k * n + k]), vectors: vec };
}

/** Solve A x = b for symmetric A with a small ridge when needed; b is a vector. */
export function matVec(m: Mat, v: ArrayLike<number>): Float64Array {
  const out = new Float64Array(m.r);
  for (let i = 0; i < m.r; i++) {
    let s = 0;
    for (let j = 0; j < m.c; j++) s += m.a[i * m.c + j] * v[j];
    out[i] = s;
  }
  return out;
}
