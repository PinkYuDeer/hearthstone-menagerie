import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runSiteTask } from '../../tools/maintenance/run-site-task.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

async function fixture(t, body) {
  const parent = workPath('tests', 'site-task-runner');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'runner-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'tools/maintenance'), { recursive: true });
  const stateFile = join(root, 'state.json'), starts = join(root, 'starts.txt');
  const configPath = join(root, 'config.json');
  await writeFile(configPath, JSON.stringify({ site: 'test', node: process.execPath, workspace: root,
    logDirectory: root, stateFile, args: ['fixture'], ports: [65534] }));
  await writeFile(join(root, 'tools/maintenance/supervise-site.mjs'), `
import { appendFileSync, readFileSync, existsSync } from 'node:fs';
const starts = ${JSON.stringify(starts)}, stopFile = ${JSON.stringify(stateFile + '.stop')};
appendFileSync(starts, String(process.pid) + '\\n');
const count = readFileSync(starts, 'utf8').trim().split('\\n').length;
${body}
`);
  return { root, configPath, stopFile: stateFile + '.stop', starts,
    count: async () => (await readFile(starts, 'utf8')).trim().split('\n').length };
}
async function waitUntil(check) {
  const until = Date.now() + 5000;
  while (Date.now() < until) {
    if (await check().catch(() => false)) return;
    await delay(10);
  }
  assert.fail('Timed out waiting for fixture');
}

test('task launcher treats supervisor exit zero as maintenance without restarting', async t => {
  const f = await fixture(t, 'process.exit(0);');
  assert.equal(await runSiteTask(f.configPath, { restartDelay: 1 }), 0);
  assert.equal(await f.count(), 1);
});
test('task launcher retries a failed supervisor and stops on recovery', async t => {
  const f = await fixture(t, 'process.exit(count < 3 ? 23 : 0);');
  assert.equal(await runSiteTask(f.configPath, { restartDelay: 1 }), 0);
  assert.equal(await f.count(), 3);
});
test('task launcher enforces five retries and preserves the final nonzero result', async t => {
  const f = await fixture(t, 'process.exit(23);');
  assert.equal(await runSiteTask(f.configPath, { restartDelay: 1 }), 23);
  assert.equal(await f.count(), 6);
});
test('task launcher handles a supervisor spawn error and exhausts its retry policy', async t => {
  const f = await fixture(t, 'process.exit(0);');
  const config = JSON.parse(await readFile(f.configPath, 'utf8'));
  config.workspace = join(f.root, 'missing-workspace');
  await writeFile(f.configPath, JSON.stringify(config));
  assert.equal(await runSiteTask(f.configPath, { restartDelay: 1, maxRetries: 1 }), 1);
  await assert.rejects(readFile(f.starts), { code: 'ENOENT' });
});
test('a terminated supervisor is retried and the recovered supervisor exits cleanly', async t => {
  const f = await fixture(t, "if (count === 1) process.kill(process.pid, 'SIGTERM'); else process.exit(0);");
  assert.equal(await runSiteTask(f.configPath, { restartDelay: 1 }), 0);
  assert.equal(await f.count(), 2);
});
test('maintenance marker during retry delay prevents another start and remains for its owner', async t => {
  const f = await fixture(t, 'process.exit(23);');
  const running = runSiteTask(f.configPath, { restartDelay: 1000 });
  await waitUntil(() => f.count().then(n => n === 1));
  await writeFile(f.stopFile, 'maintenance');
  assert.equal(await running, 0);
  assert.equal(await f.count(), 1);
  assert.ok(await stat(f.stopFile));
});
test('abort asks the running supervisor to close and waits for its process exit', async t => {
  const f = await fixture(t, `setInterval(() => { if (existsSync(stopFile)) process.exit(0); }, 10);`);
  const controller = new AbortController();
  const running = runSiteTask(f.configPath, { signal: controller.signal, restartDelay: 1 });
  await waitUntil(() => f.count().then(n => n === 1));
  const pid = Number((await readFile(f.starts, 'utf8')).trim());
  controller.abort();
  assert.equal(await running, 0);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  assert.equal(await f.count(), 1);
});
test('abort during retry delay prevents another supervisor start', async t => {
  const f = await fixture(t, 'process.exit(23);');
  const controller = new AbortController();
  const running = runSiteTask(f.configPath, { signal: controller.signal, restartDelay: 1000 });
  await waitUntil(() => f.count().then(n => n === 1));
  await delay(100);
  controller.abort();
  assert.equal(await running, 0);
  assert.equal(await f.count(), 1);
});
