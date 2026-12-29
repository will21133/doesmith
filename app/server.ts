// Local HTTP service for the interface. Listens on 127.0.0.1 only.
// - Checks the Host header (DNS rebinding) and the Origin of every change request.
// - Change requests must be JSON, which cross-site forms cannot send.
import { updates } from './update.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, statSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { join, normalize, extname, sep, basename, dirname } from 'node:path';
import { APP_VERSION, FILE_EXT, UserError, emptyProject, parseProject, changeSchema, type Change } from '../core/model.ts';
import { exampleProject } from '../core/example.ts';
import { Store, APP_ROOT } from './store.ts';
import { importTable, decodeText } from './importers.ts';
import { makeExport, EXPORT_KINDS, type ExportKind } from './exporters.ts';

const SELF = fileURLToPath(import.meta.url);
const MCP_ENTRY = process.env.DOESMITH_MCP_ENTRY || (SELF.endsWith('.mjs') ? join(dirname(SELF), 'mcp.mjs') : join(APP_ROOT, 'mcp', 'main.ts'));
const MAX_BODY = 300 * 1024 * 1024;
const DIST = join(APP_ROOT, 'dist');

const SAVE_EXT = new Set(['docx', 'xlsx', 'csv', 'txt', 'r', 'doesmith', 'png', 'svg']);
const savedPaths = new Set<string>();

export function exportDir(): string {
  return process.env.DOESMITH_EXPORT_DIR || join(homedir(), 'Downloads');
}

/** Save into the export folder without overwriting: "name (2).docx" etc. */
export function saveFile(name: string, data: Buffer | string) {
  const base = basename(name).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim().slice(0, 150);
  const ext = extname(base).slice(1).toLowerCase();
  if (!base || !SAVE_EXT.has(ext)) throw new UserError('This file type cannot be saved.', '不支持保存这种文件。');
  const dir = exportDir();
  mkdirSync(dir, { recursive: true });
  const stem = base.slice(0, base.length - ext.length - 1) || 'data';
  let target = join(dir, `${stem}.${ext}`);
  for (let k = 2; existsSync(target); k++) target = join(dir, `${stem} (${k}).${ext}`);
  writeFileSync(target, data, { flag: 'wx' });
  savedPaths.add(target);
  return { path: target, name: basename(target) };
}

