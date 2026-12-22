// Changes and undo, import of finished runs, reports and files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyChange, emptyProject, parseProject } from '../core/model.ts';
import { exampleProject } from '../core/example.ts';
import { fillFromTable, fromTable, makeRuns, options } from '../core/plan.ts';
import { fitResponse } from '../core/regress.ts';
import { advice, equations, reportText, rScript, sig, pText } from '../core/report.ts';
import { columnsOf, importTable, parseDelimited, xlsxRows } from '../app/importers.ts';
import { EXPORT_KINDS, makeExport } from '../app/exporters.ts';
import { ZipReader } from '../app/zip.ts';

test('changes: values of removed runs come back with undo; single cells merge', () => {
  const p = exampleProject('en');
  const { runs, factors } = makeRuns(p.factors, { kind: 'ccd', seed: 2 });
  const r = applyChange(p, { plan: { factors, design: { kind: 'ccd', seed: 2 }, runs } });
  assert.equal(Object.keys(r.project.responses[0].values).length, 0);
  assert.deepEqual(applyChange(r.project, r.inverse).project, p);
  const id = p.responses[0].id;
  const a = applyChange(p, { cells: [{ response: id, run: p.runs[0].id, value: 1 }] });
  const b = applyChange(a.project, { cells: [{ response: id, run: p.runs[1].id, value: null }], runs: [{ id: p.runs[2].id, excluded: true, note: 'spilled' }] });
  assert.equal(b.project.responses[0].values[p.runs[0].id], 1);
  assert.equal(b.project.runs[2].note, 'spilled');
  assert.equal(fitResponse(b.project, b.project.responses[0]).n, 15);
  const back = applyChange(b.project, b.inverse).project;
  assert.equal(back.responses[0].values[p.runs[1].id], p.responses[0].values[p.runs[1].id]);
  assert.ok(!back.runs[2].excluded);
  assert.throws(() => parseProject({ ...p, runs: [{ ...p.runs[0], x: {} }] }), /has no setting/);
  assert.throws(() => parseProject({ app: 'semsmith' }), /not a DOEsmith/);
});

test('import: factors and responses from a table, units from names, central composite coding', () => {
  const c = columnsOf(parseDelimited('Run,Temp (°C),Time,Kind,Yield (%)\n1,60,10,a,50\n2,80,10,b,55\n3,60,30,a,\n4,80,30,b,61\n'));
  const t = fromTable(c, ['temp (°C)', 'Time', 'Kind'], ['Yield (%)']);
  assert.equal(t.factors[0].name, 'Temp');
  assert.equal(t.factors[0].unit, '°C');
  assert.equal(t.factors[2].type, 'categorical');
  assert.deepEqual(Object.values(t.responses[0].values), [50, 55, null, 61]);
  assert.throws(() => fromTable(c, ['Nope'], []), /Columns: Run/);
  const ccd = fromTable([{ name: 'x', values: [68.18, 75, 85, 95, 101.82, 75, 95] }], ['x'], []);
  assert.deepEqual([ccd.factors[0].low, ccd.factors[0].high], [75, 95]);
  assert.equal(ccd.runs.length, 7);
});

test('advice on designs: the usual choice comes first', () => {
  const num = (i: number) => ({ id: `f${i}`, name: `F${i}`, unit: '', type: 'numeric' as const, low: 0, high: 1, levels: [] });
  const F = (k: number) => Array.from({ length: k }, (_, i) => num(i));
  const best = (k: number, g: 'optimise' | 'screen' | 'compare') => options(F(k), g).find((o) => o.recommended)!;
  assert.equal(best(3, 'optimise').design.kind, 'bbd');
  assert.equal(best(3, 'optimise').runs, 17);
  assert.equal(best(2, 'optimise').design.kind, 'ccd');
  assert.equal(best(7, 'screen').runs, 16);
  assert.match(best(7, 'screen').title.en, /resolution IV/);
  const l3 = Array.from({ length: 4 }, (_, i) => ({ ...num(i), type: 'categorical' as const, levels: ['a', 'b', 'c'] }));
  assert.equal(options(l3, 'compare')[0].design.array, 'L9');
  assert.ok(options(l3, 'optimise').some((o) => o.design.kind === 'optimal'));
});

