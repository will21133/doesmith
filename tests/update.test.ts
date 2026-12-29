import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareVersions, updates } from '../app/update.ts';

test('versions are compared as numbers', () => {
  assert.equal(compareVersions('0.1.10', '0.1.9'), 1);
  assert.equal(compareVersions('v0.2.0', '0.10.0'), -1);
  assert.equal(compareVersions('1.0.0', '1.0'), 0);
});
test('nothing is asked until the user wants it; then once a day; the choice is kept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'upd-'));
  try {
    const seen: [string, RequestInit][] = [];
    let time = 1e12;
    let answer: () => Response = () => new Response(JSON.stringify({ tag_name: 'v0.3.0' }));
    const make = () => updates('someapp', '0.2.0', dir, (async (u: string, o: RequestInit) => (seen.push([u, o]), answer())) as unknown as typeof fetch, () => time);
    let u = make();
    assert.deepEqual(await u.get(), { version: '0.2.0', auto: false, latest: null, newer: false, failed: false });
    assert.equal(seen.length, 0);
    assert.equal((await u.check()).newer, true);
    assert.equal(seen[0][0], 'https://api.github.com/repos/will21133/someapp/releases/latest');
    assert.equal(seen[0][1].body, undefined);
    time += 5 * 24 * 3600e3;
    await u.get();
    assert.equal(seen.length, 1);
    await u.setAuto(true);
    u = make();
    await u.get();
    assert.equal(seen.length, 2);
    time += 25 * 3600e3;
    await u.get();
    await u.get();
    assert.equal(seen.length, 3);
    // No connection, a refusal, or nonsense: no error, and what was known stays
    answer = () => { throw new Error('offline'); };
    assert.deepEqual(await u.check(), { version: '0.2.0', auto: true, latest: '0.3.0', newer: true, failed: true });
    answer = () => new Response('{"tag_name":"<b>"}');
    assert.equal((await u.check()).failed, true);
    await u.setAuto(false);
    assert.equal(JSON.parse(readFileSync(join(dir, '.updates.json'), 'utf8')).auto, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
