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
  const logs = (await readdir(config.logDirectory)).filter(name => /^test\.log(?:\.\d+)?$/.test(name)); assert.ok(logs.length > 1 && logs.length <= 6);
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

async function events(config) {
  const names = (await readdir(config.logDirectory)).filter(name => /^test\.events\.jsonl(?:\.\d+)?$/.test(name))
    .sort((a, b) => Number(b.split('.').at(-1)) - Number(a.split('.').at(-1)));
  // Read rotated files oldest first, then the active file.
  const active = names.indexOf('test.events.jsonl');
  if (active >= 0) names.push(...names.splice(active, 1));
  return (await Promise.all(names.map(name => readFile(join(config.logDirectory, name), 'utf8'))))
    .flatMap(text => text.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)));
}

test('structured lifecycle events rotate independently and omit child output, args and environment', async t => {
  const secret = 'supervisor-secret-must-not-appear';
  const { config } = await fixture(t, `console.log('${secret}'); process.exit(7);`);
  config.ports = []; config.args.push(secret);
  assert.deepEqual(await superviseSite(config, { maxStarts: 3, restartDelay: 5 }), { starts: 3, stopped: false });
  const records = await events(config);
  for (const name of ['supervisor_start', 'child_spawn', 'child_exit', 'retry_delay', 'supervisor_exit']) {
    assert.ok(records.some(record => record.event === name), name);
  }
  assert.equal(records.filter(record => record.event === 'child_exit').length, 3);
  assert.equal(records.filter(record => record.event === 'retry_delay').length, 2);
  assert.equal(records.at(-1).event, 'supervisor_exit'); assert.equal(records.at(-1).code, 0);
  assert.ok(!JSON.stringify(records).includes(secret));
  for (const record of records) {
    assert.equal(record.site, 'test'); assert.equal(record.supervisorPid, process.pid);
    assert.ok(!('args' in record) && !('env' in record) && !('message' in record));
  }
  for (const name of (await readdir(config.logDirectory)).filter(name => name.includes('.events.jsonl'))) {
    assert.ok((await stat(join(config.logDirectory, name))).size <= 1024);
  }
});

test('maintenance stop logs IPC shutdown and timeout escalation for only its owned child', { timeout: 10000 }, async t => {
  const { config } = await fixture(t, "process.on('message', () => {}); console.log('ready');");
  config.ports = []; config.logBytes = 4096;
  const running = superviseSite(config, { stopTimeout: 50 });
  await waitFor(async () => (await readFile(join(config.logDirectory, 'test.log'), 'utf8').catch(() => '')).includes('ready'));
  await writeFile(config.stateFile + '.stop', 'stop');
  assert.deepEqual(await running, { starts: 1, stopped: true });
  const records = await events(config);
  assert.ok(records.some(record => record.event === 'maintenance_stop' && record.reason === 'stop_file'));
  assert.ok(records.some(record => record.event === 'child_force_kill' && record.timeoutMs === 50));
  assert.equal(records.at(-1).code, 0);
});

test('structured failures record port and lock conflicts and spawn error codes', async t => {
  const { config } = await fixture(t, ''); config.logBytes = 4096;
  const server = createServer(); await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise(done => server.close(done)));
  config.ports = [server.address().port];
  await assert.rejects(superviseSite(config), /already owned/);
  let records = await events(config);
  assert.ok(records.some(record => record.event === 'port_conflict' && record.code === 'EADDRINUSE'));
  assert.equal(records.at(-1).code, 1);
  await writeFile(config.stateFile + '.lock', JSON.stringify({ pid: process.pid }));
  await assert.rejects(superviseSite(config), /already running/);
  records = await events(config); assert.ok(!records.some(record => record.event === 'lock_conflict'));
  await rm(config.stateFile + '.lock'); config.ports = []; config.node += '.missing';
  await superviseSite(config, { maxStarts: 1 });
  records = await events(config); assert.ok(records.some(record => record.event === 'child_error' && record.code === 'ENOENT'));
  assert.ok(server.listening);
});

test('raw log and state failures stop the owned child and reject instead of reporting successful maintenance', { timeout: 15000 }, async t => {
  for (const operation of ['child_log', 'state']) {
    const { config } = await fixture(t, "process.on('message', m => { if(m.type==='zoo.shutdown') process.exit(0); }); console.log('ready');");
    config.ports = []; config.logBytes = 4096;
    await mkdir(config.logDirectory, { recursive: true });
    await mkdir(operation === 'child_log' ? join(config.logDirectory, 'test.log') : config.stateFile);
    await assert.rejects(superviseSite(config, { stopTimeout: 100 }));
    const records = await events(config);
    assert.ok(records.some(record => record.event === 'io_error' && record.operation === operation));
    assert.equal(records.at(-1).code, 1);
    assert.ok(!(await readdir(config.workspace)).some(name => name.endsWith('.lock')));
    const spawned = records.find(record => record.event === 'child_spawn');
    if (spawned) assert.throws(() => process.kill(spawned.childPid, 0), { code: 'ESRCH' });
  }
});