test('report: warnings, text, equations, R script, files', () => {
  const p = exampleProject('en');
  const r = p.responses[0];
  const f = fitResponse(p, r);
  assert.match(reportText(p, r, 'en'), /A Box–Behnken design with 17 runs, 5 of them at the centre/);
  assert.match(reportText(p, r, 'en'), /F\(9, 7\) = 170\.48, p < 0\.0001/);
  assert.match(reportText(p, r, 'zh'), /失拟项不显著/);
  assert.match(equations(p, r, f).coded, /^Tensile strength = 47\.28 \+ 2\.937 A − 3\.600 B/);
  assert.equal(sig(-0.0001234), '−0.0001234');
  assert.equal(sig(1234567.8, 4), '1234568');
  assert.equal(pText(0.00002), '< 0.0001');
  // A result typed ten times too large is noticed
  const id = p.runs.find((x) => x.type !== 'center')!.id;
  const q = { ...p, responses: [{ ...r, values: { ...r.values, [id]: 473 } }] };
  assert.ok(advice(q, q.responses[0], fitResponse(q, q.responses[0])).some((a) => ['lof', 'outlier', 'pred', 'model'].includes(a.code)));
  const s = rScript(p);
  assert.match(s, /m1 <- lm\(y1 ~ A \+ B \+ C \+ A:B/);
  assert.match(s, /I\(A\^2\)/);
  for (const lang of ['en', 'zh'] as const) for (const k of EXPORT_KINDS) assert.ok(makeExport(p, k, { lang }).data.length > 200, k);
  const png = { title: 'Surface', data: Buffer.from('89504e47', 'hex'), w: 500, h: 400 };
  const z = new ZipReader(makeExport(p, 'docx', { lang: 'en', figures: [png] }).data as Buffer, 'docx');
  assert.match(z.text('word/document.xml')!, /Suggested settings/);
  assert.ok(z.read('word/media/diagram1.png'));
  assert.equal(xlsxRows(makeExport(p, 'runsheet-xlsx', { lang: 'en' }).data as Buffer).length, 18);
  assert.throws(() => makeExport(emptyProject('x'), 'docx', { lang: 'en' }), /Create a design first/);
});

test('report of a screening design: curvature, only estimable terms, honest fold-over, sheet names', () => {
  const F = 'abcdefg'.split('').map((n) => ({ id: n, name: n, unit: '', type: 'numeric' as const, low: -1, high: 1, levels: [] }));
  const m = makeRuns(F, { kind: 'fractional', runs: 16, centerPoints: 4, seed: 5 });
  const p = { ...emptyProject('Screen'), factors: m.factors, design: m.design, runs: m.runs };
  const y = (x: any, i: number) => Number((50 + 4 * x.a + 3 * x.b - 6 * x.a ** 2 + 0.4 * Math.sin(i * 7)).toFixed(2));
  p.responses = [{ ...p.responses[0], name: 'Hardness of the coating', values: Object.fromEntries(m.runs.map((r, i) => [r.id, y(r.x, i)])), terms: ['A', 'B'], goal: { kind: 'max', importance: 3, weight: 1 } }];
  const f = fitResponse(p, p.responses[0]);
  const a = advice(p, p.responses[0], f);
  assert.ok(a.some((x) => x.code === 'curvature' && /above/.test(x.en) && /two to four factors/.test(x.en)), JSON.stringify(a));
  assert.ok(!a.some((x) => x.code === 'model' || x.code === 'outlier'));
  const t = reportText(p, p.responses[0], 'en');
  assert.match(t, /significant curvature/);
  const gone = t.match(/; ([^;]*) were removed/)![1].split(', ');
  assert.equal(gone.length, 5 + 7, 'five main effects and seven groups of interactions could be estimated');
  assert.match(rScript(p), /Curvature = c\(/);
  const x = new ZipReader(makeExport(p, 'xlsx', { lang: 'en' }).data as Buffer).read('xl/workbook.xml')!.toString();
  assert.match(x, /name="ANOVA Hardness of the coating"/);
  assert.match(x, /name="Suggested settings"/);
});

test('second user test: run sheet for the laboratory, power of the right response, confirmation in detail', () => {
  const p = exampleProject('en');
  p.constants = 'mixing 5 min, cement CEM1';
  p.power = { signal: 3, noise: 1.2, response: p.responses[0].id };
  const x = new ZipReader(makeExport(p, 'runsheet-docx', { lang: 'en' }).data as Buffer).read('word/document.xml')!.toString();
  assert.match(x, /Keep the same in all runs: mixing 5 min, cement CEM1/);
  assert.match(x, /Done by/);
  const sheet = columnsOf(xlsxRows(makeExport(p, 'runsheet-xlsx', { lang: 'en' }).data as Buffer));
  assert.ok(sheet.some((c) => c.name === 'Note'));
  assert.equal(fillFromTable(p, sheet)!.runs, 17, 'the sheet is still recognised');
  // The sentence about power names its response, also in the text of another one
  assert.match(reportText(p, p.responses[1], 'en'), /power to detect a main effect of 3 MPa on Tensile strength/);
  // Confirmation: single results and limits are counted
  const [a, b] = p.responses;
  const runs = [47.6, 47.9, 40, 48.1].map((v, i) => ({ id: `c${i}`, std: 18 + i, order: 18 + i, block: 0, type: 'confirm' as const, x: Object.fromEntries(p.factors.map((f, j) => [f.id, [224, 0.19, 69][j]])) }));
  const q = { ...p, runs: [...p.runs, ...runs], responses: [{ ...a, goal: { ...a.goal, low: 45 }, values: { ...a.values, c0: 47.6, c1: 47.9, c2: 40, c3: 48.1 } }, b] };
  const t = reportText(q, q.responses[0], 'en');
  assert.match(t, /1 of 4 single results for Tensile strength lay outside/);
  assert.match(t, /Limits met: Tensile strength in 3 of 4 runs/);
  // A main effect that its square keeps in the model is not called removable
  const c = fitResponse({ ...p, responses: [{ ...a, terms: ['A', 'B', 'C', 'C^2'], values: Object.fromEntries(p.runs.map((r, i) => { const z = (Number(r.x[p.factors[2].id]) - 60) / 20; return [r.id, 10 + 5 * z * z + 0.3 * Math.sin(i * 5)]; })) }] }, { ...a, terms: ['C', 'C^2'], values: Object.fromEntries(p.runs.map((r, i) => { const z = (Number(r.x[p.factors[2].id]) - 60) / 20; return [r.id, 10 + 5 * z * z + 0.3 * Math.sin(i * 5)]; })) });
  assert.ok(!advice(p, a, c).some((n) => n.code === 'reduce' && /\bC\b/.test(n.en)));
});

test('numbers with commas: thousands, decimals and what cannot be told', () => {
  const col = (cells: string[], english = false) => columnsOf([['a'], ...cells.map((c) => [c])], english)[0].values;
  assert.deepEqual(col(['1,200', '900', '12,500'], true), [1200, 900, 12500]);
  assert.deepEqual(col(['1,234,567', '900']), [1234567, 900]);
  assert.deepEqual(col(['1,200.50', '3']), [1200.5, 3]);
  assert.deepEqual(col(['3,5', '4', '2,25']), [3.5, 4, 2.25]);
  // A whole file, as a spreadsheet program writes it
  const file = Buffer.from('Unit,Cost\nA,"1,200"\nB,900\nC,"2,450"\n');
  assert.deepEqual(importTable('x.csv', file)[1].values, [1200, 900, 2450]);
});
