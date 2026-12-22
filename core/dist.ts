// Probability distributions used in power analysis, written from the standard algorithms:
// regularized incomplete beta and gamma (continued fractions), the normal quantile
// (Wichura AS 241), and noncentral t, F and chi-square as Poisson-weighted sums.
// Every function is checked against SciPy in the test suite.

const EPS = 1e-15;
const TINY = 1e-300;

/** log Γ(x) for x > 0 (Lanczos, g = 7, n = 9). */
export function lgamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  x -= 1;
  let a = c[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

function betacf(a: number, b: number, x: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 10000; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** Regularized incomplete beta I_x(a, b). */
export function ibeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lbt = lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log1p(-x);
  if (x < (a + 1) / (a + b + 2)) return (Math.exp(lbt) * betacf(a, b, x)) / a;
  return 1 - (Math.exp(lbt) * betacf(b, a, 1 - x)) / b;
}

/** 1 − I_x(a, b), accurate in the upper tail. */
export function ibetac(x: number, a: number, b: number): number {
  return ibeta(1 - x, b, a);
}

/** Regularized lower incomplete gamma P(a, x). */
export function gammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  if (x < a + 1) {
    let sum = 1 / a;
    let del = sum;
    let ap = a;
    for (let n = 0; n < 100000; n++) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * EPS) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - lgamma(a));
  }
  return 1 - gammaQcf(a, x);
}

/** Regularized upper incomplete gamma Q(a, x) = 1 − P(a, x). */
export function gammaQ(a: number, x: number): number {
  if (x <= 0) return 1;
  if (x < a + 1) return 1 - gammaP(a, x);
  return gammaQcf(a, x);
}

function gammaQcf(a: number, x: number): number {
  let b = x + 1 - a;
  let c = 1 / TINY;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 100000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < TINY) d = TINY;
    c = b + an / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
}

// ---------- Normal ----------

/** Standard normal CDF Φ(z), accurate far into both tails. */
export function pnorm(z: number): number {
  if (z < 0) return 0.5 * gammaQ(0.5, (z * z) / 2);
  return 1 - 0.5 * gammaQ(0.5, (z * z) / 2);
}

/** Standard normal quantile (Wichura, AS 241, PPND16; about 16 digits). */
export function qnorm(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const q = p - 0.5;
  if (Math.abs(q) <= 0.425) {
    const r = 0.180625 - q * q;
    return (
      (q *
        (((((((2509.0809287301226727 * r + 33430.575583588128105) * r + 67265.770927008700853) * r + 45921.953931549871457) * r + 13731.693765509461125) * r + 1971.5909503065514427) * r + 133.14166789178437745) * r +
          3.387132872796366608)) /
      (((((((5226.495278852545925 * r + 28729.085735721942674) * r + 39307.89580009271061) * r + 21213.794301586595867) * r + 5394.1960214247511077) * r + 687.1870074920579083) * r + 42.313330701600911252) * r + 1)
    );
  }
  let r = q < 0 ? p : 1 - p;
  r = Math.sqrt(-Math.log(r));
  let val: number;
  if (r <= 5) {
    r -= 1.6;
    val =
      (((((((7.7454501427834140764e-4 * r + 0.0227238449892691845833) * r + 0.24178072517745061177) * r + 1.27045825245236838258) * r + 3.64784832476320460504) * r + 5.7694972214606914055) * r + 4.6303378461565452959) * r +
        1.42343711074968357734) /
      (((((((1.05075007164441684324e-9 * r + 5.475938084995344946e-4) * r + 0.0151986665636164571966) * r + 0.14810397642748007459) * r + 0.68976733498510000455) * r + 1.6763848301838038494) * r + 2.05319162663775882187) * r + 1);
  } else {
    r -= 5;
    val =
      (((((((2.01033439929228813265e-7 * r + 2.71155556874348757815e-5) * r + 0.0012426609473880784386) * r + 0.026532189526576123093) * r + 0.29656057182850489123) * r + 1.7848265399172913358) * r + 5.4637849111641143699) * r +
        6.6579046435011037772) /
      (((((((2.04426310338993978564e-15 * r + 1.4215117583164458887e-7) * r + 1.8463183175100546818e-5) * r + 7.868691311456132591e-4) * r + 0.0148753612908506148525) * r + 0.13692988092273580531) * r + 0.59983220655588793769) * r + 1);
  }
  return q < 0 ? -val : val;
}

