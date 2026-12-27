// The version is written in several places: the program, the installers and the citation file must agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_VERSION } from '../core/model.ts';

test('one version everywhere', () => {
  const read = (p: string) => readFileSync(join(import.meta.dirname, '..', p), 'utf8');
  assert.equal(APP_VERSION, JSON.parse(read('package.json')).version);
  assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).version, APP_VERSION);
  assert.equal(JSON.parse(read('package-lock.json')).version, APP_VERSION);
  assert.equal(read('CITATION.cff').match(/^version: "?([\d.]+)/m)?.[1], APP_VERSION);
});