test('event log failures return nonzero from the CLI and never spawn a child', { timeout: 10000 }, async t => {
  const { root, config } = await fixture(t, "throw new Error('must not run');");
  await mkdir(join(config.logDirectory, 'test.events.jsonl'), { recursive: true });
  const filename = join(root, 'config.json'); await writeFile(filename, JSON.stringify(config));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../../tools/maintenance/supervise-site.mjs', import.meta.url)), '--config', filename],
    { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
  let errors = ''; child.stderr.on('data', data => { errors += data; });
  const code = await new Promise((done, reject) => { child.once('error', reject); child.once('close', done); });
  assert.equal(code, 1); assert.match(errors, /event_log/);
  assert.equal(JSON.parse(await readFile(config.stateFile)).starts, 0);
  assert.ok(!(await readdir(root)).some(name => name.endsWith('.lock')));
});


test('CLI raw-log failure is nonzero while intentional maintenance is zero', { timeout: 15000 }, async t => {
  for (const failLog of [true, false]) {
    const { root, config } = await fixture(t, "process.on('message', m => { if(m.type==='zoo.shutdown') process.exit(0); }); console.log('ready');");
    config.logBytes = 4096;
    const probe = createServer(); await new Promise(done => probe.listen(0, '127.0.0.1', done));
    config.ports = [probe.address().port]; await new Promise(done => probe.close(done));
    await mkdir(config.logDirectory, { recursive: true });
    if (failLog) await mkdir(join(config.logDirectory, 'test.log'));
    const filename = join(root, 'config.json'); await writeFile(filename, JSON.stringify(config));
    const child = spawn(process.execPath, [fileURLToPath(new URL('../../tools/maintenance/supervise-site.mjs', import.meta.url)), '--config', filename],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
    child.stderr.resume();
    const closed = new Promise((done, reject) => { child.once('error', reject); child.once('close', done); });
    if (!failLog) {
      await waitFor(async () => (await readFile(join(config.logDirectory, 'test.log'), 'utf8').catch(() => '')).includes('ready'));
      await writeFile(config.stateFile + '.stop', 'stop');
    }
    assert.equal(await closed, failLog ? 1 : 0);
    assert.equal((await events(config)).at(-1).code, failLog ? 1 : 0);
  }
});

test('event log failure during an active child stops it and rejects without rejection loops', { timeout: 10000 }, async t => {
  const { config } = await fixture(t, "process.on('message', m => { if(m.type==='zoo.shutdown') process.exit(0); }); console.log('ready');");
  config.ports = []; config.logBytes = 4096;
  const controller = new AbortController();
  const running = superviseSite(config, { signal: controller.signal, stopTimeout: 100 });
  await waitFor(async () => (await readFile(join(config.logDirectory, 'test.log'), 'utf8').catch(() => '')).includes('ready'));
  const state = JSON.parse(await readFile(config.stateFile));
  const eventFile = join(config.logDirectory, 'test.events.jsonl');
  // A directory at the event pathname deterministically fails stat/append on all platforms.
  await rm(eventFile); await mkdir(eventFile);
  controller.abort();
  await assert.rejects(running);
  assert.throws(() => process.kill(state.childPid, 0), { code: 'ESRCH' });
  assert.ok(!(await readdir(config.workspace)).some(name => name.endsWith('.lock')));
  assert.equal(JSON.parse(await readFile(config.stateFile)).status, 'failed');
});


test('concurrent lock contenders never write or rotate the active supervisor event files', { timeout: 15000 }, async t => {
  const { root, config } = await fixture(t, "process.on('message', m => { if(m.type==='zoo.shutdown') process.exit(0); }); console.log('ready');");
  config.ports = []; // Direct API fixture; contender only needs a valid nonempty port list for config loading.
  const controller = new AbortController();
  const running = superviseSite(config, { signal: controller.signal, stopTimeout: 100 });
  const finished = running.then(value => ({ value }), error => ({ error }));
  t.after(async () => { controller.abort(); await finished; });
  await waitFor(async () => (await readFile(join(config.logDirectory, 'test.log'), 'utf8').catch(() => '')).includes('ready'));
  const owner = JSON.parse(await readFile(config.stateFile));
  const filename = join(root, 'config.json'); await writeFile(filename, JSON.stringify({ ...config, ports: [65534] }));
  const snapshot = async () => Object.fromEntries(await Promise.all(
    (await readdir(config.logDirectory)).filter(name => name.includes('.events.jsonl'))
      .map(async name => [name, await readFile(join(config.logDirectory, name), 'utf8')])));
  const before = await snapshot();
  // Small event-log limits would rotate repeatedly if rejected processes logged
  // their start/error/exit into the owner's shared file.
  await Promise.all(Array.from({ length: 8 }, async () => {
    const contender = spawn(process.execPath, [fileURLToPath(new URL('../../tools/maintenance/supervise-site.mjs', import.meta.url)), '--config', filename],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    t.after(() => { if (contender.exitCode === null && contender.signalCode === null) contender.kill(); });
    let stderr = ''; contender.stderr.on('data', data => { stderr += data; });
    const code = await new Promise((done, reject) => { contender.once('error', reject); contender.once('close', done); });
    assert.equal(code, 1);
    const records = stderr.trim().split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    assert.ok(records.some(record => record.event === 'lock_conflict'));
    assert.ok(records.every(record => record.supervisorPid === contender.pid));
  }));
  assert.deepEqual(await snapshot(), before);
  assert.equal(JSON.parse(await readFile(config.stateFile)).status, 'running');
  assert.doesNotThrow(() => process.kill(owner.childPid, 0));
  controller.abort();
  assert.deepEqual(await finished, { value: { starts: 1, stopped: true } });
});


test('abort during asynchronous supervisor initialization never starts a child', async t => {
  const { config } = await fixture(t, "throw new Error('must not run');");
  config.ports = [];
  const controller = new AbortController();
  const running = superviseSite(config, { signal: controller.signal, maxStarts: 1 });
  queueMicrotask(() => controller.abort());
  assert.deepEqual(await running, { starts: 0, stopped: true });
  const records = await events(config);
  assert.ok(!records.some(record => record.event === 'child_spawn'));
  assert.ok(records.some(record => record.event === 'maintenance_stop' && record.reason === 'signal'));
  assert.equal(records.at(-1).code, 0);
});
