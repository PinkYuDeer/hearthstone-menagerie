import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir, stat, rename, rm, appendFile } from 'node:fs/promises';
import { resolve, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnection } from 'node:net';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { inspectRuntime, MIN_NODE_MAJOR } from './check-runtime.mjs';

async function portInUse(port) {
  return new Promise(accept => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const done = value => { socket.destroy(); accept(value); };
    socket.once('connect', () => done(true)); socket.once('error', () => done(false));
    socket.setTimeout(1000, () => done(true));
  });
}

const qualified = value => typeof value === 'string' && isAbsolute(value)
  && (process.platform !== 'win32' || /^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+[\\/])/i.test(value));
export async function loadSiteConfig(filename) {
  if (!qualified(filename)) throw new Error('Use an absolute fully qualified configuration path');
  const config = JSON.parse(await readFile(filename, 'utf8'));
  if (!['main', 'beta', 'test'].includes(config.site) || ![config.workspace, config.node, config.logDirectory, config.stateFile].every(qualified)
      || !Array.isArray(config.args) || !config.args.length || config.args.some(arg => typeof arg !== 'string')
      || !Array.isArray(config.ports) || !config.ports.length || config.ports.some(port => !Number.isInteger(port) || port < 1 || port > 65535)
      || (config.logBytes !== undefined && (!Number.isInteger(config.logBytes) || config.logBytes < 256))) throw new Error('Invalid site supervisor configuration');
  if (!inspectRuntime(config.node).supported) throw new Error(`Supervisor requires Node ${MIN_NODE_MAJOR}+`);
  return config;
}

const alive = pid => {
  if (!Number.isInteger(pid) || pid < 1) throw new Error('Invalid supervisor lock; inspect it before recovery');
  try { process.kill(pid, 0); return true; } catch (error) { if (error.code === 'ESRCH') return false; throw error; }
};

async function acquireLock(filename) {
  const content = JSON.stringify({ pid: process.pid, id: randomUUID(), startedAt: new Date().toISOString() });
  try { await writeFile(filename, content, { flag: 'wx' }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    // Serialize stale-lock recovery. Never stop a process discovered in a file.
    const recovery = filename + '.recovery';
    await writeFile(recovery, String(process.pid), { flag: 'wx' });
    try {
      const previous = await readFile(filename, 'utf8');
      if (alive(JSON.parse(previous).pid)) throw new Error('Site supervisor is already running');
      await rm(filename); await writeFile(filename, content, { flag: 'wx' });
    } finally { await rm(recovery, { force: true }); }
  }
  return async () => {
    if (await readFile(filename, 'utf8') !== content) throw new Error('Supervisor lock ownership changed');
    await rm(filename);
  };
}

export async function superviseSite(config, { signal, maxStarts = Infinity, restartDelay = 500, stopTimeout = 10000 } = {}) {
  await mkdir(config.logDirectory, { recursive: true }); await mkdir(dirname(config.stateFile), { recursive: true });
  const unlock = await acquireLock(config.stateFile + '.lock'), stop = config.stateFile + '.stop';
  let child, stopTimer, stopping = signal?.aborted ?? false, starts = 0, failureCount = 0, logQueue = Promise.resolve();
  const filename = join(config.logDirectory, config.site + '.log'), limit = config.logBytes ?? 5 * 1024 * 1024;
  const stopChild = () => {
    stopping = true;
    const target = child;
    if (!target || target.exitCode !== null || target.signalCode !== null || stopTimer) return;
    if (target.connected) target.send({ type: 'zoo.shutdown' }, () => {});
    stopTimer = setTimeout(() => { if (target.exitCode === null && target.signalCode === null) target.kill(); }, stopTimeout);
    stopTimer.unref();
  };
  async function log(bytes) {
    let size = 0; try { size = (await stat(filename)).size; } catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (let offset = 0; offset < bytes.length;) {
      if (size >= limit) {
        await rm(filename + '.5', { force: true });
        for (let index = 4; index >= 0; index--) await rename(filename + (index ? '.' + index : ''), filename + '.' + (index + 1)).catch(error => { if (error.code !== 'ENOENT') throw error; });
        size = 0;
      }
      const end = Math.min(bytes.length, offset + limit - size);
      await appendFile(filename, bytes.subarray(offset, end)); size += end - offset; offset = end;
    }
  }
  const append = data => {
    logQueue = logQueue.then(() => log(data)).catch(error => { stopChild(); console.error('Site log failed:', error.code ?? error.message); });
  };
  const state = async extra => {
    const temp = config.stateFile + '.' + process.pid + '.tmp';
    await writeFile(temp, JSON.stringify({ site: config.site, supervisorPid: process.pid, childPid: child?.pid ?? null, starts, updatedAt: new Date().toISOString(), ...extra }, null, 2));
    await rename(temp, config.stateFile);
  };
  signal?.addEventListener('abort', stopChild, { once: true });
  const timer = setInterval(() => { void stat(stop).then(stopChild, error => { if (error.code !== 'ENOENT') stopChild(); }); }, 250);
  timer.unref();
  try {
    if (await stat(stop).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) stopping = true;
    while (!stopping && starts < maxStarts) {
      for (const port of config.ports) if (await portInUse(port)) throw new Error(`Site port ${port} is already owned by another process`);
      if (stopping) break;
      const startedAt = Date.now(); starts++;
      const env = { ...process.env, ZOO_NODE_PATH: config.node };
      const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
      env[pathKey] = dirname(config.node) + (process.platform === 'win32' ? ';' : ':') + (env[pathKey] ?? '');
      child = spawn(config.node, config.args, { cwd: config.workspace, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      // Install failure handlers before the first await: ENOENT can arrive immediately.
      const exited = new Promise(accept => {
        child.once('close', (code, exitSignal) => accept({ code, signal: exitSignal }));
        child.once('error', error => accept({ error: error.code ?? error.message }));
      });
      child.stdout.on('data', append); child.stderr.on('data', append);
      try { await state({ status: 'running' }); } catch (error) { stopChild(); await exited; throw error; }
      const result = await exited;
      clearTimeout(stopTimer); stopTimer = null;
      await logQueue;
      await state({ status: stopping ? 'stopped' : 'exited', ...result }); child = null;
      if (stopping || starts >= maxStarts) break;
      failureCount = Date.now() - startedAt > 60000 ? 0 : failureCount + 1;
      const until = Date.now() + Math.min(30000, restartDelay * 2 ** Math.min(failureCount, 6));
      while (!stopping && Date.now() < until) await delay(Math.min(250, until - Date.now()));
    }
  } finally {
    clearInterval(timer); clearTimeout(stopTimer); signal?.removeEventListener('abort', stopChild);
    await logQueue;
    try { await state({ status: 'stopped' }); }
    finally { await unlock(); await rm(stop, { force: true }); }
  }
  return { starts, stopped: stopping };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args[0] !== '--config' || !args[1] || args.length > 3 || (args[2] && !['--check', '--stop'].includes(args[2]))) throw new Error('Use --config ABSOLUTE_JSON [--check|--stop]');
    const config = await loadSiteConfig(args[1]);
    if (args[2] === '--check') console.log(JSON.stringify({ site: config.site, node: config.node, ports: config.ports, valid: true }));
    else if (args[2] === '--stop') await writeFile(config.stateFile + '.stop', new Date().toISOString());
    else {
      const controller = new AbortController();
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => controller.abort());
      await superviseSite(config, { signal: controller.signal });
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
