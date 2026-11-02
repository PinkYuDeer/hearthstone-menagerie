import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// These tests probe Windows processes, maintenance backups or fixed ports.
// Run the entire group with no concurrent tests, not as an extra pool worker.
export const serialFiles = new Set([
  'tests/companion-update-windows-e2e.test.mjs',
  'tests/companion-update-transport-e2e.test.mjs',
  'tests/integration/windows-launcher.test.mjs',
  'tests/integration/site-supervisor.test.mjs',
  'tests/integration/site-task-registration.test.mjs',
  'tests/maintenance-backup.test.mjs',
  'tests/maintenance-governance.test.mjs',
  'tests/unit/zoo-chair-achievements.test.mjs',
  'tests/unit/restore-judge-tutorial.test.mjs',
  'tests/unit/oracle-deployment.test.mjs',
]);

export function testConcurrency(parallelism, value) {
  const concurrency = value === undefined ? Math.min(12, Math.max(1, parallelism - 4)) : Number(value);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) throw new Error('ZOO_TEST_CONCURRENCY must be an integer from 1 to 16');
  return concurrency;
}

export function scheduleFiles(files, durations = {}) {
  const time = file => Number.isFinite(durations[file]?.durationMs) ? durations[file].durationMs : Infinity;
  const ordered = [...files].sort((a, b) => {
    const left = time(a), right = time(b);
    return left === right ? a.localeCompare(b) : left > right ? -1 : 1;
  });
  return { parallel: ordered.filter(file => !serialFiles.has(file)), serial: ordered.filter(file => serialFiles.has(file)) };
}

export async function readDurations(filename) {
  try { return JSON.parse(await readFile(filename, 'utf8')).files ?? {}; }
  catch (error) {
    if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable test duration history: ${error.message}`);
    return {};
  }
}

export async function saveDurations(filename, site, results) {
  await mkdir(dirname(filename), { recursive: true });
  const lockfile = `${filename}.lock`;
  const deadline = Date.now() + 10000;
  let lock;
  while (!lock) {
    try { lock = await open(lockfile, 'wx'); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      // A terminated writer must not permanently block future test runs.
      try { if (Date.now() - (await stat(lockfile)).mtimeMs > 60000) await rm(lockfile, { force: true }); }
      catch (checkError) { if (checkError.code !== 'ENOENT') throw checkError; }
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for test duration history lock: ${lockfile}`);
      await delay(25);
    }
  }
  const temporary = `${filename}.${process.pid}.tmp`;
  try {
    const files = await readDurations(filename);
    const updatedAt = new Date().toISOString();
    for (const result of results) if (Number.isFinite(result.durationMs)) {
      files[result.file] = { durationMs: result.durationMs, status: result.status, updatedAt };
    }
    await writeFile(temporary, `${JSON.stringify({ version: 1, site, updatedAt, files }, null, 2)}\n`);
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
    await lock.close();
    await rm(lockfile, { force: true });
  }
}

export async function runScheduled(groups, concurrency, runFile, stopped = () => false) {
  const scheduled = new Set();
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, groups.parallel.length) }, async () => {
    while (!stopped() && cursor < groups.parallel.length) {
      const file = groups.parallel[cursor++];
      scheduled.add(file);
      await runFile(file);
    }
  }));
  for (const file of groups.serial) {
    if (stopped()) break;
    scheduled.add(file);
    await runFile(file);
  }
  return scheduled;
}
