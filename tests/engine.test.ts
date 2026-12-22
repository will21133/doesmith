// Regression, designs and analysis against R (lm, drop1, rsm; tests/fixtures/make_reference.R) and textbook examples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as D from '../core/design.ts';
import * as R from '../core/regress.ts';
import * as A from '../core/analysis.ts';
import * as P from '../core/plan.ts';
import { parseTerm, termId, termName, withHierarchy } from '../core/terms.ts';
import { designSchema, emptyProject, responseSchema, type Factor, type Project } from '../core/model.ts';

const ref = JSON.parse(readFileSync(new URL('./fixtures/reference.json', import.meta.url), 'utf8'));
const num = (name: string, low = -1, high = 1): Factor => ({ id: name, name, unit: '', type: 'numeric', low, high, levels: [] });
const cat = (name: string, levels: string[]): Factor => ({ id: name, name, unit: '', type: 'categorical', low: -1, high: 1, levels });
const near = (a: number | null | undefined, b: number, what: string, tol = 1e-7) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${what}: ${a} instead of ${b}`);

const NAMES: Record<string, string> = { Bl: 'block', 'I(A^2)': 'A^2', 'I(B^2)': 'B^2', 'I(C^2)': 'C^2' };
function compare(k: string, factors: Factor[], terms: string[], shift: (l: string, v: number) => number = (_l, v) => v) {
  const r = ref[k];
  const L = 'ABCD'.slice(0, factors.length).split('');
  const f = R.fitTerms({ factors, x: r.data.map((q: any) => L.map((l) => shift(l, q[l]))), y: r.data.map((q: any) => q.y), block: r.data.map((q: any) => q.block ?? 0), terms: terms.map((t) => parseTerm(t, factors)) });
  near(f.sd, r.sigma, `${k} sigma`);
  near(f.press, r.press, `${k} PRESS`);
  if (k !== 'ccd') {
    near(f.r2, r.r2, `${k} R²`);
    near(f.r2adj, r.r2adj, `${k} adjusted R²`);
  }
  r.drop.term.forEach((t: string, i: number) => {
    const key = NAMES[t] ?? t.replace(':', '');
    if (key === 'block') return;
    const a = f.anova.find((x) => x.key === key)!;
    assert.ok(a, `${k} ${t}`);
    near(a.ss, r.drop.ss[i], `${k} SS ${t}`);
    near(a.f, r.drop.F[i], `${k} F ${t}`);
    near(a.p, r.drop.p[i], `${k} p ${t}`, 1e-8);
  });
  f.runs.forEach((x, i) => {
    near(x.predicted, r.fitted[i], `${k} fitted ${i}`);
    near(x.leverage, r.hat[i], `${k} leverage ${i}`);
    near(x.student, r.student[i], `${k} studentised ${i}`, 1e-6);
    near(x.cook, r.cook[i], `${k} Cook ${i}`, 1e-6);
    if (x.rstudent !== null) near(x.rstudent, r.rstudent[i], `${k} externally studentised ${i}`, 1e-5);
  });
  return f;
}
const three = [num('A'), num('B'), num('C')];
const Q3 = ['A', 'B', 'C', 'AB', 'AC', 'BC', 'A^2', 'B^2', 'C^2'];

test('same as R: Box–Behnken with lack of fit, prediction, stationary point', () => {
  const f = compare('bbd', three, Q3);
  const r = ref.bbd;
  const lof = f.anova.find((a) => a.key === 'lof')!;
  [lof.df, lof.ss, lof.ms, lof.f, lof.p].forEach((v, i) => near(v, r.lof[i], `lack of fit ${i}`));
  const p = R.predict(f, three, [0.3, -0.2, 0.5]);
  [p.mean, ...p.ci!].forEach((v, i) => near(v, r.ci[i], `ci ${i}`));
  p.pi!.forEach((v, i) => near(v, r.pi[i + 1], `pi ${i}`));
  const c = A.canonical(f, three)!;
  c.coded.forEach((v, i) => near(v, r.xs[i], `stationary ${i}`));
  c.eigen.forEach((v, i) => near(v, r.eigen[i], `eigenvalue ${i}`));
  assert.equal(c.kind, 'maximum');
});
test('same as R: central composite in two blocks (Myers et al., ChemReact)', () => {
  const f = compare('ccd', [num('A'), num('B')], ['A', 'B', 'AB', 'A^2', 'B^2']);
  assert.equal(f.blocks, 2);
});
test('same as R: 2⁴ factorial (Montgomery, filtration rate), and Lenth’s method on all effects', () => {
  const F = [...three, num('D')];
  compare('filtration', F, ['A', 'C', 'D', 'AC', 'AD']);
  const d = ref.filtration.data;
  const all = ['A', 'B', 'C', 'D', 'AB', 'AC', 'AD', 'BC', 'BD', 'CD', 'ABC', 'ABD', 'ACD', 'BCD', 'ABCD'];
  const f = R.fitTerms({ factors: F, x: d.map((q: any) => [q.A, q.B, q.C, q.D]), y: d.map((q: any) => q.y), block: d.map(() => 0), terms: all.map((t) => parseTerm(t, F)) });
  assert.equal(f.dfResidual, 0);
  const l = R.lenth(f, F)!;
  for (const x of l.rows) near(x.effect, ref.filtration.effects[[...x.term].join(':')], `effect ${x.term}`);
  near(l.pse, 2.625, 'PSE');
  assert.deepEqual(l.rows.filter((x) => x.significant).map((x) => x.label), ['A', 'AC', 'AD', 'D', 'C']);
});
test('same as R: a category with a numeric factor; an orthogonal array with three-level categories', () => {
  compare('mixed', [num('A'), cat('B', ['p', 'q', 'r'])], ['A', 'B', 'AB', 'A^2']);
  const l3 = ['1', '2', '3'];
  compare('l9', [cat('A', l3), cat('B', l3), cat('C', l3)], ['A', 'B', 'C'], (_l, v) => v - 1);
});

const project = (factors: Factor[], runs: { x: (number | string)[]; y: number | null }[], goal = 'max'): Project => {
  const rs = runs.map((r, i) => ({ id: `r${i}`, std: i + 1, order: i + 1, block: 0, type: 'user' as const, x: Object.fromEntries(factors.map((f, j) => [f.id, r.x[j]])) }));
  return { ...emptyProject('T'), factors, runs: rs, design: { kind: 'custom', seed: 1 }, responses: [responseSchema.parse({ id: 'y', name: 'y', values: Object.fromEntries(rs.map((q, i) => [q.id, runs[i].y])), goal: { kind: goal } })] };
};
const bbdProject = () => project(three, ref.bbd.data.map((q: any) => ({ x: [q.A, q.B, q.C], y: q.y })));

test('range analysis: the L9 textbook example (K, R, order, best combination)', () => {
  const l3 = ['1', '2', '3'];
  const p = project([cat('A', l3), cat('B', l3), cat('C', l3)], ref.l9.data.map((q: any) => ({ x: [q.A, q.B, q.C].map(String), y: q.y })));
  const a = A.rangeAnalysis(p, p.responses[0]);
  assert.deepEqual(a.rows.map((r) => r.levels.map((l) => l.mean)), [[41, 48, 61], [47, 55, 48], [45, 57, 48]]);
  assert.deepEqual(a.rows.map((r) => r.range), [20, 8, 12]);
  assert.equal(a.order, 'A > C > B');
  assert.equal(a.best, 'A: 3, B: 2, C: 2');
  assert.ok(a.balanced);
});

test('designs: sizes, resolution, orthogonality, balance', () => {
  const res: Record<string, number> = { '3,4': 3, '4,8': 4, '5,16': 5, '5,8': 3, '6,32': 6, '6,16': 4, '7,16': 4, '7,32': 4, '7,64': 7, '8,16': 4, '8,64': 5, '9,32': 4, '11,32': 4, '11,16': 3 };
  for (const [k, v] of Object.entries(res)) {
    const [f, n] = k.split(',').map(Number);
    assert.equal(D.fraction(f, n).resolution, v, k);
    const pts = D.generate(Array.from({ length: f }, (_, i) => num(`x${i}`)), { kind: 'fractional', runs: n, seed: 1 });
    assert.equal(pts.length, n);
    for (let i = 0; i < f; i++) for (let j = 0; j < i; j++) assert.equal(pts.reduce((s, q) => s + q.x[i] * q.x[j], 0), 0);
  }
  assert.deepEqual(D.aliases(D.fraction(4, 8)).filter((a) => a.effect.length === 2).map((a) => `${a.effect}=${a.with}`), ['AB=CD', 'AC=BD', 'AD=BC']);
  for (const a of D.ARRAYS) {
    const o = D.orthogonalArray(a.id);
    assert.equal(o.length, a.runs);
    for (let i = 0; i < a.levels.length; i++)
      for (let j = 0; j < i; j++) {
        const c = new Map<string, number>();
        o.forEach((r) => c.set(`${r[i]},${r[j]}`, (c.get(`${r[i]},${r[j]}`) ?? 0) + 1));
        assert.equal(c.size, a.levels[i] * a.levels[j], `${a.id} ${i} ${j}`);
        assert.equal(new Set(c.values()).size, 1, `${a.id} ${i} ${j}`);
      }
  }
  for (const n of [12, 20, 24]) {
    const o = D.plackettBurman(n - 1, n);
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < i; j++) assert.equal(o.reduce((s, r) => s + r[i] * r[j], 0), 0);
  }
  assert.deepEqual([3, 4, 5, 6, 7].map((k) => D.boxBehnken(k).length), [12, 24, 40, 48, 56]);
  assert.deepEqual([2, 3, 4, 5, 6].map((k) => D.generate(Array.from({ length: k }, (_, i) => num(`x${i}`)), { kind: 'ccd', seed: 1 }).length), [13, 20, 30, 32, 50]);
  near(D.ccdAlpha(3, 'rotatable'), 1.681793, 'alpha', 1e-6);
});

test('D-optimal: estimates the model with categories, the right number of runs, close to the best known efficiency', () => {
  const F = [num('A'), num('B'), cat('C', ['x', 'y', 'z'])];
  const pts = D.generate(F, { kind: 'optimal', model: 'quadratic', runs: 20, seed: 3 });
  assert.equal(pts.length, 20);
  assert.ok(D.evaluateDesign(F, pts.map((p) => p.x), D.modelTerms(F, 'quadratic'))!.estimable);
  // For a linear model in two factors the optimum is the four corners
  const o = D.dOptimal([num('A'), num('B')], D.modelTerms([num('A'), num('B')], '2fi'), 4, 1);
  near(o.dEfficiency, 1, 'D-efficiency');
  assert.throws(() => D.dOptimal([num('A'), num('B')], D.modelTerms([num('A'), num('B')], 'quadratic'), 4, 1), /at least 6 runs/);
});

test('run sheets: real units, random order that repeats with the seed, blocks, errors in plain words', () => {
  const F = [num('T', 60, 80), num('t', 10, 30), num('p', 4, 8)];
  const d = (x: object) => designSchema.parse({ seed: 5, ...x });
  const a = P.makeRuns(F, d({ kind: 'bbd', centerPoints: 5 })).runs;
  const b = P.makeRuns(F, d({ kind: 'bbd', centerPoints: 5 })).runs;
  assert.equal(a.length, 17);
  assert.deepEqual(a.map((r) => r.x), b.map((r) => r.x));
  assert.notDeepEqual(a.map((r) => r.std), a.map((r) => r.order), 'shuffled');
  assert.deepEqual([...new Set(a.map((r) => r.x.T))].sort(), [60, 70, 80]);
  const c = P.makeRuns(F, d({ kind: 'ccd', blocks: 2 })).runs;
  assert.deepEqual([...new Set(c.map((r) => r.block))], [0, 1]);
  assert.ok(c.slice(0, 11).every((r) => r.block === 0), 'first block first');
  assert.throws(() => P.makeRuns([num('T'), cat('M', ['a', 'b', 'c'])], d({ kind: 'bbd' })), /numeric factors only/);
  assert.throws(() => P.makeRuns(F, d({ kind: 'array', array: 'L25' })), /These do: L4/);
  assert.throws(() => P.makeRuns([num('T', 5, 5)], d({ kind: 'full' })), /must be below/);
  const l = P.makeRuns([{ ...num('T'), levels: [60, 70, 80] }, { ...num('t'), levels: [10, 20, 30] }, cat('M', ['a', 'b', 'c'])], d({ kind: 'array' }));
  assert.equal(l.runs.length, 9);
  assert.equal(l.factors[0].low, 60);
  // Each level of a numeric factor has its own effect in an orthogonal array, as in textbooks: 2 df for 3 levels
  assert.equal(l.factors[0].type, 'categorical');
  assert.deepEqual(P.asNumbers(l.factors[0]).type, 'numeric');
  const q = { ...emptyProject('O'), factors: l.factors, runs: l.runs, design: d({ kind: 'array' }), responses: [responseSchema.parse({ id: 'y', name: 'y', values: Object.fromEntries(l.runs.map((r) => [r.id, Number(r.x.T) + Math.sin(r.std)])) })] };
  const f = R.fitResponse(q, q.responses[0]);
  assert.deepEqual(f.anova.filter((a) => 'ABC'.includes(a.key)).map((a) => a.df), [2, 2, 2]);
  assert.equal(f.dfResidual, 2);
});

test('model choice: suggested order, hierarchy, elimination, Box–Cox', () => {
  const p = bbdProject();
  const r = p.responses[0];
  const s = R.modelSummary(p, r);
  assert.equal(s.find((x) => x.suggested)!.model, 'quadratic');
  assert.ok(s.find((x) => x.model === 'cubic')!.aliased);
  assert.deepEqual(R.backwardSelect(p, r, 'p').steps.map((x) => x.removed), ['AC']);
  assert.deepEqual(withHierarchy([parseTerm('A^2B', three)]).map(termName), ['A', 'B', 'AB', 'A²', 'A²B']);
  assert.equal(termId(parseTerm('b*A', three)), 'AB');
  assert.throws(() => parseTerm('AZ', three), /Unknown term/);
  assert.throws(() => parseTerm('B^2', [num('A'), cat('B', ['x', 'y'])]), /cannot be squared/);
  // Data that are exactly exponential need the logarithm
  const e = project(three, ref.bbd.data.map((q: any, i: number) => ({ x: [q.A, q.B, q.C], y: Math.exp(1 + 1.2 * q.A - 0.9 * q.B + 0.7 * q.C + 0.05 * Math.sin(i * 7)) })));
  e.responses[0].terms = ['A', 'B', 'C'];
  assert.equal(R.boxCox(e, e.responses[0])!.advice, 'ln');
});

test('equation in real units gives the same predictions as the coded model', () => {
  const F = [num('T', 60, 80), num('t', 10, 30), num('p', 4, 8)];
  const f = R.fitTerms({ factors: F, x: ref.bbd.data.map((q: any) => [q.A, q.B, q.C]), y: ref.bbd.data.map((q: any) => q.y), block: ref.bbd.data.map(() => 0), terms: Q3.map((t) => parseTerm(t, F)) });
  const e = R.actualEquation(f, F)[0].terms;
  for (const c of [[0.2, -0.7, 0.4], [-1, 1, 0]]) {
    const x = c.map((v, i) => D.decode(F[i], v));
    near(e.reduce((s, q) => s + q.coef * q.term.reduce((m, k, i) => m * x[i] ** k, 1), 0), R.predictMean(f, F, c), 'prediction', 1e-9);
  }
});

test('optimum: inside the region it is the stationary point; limits, targets and several goals are respected', () => {
  const p = bbdProject();
  const o = A.optimize(p).solutions[0];
  // C is limited to 1 (the stationary point is at 1.03)
  near(o.coded[0], 0.294, 'A', 0.01);
  near(o.coded[1], -0.398, 'B', 0.01);
  near(o.coded[2], 1, 'C', 1e-3);
  const lim = A.optimize({ ...p, limits: { A: { high: -0.5 }, C: { fixed: 0 } } }).solutions[0];
  near(lim.coded[0], -0.5, 'limited A', 1e-3);
  near(lim.coded[2], 0, 'fixed C', 1e-9);
  const t = { ...p, responses: [{ ...p.responses[0], goal: { kind: 'target' as const, target: 55, low: 53, high: 57, weight: 1, importance: 3 } }] };
  near(A.optimize(t).solutions[0].responses[0].prediction.mean, 55, 'target', 1e-3);
  assert.throws(() => A.optimize({ ...p, responses: [{ ...p.responses[0], goal: { ...p.responses[0].goal, kind: 'none' } }] }), /Choose a goal/);
  // A result left out no longer sets the scale of the goal
  const wrong = { ...p, runs: p.runs.map((r, i) => (i === 0 ? { ...r, excluded: true } : r)), responses: [{ ...p.responses[0], values: { ...p.responses[0].values, r0: 999 } }] };
  assert.ok(A.goalLimits(wrong, wrong.responses[0])[1] < 100);
  // A factor that is in no model is reported as free instead of getting random values
  const less = { ...p, responses: [{ ...p.responses[0], terms: ['A', 'A^2'] }] };
  const o2 = A.optimize(less);
  assert.deepEqual(o2.free, ['B', 'C']);
  assert.equal(o2.solutions.length, 1);
});

test('contours: a circle is one closed line at the right place', () => {
  const n = 41;
  const g = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_2, c) => ((c - 20) / 20) ** 2 + ((r - 20) / 20) ** 2));
  const l = A.contour(g, 0.25);
  assert.equal(l.length, 1);
  for (const [c, r] of l[0]) near(Math.hypot(c - 20, r - 20), 10, 'radius', 0.01);
});

const made = (factors: Factor[], design: any, f: (x: any, i: number) => number): Project => {
  const m = P.makeRuns(factors, designSchema.parse({ seed: 3, ...design }));
  const p: Project = { ...emptyProject('T'), factors: m.factors, design: m.design, runs: m.runs, responses: [responseSchema.parse({ id: 'y', name: 'y' })] };
  p.responses[0].values = Object.fromEntries(p.runs.map((r, i) => [r.id, f(r.x, i)]));
  return p;
};
const with2 = (p: Project, extra: Project['runs'], f: (x: any, i: number) => number): Project => ({ ...p, runs: [...p.runs, ...extra], responses: [{ ...p.responses[0], values: { ...p.responses[0].values, ...Object.fromEntries(extra.map((r, i) => [r.id, f(r.x, i)])) } }] });

test('centre points of a two-level design: curvature as R fits it, and not blamed on a factor', () => {
  const F = [num('a'), num('b')];
  const x = [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0], [0, 0], [0, 0], [0, 0]];
  const y = [52.1, 58.4, 55.3, 66.2, 64.0, 63.5, 64.4, 63.7];
  const fit = (t: string[]) => R.fitTerms({ factors: F, x, y, block: x.map(() => 0), terms: t.map((s) => parseTerm(s, F)) });
  const f = fit(['A', 'B', 'AB']);
  const row = (k: string) => f.anova.find((a) => a.key === k)!;
  near(row('curvature').ss, 69.62, 'curvature SS');
  near(row('curvature').f, 454.04348, 'curvature F', 1e-6);
  near(row('A').f, 482.34783, 'A F', 1e-6);
  near(row('AB').p, 0.00984428, 'AB p', 1e-6);
  near(f.sd, 0.391578, 'sigma', 1e-6);
  near(f.curvature!.est, 5.9, 'curvature');
  const q = fit(['A', 'B', 'AB', 'A^2', 'B^2']);
  assert.deepEqual(q.dropped.map(termId), ['A^2', 'B^2']);
  near(q.sd, f.sd!, 'same fit without the squares');
  // One numeric factor: the square is really its own
  assert.equal(R.fitTerms({ factors: [num('a')], x: [[-1], [1], [0], [0]], y: [1, 2, 4, 4.2], block: [0, 0, 0, 0], terms: [[1], [2]] }).dropped.length, 0);
});

test('fold-over: refused when it repeats runs, separates interactions on one factor', () => {
  const F = 'abcdefg'.split('').map((n) => num(n));
  const y = (x: any, i: number) => 10 + 2 * x.a + x.b + 1.5 * x.a * x.b + 0.1 * Math.sin(i * 3);
  const p = made(F, { kind: 'fractional', runs: 16, centerPoints: 3 }, y);
  assert.throws(() => P.addRuns(p, 'foldover'), /runs you already have/);
  assert.equal(P.foldHelps(p), 'one');
  assert.ok(R.confounding(p).get('AB')!.length >= 2);
  const q = with2(p, P.addRuns(p, 'foldover', { factor: 'a' }), y);
  assert.equal(P.foldKind(q), 0);
  assert.equal(R.confounding(q).get('AB'), undefined, 'AB stands alone');
  // Resolution III: the full fold-over frees main effects
  const s = made(F, { kind: 'fractional', runs: 8 }, y);
  assert.equal(P.foldHelps(s), 'all');
  assert.ok(R.confounding(s).get('A'));
  const t = with2(s, P.addRuns(s, 'foldover'), y);
  assert.equal(P.foldKind(t), 'all');
  assert.equal(R.confounding(t).get('A'), undefined);
});

test('equal results are explained, ties prefer the middle of the limits, averages over categories', () => {
  const F = [num('a'), num('b', 200, 600)];
  const same = made(F, { kind: 'full', centerPoints: 4 }, () => 50);
  assert.throws(() => R.fitResponse(same, same.responses[0]), /all.*same/i);
  assert.throws(() => A.optimize({ ...same, responses: [{ ...same.responses[0], goal: { ...same.responses[0].goal, kind: 'max' } }] }), /same/);
  assert.deepEqual(A.ticks(50, 50 + 1e-13), [50]);
  // The first response depends on a only, the second on b: settings well below the limit are preferred
  const p = made(F, { kind: 'ccd', alpha: 'face', centerPoints: 4 }, (x, i) => 60 - 4 * (x.a - 0.2) ** 2 + 0.05 * Math.sin(i * 5));
  const r2 = responseSchema.parse({ id: 'z', name: 'z', terms: ['B'], values: Object.fromEntries(p.runs.map((r, i) => [r.id, 3 - (Number(r.x.b) - 400) / 200 + 0.03 * Math.cos(i * 7)])), goal: { kind: 'range', high: 2.6, importance: 3, weight: 1 } });
  const both: Project = { ...p, responses: [{ ...p.responses[0], terms: ['A', 'A^2'], goal: { kind: 'max', importance: 3, weight: 1 } }, r2] };
  const best = A.optimize(both).solutions[0];
  assert.ok(Number(best.x.b) > 590, `far from the limit: ${best.x.b}`);
  assert.throws(() => A.optimize({ ...both, responses: [both.responses[0], { ...r2, goal: { kind: 'range', importance: 3, weight: 1 } }] }), /at least one limit/);
  // −1 for a category: the average of its levels
  const c = made([cat('k', ['x', 'y', 'z']), num('a')], { kind: 'full', replicates: 2 }, (x, i) => ({ x: 1, y: 5, z: 9 } as any)[x.k] + x.a + 0.1 * Math.sin(i));
  const f = R.fitTerms({ ...R.prepare(c, c.responses[0]), terms: [parseTerm('A', c.factors), parseTerm('B', c.factors)] });
  const mean = [0, 1, 2].reduce((s, l) => s + R.predictMean(f, c.factors, [l, 0]) / 3, 0);
  near(R.predictMean(f, c.factors, [-1, 0]), mean, 'average over categories');
});

test('power before the runs: as R computes it from the noncentral F', async () => {
  const W = await import('../core/power.ts');
  const F = ['a', 'b', 'c'].map((n) => num(n));
  const go = (f: Factor[], d: any, m: any, r: number) => {
    const x = P.makeRuns(f, designSchema.parse({ seed: 1, ...d }));
    return W.power(x.factors, x.runs, m, r)!;
  };
  const at = (p: any, k: string) => p.worst.find((w: any) => w.kind === k);
  const one = go(F, { kind: 'full' }, '2fi', 2);
  assert.equal(one.model, 'linear', 'one replicate: interactions go into the error');
  near(at(one, 'main').power, 0.5716095, 'full factorial', 1e-6);
  near(at(go(F, { kind: 'full', replicates: 2 }, '2fi', 1.5), 'interaction').power, 0.7611566, 'interaction', 1e-6);
  const b = go(F, { kind: 'bbd', centerPoints: 5 }, 'quadratic', 2);
  near(at(b, 'main').power, 0.680834, 'BBD main', 1e-6);
  near(at(b, 'interaction').power, 0.4080331, 'BBD interaction', 1e-6);
  near(at(b, 'square').power, 0.9380768, 'BBD square', 1e-6);
  near(at(go([cat('k', ['x', 'y', 'z'])], { kind: 'full', replicates: 4 }, 'linear', 2), 'main').power, 0.559631, 'categories', 1e-6);
  near(go(F, { kind: 'bbd', centerPoints: 5 }, 'quadratic', at(b, 'main').detect).worst[0].power, 0.8, 'smallest effect found', 1e-6);
  assert.equal(W.repeatsNeeded(F, designSchema.parse({ kind: 'full', seed: 1 }), '2fi', 1.5)!.replicates, 3);
});

test('overlay and room to move agree with the predictions; the next experiment records constants', () => {
  const F = [num('a', 100, 200), num('b', 10, 30), num('c')];
  const p = made(F, { kind: 'bbd', centerPoints: 5 }, (x, i) => 50 + 0.08 * (x.a - 150) + 0.3 * (x.b - 20) + 0.15 * Math.sin(i * 9));
  p.responses = [{ ...p.responses[0], terms: ['A', 'B'], goal: { kind: 'range', low: 50, importance: 3, weight: 1 } }];
  const fits = new Map([['y', R.fitResponse(p, p.responses[0])]]);
  const o = A.overlay(p, fits, 0, 1, [0, 0, 0], 21)!;
  assert.equal(o.ok[0][0], 0);
  assert.equal(o.ok[20][20], 2);
  assert.ok(o.ok.flat().includes(1), 'a band where only the average is good enough');
  assert.equal(o.lines[0].text, 'y ≥ 50');
  const [wa] = A.windows(p, fits, [1, 1, 0]);
  const edge = R.predictMean(fits.get('y')!, p.factors, [(wa.average[0] - 150) / 50, 1, 0]);
  assert.ok(edge >= 50 && edge < 50.05 + 0.08 * 0.5, String(edge));
  assert.ok(wa.safe![0] > wa.average[0]);
  assert.deepEqual(A.setLimits({ ...p.responses[0], goal: { kind: 'max', importance: 3, weight: 1 } }), {});
  assert.deepEqual(R.activeFactors(p), ['a', 'b']);
  const n = P.followUp({ ...p, constants: 'humidity 45%' }, ['a', 'b'], { c: 0.5 });
  assert.equal(n.constants, 'humidity 45%; c 0.5');
  assert.deepEqual(n.factors.map((f) => f.name), ['a', 'b']);
  assert.throws(() => P.followUp(p, ['a'], { c: 0 }), /b is held/);
});
