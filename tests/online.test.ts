// The stand-ins for Node in the online version must behave like Node itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodePath from 'node:path/posix';
import * as nodeFs from 'node:fs';
import * as zlib from 'node:zlib';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as P from '../online/platform.ts';

test('paths', () => {
  const a = ['/a/b/../c', 'a//b/./c', '/', '', '.', '../x', '/../x', 'a/b/', '/a/b.tar.gz', '.hidden', 'x.', '/data/图 1.csv', 'a/../..'];
  for (const p of a) {
    for (const f of ['normalize', 'dirname', 'basename', 'extname'] as const) assert.equal((P as any)[f](p), (nodePath as any)[f](p), `${f}(${p})`);
    for (const q of a) assert.equal(P.join(p, q), nodePath.join(p, q), `join(${p}, ${q})`);
  }
  assert.equal(P.resolve('/a', 'b', '../c'), '/a/c');
  assert.equal(P.basename('/a/b.txt', '.txt'), 'b');
});

test('files', () => {
  const real = mkdtempSync(nodePath.join(tmpdir(), 'disk-'));
  const run = (fs: any, root: string) => {
    const out: unknown[] = [], j = (p: string) => `${root}/${p}`;
    const say = (f: () => unknown) => { try { out.push(f()); } catch (e: any) { out.push(e.code); } };
    say(() => fs.mkdirSync(j('x/y'), { recursive: true }) && 0);
    say(() => fs.writeFileSync(j('x/y/a.json'), '{"é":"中"}'));
    say(() => fs.writeFileSync(j('x/b.bin'), new Uint8Array([1, 2, 255])));
    say(() => fs.readFileSync(j('x/y/a.json'), 'utf8'));
    say(() => [...fs.readFileSync(j('x/b.bin'))]);
    say(() => fs.readdirSync(j('x')).sort());
    say(() => fs.renameSync(j('x/b.bin'), j('x/c.bin')));
    say(() => fs.existsSync(j('x/b.bin')));
    say(() => fs.statSync(j('x/c.bin')).size);
    say(() => fs.statSync(j('x')).isDirectory());
    say(() => fs.readFileSync(j('nothing')));
    say(() => fs.renameSync(j('x/y'), j('x/z')));
    say(() => fs.readdirSync(j('x/z')));
    say(() => fs.copyFileSync(j('x/c.bin'), j('x/z/c.bin')));
    say(() => fs.rmSync(j('nothing'), { force: true }));
    say(() => fs.rmSync(j('nothing')));
    say(() => fs.rmdirSync(j('x/z')));
    say(() => fs.rmSync(j('x'), { recursive: true }));
    say(() => fs.existsSync(j('x/z/c.bin')));
    return out;
  };
  P.mkdirSync('/t');
  assert.deepEqual(run(P, '/t').slice(1), run(nodeFs, real).slice(1));
});

test('compression', () => {
  const text = Buffer.from('spam spam 鸡蛋 spam '.repeat(500));
  assert.deepEqual(Buffer.from(P.inflateRawSync(zlib.deflateRawSync(text))), text);
  assert.deepEqual(Buffer.from(P.inflateSync(zlib.deflateSync(text))), text);
  assert.deepEqual(zlib.inflateRawSync(P.deflateRawSync(text)), text);
  assert.deepEqual(zlib.inflateSync(P.deflateSync(text)), text);
  assert.equal(P.crc32(text), zlib.crc32(text));
});
