import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadFormalOracle, ensureFormalOracle } from '../../tools/formal-beta/oracle.mjs';

test('formal Oracle config is isolated, persistent and rejects incomplete/off/foreign settings', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'formal-oracle-config-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  assert.deepEqual(await loadFormalOracle(directory), { enabled: false });
  await assert.rejects(ensureFormalOracle(directory, { required: true }), /配置缺失/);
  assert.deepEqual(await ensureFormalOracle(directory, { required: false }), { enabled: false });
  await mkdir(join(directory, 'oracle'));
  const config = { enabled: true, capOrigin: 'http://127.0.0.1:3305', siteKey: 'fixture',
    secret: 'fixture-only-cap-secret-minimum-16', hashingSecret: 'fixture-only-hashing-secret-minimum-32', trustedProxy: ['127.0.0.1', '::1'] };
  const save = value => writeFile(join(directory, 'oracle/runtime.json'), JSON.stringify(value));
  await save(config); assert.deepEqual(await loadFormalOracle(directory), config);
  for (const invalid of [{ ...config, enabled: false }, { ...config, capOrigin: 'http://127.0.0.1:3300' },
    { ...config, trustedProxy: ['203.0.113.5'] }, { ...config, secret: '' }]) {
    await save(invalid); await assert.rejects(loadFormalOracle(directory));
  }
});
