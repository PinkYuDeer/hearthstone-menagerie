import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

for (const name of ['start-v2.ps1', 'restart-v2.ps1']) test(`${name} targets only the v2 runner`, async () => {
  const source = await readFile(new URL('../tools/formal-beta/' + name, import.meta.url), 'utf8');
  assert.match(source, /run-v2\.mjs/);
  assert.doesNotMatch(source, /server-lifecycle|Zoo\.Parser\.Worker|PLATFORM_URL/);
  assert.match(source, /formal-beta-v2/);
  assert.match(source, /AuthEnabled/);
});

for (const name of ['start.ps1', 'restart.ps1']) test(`${name} exposes an explicit v2 migration switch`, async () => {
  const source = await readFile(new URL('../tools/formal-beta/' + name, import.meta.url), 'utf8');
  assert.match(source, /IngestV2/);
  assert.match(source, /start-v2\.ps1|restart-v2\.ps1/);
  assert.match(source, /AuthEnabled/);
});
