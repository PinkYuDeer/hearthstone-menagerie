import test from 'node:test';
import assert from 'node:assert/strict';
import { argumentsFromCLI, createServer } from '../../server.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('formal CLI enables refresh coins and retains an explicit rollback switch', () => {
  assert.equal(argumentsFromCLI([]).refreshCoinsEnabled, true);
  assert.equal(argumentsFromCLI(['--refresh-coins', 'off']).refreshCoinsEnabled, false);
  assert.equal(argumentsFromCLI(['--refresh-coins=on']).refreshCoinsEnabled, true);
  assert.equal(argumentsFromCLI(['--persistence', 'legacy']).refreshCoinsEnabled, false);
  assert.equal(argumentsFromCLI(['--refresh-coins', 'on', '--persistence', 'legacy']).refreshCoinsEnabled, true);
  assert.equal(argumentsFromCLI(['--persistence', 'legacy', '--refresh-coins', 'off']).refreshCoinsEnabled, false);
  assert.deepEqual(argumentsFromCLI(['--port', '4217', '--host', '127.0.0.1', '--refresh-coins=off']),
    { port: 4217, host: '127.0.0.1', refreshCoinsEnabled: false });
  assert.throws(() => argumentsFromCLI(['--refresh-coins', 'false']), /刷新币开关须为 on 或 off/);
  assert.throws(() => argumentsFromCLI(['--refresh-coins']), /参数缺少值/);
});

test('preview port zero explicitly disables the preview listener', async t => {
  assert.equal(argumentsFromCLI(['--preview-port', '0']).previewPort, 0);
  assert.equal(argumentsFromCLI(['--preview-port=4198']).previewPort, 4198);
  assert.equal(argumentsFromCLI([]).previewPort, undefined, 'CLI defaults remain assigned only at process entry');
  for (const value of ['-1', '65536', '0.5', 'NaN'])
    assert.throws(() => argumentsFromCLI(['--preview-port', value]), /预览端口/);
  const directory = await mkdtemp(join(tmpdir(), 'zoo-no-preview-'));
  let server;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  server = await createServer({ dataFile: join(directory, 'rooms.json'), previewPort: 0, mengConfig: null });
  assert.equal(server.previewServer, undefined);
});
