// The online version runs the program's own service inside the page. This file stands in for the parts of Node that
// the service uses: files (kept in the browser's database), paths, compression and a web server without a network.
// Nothing is sent anywhere. Files written into the download folder are given to the user as downloads.
import { Buffer } from 'buffer';
import { deflateSync as rawDeflate, inflateSync as rawInflate, unzlibSync, zlibSync } from 'fflate';

const g = globalThis as any;
g.Buffer ??= Buffer;
const nav: any = g.navigator ?? {};
const platform = /mac|iphone|ipad/i.test(nav.platform ?? '') ? 'darwin' : /win/i.test(nav.platform ?? '') ? 'win32' : 'linux';
export const HOME = '/home';
export const DOWNLOADS = '/home/Downloads';
if (!g.process?.versions?.node) g.process = { env: {}, platform, pid: 1, execPath: '', argv: [], versions: {}, cwd: () => '/', on() {}, exit() {} };

/* ---------- node:path (POSIX) ---------- */
export const sep = '/';
export function normalize(p: string): string {
  const out: string[] = [];
  for (const x of p.split('/')) if (x === '..' && out.length && out.at(-1) !== '..') out.pop(); else if (x && x !== '.' && !(x === '..' && p.startsWith('/'))) out.push(x);
  return (p.startsWith('/') ? '/' : '') + out.join('/') + (p.endsWith('/') && (out.length || !p.startsWith('/')) ? (out.length ? '/' : './') : '') || '.';
}
export const join = (...a: string[]) => normalize(a.filter(Boolean).join('/'));
export const resolve = (...a: string[]) => { let p = ''; for (const x of a) p = x.startsWith('/') ? x : `${p}/${x}`; const n = normalize(p.startsWith('/') ? p : `/${p}`); return n.length > 1 ? n.replace(/\/$/, '') : n; };
export const dirname = (p: string) => p.replace(/\/+$/, '').replace(/\/?[^/]*$/, '') || (p.startsWith('/') ? '/' : '.');
export const basename = (p: string, ext = '') => { const b = p.replace(/\/+$/, '').split('/').pop() ?? ''; return ext && b.endsWith(ext) && b !== ext ? b.slice(0, -ext.length) : b; };
export const extname = (p: string) => { const b = basename(p), i = b.lastIndexOf('.'); return i > 0 && b !== '..' ? b.slice(i) : ''; };

/* ---------- node:fs ---------- */
interface Entry { data: Uint8Array; time: number }
const files = new Map<string, Entry>();
const dirs = new Set<string>(['/']);
type Change = { path: string; entry: Entry | null };
let changed = (_c: Change) => {};
let offer = (_name: string, _data: Uint8Array) => {};

const fail = (code: string, path: string) => Object.assign(new Error(`${code}: ${path}`), { code });
const addDirs = (p: string) => { for (let d = dirname(p); d !== '/' && d !== '.'; d = dirname(d)) dirs.add(d); };
const put = (path: string, entry: Entry | null) => {
  if (entry) { files.set(path, entry); addDirs(path); } else files.delete(path);
  changed({ path, entry });
};
/** Files that come with the page (fonts): they are not written to the database. */
export function provide(path: string, data: Uint8Array) { files.set(resolve(path), { data, time: 0 }); addDirs(resolve(path)); }

