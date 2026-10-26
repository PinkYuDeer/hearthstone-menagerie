import test from 'node:test';
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { assertNoLinks } from '../../tools/perf/reducer-bench-support.mjs';
import assert from 'node:assert/strict';
import { syntheticFixture, batches, projectionHarness, percentiles, assertOutputDirectory, restoredEngine } from '../../tools/perf/reducer-bench-support.mjs';
import { reduceLiveTestFacts } from '../../lib/live-test-automation.mjs';
import { measureScenario } from '../../tools/perf/reducer-bench.mjs';

test('benchmark nearest-rank percentiles and first-call/warm sample counts', () => {
  assert.deepEqual(percentiles([4, 1, 2, 3]).p50, 2);
  let calls = 0;
  const measured = measureScenario('count', () => calls++, 3);
  assert.equal(calls, 4); assert.equal(measured.observations.length, 4); assert.equal(measured.warm.wallMs.count, 3); assert.equal(measured.warm.cpuMs.count, 3);
});
test('benchmark output cannot leave work root or target work root itself', () => {
  assert.throws(() => assertOutputDirectory('C:/outside', 'C:/safe'));
  assert.throws(() => assertOutputDirectory('C:/safe', 'C:/safe'));
  assert.match(assertOutputDirectory('C:/safe/logs', 'C:/safe').replaceAll('\\', '/'), /safe\/logs$/);
});
test('benchmark refuses junction ancestor and final output symlink without following it', t => {
  const base = resolve(process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work', 'runtime/tests');
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, 'reducer-bench-')), target = join(dir, 'target'), link = join(dir, 'junction');
  mkdirSync(target);
  try { symlinkSync(target, link, 'junction'); } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) { t.skip('junction creation unavailable; not verified'); return; } throw error;
  }
  assert.throws(() => assertOutputDirectory(join(link, 'out'), dir));
  const final = join(target, 'reducer-bench.json'), victim = join(dir, 'victim.json');
  writeFileSync(victim, 'sentinel');
  try { symlinkSync(victim, final, 'file'); } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) { t.diagnostic('final file symlink creation unavailable; final-symlink case not verified'); return; } throw error;
  }
  assert.throws(() => assertNoLinks(final));
  assert.throws(() => writeFileSync(final, 'overwrite', { flag: 'wx' }), { code: 'EEXIST' });
});
test('CLI malformed private JSON emits only bounded error text', () => {
  const base = resolve(process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work', 'logs/optimization/round-20261026d/stage0');
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, 'cli-safety-')), malformed = join(dir, 'private.json');
  const sentinel = 'PRIVATE_SENTINEL_NEVER_PRINT';
  const db = new DatabaseSync(malformed);
  db.exec('CREATE TABLE formal_companion_states(state TEXT)');
  db.prepare('INSERT INTO formal_companion_states VALUES(?)').run('{"' + sentinel); db.close();
  const cli = resolve(import.meta.dirname, '../../tools/perf/reducer-bench.mjs');
  // Real SQLite row contains malformed JSON; parser input snippets must never be echoed.
  const child = spawnSync(process.execPath, [cli, '--backup', malformed, '--out', join(dir, 'out'), '--samples', '1'], { encoding: 'utf8' });
  assert.equal(child.status, 1); assert.doesNotMatch(child.stdout + child.stderr, new RegExp(sentinel));
  assert.match(child.stderr, /^BENCHMARK_FAILED:/); assert.ok(!child.stderr.includes(malformed));
});
test('anonymous fixture real reducer batches and full10viewer function composition', () => {
  const fixture = syntheticFixture(70), batch = batches(fixture.source);
  const restored = restoredEngine(fixture.room);
  assert.equal(restored.getPrivateRoom(fixture.room.id).players.filter(p => p.sessionToken && p.membership === 'active').length, 8);
  const previousText = JSON.stringify(fixture.source.projection);
  const opts = facts => ({ captureId: fixture.source.projection.captureId, runId: fixture.source.projection.runId,
    ownerPlayerId: fixture.source.playerId, otherPlayerIds: fixture.source.projection.otherPlayerIds,
    ownerAccountName: fixture.source.projection.ownerAccountName, facts });
  const next = reduceLiveTestFacts(fixture.source.projection, opts(batch.append64));
  assert.equal(next._journal.length, fixture.source.projection._journal.length + 64);
  assert.equal(reduceLiveTestFacts(fixture.source.projection, opts(batch.append1))._journal.length, fixture.source.projection._journal.length + 1);
  for (const facts of [batch.duplicate64, batch.nonRelevant64]) assert.equal(reduceLiveTestFacts(fixture.source.projection, opts(facts))._journal.length, fixture.source.projection._journal.length);
  assert.equal(JSON.stringify(fixture.source.projection), previousText);
  assert.equal(batch.append64.length, 64); assert.equal(batch.append1.length, 1);
  assert.equal(batch.duplicate64.length, 64); assert.equal(batch.nonRelevant64.length, 64);
  assert.ok(batch.append64.every(f => f.payload.sequence > 70));
  assert.equal(new Set(batch.append64.map(f => f.factId)).size, 64);
  const harness = projectionHarness(fixture);
  try {
    const snapshot = harness.judge(); assert.equal(snapshot.connectedSources, 1);
    assert.equal(fixture.source.projection.identity.status, 'verified');
    assert.equal(snapshot.acceptedSources, 1);
    const views = harness.tenViewers(); assert.equal(views.length, 10);
    assert.ok(views.every(v => v.formalCompanion?.enabled === true));
    assert.equal(views[0].players.length, 8);
    assert.equal(views.at(-1).formalCompanion.ownCapture, 'missing');
  } finally { harness.close(); }
});
