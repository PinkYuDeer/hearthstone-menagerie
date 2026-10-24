import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, readdir, stat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { superviseSite, loadSiteConfig } from '../../tools/maintenance/supervise-site.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

async function fixture(t, body) {
  const parent = process.platform === 'win32' ? workPath('tests') : join(tmpdir(), 'zoo-work/tests');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'supervisor-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = join(root, 'child.mjs'); await writeFile(script, body);
  const config = { site: 'test', workspace: root, node: process.execPath, logDirectory: join(root, 'logs'), stateFile: join(root, 'state.json'), args: [script], ports: [65534], logBytes: 256 };
  return { root, config };
}

async function waitFor(predicate) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) { if (await predicate()) return; await delay(20); }
  throw new Error('Timed out waiting for isolated supervisor');
}

test('supervisor restarts its own crashing child, bounds logs, then removes its lock', async t => {
  const { root, config } = await fixture(t, "console.log('x'.repeat(900)); process.exit(7);");
  config.ports = []; // No service socket in this isolated worker fixture.
  assert.deepEqual(await superviseSite(config, { maxStarts: 3, restartDelay: 5 }), { starts: 3, stopped: false });
  const report = JSON.parse(await readFile(config.stateFile)); assert.equal(report.starts, 3); assert.equal(report.status, 'stopped');
  const logs = await readdir(config.logDirectory); assert.ok(logs.length > 1 && logs.length <= 6);
  for (const name of logs) assert.ok((await stat(join(config.logDirectory, name))).size <= 256);
  assert.ok(!(await readdir(root)).some(name => name.endsWith('.lock')));
});

test('supervisor stops gracefully by IPC and recovers a proven dead-owner lock', async t => {
  const { root, config } = await fixture(t, "process.on('message', m => { if(m.type==='zoo.shutdown') { console.log('graceful'); process.exit(0); } }); console.log('ready');");
  config.ports = [];
  // A previous child that has exited supplies a real dead PID rather than a guess.
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const ended = spawn(process.execPath, ['-e', ''], { windowsHide: true }); const oldPid = ended.pid; await once(ended, 'close');
  await writeFile(config.stateFile + '.lock', JSON.stringify({ pid: oldPid }));
  const running = superviseSite(config, { stopTimeout: 1000 });
  await waitFor(async () => (await readFile(join(config.logDirectory, 'test.log'), 'utf8').catch(() => '')).includes('ready'));
  await writeFile(config.stateFile + '.stop', 'stop');
  assert.deepEqual(await running, { starts: 1, stopped: true });
  assert.match(await readFile(join(config.logDirectory, 'test.log'), 'utf8'), /graceful/);
  assert.ok(!(await readdir(root)).some(name => name.endsWith('.lock') || name.endsWith('.stop')));
});

test('supervisor refuses occupied ports and live-owner locks without stopping their owners', async t => {
  const { config } = await fixture(t, "throw new Error('must never run');");
  const server = createServer(); await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise(done => server.close(done)));
  config.ports = [server.address().port];
  await assert.rejects(superviseSite(config), /already owned/);
  assert.ok(server.listening);
  await writeFile(config.stateFile + '.lock', JSON.stringify({ pid: process.pid }));
  await assert.rejects(superviseSite(config), /already running/);
  assert.ok(server.listening);
});

test('pre-aborted supervisor never starts a child; missing runtime spawn is handled', async t => {
  const { config } = await fixture(t, "throw new Error('must never run');");
  config.ports = [];
  const controller = new AbortController(); controller.abort();
  assert.deepEqual(await superviseSite(config, { signal: controller.signal }), { starts: 0, stopped: true });
  config.node += '.missing';
  assert.deepEqual(await superviseSite(config, { maxStarts: 1 }), { starts: 1, stopped: false });
});

test('supervisor configuration checks absolute paths and Node 26+ before touching a service', async t => {
  const { root, config } = await fixture(t, ''); const filename = join(root, 'config.json');
  await writeFile(filename, JSON.stringify({ ...config, workspace: 'relative' }));
  await assert.rejects(loadSiteConfig(filename), /Invalid/);
  await assert.rejects(loadSiteConfig('config.json'), /absolute/);
  if (process.platform === 'win32') {
    for (const property of ['workspace', 'node', 'logDirectory', 'stateFile']) {
      await writeFile(filename, JSON.stringify({ ...config, [property]: '\\zoo-relative' }));
      await assert.rejects(loadSiteConfig(filename), /Invalid/);
    }
  }
  await writeFile(filename, JSON.stringify(config));
  if (Number(process.versions.node.split('.')[0]) >= 26) assert.equal((await loadSiteConfig(filename)).node, process.execPath);
  else await assert.rejects(loadSiteConfig(filename), /Node 26\+/);
});

test('real site CLI releases preview and exits nonzero when its main listen fails', { timeout: 15000 }, async t => {
  const { root } = await fixture(t, '');
  const occupied = createServer(); await new Promise(done => occupied.listen(0, '127.0.0.1', done));
  t.after(() => new Promise(done => occupied.close(done)));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../../server.mjs', import.meta.url)),
    '--port', String(occupied.address().port), '--host', '127.0.0.1', '--preview-port', '0', '--data-file', join(root, 'rooms.json')],
  { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
  let errors = ''; child.stderr.on('data', data => { errors += data; });
  const code = await new Promise((done, reject) => { child.once('error', reject); child.once('close', done); });
  assert.equal(code, 1); assert.match(errors, /EADDRINUSE/); assert.ok(occupied.listening);
});
