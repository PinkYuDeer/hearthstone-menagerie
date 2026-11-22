import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { liveRunner } from '#scripts/server/restart-live.mjs';

// The live Windows runner reuses the exact existing arguments. Its process query
// must not corrupt a Chinese beta data-directory while decoding PowerShell.
test('Windows runner discovery: Chinese data-directory survives command-line query unchanged', async t => {
  const directory = 'C:\\临时内测\\动物园里有什么-正式内测\\data\\live';
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    "import { createServer } from 'node:net'; const server = createServer(); "
      + "server.listen(0, '127.0.0.1', () => console.log(server.address().port));",
    'scripts/server/run-v2.mjs', '--auth-enabled', '--data-directory', directory],
  { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(async () => {
    if (child.exitCode === null) {
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }
  });
  const port = await new Promise((accept, reject) => {
    child.once('error', reject);
    child.stdout.once('data', data => accept(Number(data.toString().trim())));
    child.once('exit', code => reject(new Error(`Fixture exited before listening: ${code}`)));
  });
  assert.ok(Number.isInteger(port) && port > 0);
  const runner = liveRunner(port);
  assert.equal(runner.pid, child.pid);
  assert.deepEqual(runner.args, ['--auth-enabled', '--data-directory', directory]);
});
