// Project files on disk. One JSON file per project: <data dir>/<id>.doesmith
// - Writes are atomic (temp file + rename) and serialised across processes with a lock folder, because the
//   interface's service and an AI assistant's MCP server can both change a project at the same time.
// - Changes are applied to the latest version on disk (see applyChange), so they never overwrite each other.
// - A backup copy is kept at most every 10 minutes (the last 20); deleted projects go to a .trash folder.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync, rmSync, copyFileSync, rmdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptyProject, parseProject, applyChange, isEmptyChange, UserError, FILE_EXT, type Project, type Change } from '../core/model.ts';

const SELF = fileURLToPath(import.meta.url);
/** Repository root in development; the resources folder in the desktop app. */
export const APP_ROOT = process.env.DOESMITH_APP_ROOT || join(dirname(SELF), '..');

export function defaultDataDir() {
  return resolve(process.env.DOESMITH_DATA_DIR || join(homedir(), 'Documents', 'DOEsmith'));
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface ProjectInfo {
  id: string;
  name: string;
  modified: number;
  factors: number;
  runs: number;
  /** Runs with every response filled in */
  done: number;
  responses: number;
  design: string | null;
  rev: number;
}

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export class Store {
  root: string;
  private cache = new Map<string, { mtime: number; size: number; project: Project; rev: number }>();
  constructor(root = defaultDataDir()) {
    this.root = resolve(root);
    mkdirSync(root, { recursive: true });
  }

  private file(id: string) {
    if (!ID.test(id)) throw new UserError('Invalid project id.', '项目编号不正确。');
    return join(this.root, id + FILE_EXT);
  }

  exists(id: string) {
    return ID.test(id) && existsSync(this.file(id));
  }

  private hash(buf: Buffer) {
    let h = 0x811c9dc5;
    for (let i = 0; i < buf.length; i++) h = Math.imul(h ^ buf[i], 0x01000193);
    return (h >>> 0) * 1024 + (buf.length % 1024);
  }

  /** Read with the revision (hash of the file); cached by modification time and size. */
  load(id: string): { project: Project; rev: number } {
    const file = this.file(id);
    let st;
    try {
      st = statSync(file);
    } catch {
      throw new UserError('Project not found.', '找不到这个项目。');
    }
    const c = this.cache.get(id);
    if (c && c.mtime === st.mtimeMs && c.size === st.size) return { project: c.project, rev: c.rev };
    let buf: Buffer;
    for (let i = 0; ; i++) {
      try {
        buf = readFileSync(file);
        break;
      } catch (e: any) {
        if (i >= 50 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
        sleep(20);
      }
    }
    let raw: unknown;
    try {
      raw = JSON.parse(buf.toString('utf8'));
    } catch {
      throw new UserError('The project file is damaged and cannot be read. Backups are in the .backups folder of the data folder.', '项目文件已损坏，无法读取。数据文件夹的 .backups 文件夹里有备份。');
    }
    const project = parseProject(raw);
    const rev = this.hash(buf);
    this.cache.set(id, { mtime: st.mtimeMs, size: st.size, project, rev });
    return { project, rev };
  }

  read(id: string): Project {
    return this.load(id).project;
  }

  rev(id: string): number {
    return this.load(id).rev;
  }

  list(): ProjectInfo[] {
    const out: ProjectInfo[] = [];
    for (const f of readdirSync(this.root)) {
      if (!f.endsWith(FILE_EXT)) continue;
      const id = f.slice(0, -FILE_EXT.length);
      if (!ID.test(id)) continue;
      try {
        const { project: p, rev } = this.load(id);
        const done = p.responses.length ? p.runs.filter((r) => p.responses.every((q) => typeof q.values[r.id] === 'number')).length : 0;
        out.push({ id, name: p.name, modified: Math.floor(statSync(join(this.root, f)).mtimeMs), factors: p.factors.length, runs: p.runs.length, done, responses: p.responses.length, design: p.design?.kind ?? null, rev });
      } catch {
        /* skip unreadable files */
      }
    }
    return out.sort((a, b) => b.modified - a.modified);
  }

  /** Run fn while holding the project's lock (a folder; stale locks older than 10 s are broken). */
  private locked<T>(id: string, fn: () => T): T {
    const lock = this.file(id) + '.lock';
    const t0 = Date.now();
    for (;;) {
      try {
        mkdirSync(lock);
        break;
      } catch (e: any) {
        if (e.code !== 'EEXIST') throw e;
        try {
          if (Date.now() - statSync(lock).mtimeMs > 10_000) rmdirSync(lock);
        } catch {
          /* gone already */
        }
        if (Date.now() - t0 > 15_000) throw new UserError('The project is busy. Try again.', '项目正忙，请重试。');
        sleep(15);
      }
    }
    try {
      return fn();
    } finally {
      try {
        rmdirSync(lock);
      } catch {
        /* ignore */
      }
    }
  }

  private writeFile(id: string, p: Project): number {
    const file = this.file(id);
    const valid = parseProject(p);
    const data = Buffer.from(JSON.stringify(valid));
    this.backup(id);
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    writeFileSync(tmp, data);
    // Windows refuses to replace a file another process is reading at that moment: try again briefly
    for (let i = 0; ; i++) {
      try {
        renameSync(tmp, file);
        break;
      } catch (e: any) {
        if (i >= 50 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) {
          rmSync(tmp, { force: true });
          throw e;
        }
        sleep(20);
      }
    }
    const st = statSync(file);
    const rev = this.hash(data);
    this.cache.set(id, { mtime: st.mtimeMs, size: st.size, project: valid, rev });
    return rev;
  }

  private backup(id: string) {
    const file = this.file(id);
    if (!existsSync(file)) return;
    const dir = join(this.root, '.backups', id);
    mkdirSync(dir, { recursive: true });
    const list = readdirSync(dir).filter((f) => f.endsWith(FILE_EXT)).sort();
    const last = list[list.length - 1];
    if (last && Date.now() - statSync(join(dir, last)).mtimeMs < 10 * 60_000) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    copyFileSync(file, join(dir, `${stamp}${FILE_EXT}`));
    for (const f of list.slice(0, Math.max(0, list.length + 1 - 20))) rmSync(join(dir, f), { force: true });
  }

  /** Replace the whole project (import, restore). */
  write(id: string, p: Project): number {
    return this.locked(id, () => this.writeFile(id, p));
  }

  /** Apply a change to the latest version. Returns the new revision, the project and the inverse change. */
  change(id: string, ch: Change): { rev: number; project: Project; inverse: Change } {
    return this.locked(id, () => {
      const { project, rev } = this.load(id);
      if (isEmptyChange(ch)) return { rev, project, inverse: {} };
      const r = applyChange(project, ch);
      const next = this.writeFile(id, r.project);
      return { rev: next, project: this.cache.get(id)!.project, inverse: r.inverse };
    });
  }

  /** Read, compute a change from the current project, apply it, all under the lock. */
  update<T>(id: string, fn: (p: Project) => { change: Change; result: T }): { rev: number; project: Project; result: T } {
    return this.locked(id, () => {
      const { project, rev } = this.load(id);
      const { change, result } = fn(project);
      if (isEmptyChange(change)) return { rev, project, result };
      const r = applyChange(project, change);
      const next = this.writeFile(id, r.project);
      return { rev: next, project: this.cache.get(id)!.project, result };
    });
  }

  create(p: Project = emptyProject()): string {
    const id = `d${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
    this.write(id, p);
    return id;
  }

  remove(id: string) {
    const file = this.file(id);
    if (!existsSync(file)) throw new UserError('Project not found.', '找不到这个项目。');
    const trash = join(this.root, '.trash');
    mkdirSync(trash, { recursive: true });
    this.locked(id, () => renameSync(file, join(trash, `${id}-${Date.now()}${FILE_EXT}`)));
    this.cache.delete(id);
    const old = readdirSync(trash)
      .filter((f) => f.endsWith(FILE_EXT))
      .map((f) => ({ f, t: statSync(join(trash, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
      .slice(50);
    for (const { f } of old) rmSync(join(trash, f), { force: true });
  }
}
