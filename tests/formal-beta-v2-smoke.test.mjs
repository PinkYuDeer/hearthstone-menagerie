import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

test('formal beta v2 smoke entry is independent of the legacy platform runner', () => {
  const result = spawnSync(process.execPath, [resolve('tools/formal-beta/smoke-v2.mjs'), '--check'], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  const value = JSON.parse(result.stdout);
  assert.equal(value.architecture, 'ingest-v2');
  assert.equal(value.ingestPort, 4182);
});
