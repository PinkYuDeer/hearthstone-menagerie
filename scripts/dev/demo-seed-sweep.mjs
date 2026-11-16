#!/usr/bin/env node
/** Runs the judge tutorial, the player tutorial and the automatic demo on many seeds with the
 * server-side drivers the tests use, and reports every room that stops before finishing and
 * where (stage 09 task 5). Rooms run in parallel child processes.
 * Usage: node scripts/dev/demo-seed-sweep.mjs [--from 1] [--to 40] [--modes judge,player,auto]
 *        [--jobs N] [--json]. Exit code 1 when any room stops. */
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(`--${name}`); return index >= 0 ? args[index + 1] : fallback; };

function where(f) {
  const room = f.raw(), lifecycle = room.current?.ruleProjection?.lifecycle;
  const needs = [...new Set((lifecycle?.needs ?? []).filter(row => row.state !== 'known').map(row => `${row.query?.kind}:${row.reason}`))];
  return { round: room.meta.gameNumber, phase: room.meta.phase, needs };
}

/** One room; null when it finished, otherwise where and why it stopped. */
async function runSeed(mode, seed) {
  const { fixture, entryLessons, fastForward } = await import('#test/server/support/demo-tutorials.mjs');
  const f = fixture({ accountId: `sweep-${mode}-${seed}`, seed });
  f.action({ type: 'demo_mode', mode });
  try {
    if (mode === 'auto') {
      for (let guard = 0; guard < 4000 && f.raw().meta.phase !== 'finished'; guard++) {
        f.clock.now += 1_000; f.entry.nextAt = 0; f.entry.observer.tick();
        if (f.entry.error) break;
      }
      if (f.raw().meta.phase === 'finished' && !f.entry.error) return null;
      return { mode, seed, message: f.entry.error || 'auto demo did not finish', ...where(f) };
    }
    entryLessons(f, mode);
    if (fastForward(f).finished) return null;
    return { mode, seed, message: 'tutorial did not finish', ...where(f) };
  } catch (error) {
    return { mode, seed, message: String(error?.message ?? error).split('\n')[0].slice(0, 160), ...where(f) };
  }
}

function child(mode, seed) {
  return new Promise(resolve => {
    const proc = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', mode, String(seed)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    proc.stdout.on('data', chunk => { out += chunk; });
    proc.stderr.on('data', chunk => { err += chunk; });
    proc.on('close', code => {
      try { resolve(JSON.parse(out.trim().split('\n').at(-1))); }
      catch { resolve({ mode, seed, message: `worker exited ${code}: ${err.trim().split('\n').at(-1) ?? ''}`, round: null, phase: null, needs: [] }); }
    });
  });
}

async function main() {
  if (args[0] === '--worker') {
    process.stdout.write(`${JSON.stringify(await runSeed(args[1], Number(args[2])))}\n`);
    return;
  }
  const from = Number(option('from', 1)), to = Number(option('to', 40));
  const modes = String(option('modes', 'judge,player,auto')).split(',');
  const jobs = Math.max(1, Number(option('jobs', Math.max(1, availableParallelism() - 1))));
  const queue = modes.flatMap(mode => Array.from({ length: to - from + 1 }, (_, index) => [mode, from + index]));
  const total = queue.length, started = Date.now(), stopped = [];
  await Promise.all(Array.from({ length: Math.min(jobs, total) }, async () => {
    while (queue.length) {
      const [mode, seed] = queue.shift(), row = await child(mode, seed);
      if (row) stopped.push(row);
    }
  }));
  stopped.sort((left, right) => left.mode.localeCompare(right.mode) || left.seed - right.seed);
  if (args.includes('--json')) console.log(JSON.stringify({ seeds: [from, to], modes, stopped }, null, 1));
  else {
    for (const row of stopped) console.log(`${row.mode}:${row.seed} R${row.round} ${row.phase} | ${row.message} | ${row.needs.join(',')}`);
    console.log(`${total - stopped.length}/${total} finished · ${jobs} jobs · ${((Date.now() - started) / 1000).toFixed(1)}s`);
  }
  process.exitCode = stopped.length ? 1 : 0;
}
await main();
