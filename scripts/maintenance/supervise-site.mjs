import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir, stat, rename, rm, appendFile } from 'node:fs/promises';
import { resolve, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnection } from 'node:net';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { inspectRuntime, MIN_NODE_MAJOR } from "#scripts/checks/check-runtime.mjs";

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
      if (alive(JSON.parse(previous).pid)) throw codedError('Site supervisor is already running', 'SUPERVISOR_LOCKED');
      await rm(filename); await writeFile(filename, content, { flag: 'wx' });
    } finally { await rm(recovery, { force: true }); }
  }
  return async () => {
    if (await readFile(filename, 'utf8') !== content) throw new Error('Supervisor lock ownership changed');
    await rm(filename);
  };
}

// Raw child output and structured events use separate bounded files. Events never
// accept arbitrary error messages, arguments, environment values or child output.
async function rotateLog(filename, limit, bytes, wholeRecord = false) {
  let size = 0;
  try { size = (await stat(filename)).size; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  for (let offset = 0; offset < bytes.length;) {
    if (size >= limit || (wholeRecord && size && size + bytes.length > limit)) {
      await rm(filename + '.5', { force: true });
      for (let index = 4; index >= 0; index--) {
        await rename(filename + (index ? '.' + index : ''), filename + '.' + (index + 1))
          .catch(error => { if (error.code !== 'ENOENT') throw error; });
      }
      size = 0;
    }
    const end = wholeRecord ? bytes.length : Math.min(bytes.length, offset + limit - size);
    await appendFile(filename, bytes.subarray(offset, end)); size += end - offset; offset = end;
  }
}

const errorCode = error => /^[A-Z][A-Z0-9_]{0,63}$/.test(error?.code ?? '') ? error.code : 'SUPERVISOR_FAILURE';
const codedError = (message, code) => Object.assign(new Error(message), { code });

export async function superviseSite(config, { signal, maxStarts = Infinity, restartDelay = 500, stopTimeout = 10000 } = {}) {
  let child, childClosed, stopTimer, unlock, timer, fatal, eventLogFailed = false, ownsLock = false;
  let stopping = signal?.aborted ?? false, starts = 0, failureCount = 0, rawLogFailed = false, logQueue = Promise.resolve();
  const stop = config.stateFile + '.stop';
  const filename = join(config.logDirectory, config.site + '.log');
  const eventFilename = join(config.logDirectory, config.site + '.events.jsonl');
  const limit = config.logBytes ?? 5 * 1024 * 1024;
  // At least 1 KiB keeps each JSON event intact even with a tiny raw-log limit.
  const eventLimit = Math.max(1024, limit);
  const event = (name, fields = {}) => {
    const record = Buffer.from(JSON.stringify({ time: new Date().toISOString(), event: name,
      site: config.site, supervisorPid: process.pid, starts, ...fields }) + '\n');
    // Rejected contenders must never rotate the active owner's shared log files.
    if (!ownsLock) { console.error(record.toString().trimEnd()); return; }
    if (eventLogFailed) return;
    logQueue = logQueue.then(() => { if (!eventLogFailed) return rotateLog(eventFilename, eventLimit, record, true); }).catch(error => {
      eventLogFailed = true;
      fail(error, 'event_log');
    });
  };
  const stopChild = (reason = 'maintenance') => {
    if (!stopping) event('maintenance_stop', { reason });
    stopping = true;
    const target = child;
    if (!target || target.exitCode !== null || target.signalCode !== null || stopTimer) return;
    if (target.connected) {
      try { target.send({ type: 'zoo.shutdown' }, error => { if (error) event('child_ipc_error', { code: errorCode(error) }); }); }
      catch (error) { event('child_ipc_error', { code: errorCode(error) }); }
    }
    stopTimer = setTimeout(() => {
      if (target.exitCode === null && target.signalCode === null) {
        event('child_force_kill', { childPid: target.pid, timeoutMs: stopTimeout });
        target.kill('SIGKILL');
      }
    }, stopTimeout);
    stopTimer.unref();
  };
  const fail = (error, operation) => {
    fatal ??= error;
    // Deliberately avoid error.message: OS messages can contain command arguments.
    console.error('Site supervisor failed:', operation, errorCode(error));
    if (operation !== 'event_log') event('io_error', { operation, code: errorCode(error) });
    stopChild('failure');
  };
  const append = data => {
    if (rawLogFailed) return;
    logQueue = logQueue.then(() => { if (!rawLogFailed) return rotateLog(filename, limit, data); }).catch(error => {
      rawLogFailed = true; fail(error, 'child_log');
    });
  };
  const state = async extra => {
    const temp = config.stateFile + '.' + process.pid + '.tmp';
    try {
      await writeFile(temp, JSON.stringify({ site: config.site, supervisorPid: process.pid, childPid: child?.pid ?? null, starts, updatedAt: new Date().toISOString(), ...extra }, null, 2));
      await rename(temp, config.stateFile);
    } catch (error) { fail(error, 'state'); throw error; }
    finally { await rm(temp, { force: true }).catch(error => fail(error, 'state_cleanup')); }
  };
  const abort = () => stopChild('signal');
  let thrown;
  try {
    await mkdir(config.logDirectory, { recursive: true });
    await mkdir(dirname(config.stateFile), { recursive: true });
    try { unlock = await acquireLock(config.stateFile + '.lock'); ownsLock = true; }
    catch (error) { event('lock_conflict', { code: errorCode(error) }); throw error; }
    event('supervisor_start');
    signal?.addEventListener('abort', abort, { once: true });
    // An abort during asynchronous directory/lock initialization is not replayed
    // by addEventListener, so recheck after installing the listener.
    if (signal?.aborted) stopChild('signal');
    timer = setInterval(() => {
      void stat(stop).then(() => stopChild('stop_file'), error => { if (error.code !== 'ENOENT') fail(error, 'stop_check'); });
    }, 250);
    timer.unref();
    if (await stat(stop).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) stopChild('stop_file');
    if (stopping) event('maintenance_stop', { reason: signal?.aborted ? 'signal' : 'stop_file' });
    await logQueue;
    if (fatal) throw fatal;
    while (!stopping && starts < maxStarts) {
      for (const port of config.ports) if (await portInUse(port)) {
        event('port_conflict', { port, code: 'EADDRINUSE' });
        throw codedError(`Site port ${port} is already owned by another process`, 'EADDRINUSE');
      }
      if (stopping) break;
      const startedAt = Date.now(); starts++;
      const env = { ...process.env, ZOO_NODE_PATH: config.node };
      const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
      env[pathKey] = dirname(config.node) + (process.platform === 'win32' ? ';' : ':') + (env[pathKey] ?? '');
      child = spawn(config.node, config.args, { cwd: config.workspace, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      // Wait for close even after error, so all output has drained before cleanup.
      let spawnError;
      childClosed = new Promise(accept => {
        child.once('spawn', () => event('child_spawn', { childPid: child.pid }));
        child.once('error', error => { spawnError = errorCode(error); event('child_error', { code: spawnError }); });
        child.once('exit', (code, exitSignal) => event('child_exit', { childPid: child.pid, code, signal: exitSignal }));
        child.once('close', (code, exitSignal) => accept(spawnError ? { error: spawnError } : { code, signal: exitSignal }));
      });
      child.stdout.on('data', append); child.stderr.on('data', append);
      await state({ status: 'running' });
      const result = await childClosed;
      clearTimeout(stopTimer); stopTimer = null;
      await logQueue;
      if (fatal) throw fatal;
      await state({ status: stopping ? 'stopped' : 'exited', ...result }); child = null;
      if (stopping || starts >= maxStarts) break;
      failureCount = Date.now() - startedAt > 60000 ? 0 : failureCount + 1;
      const delayMs = Math.min(30000, restartDelay * 2 ** Math.min(failureCount, 6));
      event('retry_delay', { delayMs, failureCount });
      const until = Date.now() + delayMs;
      while (!stopping && Date.now() < until) await delay(Math.min(250, until - Date.now()));
    }
  } catch (error) {
    thrown = error;
    event('supervisor_error', { code: errorCode(error) });
    stopChild('failure');
  } finally {
    clearInterval(timer); signal?.removeEventListener('abort', abort);
    // Never leave our child alive if state/log bookkeeping fails.
    if (child && child.exitCode === null && child.signalCode === null) stopChild('cleanup');
    if (childClosed) await childClosed;
    clearTimeout(stopTimer);
    await logQueue;
    if (unlock) {
      try { await state({ status: fatal || thrown ? 'failed' : 'stopped' }); } catch (error) { thrown ??= error; }
      try { await rm(stop, { force: true }); }
      catch (error) { thrown ??= error; event('cleanup_error', { code: errorCode(error) }); }
    }
    event('supervisor_exit', { code: fatal || thrown ? 1 : 0, stopped: stopping });
    // Flush all shared writes before releasing ownership, including writes queued
    // by failure handlers while an earlier write is settling.
    let pending;
    do { pending = logQueue; await pending; } while (pending !== logQueue);
    if (unlock) {
      ownsLock = false;
      try { await unlock(); }
      catch (error) { thrown ??= error; event('cleanup_error', { code: errorCode(error) }); }
    }
  }
  if (fatal || thrown) throw fatal ?? thrown;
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
