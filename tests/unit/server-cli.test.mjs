import test from 'node:test';
import assert from 'node:assert/strict';
import { argumentsFromCLI } from '../../server.mjs';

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
