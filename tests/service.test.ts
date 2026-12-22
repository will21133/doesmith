// The local HTTP service and the project store.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { Store } from '../app/store.ts';
import { emptyProject, newResponse } from '../core/model.ts';
import { exampleProject } from '../core/example.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
let dir: string;
let base: string;
let server: import('node:http').Server;
let store: Store;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'doesmith-svc-'));
  process.env.DOESMITH_EXPORT_DIR = join(dir, 'exports');
  const { makeServer } = await import('../app/server.ts');
  store = new Store(join(dir, 'data'));
  const probe = (await import('node:http')).createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((r) => probe.close(() => r()));
  server = makeServer(store, port);
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${port}`;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const json = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

test('store: changes apply to the latest version, ids are checked, damaged files are reported, backups kept', () => {
  const id = store.create(emptyProject('A'));
  store.change(id, { responses: [newResponse(1)] });
  store.change(id, { responses: [newResponse(2)] });
  assert.equal(store.read(id).responses.length, 3);
  assert.throws(() => store.read('../etc/passwd'), /Invalid project id/);
  writeFileSync(join(store.root, 'broken.doesmith'), '{not json');
  assert.throws(() => store.read('broken'), /damaged/);
  assert.ok(existsSync(join(store.root, '.backups', id)));
  store.remove(id);
  assert.equal(readdirSync(join(store.root, '.trash')).length, 1);
});

test('two processes writing at the same time do not lose results', async () => {
  const p = exampleProject('en');
  const id = store.create({ ...p, responses: p.responses.map((r) => ({ ...r, values: {} })) });
  const runs = p.runs.map((r) => r.id);
  const [r0, r1] = p.responses.map((r) => r.id);
  const script = `
    import { Store } from ${JSON.stringify(pathToFileURL(join(HERE, '../app/store.ts')).href)};
    const s = new Store(${JSON.stringify(store.root)});
    for (const run of ${JSON.stringify(runs)}) s.change(${JSON.stringify(id)}, { cells: [{ response: ${JSON.stringify(r1)}, run, value: 1 }] });
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'inherit' });
  // Listen before the loop: the child may finish first
  const exited = new Promise((r) => child.on('exit', r));
  for (const run of runs) {
    store.change(id, { cells: [{ response: r0, run, value: 2 }] });
    await new Promise((r) => setTimeout(r, 5));
  }
  await exited;
  const q = new Store(store.root).read(id);
  assert.deepEqual(q.responses.map((r) => Object.keys(r.values).length), [17, 17]);
});

test('HTTP: table, change, conflicting change, export, delete', async () => {
  let r = await json('POST', '/api/projects-example', { lang: 'zh' });
  const { id, rev } = await r.json();
  const p = store.read(id);
  assert.equal(p.name, exampleProject('zh').name);
  r = await json('POST', '/api/read-table', { name: 'd.csv', data: Buffer.from('a,b\n1,2\n3,4\n').toString('base64') });
  assert.equal((await r.json()).columns.length, 2);
  r = await json('POST', `/api/projects/${id}/change`, { change: { cells: [{ response: p.responses[0].id, run: p.runs[0].id, value: 40 }] }, baseRev: rev });
  assert.equal(r.status, 200, await r.clone().text());
  const r1 = await r.json();
  assert.equal(r1.project, undefined);
  store.change(id, { set: { notes: 'from an assistant' } });
  r = await json('POST', `/api/projects/${id}/change`, { change: { set: { name: 'Study 2' } }, baseRev: r1.rev });
  const r2 = await r.json();
  assert.equal(r2.project.name, 'Study 2');
  assert.equal(r2.project.notes, 'from an assistant');
  r = await json('POST', `/api/projects/${id}/change`, { change: { cells: [{ response: 'x' }] } });
  assert.equal(r.status, 400);
  for (const kind of ['runsheet-xlsx', 'runsheet-docx', 'docx', 'xlsx', 'csv', 'r', 'project']) {
    r = await json('POST', `/api/projects/${id}/export`, { kind, lang: 'zh' });
    const saved = await r.json();
    assert.equal(r.status, 200, JSON.stringify(saved));
    assert.ok(existsSync(saved.path), kind);
  }
  const file = readFileSync(join(process.env.DOESMITH_EXPORT_DIR!, 'Study 2.doesmith')).toString('base64');
  r = await json('POST', '/api/projects-import', { data: file });
  assert.equal(r.status, 200, await r.clone().text());
  r = await json('POST', '/api/projects-import', { data: Buffer.from('{}x').toString('base64') });
  assert.equal(r.status, 400);
  r = await json('DELETE', `/api/projects/${id}`, {});
  assert.equal(r.status, 200);
});

test('HTTP: requests from other sites and other hosts are refused; changes must be JSON', async () => {
  let r = await fetch(base + '/api/projects', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(r.status, 415);
  r = await json('POST', '/api/projects', {}, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  const port = new URL(base).port;
  const res = await new Promise<number>((resolve) => {
    import('node:http').then(({ request }) => {
      const q = request({ host: '127.0.0.1', port, path: '/api/projects', headers: { Host: `evil.example:${port}` } }, (s) => resolve(s.statusCode ?? 0));
      q.end();
    });
  });
  assert.equal(res, 403);
});

test('every request in the interface that changes something sends a JSON body', () => {
  const src = readFileSync(join(HERE, '../web/src/api.ts'), 'utf8');
  for (const m of src.matchAll(/req<[^>]*>\('(POST|PUT|PATCH|DELETE)', [^)]*\)/g)) assert.match(m[0], /, [^,]+\)$|, \{[^}]*\}\)$/, m[0]);
  const noBody = [...src.matchAll(/req<[^>]*>\('(POST|PUT|PATCH|DELETE)', `?[^,)]*`?\)/g)];
  assert.deepEqual(noBody.map((m) => m[0]), []);
});
