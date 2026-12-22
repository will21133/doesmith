// Before the runs are made: how likely is the design to find an effect of a given size?
// Tested as in the analysis of variance: F with noncentrality SS(effect) / σ².
import type { Design, Factor, Run } from './model.ts';
import { qfUpper, pnfUpper } from './dist.ts';
import { modelTerms } from './design.ts';
import { fitTerms, type Fit } from './regress.ts';
import { codeRun, order, termDf, termId, termName, termValues, type Term } from './terms.ts';
import { makeRuns } from './plan.ts';

export type Kind = 'main' | 'interaction' | 'square';
export interface PowerRow {
  term: string;
  label: string;
  kind: Kind;
  /** Chance of p < α when the effect is `ratio` standard deviations */
  power: number;
  /** Effect, in standard deviations, found with the wanted power */
  detect: number;
}
export interface Power {
  model: 'linear' | '2fi' | 'quadratic';
  dfError: number;
  rows: PowerRow[];
  /** Weakest term of each kind */
  worst: { kind: Kind; power: number; detect: number }[];
}

const kindOf = (t: Term): Kind => (order(t) === 1 ? 'main' : t.some((e) => e > 1) ? 'square' : 'interaction');

/** Coefficients of a term when its response changes by `size`: low to high, middle to edge for squares, between two categories. */
function patterns(t: Term, F: Factor[], size: number): number[][] {
  let out: number[][] = [[t.some((e) => e > 1) ? size : size / 2]];
  t.forEach((e, i) => {
    if (!e || F[i].type !== 'categorical') return;
    const L = F[i].levels.length;
    const pairs: number[][] = [];
    for (let a = 0; a < L; a++)
      for (let b = a + 1; b < L; b++) {
        const v = new Array(L).fill(0);
        v[a] = 1;
        v[b] = -1;
        pairs.push(v.slice(0, L - 1));
      }
    out = out.flatMap((c) => pairs.map((q) => c.flatMap((x) => q.map((w) => x * w))));
  });
  return out.slice(0, 200);
}

export function power(F: Factor[], runs: Pick<Run, 'x' | 'block' | 'type' | 'excluded'>[], usual: Power['model'], ratio: number, o: { alpha?: number; want?: number } = {}): Power | null {
  const alpha = o.alpha ?? 0.05;
  const want = o.want ?? 0.8;
  const used = runs.filter((r) => !r.excluded && r.type !== 'confirm');
  if (used.length < 3) return null;
  const x = used.map((r) => codeRun(F, r));
  const block = used.map((r) => r.block);
  const fitOf = (terms: Term[], y: number[]) => fitTerms({ factors: F, x, y, block, terms });
  const flat = x.map((_, i) => Math.sin(i * 12.9898) * 0.5);
  // Interactions only when something is left to test them with; otherwise they go into the error, as in practice
  let model = usual;
  let f: Fit | null = null;
  for (const m of [usual, ...(usual === '2fi' ? (['linear'] as const) : [])]) {
    f = fitOf(modelTerms(F, m), flat);
    model = m;
    if (f.dfResidual >= 3 && (m !== '2fi' || !f.dropped.length)) break;
  }
  if (!f || f.dfResidual < 1) return null;
  const { terms, dfResidual: dfE } = f;
  const rows = terms.map((t): PowerRow => {
    const df = termDf(t, F);
    const crit = qfUpper(alpha, df, dfE);
    // Sum of squares this effect alone would give, for the least favourable pair of categories
    const ss = Math.min(
      ...patterns(t, F, 1).map((b) => {
        const y = x.map((q) => termValues(t, F, q).reduce((s, v, i) => s + v * b[i], 0));
        return fitOf(terms, y).anova.find((a) => a.key === termId(t))!.ss;
      }),
    );
    const at = (r: number) => pnfUpper(crit, df, dfE, ss * r * r);
    let lo = 0;
    let hi = 1;
    while (at(hi) < want && hi < 1e4) hi *= 2;
    for (let i = 0; i < 50; i++) {
      const m = (lo + hi) / 2;
      if (at(m) < want) lo = m;
      else hi = m;
    }
    return { term: termId(t), label: termName(t), kind: kindOf(t), power: at(ratio), detect: hi };
  });
  const worst = (['main', 'interaction', 'square'] as const).flatMap((kind) => {
    const l = rows.filter((r) => r.kind === kind);
    return l.length ? [{ kind, power: Math.min(...l.map((r) => r.power)), detect: Math.max(...l.map((r) => r.detect)) }] : [];
  });
  return { model, dfError: dfE, rows, worst };
}

/** How often every run must be made so that main effects reach the wanted power; null when repeating is not how this design grows. */
export function repeatsNeeded(F: Factor[], d: Design, usual: Power['model'], ratio: number, want = 0.8): { replicates: number; runs: number } | null {
  if (!['full', 'fractional', 'pb', 'array'].includes(d.kind)) return null;
  for (let r = 1; r <= 8; r++) {
    const m = makeRuns(F, { ...d, replicates: r, blocks: undefined });
    if (m.runs.length > 200) return null;
    const p = power(m.factors, m.runs, usual, ratio, { want });
    if (p && p.worst.find((w) => w.kind === 'main')!.power >= want) return { replicates: r, runs: m.runs.length };
  }
  return null;
}