export function dnorm(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

// ---------- Central t, F, chi-square ----------

export function pt(t: number, df: number): number {
  if (!Number.isFinite(t)) return t > 0 ? 1 : 0;
  const x = df / (df + t * t);
  const tail = 0.5 * ibeta(x, df / 2, 0.5);
  return t > 0 ? 1 - tail : tail;
}

export function pf(x: number, d1: number, d2: number): number {
  if (x <= 0) return 0;
  return ibeta((d1 * x) / (d1 * x + d2), d1 / 2, d2 / 2);
}

/** Upper tail of F, accurate for small values. */
export function pfUpper(x: number, d1: number, d2: number): number {
  if (x <= 0) return 1;
  return ibeta(d2 / (d2 + d1 * x), d2 / 2, d1 / 2);
}

export function pchisq(x: number, df: number): number {
  return gammaP(df / 2, x / 2);
}

export function pchisqUpper(x: number, df: number): number {
  return gammaQ(df / 2, x / 2);
}

/** Root of a monotone increasing function f on [lo, hi] (bisection with secant steps). */
export function solveIncreasing(f: (x: number) => number, target: number, lo: number, hi: number, tol = 1e-12): number {
  let a = lo;
  let b = hi;
  let fa = f(a) - target;
  let fb = f(b) - target;
  // Widen the bracket if needed
  for (let k = 0; k < 200 && fb < 0; k++) {
    a = b;
    fa = fb;
    b = b * 2 + 1;
    fb = f(b) - target;
  }
  for (let i = 0; i < 300; i++) {
    let m = fb !== fa ? b - (fb * (b - a)) / (fb - fa) : (a + b) / 2;
    if (!(m > a && m < b) || i % 3 === 2) m = (a + b) / 2;
    const fm = f(m) - target;
    if (fm === 0 || (b - a) / 2 < tol * Math.max(1, Math.abs(m))) return m;
    if (fm < 0) {
      a = m;
      fa = fm;
    } else {
      b = m;
      fb = fm;
    }
  }
  return (a + b) / 2;
}

export function qt(p: number, df: number): number {
  if (p === 0.5) return 0;
  if (p < 0.5) return -qt(1 - p, df);
  // Upper quantile: solve on the upper tail for accuracy
  const tail = 1 - p;
  return solveIncreasing((t) => -upperT(t, df), -tail, 0, Math.max(10, -qnorm(tail) * 3));
}

function upperT(t: number, df: number) {
  return 0.5 * ibeta(df / (df + t * t), df / 2, 0.5);
}

/** Upper quantile of F: the x with P(F > x) = alpha. */
export function qfUpper(alpha: number, d1: number, d2: number): number {
  return solveIncreasing((x) => -pfUpper(x, d1, d2), -alpha, 0, 10);
}

/** Upper quantile of chi-square: the x with P(X > x) = alpha. */
export function qchisqUpper(alpha: number, df: number): number {
  return solveIncreasing((x) => -pchisqUpper(x, df), -alpha, 0, df + 10 * Math.sqrt(2 * df) + 10);
}

// ---------- Noncentral distributions (Poisson mixtures) ----------

/** Terms of a Poisson(λ) mixture, summed outwards from the mode until negligible. */
function poissonMix(lambda: number, term: (j: number) => number): number {
  if (lambda <= 0) return term(0);
  const mode = Math.floor(lambda);
  const logw = (j: number) => -lambda + j * Math.log(lambda) - lgamma(j + 1);
  let sum = 0;
  for (let j = mode; j >= 0; j--) {
    const w = Math.exp(logw(j));
    sum += w * term(j);
    if (w < 1e-17 && j < mode - 5) break;
  }
  for (let j = mode + 1; j < mode + 100000; j++) {
    const w = Math.exp(logw(j));
    sum += w * term(j);
    if (w < 1e-17 && j > mode + 5) break;
  }
  return sum;
}

/** Upper tail of the noncentral chi-square, P(X > x; df, ncp). */
export function pnchisqUpper(x: number, df: number, ncp: number): number {
  if (ncp <= 0) return pchisqUpper(x, df);
  return poissonMix(ncp / 2, (j) => pchisqUpper(x, df + 2 * j));
}

/** Upper tail of the noncentral F, P(F > x; d1, d2, ncp). */
export function pnfUpper(x: number, d1: number, d2: number, ncp: number): number {
  if (ncp <= 0) return pfUpper(x, d1, d2);
  if (x <= 0) return 1;
  const y = (d1 * x) / (d1 * x + d2);
  return poissonMix(ncp / 2, (j) => ibetac(y, d1 / 2 + j, d2 / 2));
}

/**
 * Noncentral t CDF, P(T ≤ t; df, δ) (Lenth's AS 243 series).
 * F = Φ(−δ) + ½ Σ_j [p_j I_x(j+½, ν/2) + q_j I_x(j+1, ν/2)], x = t²/(t²+ν), for t ≥ 0.
 */
export function pnt(t: number, df: number, delta: number): number {
  if (!Number.isFinite(t)) return t > 0 ? 1 : 0;
  if (delta === 0) return pt(t, df);
  if (t < 0) return 1 - pntNonneg(-t, df, -delta);
  return pntNonneg(t, df, delta);
}

function pntNonneg(t: number, df: number, delta: number): number {
  const x = (t * t) / (t * t + df);
  const lambda = (delta * delta) / 2;
  let sum = 0;
  if (x > 0) {
    // p_j = e^{-λ} λ^j / j!,  q_j = e^{-λ} λ^j / Γ(j + 3/2) · δ/√2
    const jmax = Math.ceil(lambda + 12 * Math.sqrt(lambda + 1) + 60);
    for (let j = 0; j <= jmax; j++) {
      const lp = -lambda + j * Math.log(Math.max(lambda, TINY)) - lgamma(j + 1);
      const lq = -lambda + j * Math.log(Math.max(lambda, TINY)) - lgamma(j + 1.5);
      const p = j === 0 && lambda === 0 ? 1 : Math.exp(lp);
      const q = Math.exp(lq) * (delta / Math.SQRT2);
      sum += p * ibeta(x, j + 0.5, df / 2) + q * ibeta(x, j + 1, df / 2);
    }
  }
  const out = pnorm(-delta) + 0.5 * sum;
  return Math.min(1, Math.max(0, out));
}

// ---------- Binomial ----------

/** P(X ≤ k) for X ~ Binomial(n, p). */
export function pbinom(k: number, n: number, p: number): number {
  if (k < 0) return 0;
  if (k >= n) return 1;
  return ibetac(p, k + 1, n - k);
}

/** P(X ≥ k). */
export function pbinomUpper(k: number, n: number, p: number): number {
  if (k <= 0) return 1;
  if (k > n) return 0;
  return ibeta(p, k, n - k + 1);
}

// ---------- Sample correlation (bivariate normal) ----------

/** Gauss hypergeometric 2F1(a, b; c; z) by its series (|z| < 1). */
function hyp2f1(a: number, b: number, c: number, z: number): number {
  let term = 1;
  let sum = 1;
  for (let k = 0; k < 200000; k++) {
    term *= ((a + k) * (b + k)) / ((c + k) * (k + 1)) * z;
    sum += term;
    if (Math.abs(term) < 1e-16 * Math.abs(sum)) break;
  }
  return sum;
}

/** Density of the sample correlation r for n pairs from a bivariate normal with correlation ρ. */
export function dcorr(r: number, n: number, rho: number): number {
  if (r <= -1 || r >= 1) return 0;
  const logc = Math.log(n - 2) + lgamma(n - 1) - 0.5 * Math.log(2 * Math.PI) - lgamma(n - 0.5);
  const lv = logc + ((n - 1) / 2) * Math.log1p(-rho * rho) + ((n - 4) / 2) * Math.log1p(-r * r) - (n - 1.5) * Math.log1p(-rho * r);
  return Math.exp(lv) * hyp2f1(0.5, 0.5, n - 0.5, (1 + rho * r) / 2);
}

/** Adaptive Simpson integration. */
export function integrate(f: (x: number) => number, a: number, b: number, tol = 1e-11): number {
  const simpson = (a0: number, b0: number, fa: number, fm: number, fb: number) => ((b0 - a0) / 6) * (fa + 4 * fm + fb);
  const rec = (a0: number, b0: number, fa: number, fm: number, fb: number, whole: number, t: number, depth: number): number => {
    const m = (a0 + b0) / 2;
    const lm = (a0 + m) / 2;
    const rm = (m + b0) / 2;
    const flm = f(lm);
    const frm = f(rm);
    const left = simpson(a0, m, fa, flm, fm);
    const right = simpson(m, b0, fm, frm, fb);
    if (depth > 30 || Math.abs(left + right - whole) <= 15 * t) return left + right + (left + right - whole) / 15;
    return rec(a0, m, fa, flm, fm, left, t / 2, depth + 1) + rec(m, b0, fm, frm, fb, right, t / 2, depth + 1);
  };
  const fa = f(a);
  const fb = f(b);
  const fm = f((a + b) / 2);
  return rec(a, b, fa, fm, fb, simpson(a, b, fa, fm, fb), tol, 0);
}

/**
 * P(r > c) for the sample correlation. Integrated on Fisher's z scale (z = atanh r), where the
 * density is close to normal with SD 1/√(n−3), so even ρ near ±1 is integrated reliably.
 */
export function pcorrUpper(c: number, n: number, rho: number): number {
  if (c >= 1) return 0;
  if (c <= -1) return 1;
  const sd = 1 / Math.sqrt(Math.max(1, n - 3));
  const zeta = Math.atanh(Math.max(-0.999999999, Math.min(0.999999999, rho)));
  const zc = Math.atanh(c);
  const zmax = Math.max(zc, zeta) + 14 * sd;
  if (zc >= zmax) return 0;
  const g = (z: number) => {
    const r = Math.tanh(z);
    const s = 1 / Math.cosh(z);
    return dcorr(r, n, rho) * s * s;
  };
  // Pieces of about one SD, so each is smooth
  let s = 0;
  const lo = Math.max(zc, zeta - 14 * sd);
  if (zc < lo) s += 0; // below zeta − 14 SD the density is negligible
  const pieces = Math.max(1, Math.ceil((zmax - lo) / sd));
  for (let i = 0; i < pieces; i++) s += integrate(g, lo + ((zmax - lo) * i) / pieces, lo + ((zmax - lo) * (i + 1)) / pieces, 1e-13);
  // Mass between zc and the start of the integrated range (only when zc < zeta − 14 SD): essentially all of it
  if (zc < zeta - 14 * sd) return Math.min(1, s);
  return Math.min(1, Math.max(0, s));
}