export const existsSync = (p: string) => files.has(resolve(p)) || dirs.has(resolve(p));
export function mkdirSync(p: string) { const d = resolve(p); addDirs(d); dirs.add(d); }
export function readFileSync(p: string, enc?: any): any {
  const e = files.get(resolve(p));
  if (!e) throw fail('ENOENT', p);
  const b = Buffer.from(e.data);
  const how = typeof enc === 'string' ? enc : enc?.encoding;
  return how ? b.toString(how) : b;
}
export function writeFileSync(p: string, data: any) {
  const path = resolve(p), bytes = new Uint8Array(typeof data === 'string' ? Buffer.from(data, 'utf8') : data);
  if (path.startsWith(DOWNLOADS + '/')) return offer(basename(path), bytes);
  put(path, { data: bytes, time: Date.now() });
}
export function appendFileSync(p: string, data: string) { writeFileSync(p, (files.has(resolve(p)) ? readFileSync(p, 'utf8') : '') + data); }
export function copyFileSync(a: string, b: string) { writeFileSync(b, readFileSync(a)); }
export function renameSync(a: string, b: string) {
  const from = resolve(a), to = resolve(b);
  if (files.has(from)) { const e = files.get(from)!; put(from, null); put(to, e); return; }
  if (!dirs.has(from)) throw fail('ENOENT', a);
  for (const [p, e] of [...files]) if (p.startsWith(from + '/')) { put(p, null); put(to + p.slice(from.length), e); }
  for (const d of [...dirs]) if (d === from || d.startsWith(from + '/')) { dirs.delete(d); dirs.add(to + d.slice(from.length)); }
}
export function rmSync(p: string, o: { recursive?: boolean; force?: boolean } = {}) {
  const path = resolve(p);
  if (files.has(path)) return put(path, null);
  if (!dirs.has(path)) { if (o.force) return; throw fail('ENOENT', p); }
  if (!o.recursive) throw fail('EISDIR', p);
  for (const f of [...files.keys()]) if (f.startsWith(path + '/')) put(f, null);
  for (const d of [...dirs]) if (d === path || d.startsWith(path + '/')) dirs.delete(d);
}
export const unlinkSync = (p: string) => rmSync(p);
export function rmdirSync(p: string) { if (readdirSync(p).length) throw fail('ENOTEMPTY', p); dirs.delete(resolve(p)); }
export function readdirSync(p: string, o?: any): any[] {
  const d = resolve(p);
  if (!dirs.has(d)) throw fail('ENOENT', p);
  const pre = d === '/' ? '/' : d + '/', names = new Set<string>();
  for (const x of [...files.keys(), ...dirs]) if (x.startsWith(pre) && x !== d) names.add(x.slice(pre.length).split('/')[0]);
  const list = [...names].filter(Boolean).sort();
  return o?.withFileTypes ? list.map((name) => ({ name, isDirectory: () => dirs.has(pre + name), isFile: () => files.has(pre + name) })) : list;
}
export function statSync(p: string) {
  const path = resolve(p), e = files.get(path);
  if (!e && !dirs.has(path)) throw fail('ENOENT', p);
  return { size: e?.data.length ?? 0, mtimeMs: e?.time ?? 0, mtime: new Date(e?.time ?? 0), isFile: () => !!e, isDirectory: () => !e };
}

/* ---------- node:zlib ---------- */
export const inflateRawSync = (b: Uint8Array) => Buffer.from(rawInflate(b));
export const deflateRawSync = (b: any) => Buffer.from(rawDeflate(typeof b === 'string' ? Buffer.from(b) : b));
export const inflateSync = (b: Uint8Array) => Buffer.from(unzlibSync(b));
export const deflateSync = (b: any) => Buffer.from(zlibSync(typeof b === 'string' ? Buffer.from(b) : b));
let table: Uint32Array | null = null;
export function crc32(data: Uint8Array | string, start = 0): number {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  let r = ~start >>> 0;
  for (const b of typeof data === 'string' ? Buffer.from(data) : data) r = table[(r ^ b) & 255] ^ (r >>> 8);
  return ~r >>> 0;
}

/* ---------- node:os, node:url, node:child_process, node:module ---------- */
export const homedir = () => HOME;
export const tmpdir = () => '/tmp';
export const fileURLToPath = (_u: string) => '/program/app/file.ts';
export const pathToFileURL = (p: string) => new URL(`file://${p}`);
export function spawn() { const c: any = { on: () => c, once: () => c, unref: () => c, stdout: null, stderr: null }; return c; }
export const execFile = spawn;
const modules: Record<string, unknown> = {};
export function provideModule(name: string, m: unknown) { modules[name] = m; }
export const createRequire = () => (name: string) => { if (!(name in modules)) throw new Error(`Cannot find module ${name}`); return modules[name]; };

