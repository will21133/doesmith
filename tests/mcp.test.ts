// End-to-end: an MCP client works on a project over stdio, as Claude would.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Store } from '../app/store.ts';
import { exampleProject } from '../core/example.ts';
import { codeRun } from '../core/terms.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let dir: string;
let client: Client;
let store: Store;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'doesmith-mcp-'));
  store = new Store(join(dir, 'data'));
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(ROOT, 'mcp', 'main.ts')],
      env: { ...process.env, DOESMITH_DATA_DIR: join(dir, 'data'), DOESMITH_EXPORT_DIR: join(dir, 'exports') } as Record<string, string>,
      stderr: 'pipe',
    }),
  );
});
after(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>) {
  const r: any = await client.callTool({ name, arguments: args });
  const text = r.content?.find((c: any) => c.type === 'text')?.text ?? '';
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* plain text */
  }
  return { isError: !!r.isError, data, text };
}

test('tools are listed with descriptions', async () => {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 19);
  for (const t of tools) assert.ok((t.description ?? '').length > 40, t.name);
  assert.match(client.getInstructions() ?? '', /Never invent results/);
});

const factors = [
  { name: 'Temperature', unit: 'C', low: 60, high: 80 },
  { name: 'Time', unit: 'min', low: 10, high: 30 },
  { name: 'Speed', low: 100, high: 300 },
];

test('an assistant plans an experiment, enters results and finds the best settings', async () => {
  let r = await call('suggest_designs', { factors, aim: 'optimise', max_runs: 18 });
  assert.equal(r.data.designs[0].runs, 17);
  r = await call('create_project', { name: 'Dye', factors, responses: [{ name: 'Uptake', unit: '%' }] });
  assert.ok(!r.isError);
  r = await call('create_design', { project: 'Dye', ...{ kind: 'bbd' }, seed: 4 });
  assert.equal(r.data.runs, 17);
  assert.equal(r.data.df_for_pure_error, 4);
  // Results with a known optimum at coded (0.4, −0.2, 0)
  const p = store.read(store.list()[0].id);
  const results = p.runs.map((q) => {
    const [a, b, c] = codeRun(p.factors, q);
    return { run: q.order, value: Math.round((80 - 6 * (a - 0.4) ** 2 - 4 * (b + 0.2) ** 2 - 5 * c * c + 0.15 * Math.sin(q.std * 5)) * 100) / 100 };
  });
  r = await call('enter_results', { project: 'Dye', results });
  assert.deepEqual(r.data.still_missing, []);
  r = await call('model_summary', { project: 'Dye' });
  assert.equal(r.data.models.find((m: any) => m.suggested).model, 'quadratic');
  r = await call('fit_model', { project: 'Dye' });
  assert.ok(r.data.statistics.r2_predicted > 0.95);
  assert.equal(r.data.anova.find((a: any) => a.source.startsWith('A ')).source, 'A (Temperature)');
  r = await call('reduce_model', { project: 'Dye' });
  assert.ok(r.data.removed.length >= 1);
  r = await call('optimize', { project: 'Dye' });
  assert.match(r.text, /Choose a goal/);
  await call('set_responses', { project: 'Dye', response: 'Uptake', goal: 'max' });
  r = await call('optimize', { project: 'Dye' });
  const s = r.data.solutions[0].settings;
  assert.ok(Math.abs(s['Temperature (C)'] - 74) < 1, JSON.stringify(s));
  assert.ok(Math.abs(s['Time (min)'] - 18) < 1.2, JSON.stringify(s));
  r = await call('predict', { project: 'Dye', settings: { A: 74, Time: 18, speed: 200 } });
  assert.ok(Math.abs(r.data.predictions[0].mean - 80) < 0.4);
  r = await call('diagnostics', { project: 'Dye' });
  assert.equal(r.data.runs.length, 17);
  r = await call('report', { project: 'Dye', language: 'zh', tables: true });
  assert.match(r.text, /Box–Behnken 设计/);
  for (const kind of ['runsheet-xlsx', 'runsheet-docx', 'docx', 'xlsx', 'csv', 'r', 'project']) {
    r = await call('export', { project: 'Dye', kind });
    assert.ok(!r.isError && existsSync(r.data.saved), `${kind}: ${r.text}`);
  }
  // A new design would delete results
  r = await call('create_design', { project: 'Dye', kind: 'full' });
  assert.match(r.text, /already has 17 results/);
});

test('orthogonal array with categories: range analysis', async () => {
  await call('create_project', { name: 'L9', factors: ['A', 'B', 'C'].map((n) => ({ name: `Factor ${n}`, levels: ['one', 'two', 'three'] })), responses: [{ name: 'Yield' }] });
  let r = await call('create_design', { project: 'L9', kind: 'array' });
  assert.equal(r.data.runs, 9);
  const y = (q: any) => 40 + { one: 0, two: 7, three: 20 }[q['Factor A'] as 'one'] + { one: 2, two: 8, three: 0 }[q['Factor B'] as 'one'];
  await call('enter_results', { project: 'L9', results: r.data.run_sheet.map((q: any) => ({ run: q.run, value: y(q) })) });
  await call('set_responses', { project: 'L9', response: 'yield', goal: 'max' });
  r = await call('range_analysis', { project: 'L9' });
  assert.equal(r.data.order_of_importance, 'A > B > C');
  assert.match(r.data.best_combination, /A: three, B: two/);
});

test('finished runs from a file', async () => {
  const p = exampleProject('en');
  const f = join(dir, 'runs.csv');
  writeFileSync(f, ['Run,Temp (C),Layer,Speed,Strength (MPa)', ...p.runs.map((q) => [q.order, ...p.factors.map((x) => q.x[x.id]), p.responses[0].values[q.id]].join(','))].join('\n'));
  await call('create_project', { name: 'Import' });
  let r = await call('import_runs', { project: 'Import', path: f });
  assert.equal(r.data.columns.length, 5);
  r = await call('import_runs', { project: 'Import', path: f, factor_columns: ['Temp (C)', 'Layer', 'Speed'], response_columns: ['Strength (MPa)'] });
  assert.equal(r.data.runs, 17);
  r = await call('fit_model', { project: 'Import', terms: ['AC', 'A^2', 'B^2'] });
  assert.equal(r.data.response, 'Strength (MPa)');
  assert.deepEqual(r.data.anova.map((a: any) => a.source).slice(1, 7), ['A (Temp)', 'B (Layer)', 'C (Speed)', 'AC', 'A²', 'B²']);
});

test('mistakes get answers an assistant can act on', async () => {
  let r = await call('fit_model', { project: 'nope' });
  assert.match(r.text, /Projects: /);
  r = await call('create_project', { name: 'Bad', factors: [{ name: 'T', low: 5, high: 5 }] });
  assert.match(r.text, /must be below high/);
  r = await call('enter_results', { project: 'Dye', results: [{ run: 99, value: 1 }] });
  assert.match(r.text, /runs go from 1 to 17/);
  r = await call('fit_model', { project: 'Dye', terms: ['AX'] });
  assert.match(r.text, /A = Temperature/);
  r = await call('predict', { project: 'Dye', settings: { Temperature: 74 } });
  assert.match(r.text, /Give a setting for Time/);
  r = await call('import_runs', { project: 'Dye', path: 'runs.csv' });
  assert.match(r.text, /absolute path/);
  r = await call('set_responses', { project: 'Dye', response: 'Uptake', goal: 'target' });
  assert.match(r.text, /needs target, low and high/);
});
