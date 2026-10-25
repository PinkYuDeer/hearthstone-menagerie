import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../../', import.meta.url));
const windowsOnly = { skip: process.platform !== 'win32', timeout: 60_000 };
const listenerSource = `
  const net = require('node:net');
  const server = net.createServer(socket => socket.end('launcher-listener-' + process.pid));
  server.listen(0, '127.0.0.1', () => {
    console.log(JSON.stringify({ port: server.address().port, pid: process.pid }));
  });
`;

function track(child, children) {
  const chunks = [];
  const tracked = { child, result: null, error: null };
  child.stdout.on('data', chunk => chunks.push(chunk));
  child.stderr.on('data', chunk => chunks.push(chunk));
  child.on('error', error => { tracked.error = error; });
  child.on('close', (code, signal) => { tracked.result = { code, signal }; });
  tracked.output = () => {
    const bytes = Buffer.concat(chunks);
    // Windows PowerShell can write the active OEM code page to redirected pipes.
    try { return new TextDecoder('utf8', { fatal: true }).decode(bytes); }
    catch { return new TextDecoder('gb18030').decode(bytes); }
  };
  children.push(tracked);
  return tracked;
}

async function until(check, description, tracked, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    if (tracked?.error) throw tracked.error;
    await delay(50);
  }
  assert.fail(`${description}\n${tracked?.output() ?? ''}`);
}

async function stop(tracked) {
  if (!tracked.child.pid || tracked.result) return;
  // Only stop this test-created process and its descendants, never a port lookup.
  const killer = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
    ['/PID', String(tracked.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  await new Promise((resolve, reject) => {
    killer.once('error', reject);
    killer.once('close', resolve);
  });
  await until(() => tracked.result, 'Test-created process did not exit during cleanup', tracked, 5_000);
}

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-windows-launcher-'));
  const children = [];
  t.after(async () => {
    const cleanup = await Promise.allSettled([...children].reverse().map(stop));
    await rm(directory, { recursive: true, force: true });
    for (const result of cleanup) if (result.status === 'rejected') throw result.reason;
  });
  // server.mjs resolves data relative to itself; the copy keeps real data isolated.
  // Startup code imports its real neighbours (lib/tutorial-versions.mjs reads
  // dist/js/tutorial-versions.js, server.mjs reads tools/formal-beta/*), so the isolated
  // copy carries the whole code directories instead of hand-picked files.
  await Promise.all([
    // Entry scripts plus every code directory the server imports while starting.
    '启动赛事.cmd', '启动赛事.ps1', 'server.mjs', 'lib', 'tools/formal-beta', 'dist/js',
    // Real page assets and card catalogs those modules read while loading.
    'dist/index.html', 'dist/auth.html', 'dist/data', 'tools/battle-collector/src/Zoo.Collector.Core/Data',
  ].map(name =>
    cp(join(root, name), join(directory, name), { recursive: true })));
  return { directory, children };
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function listener(resources) {
  const tracked = track(spawn(process.execPath, ['-e', listenerSource], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  }), resources.children);
  const match = await until(() => tracked.output().match(/\{"port":(\d+),"pid":(\d+)\}/), 'TCP listener did not start', tracked);
  assert.equal(Number(match[2]), tracked.child.pid);
  return { process: tracked, port: Number(match[1]), marker: `launcher-listener-${tracked.child.pid}` };
}

function launch(resources, port) {
  // Use cmd.exe's explicit outer quotes so /s /c preserves a Unicode path with spaces.
  const command = `""${join(resources.directory, '启动赛事.cmd')}" -Port ${port} -PreviewPort 0"`;
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path'));
  environment.Path = `${dirname(process.execPath)};${process.env.Path ?? process.env.PATH ?? ''}`;
  environment.ZOO_JOIN_ORIGIN = 'http://localhost';
  return track(spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', command], {
    cwd: resources.directory, env: environment, windowsHide: true,
    windowsVerbatimArguments: true, stdio: ['pipe', 'pipe', 'pipe'],
  }), resources.children);
}

async function readListener(port) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    let value = '';
    socket.setEncoding('utf8');
    socket.setTimeout(2_000, () => socket.destroy(new Error('TCP listener timed out')));
    socket.on('data', chunk => { value += chunk; });
    socket.once('error', reject);
    socket.once('end', () => resolve(value));
  });
}

async function conflictPrompt(launcher, occupied) {
  await until(() => {
    const output = launcher.output();
    return output.includes('端口') && output.includes(String(occupied.port))
      && output.includes(String(occupied.process.child.pid)) && /node\.exe/i.test(output);
  }, 'Conflict prompt must show the port, listener PID, and node.exe', launcher);
  assert.equal(launcher.result, null, 'Launcher must wait for confirmation before stopping the listener');
  assert.equal(await readListener(occupied.port), occupied.marker);
}

async function startedServer(launcher, port) {
  const identity = await until(async () => {
    if (launcher.result) assert.fail(`Launcher exited before the server started: ${JSON.stringify(launcher.result)}\n${launcher.output()}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/auth/me`, { signal: AbortSignal.timeout(1_000) });
      if (response.status === 200) {
        assert.equal(Number(new URL(response.url).port), port, 'The cmd entry must forward the custom port');
        return await response.json();
      }
    } catch {}
    return null;
  }, 'Launched server did not return the authentication status', launcher);
  assert.equal(identity.enabled, true, 'The launcher must keep authentication enabled');
  assert.equal(identity.account, null);
  const home = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2_000) });
  assert.equal(home.status, 200);
  assert.equal(new URL(home.url).pathname, '/auth');
  assert.match(await home.text(), /身份认证/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/info`)).status, 401);
}

test('Windows cmd launcher starts on a custom free port without conflict', windowsOnly, async t => {
  const resources = await fixture(t);
  const script = await readFile(join(resources.directory, '启动赛事.ps1'), 'utf8');
  assert.match(script, /\$Port\s*=\s*4173\b/, 'PowerShell must keep port 4173 as its default');
  const port = await freePort();
  const launcher = launch(resources, port);
  await startedServer(launcher, port);
});

test('Windows cmd launcher keeps the occupied listener alive when confirmation is declined', windowsOnly, async t => {
  const resources = await fixture(t);
  const occupied = await listener(resources);
  const launcher = launch(resources, occupied.port);
  await conflictPrompt(launcher, occupied);
  launcher.child.stdin.write('n\r\n');
  const result = await until(() => launcher.result, 'Launcher did not exit after n', launcher);
  assert.equal(result.signal, null, launcher.output());
  assert.equal(result.code, 1, launcher.output());
  assert.equal(occupied.process.result, null, 'Declining must leave the old process running');
  assert.equal(await readListener(occupied.port), occupied.marker);
});

test('Windows cmd launcher replaces only the confirmed port owner and leaves unrelated listeners running', windowsOnly, async t => {
  const resources = await fixture(t);
  const occupied = await listener(resources);
  const unrelated = await listener(resources);
  assert.notEqual(occupied.port, unrelated.port);
  const launcher = launch(resources, occupied.port);
  await conflictPrompt(launcher, occupied);
  launcher.child.stdin.write('y\r\n');
  await until(() => occupied.process.result, 'Confirmed port owner was not stopped', launcher);
  await startedServer(launcher, occupied.port);
  assert.equal(unrelated.process.result, null, 'A listener on another port must remain running');
  assert.equal(await readListener(unrelated.port), unrelated.marker);
});
