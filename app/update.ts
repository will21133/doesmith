// Is there a newer version? Asked only when the user clicks, or once a day when they switched that on.
// The request goes to GitHub, carries nothing but the name of the app, and nothing is downloaded or installed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface UpdateState {
  version: string;
  /** Ask once a day when the app is opened. Off until the user switches it on. */
  auto: boolean;
  latest: string | null;
  newer: boolean;
  /** The last question got no answer */
  failed: boolean;
}

/** 1 when a is newer than b, −1 when older, 0 when equal ("0.1.10" is newer than "0.1.9"). */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.replace(/^v/, '').split('-')[0].split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) ? 1 : -1;
  return 0;
}

const DAY = 24 * 3600 * 1000;

export function updates(app: string, version: string, dir: string, ask: typeof fetch = fetch, now = Date.now) {
  const file = join(dir, '.updates.json');
  const page = `https://github.com/will21133/${app}/releases/latest`;
  const saved: { auto: boolean; asked: number; latest: string | null } = { auto: false, asked: 0, latest: null };
  try {
    const s = JSON.parse(readFileSync(file, 'utf8'));
    if (s.auto === true) saved.auto = true;
    if (Number.isFinite(s.asked)) saved.asked = s.asked;
    if (/^\d+\.\d+\.\d+$/.test(s.latest)) saved.latest = s.latest;
  } catch {
    /* first use */
  }
  let failed = false;
  const write = () => {
    try {
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify(saved));
    } catch {
      /* a read-only folder: the choice lasts until the app is closed */
    }
  };
  const state = (): UpdateState => ({ version, auto: saved.auto, latest: saved.latest, newer: !!saved.latest && compareVersions(saved.latest, version) > 0, failed });
  const check = async (): Promise<UpdateState> => {
    try {
      const r = await ask(`https://api.github.com/repos/will21133/${app}/releases/latest`, { headers: { 'User-Agent': app, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
      const tag = r.ok ? String(((await r.json()) as { tag_name?: unknown }).tag_name ?? '').replace(/^v/, '') : '';
      failed = !/^\d+\.\d+\.\d+$/.test(tag);
      if (!failed) saved.latest = tag;
    } catch {
      failed = true;
    }
    // Asked, answered or not: without a connection the next try is tomorrow, not at every click
    saved.asked = now();
    write();
    return state();
  };
  return {
    page,
    /** What is known; asks only when switched on and the last question is a day old */
    get: () => (saved.auto && Math.abs(now() - saved.asked) >= DAY ? check() : Promise.resolve(state())),
    check,
    setAuto(on: boolean) {
      saved.auto = on;
      write();
      return on ? check() : Promise.resolve(state());
    },
  };
}