function openPath(p: string, select = false) {
  const plat = process.platform;
  const [cmd, args] =
    plat === 'darwin' ? ['open', select ? ['-R', p] : [p]] : plat === 'win32' ? ['explorer', select ? [`/select,${p}`] : [p]] : ['xdg-open', [select ? dirname(p) : p]];
  spawn(cmd, args as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

/** A .doesmith project file brought in by the user. */
export function importFile(buf: Buffer) {
  let raw: unknown;
  try {
    raw = JSON.parse(decodeText(buf));
  } catch {
    throw new UserError('This is not a DOEsmith project file.', '这不是 DOEsmith 项目文件。');
  }
  return parseProject(raw);
}

const b64 = (s: unknown, what: string): Buffer => {
  if (typeof s !== 'string') throw new UserError(`Missing ${what}.`, `缺少${what}。`);
  return Buffer.from(s, 'base64');
};

export function makeServer(store: Store, port: number) {
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, 'http://127.0.0.1:5173', 'http://localhost:5173']);

  const send = (res: ServerResponse, code: number, body: unknown, type = 'application/json; charset=utf-8') => {
    const data = typeof body === 'string' || body instanceof Buffer ? body : JSON.stringify(body);
    res.writeHead(code, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(data);
  };

  const readBody = (req: IncomingMessage): Promise<any> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(new UserError('The upload is too large (over 300 MB).', '上传的内容太大（超过 300 MB）。'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(new UserError('Malformed request.', '请求格式不正确。'));
        }
      });
      req.on('error', reject);
    });

  const serveStatic = (res: ServerResponse, urlPath: string) => {
    let p = decodeURIComponent(urlPath.split('?')[0]);
    if (!existsSync(DIST)) {
      if (extname(p)) send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      else send(res, 200, '<h1>Interface not built</h1><p>Run <code>npm run build</code> first.</p>', 'text/html; charset=utf-8');
      return;
    }
    if (p === '/' || !extname(p)) p = '/index.html';
    const file = normalize(join(DIST, p));
    if (!file.startsWith(DIST + sep) || !existsSync(file) || !statSync(file).isFile()) {
      send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      return;
    }
    const types: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.ico': 'image/x-icon',
      '.woff2': 'font/woff2',
    };
    res.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
      'Cache-Control': p === '/index.html' ? 'no-store' : 'public, max-age=31536000, immutable',
    });
    res.end(readFileSync(file));
  };

  const lang = (b: any): 'en' | 'zh' => (b?.lang === 'zh' ? 'zh' : 'en');

  const update = updates('doesmith', APP_VERSION, store.root);
  type Handler = (m: RegExpMatchArray, body: any, url: URL) => Promise<unknown> | unknown;
  const routes: [string, RegExp, Handler][] = [
    [
      'GET',
      /^\/api\/info$/,
      () => ({
        version: APP_VERSION,
        dataDir: store.root,
        exportDir: exportDir(),
        desktop: process.env.DOESMITH_DESKTOP === '1',
        platform: process.platform,
        mcp: { command: process.execPath, args: [MCP_ENTRY], env: { DOESMITH_DATA_DIR: store.root } },
      }),
    ],
    ['GET', /^\/api\/update$/, () => update.get()],
    ['POST', /^\/api\/update$/, (_m, b) => (typeof b.auto === 'boolean' ? update.setAuto(b.auto) : b.open === true ? (openPath(update.page), update.get()) : update.check())],
    ['GET', /^\/api\/projects$/, () => store.list()],
    [
      'POST',
      /^\/api\/projects$/,
      (_m, b) => {
        const taken = store.list().map((x) => x.name);
        const unique = (n: string) => {
          if (!taken.includes(n)) return n;
          for (let i = 2; ; i++) if (!taken.includes(`${n} ${i}`)) return `${n} ${i}`;
        };
        const p = emptyProject(unique(String(b.name || (lang(b) === 'zh' ? '新项目' : 'New project')).slice(0, 200)), lang(b) === 'zh');
        const id = store.create(p);
        return { id, rev: store.rev(id) };
      },
    ],
    [
      'POST',
      /^\/api\/projects-import$/,
      (_m, b) => {
        const id = store.create(importFile(b64(b.data, 'file')));
        return { id, rev: store.rev(id) };
      },
    ],
    [
      'POST',
      /^\/api\/projects-example$/,
      (_m, b) => {
        const p = exampleProject(lang(b));
        const taken = store.list().map((x) => x.name);
        let name = p.name;
        for (let i = 2; taken.includes(name); i++) name = `${p.name} ${i}`;
        const id = store.create({ ...p, name });
        return { id, rev: store.rev(id) };
      },
    ],
    ['GET', /^\/api\/projects\/([^/]+)$/, (m) => store.load(m[1])],
    ['GET', /^\/api\/projects\/([^/]+)\/rev$/, (m) => ({ rev: store.rev(m[1]) })],
    // A change from the interface. If someone else (an AI assistant) changed the project since baseRev,
    // the change is applied to the latest version and the whole project is returned so the interface can catch up.
    [
      'POST',
      /^\/api\/projects\/([^/]+)\/change$/,
      (m, b) => {
        const parsed = changeSchema.safeParse(b.change);
        if (!parsed.success) {
          const i = parsed.error.issues[0];
          throw new UserError(`Invalid change (${i?.path.join('.')}: ${i?.message}).`, `修改无效（${i?.path.join('.')}：${i?.message}）。`);
        }
        const before = store.rev(m[1]);
        const r = store.change(m[1], parsed.data as Change);
        return typeof b.baseRev === 'number' && b.baseRev !== before ? { rev: r.rev, project: r.project } : { rev: r.rev };
      },
    ],
    ['DELETE', /^\/api\/projects\/([^/]+)$/, (m) => (store.remove(m[1]), { ok: true })],
    [
      'POST',
      /^\/api\/projects\/([^/]+)\/duplicate$/,
      (m, b) => {
        const p = store.read(m[1]);
        const id = store.create({ ...p, name: `${p.name} ${lang(b) === 'zh' ? '副本' : 'copy'}`.slice(0, 200) });
        return { id, rev: store.rev(id) };
      },
    ],
    // A table of finished runs as columns; the interface turns it into factors, runs and responses
    ['POST', /^\/api\/read-table$/, (_m, b) => ({ columns: importTable(String(b.name ?? ''), b64(b.data, 'file')) })],
    [
      'POST',
      /^\/api\/projects\/([^/]+)\/export$/,
      (m, b) => {
        const kind = String(b.kind) as ExportKind;
        if (!EXPORT_KINDS.includes(kind)) throw new UserError('Unknown export.', '未知的导出类型。');
        const figures = Array.isArray(b.figures) ? b.figures.slice(0, 20).map((f: any) => ({ title: String(f.title ?? '').slice(0, 300), data: b64(f.data, 'image'), w: Number(f.w) || 600, h: Number(f.h) || 450 })) : [];
        const r = makeExport(store.read(m[1]), kind, { lang: lang(b), figures });
        return saveFile(r.fileName, r.data);
      },
    ],
    [
      'POST',
      /^\/api\/save-image$/,
      (_m, b) => {
        const name = String(b.fileName || 'chart').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').slice(0, 120);
        if (b.png) {
          const buf = Buffer.from(String(b.png), 'base64');
          if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47 || buf.length > 30_000_000) throw new UserError('Invalid image.', '图片无效。');
          return saveFile(`${name}.png`, buf);
        }
        const svg = String(b.svg ?? '');
        if (!svg.startsWith('<svg') || svg.length > 5_000_000 || /<script|on\w+=/i.test(svg)) throw new UserError('Invalid chart.', '图表无效。');
        return saveFile(`${name}.svg`, svg);
      },
    ],
    [
      'POST',
      /^\/api\/reveal$/,
      (_m, b) => {
        const p = String(b.path ?? '');
        if (!savedPaths.has(p)) throw new UserError('File not found.', '找不到这个文件。');
        openPath(p, true);
        return { ok: true };
      },
    ],
    ['POST', /^\/api\/open-data-folder$/, () => (openPath(store.root), { ok: true })],
    [
      'POST',
      /^\/api\/selftest$/,
      (_m, b) => {
        if (process.env.DOESMITH_SELFTEST !== '1') throw new UserError('Not found.', '找不到。');
        const line = JSON.stringify({ at: new Date().toISOString(), ...b });
        console.log('[selftest] ' + line);
        appendFileSync(join(store.root, 'selftest.log'), line + '\n');
        return { ok: true };
      },
    ],
  ];

  return createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? '';
      if (!allowedHosts.has(host)) return send(res, 403, { error: 'Forbidden host' });
      const url = new URL(req.url ?? '/', `http://${host}`);
      const method = req.method ?? 'GET';
      if (!url.pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
        return serveStatic(res, url.pathname);
      }
      if (method !== 'GET') {
        const origin = req.headers.origin;
        if (origin && !allowedOrigins.has(origin)) return send(res, 403, { error: 'Forbidden origin' });
        if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 415, { error: 'JSON required' });
      }
      for (const [m, re, h] of routes) {
        if (m !== method) continue;
        const match = url.pathname.match(re);
        if (!match) continue;
        const body = method === 'GET' ? {} : await readBody(req);
        const out = await h(match, body, url);
        return send(res, 200, out);
      }
      send(res, 404, { error: 'Not found' });
    } catch (e: any) {
      if (e instanceof UserError) return send(res, e && (e as any).status ? (e as any).status : 400, { error: e.message, zh: e.zh });
      console.error(e);
      send(res, 500, { error: `Unexpected error: ${e?.message ?? e}`, zh: `意外错误：${e?.message ?? e}` });
    }
  });
}
