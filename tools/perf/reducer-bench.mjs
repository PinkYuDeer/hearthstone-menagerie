import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { reduceLiveTestFacts } from '../../lib/live-test-automation.mjs';
import { assertOutputDirectory, percentiles, syntheticFixture, backupFixture, batches, reducerOptions,
  projectionHarness, sha256 } from './reducer-bench-support.mjs';

export function measureScenario(name, operation, samples = 100) {
  const observations = [];
  for (let i = 0; i <= samples; i++) {
    const usage = process.cpuUsage(), started = performance.now();
    operation();
    const wallMs = performance.now() - started, cpu = process.cpuUsage(usage);
    observations.push({ wallMs, cpuMs: (cpu.user + cpu.system) / 1000 });
  }
  return { name, observations, firstCall: observations[0], warm: { wallMs: percentiles(observations.slice(1).map(x => x.wallMs)),
    cpuMs: percentiles(observations.slice(1).map(x => x.cpuMs)) } };
}
export async function runBenchmark({ backup, out, samples = 100, comparison } = {}) {
  if (!Number.isInteger(samples) || samples < 1) throw new Error('samples must be a positive integer');
  const output = assertOutputDirectory(out);
  const fixture = backup ? await backupFixture(backup) : syntheticFixture();
  const batch = batches(fixture.source), projection = fixture.source.projection;
  const report = { schemaVersion: 1, node: process.version, measuredAt: new Date().toISOString(), fixture: fixture.metadata,
    definitions: { samples, firstCall: 'single first call, not independent cold-process distribution; no cold percentiles',
      percentile: 'nearest rank; warm distribution after first call', cpu: 'process.cpuUsage user+system milliseconds; Windows timer quantization may yield0; zero is not no CPU',
      append: 'clone last64 real/anonymous facts, new factId and monotonic sequence; each trial resets to same previous; synthetic stress input not actual production batch',
      judge: 'real createFormalCompanion.snapshot judge, revision advanced each call, append64 next projection and journal in original whole saved state; no HTTP or JSON proxy',
      tenViewers: 'real projectRoom + companion.snapshot/projections + automation.visible, same3956a80 server composition for8player/judge/observer; no JSON stringify, refresh-coins extension, sockets or backpressure',
      exclusions: 'fixture construction, backup SHA/parse, batch generation and in-memory DB setup excluded from timing; contacts empty so active preview not exercised; no coin-refresh extension (fixture engine refreshAnimalEnabled false); fixed now=state.updatedAt or synthetic epoch; server receipt privacy trimming included; local no-concurrent-reparse-redirection trust assumption; component benchmark not full ingest/capacity acceptance' },
    codeSha256: { reducer: await sha256(new URL('../../lib/live-test-automation.mjs', import.meta.url)),
      battleTag: await sha256(new URL('../../lib/battletag.mjs', import.meta.url)),
      companion: await sha256(new URL('../../lib/formal-companion.mjs', import.meta.url)),
      automation: await sha256(new URL('../../lib/formal-automation.mjs', import.meta.url)),
      visibility: await sha256(new URL('../../lib/visibility.mjs', import.meta.url)),
      tournament: await sha256(new URL('../../lib/tournament.mjs', import.meta.url)),
      tool: await sha256(new URL('./reducer-bench.mjs', import.meta.url)),
      harness: await sha256(new URL('./reducer-bench-support.mjs', import.meta.url)) }, scenarios: [] };
  const initialPreviousText = JSON.stringify(projection);
  for (const name of ['append64', 'append1', 'duplicate64', 'nonRelevant64']) {
    const facts = batch[name];
    report.scenarios.push(measureScenario(name, () => reduceLiveTestFacts(projection, reducerOptions(projection, facts)), samples));
    if (JSON.stringify(projection) !== initialPreviousText) throw new Error('timed scenario mutated previous');
  }
  const previousText = JSON.stringify(projection);
  const next = reduceLiveTestFacts(projection, reducerOptions(projection, batch.append64));
  const single = reduceLiveTestFacts(projection, reducerOptions(projection, batch.append1));
  const duplicate = reduceLiveTestFacts(projection, reducerOptions(projection, batch.duplicate64));
  const irrelevant = reduceLiveTestFacts(projection, reducerOptions(projection, batch.nonRelevant64));
  const expectedDelta = fixture.metadata.backupSha256 === '7138d3558094d29bdc70b96bf5c27a9634e3422b64a071dcaf7e80d9d4382404' ? 58
    : fixture.metadata.type === 'anonymousSynthetic' ? 64 : null;
  if (expectedDelta !== null && next._journal.length !== projection._journal.length + expectedDelta) throw new Error('unexpected relevant delta');
  if (next._journal.length <= projection._journal.length || next.issues.includes('stream_changed_reset_required')
      || single._journal.length !== projection._journal.length + 1
      || duplicate._journal.length !== projection._journal.length || irrelevant._journal.length !== projection._journal.length
      || JSON.stringify(projection) !== previousText) throw new Error('benchmark input semantic contract failed');
  report.appendValidation = { inputFacts: batch.append64.length, priorNested: projection._journal.length,
    nextNested: next._journal.length, acceptedDelta: next._journal.length - projection._journal.length,
    streamChanged: next.issues.includes('stream_changed_reset_required'), effectCount: next.effects.length };
  const sourceKey = Object.entries(fixture.state.sources).find(([, source]) => source === fixture.source)?.[0];
  if (!sourceKey) throw new Error('selected source missing from state');
  const nextState = { ...fixture.state, sources: { ...fixture.state.sources,
    [sourceKey]: { ...fixture.source, projection: next, journal: [...fixture.source.journal, ...batch.append64] } } };
  const harness = projectionHarness({ ...fixture, state: nextState });
  try {
    report.scenarios.push(measureScenario('judgeSnapshot', harness.judge, samples));
    const tenFixture = fixture.room.players.some(p => p.testBot) ? syntheticFixture() : { ...fixture, state: nextState };
    const tenHarness = projectionHarness(tenFixture);
    try {
      report.tenViewerFixture = { type: tenFixture.metadata.type, sourceCount: Object.keys(tenFixture.state.sources).length,
        sourceFacts: tenFixture.source.journal.length, viewerCount: 10, reason: fixture.room.players.some(p => p.testBot) ? 'backup room contains7 testBot members excluded by product member(); independent8human anonymous fixture, not same-scope comparison' : 'same appended fixture' };
      report.scenarios.push(measureScenario('tenViewerProjection', tenHarness.tenViewers, samples));
    } finally { tenHarness.close(); }
  } finally { harness.close(); }
  if (fixture.verifyBackup) report.backupIntegrity = await fixture.verifyBackup();
  if (comparison) {
    const previous = JSON.parse(await readFile(comparison, 'utf8'));
    const prior = previous.experiments.find(x => x.label === 'max_source_fact_count');
    const current = report.scenarios.find(x => x.name === 'append64');
    const baseline = prior.metrics.reducer.warmCpuMs;
    report.r01Comparison = { identicalBackup: previous.backupShaBefore === fixture.metadata.backupSha256,
      previousCpuMs: baseline, currentCpuMs: current.warm.cpuMs,
      ratios: Object.fromEntries(['p50', 'p95', 'p99'].map(q => [q, current.warm.cpuMs[q] / baseline[q]])),
      numericWithin20Percent: ['p50', 'p95', 'p99'].every(q => Math.abs(current.warm.cpuMs[q] / baseline[q] - 1) <= .2),
      comparable: previous.backupShaBefore === fixture.metadata.backupSha256 && prior.sourceJournalFacts === fixture.metadata.sourceFacts && prior.batchFacts === 64,
      within20Percent: previous.backupShaBefore === fixture.metadata.backupSha256 && prior.sourceJournalFacts === fixture.metadata.sourceFacts && prior.batchFacts === 64 && ['p50', 'p95', 'p99'].every(q => Math.abs(current.warm.cpuMs[q] / baseline[q] - 1) <= .2),
      limitations: 'R0.1 interleaved reducer/stringify/SQLite/snapshot each trial; this benchmark runs scenarios consecutively. Different product baseline3956a80 vs journal14092e7, CPU granularity/JIT/GC/order are not controlled. Outside20% must be investigated, not normalized away.' };
  }
  await mkdir(output, { recursive: true });
  assertOutputDirectory(output);
  await writeFile(join(output, 'reducer-bench.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  return report;
}
async function main() {
  const args = {};
  for (let i = 2; i < process.argv.length; i += 2) {
    const key = process.argv[i];
    if (!['--backup', '--out', '--samples', '--comparison'].includes(key) || !process.argv[i + 1]) throw new Error('invalid argument');
    args[key.slice(2)] = process.argv[i + 1];
  }
  if (!args.out) throw new Error('--out required under ZOO_WORK_ROOT');
  if (args.samples) args.samples = Number(args.samples);
  const report = await runBenchmark(args);
  console.log(JSON.stringify({ output: resolve(args.out), fixture: report.fixture, scenarios: report.scenarios, r01Comparison: report.r01Comparison }, null, 2));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => { console.error('BENCHMARK_FAILED: verify offline fixture and bounded arguments; no private payload emitted'); process.exitCode = 1; });
}
