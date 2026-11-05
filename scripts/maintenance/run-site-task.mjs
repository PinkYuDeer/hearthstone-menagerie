import { spawn } from 'node:child_process';
import { stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scriptPathAt } from '#server/paths.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { loadSiteConfig } from "./supervise-site.mjs";

// Task Scheduler's native recovery is not reliable for every Windows trigger.
// Keep the production retry policy here; only the exported API allows fast tests.
export async function runSiteTask(configPath, { signal, restartDelay = 60000, maxRetries = 5 } = {}) {
  const config = await loadSiteConfig(configPath);
  const stopFile = config.stateFile + '.stop';
  const event = (name, fields = {}) => console.error(JSON.stringify({ time: new Date().toISOString(), event: name, site: config.site, launcherPid: process.pid, ...fields }));
  const finish = (code, reason) => { event('task_launcher_exit', { code, reason }); return code; };
  let child, stopping = signal?.aborted ?? false, stopWrite = Promise.resolve();
  const maintenanceRequested = async () => {
    try { await stat(stopFile); return true; }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  };
  const abort = () => {
    stopping = true;
    // On Windows child.kill() terminates immediately. Ask our supervisor to
    // perform its own graceful site shutdown instead of orphaning its child.
    if (child) stopWrite = writeFile(stopFile, new Date().toISOString()).catch(() => {
      child?.kill();
    });
  };
  const exit = () => { child?.kill(); };
  signal?.addEventListener('abort', abort, { once: true });
  process.once('exit', exit);
  try {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      // Preserve maintenance markers: only the lock-owning supervisor consumes
      // them. Deleting one here could lose a concurrent operator's stop request.
      if (stopping || signal?.aborted || await maintenanceRequested()) return finish(0, 'maintenance');
      event('task_supervisor_start', { attempt: attempt + 1 });
      const result = await new Promise(accept => {
        let spawnFailed = false;
        child = spawn(config.node, [scriptPathAt(config.workspace, 'maintenance/supervise-site.mjs'), '--config', configPath],
          { cwd: config.workspace, stdio: 'inherit', windowsHide: true });
        child.once('error', () => { spawnFailed = true; });
        child.once('close', (code, childSignal) => {
          child = null;
          accept({ code: spawnFailed ? 1 : code, signal: childSignal });
        });
        if (signal?.aborted) abort();
      });
      await stopWrite;
      event('task_supervisor_exit', { attempt: attempt + 1, code: result.code, signal: result.signal });
      if (stopping || result.code === 0) return finish(0, stopping ? 'signal' : 'supervisor_maintenance');
      if (attempt === maxRetries) return finish(Number.isInteger(result.code) && result.code > 0 ? result.code : 1, 'retry_limit');
      event('task_retry_delay', { retry: attempt + 1, maxRetries, delayMs: restartDelay });
      const until = Date.now() + restartDelay;
      while (Date.now() < until) {
        if (stopping || await maintenanceRequested()) return finish(0, 'maintenance');
        await delay(Math.min(250, Math.max(0, until - Date.now())));
      }
    }
  } finally {
    signal?.removeEventListener('abort', abort);
    process.removeListener('exit', exit);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 2 || args[0] !== '--config') throw new Error('Use --config ABSOLUTE_JSON');
    const controller = new AbortController();
    for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => controller.abort());
    process.exitCode = await runSiteTask(args[1], { signal: controller.signal });
  } catch (error) { console.error('Site task launcher failed:', error.code ?? 'TASK_FAILURE'); process.exitCode = 1; }
}