/* ---------- node:http: requests of the page go straight to the service ---------- */
type Listener = (req: any, res: any) => unknown;
let service: Listener | null = null;
export function createServer(f: Listener) { service = f; const s: any = { on: () => s, listen: () => s, close: () => s }; return s; }

export function request(method: string, path: string, body?: string): Promise<Response> {
  return new Promise((done) => {
    const on: Record<string, ((x?: any) => void)[]> = {};
    const req = { method, url: path, headers: { host: '127.0.0.1:1', 'content-type': 'application/json' }, destroy() {}, on(k: string, f: any) { (on[k] ??= []).push(f); if (k === 'end') queueMicrotask(() => { if (body) on.data?.forEach((h) => h(Buffer.from(body))); on.end.forEach((h) => h()); }); return req; } };
    let code = 200, headers: Record<string, string> = {};
    const chunks: Uint8Array[] = [];
    const add = (d: any) => { if (d !== undefined && d !== null) chunks.push(typeof d === 'string' ? Buffer.from(d) : d); };
    const res: any = {
      headersSent: false,
      setHeader: (k: string, v: string) => void (headers[k] = v),
      writeHead(c: number, h: Record<string, string> = {}) { code = c; headers = { ...headers, ...h }; res.headersSent = true; return res; },
      write: add,
      end(d?: any) { add(d); done(new Response(code === 204 ? null : new Blob(chunks as BlobPart[]), { status: code, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, String(v)])) })); },
      on: () => res,
    };
    service!(req, res);
  });
}

/* ---------- The database: every change is written, other tabs are told ---------- */
const wait = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

/** Loads the files of earlier visits. False: the browser gives no storage, so work lasts until the page is closed. */
export async function openDisk(name: string): Promise<{ kept: boolean; settled: () => Promise<void> }> {
  offer = (file, data) => {
    const url = URL.createObjectURL(new Blob([data as BlobPart]));
    const a = Object.assign(document.createElement('a'), { href: url, download: file });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };
  let db: IDBDatabase;
  try {
    const open = indexedDB.open(name, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('files');
    db = await wait(open);
    const s = db.transaction('files').objectStore('files');
    const [keys, values] = await Promise.all([wait(s.getAllKeys()), wait(s.getAll())]);
    keys.forEach((k, i) => { files.set(String(k), values[i]); addDirs(String(k)); });
  } catch {
    return { kept: false, settled: async () => {} };
  }
  const tabs = 'BroadcastChannel' in g ? new BroadcastChannel(name) : null;
  tabs?.addEventListener('message', async (e) => {
    const path = String(e.data), v = await wait(db.transaction('files').objectStore('files').get(path));
    if (v) { files.set(path, v); addDirs(path); } else files.delete(path);
  });
  let last: Promise<void> = Promise.resolve(), problem: unknown = null;
  changed = ({ path, entry }) => {
    const s = db.transaction('files', 'readwrite').objectStore('files');
    const r = entry ? s.put(entry, path) : s.delete(path);
    const p = new Promise<void>((ok) => { s.transaction.oncomplete = () => { tabs?.postMessage(path); ok(); }; s.transaction.onabort = s.transaction.onerror = () => { problem = s.transaction.error ?? r.error; ok(); }; });
    last = Promise.all([last, p]).then(() => {});
  };
  return { kept: true, settled: async () => { await last; if (problem) { problem = null; throw new Error('The browser has no room left. Export your work, then delete projects you no longer need. 浏览器存储空间已满：请先导出，再删掉不需要的项目。'); } } };
}
