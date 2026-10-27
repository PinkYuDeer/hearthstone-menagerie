import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { prepareFixture, eventTimeline, batchTimeline } from '../../tools/ingest/loadgen-fixture.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

test('fixture preparation selects the scenario, reruns every source, and never exposes oracle fields', async t => {
  const testRoot = workPath('tests'); await mkdir(testRoot, { recursive: true });
  const root = await mkdtemp(join(testRoot, 'loadgen-fixture-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = (sourceId, owner) => ({ sourceId, seat: owner, role: 'player', perspectiveOwner: owner,
    availability: [{ fromRound: 1, toRound: null }], publicFacts: [{ kind: 'oracle-only' }],
    privateFacts: [{ kind: 'oracle-private' }], input: { powerPath: join(root, `${sourceId}.log`),
      originalPerspectiveOwner: 8, identityOverride: { role: 'player', localPlayerId: owner, perspectiveOwner: owner } } });
  const manifestPath = join(root, 'manifest.json');
  await writeFile(manifestPath, JSON.stringify({ inputGame: 'game-a', rooms: [
    { id: 'ignored', sources: [source('wrong', 1)] },
    { id: 'standard-8-sources', sources: [source('sim-1', 1), source('sim-8', 8)] },
  ] }));
  const seen = [];
  const collectorRunner = async ({ source: selected }) => {
    seen.push(selected);
    assert.equal(Object.hasOwn(selected, 'publicFacts'), false);
    assert.equal(Object.hasOwn(selected, 'privateFacts'), false);
    return [
      { kind: 'session_context', observedAt: '23:59:59.9000000', data: { localPlayerId: 8 } },
      { kind: 'selection_snapshot', observedAt: '00:00:00.1000000', data: { localPlayerId: 8, offered: [1] } },
    ];
  };
  const prepared = await prepareFixture({ manifestPath, outputRoot: join(root, 'out'), collectorRunner });
  assert.deepEqual(seen.map(item => item.sourceId), ['sim-1', 'sim-8']);
  assert.equal(prepared.scenarioId, 'standard-8-sources');
  assert.equal(prepared.durationMs, 200);
  assert.equal(prepared.sources[0].events[0].event.payload.localPlayerId, 1);
  assert.equal(prepared.sources[0].events.some(item => item.event.kind === 'selection_snapshot'), false);
  assert.equal(prepared.sources[0].privateEventsRedacted, 1);
  assert.deepEqual(prepared.sources[1].events[1].event.payload.offered, [1]);
  assert.equal(JSON.stringify(prepared).includes('oracle-only'), false);
});

test('relative timing handles midnight and batches without changing event order', () => {
  const events = [
    { seq: 1, observedAt: '2026-10-26T01:00:00Z', payload: {}, evidence: { sourceLogTime: '23:59:59.7500000' } },
    { seq: 2, observedAt: '2026-10-26T01:00:00Z', payload: {}, evidence: { sourceLogTime: '00:00:00.2500000' } },
    { seq: 3, observedAt: '2026-10-26T01:00:00Z', payload: {}, evidence: { sourceLogTime: '00:00:00.3000000' } },
  ];
  const timeline = eventTimeline(events);
  assert.deepEqual(timeline.map(item => item.offsetMs), [0, 500, 550]);
  const batches = batchTimeline(timeline, { maximumEvents: 2, maximumBytes: 1e6, windowMs: 1000 });
  assert.deepEqual(batches.map(batch => batch.events.map(event => event.seq)), [[1, 2], [3]]);
  assert.deepEqual(batches.map(batch => batch.offsetMs), [500, 550]);
});
