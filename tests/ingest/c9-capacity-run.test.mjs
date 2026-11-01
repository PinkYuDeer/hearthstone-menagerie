import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createSharedBatchPlan, detachEncodedFrame, preencodeCaptureStates,
  isRetryableFetchError, requiresParentHeapReexec, runCapacityScenario } from '../../tools/ingest/c9-capacity-run.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

function event(seq, kind, payload) {
  return { offsetMs: (seq - 1) * 10, event: { seq, kind, gameRound: kind === 'session_context' ? null : 1,
    phase: kind === 'session_context' ? 'unknown' : 'recruit', observedAt: `2026-10-27T00:00:0${seq}.000Z`,
    visibility: 'public', subjectPlayerId: 1, payload, evidence: { eventId: `fixture:${seq}` } } };
}

function fixture() {
  return { schema: 1, scenarioId: 'capacity-smoke', durationMs: 20, sources: [{
    sourceId: 'fixture-source', seat: 1, role: 'player', perspectiveOwner: 1,
    events: [event(1, 'session_context', { gameUuid: 'fixture', gameType: 'normal', localRole: 'player',
      localPlayerId: 1, perspectiveOwner: 1 }),
    event(2, 'player_snapshot', { players: [{ playerId: 1, health: 39 }] }),
    event(3, 'player_changed', { playerId: 1, after: { health: 37 } })],
  }] };
}

test('multi-room plans share fixture batch objects instead of cloning whole games', () => {
  const plan = createSharedBatchPlan({ prepared: fixture(), maximumEvents: 1,
    captures: [{ captureId: 'room-1', sourceIndex: 0 }, { captureId: 'room-2', sourceIndex: 0 }] });
  assert.strictEqual(plan.captures[0].batches, plan.captures[1].batches);
  assert.strictEqual(plan.captures[0].batches[1], plan.captures[1].batches[1]);
  assert.strictEqual(plan.captures[0].batches[1].events, plan.captures[1].batches[1].events);
  assert.deepEqual(plan.statistics, { fixtureSources: 1, uniqueBatchTemplates: 3,
    plannedCaptureBatches: 6, sharedTemplateReferences: 2 });
});

test('preencoding bounds active Brotli streams, copies frame bodies, and preserves the 64-frame epoch', async () => {
  const prepared = fixture();
  prepared.sources[0].events = Array.from({ length: 66 }, (_, index) =>
    event(index + 1, 'player_changed', { playerId: 1, after: { health: 100 - index } }));
  const plan = createSharedBatchPlan({ prepared, maximumEvents: 1,
    captures: [{ captureId: 'epoch-capture', sourceIndex: 0, seat: 1, gameUuid: 'epoch-game' }] });
  const states = plan.captures.map(value => ({ ...value, encoder: null, preencodedBatches: null }));
  const stats = await preencodeCaptureStates({ states, prepared, concurrency: 1 });
  const frames = states[0].preencodedBatches;
  assert.deepEqual({ bodies: stats.bodies, maximumActiveEncoders: stats.maximumActiveEncoders,
    excludedFromMetricWindow: stats.excludedFromMetricWindow, detachedFrameBodies: stats.detachedFrameBodies },
  { bodies: 66, maximumActiveEncoders: 1, excludedFromMetricWindow: true, detachedFrameBodies: true });
  assert.deepEqual({ chunk: frames[0].chunk, reset: frames[0].reset }, { chunk: 0, reset: true });
  assert.equal(frames[63].chunk, 63); assert.equal(frames[63].epoch, frames[0].epoch);
  assert.deepEqual({ chunk: frames[64].chunk, reset: frames[64].reset }, { chunk: 0, reset: true });
  assert.notEqual(frames[64].epoch, frames[63].epoch);
  assert.equal(frames[65].chunk, 1); assert.equal(frames[65].epoch, frames[64].epoch);

  const backing = Buffer.alloc(32, 7), slice = backing.subarray(8, 16);
  const detached = detachEncodedFrame({ body: slice, epoch: 'epoch', chunk: 0, reset: true });
  backing.fill(9);
  assert.deepEqual([...detached.body], Array(8).fill(7));
  assert.equal(requiresParentHeapReexec(4 * 1024 ** 3), true);
  assert.equal(requiresParentHeapReexec(32 * 1024 ** 3), false);
  assert.equal(isRetryableFetchError(new TypeError('fetch failed', {
    cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }),
  })), true);
  assert.equal(isRetryableFetchError(Object.assign(new Error('reset'), { code: 'ECONNRESET' })), true);
  assert.equal(isRetryableFetchError(new TypeError('invalid URL')), false);
});

test('capacity driver measures separate processes, strict replay, retry, and real ACK+1 restart', async t => {
  const root = workPath('tests'); await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'c9-capacity-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let injected = 0; const frameHeaders = [];
  const uploadFetch = (url, options) => {
    if (injected < 2 && new URL(url).pathname.endsWith('/frames')) {
      frameHeaders.push(options.headers);
      injected++;
      if (injected === 2) return Promise.reject(new TypeError('fetch failed', {
        cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }),
      }));
      return Promise.resolve(new Response(JSON.stringify({ error: 'injected_busy' }), {
        status: 503, headers: { 'content-type': 'application/json' } }));
    }
    if (new URL(url).pathname.endsWith('/frames')) frameHeaders.push(options.headers);
    return fetch(url, options);
  };
  const report = await runCapacityScenario({ prepared: fixture(), directory, profile: 'smoke', rooms: 1,
    sourcesPerRoom: 1, launchWindowMs: 0, gameDurationMs: 40, timeScale: 20,
    maximumEvents: 1, forceRestart: true, uploadFetch });

  assert.equal(report.passed, true);
  assert.equal(report.configuration.accelerated, true);
  assert.equal(report.metricWindow, 'after room/capture setup through replay and final website drain');
  assert.deepEqual({ enabled: report.planning.preencoding.enabled,
    bodies: report.planning.preencoding.bodies,
    excludedFromMetricWindow: report.planning.preencoding.excludedFromMetricWindow,
    uploadConcurrencyLimit: report.planning.preencoding.uploadConcurrencyLimit },
  { enabled: true, bodies: 3, excludedFromMetricWindow: true, uploadConcurrencyLimit: null });
  assert.deepEqual(Object.keys(report.processes).sort(), ['ingest', 'website']);
  assert.equal(report.processes.ingest.segments.length, 2);
  assert.notEqual(report.processes.ingest.segments[0].pid, report.processes.ingest.segments[1].pid);
  assert.notEqual(report.processes.ingest.aggregate.pids[1], report.processes.website.pid);
  for (const metrics of [report.processes.ingest.aggregate, report.processes.website]) {
    assert(Number.isFinite(metrics.cpuTotalMs) && metrics.cpuTotalMs >= 0);
    assert(metrics.rssPeakBytes > 0); assert(metrics.eventLoopP99Ms >= 0);
  }
  assert.equal(report.acceptanceOrderScope, 'durable control_records rowid order within each room');
  assert.equal(report.acceptanceOrder.total, 3);
  assert.equal(report.acceptanceOrder.rooms.length, 1);
  assert.deepEqual({ roomIndex: report.acceptanceOrder.rooms[0].roomIndex,
    count: report.acceptanceOrder.rooms[0].count,
    first: report.acceptanceOrder.rooms[0].first.slice(0, 3),
    last: report.acceptanceOrder.rooms[0].last.slice(0, 3) },
  { roomIndex: 0, count: 3, first: [0, 0, 1], last: [0, 2, 3] });
  assert.match(report.acceptanceOrder.rooms[0].sha256, /^[a-f0-9]{64}$/u);
  assert.equal(report.observedHttpReturnOrder.count, 3);
  assert.equal(report.observedHttpReturnOrder.rooms[0].sameOrder, true);
  assert.match(report.observedHttpReturnOrder.sha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual({ captureId: report.recovery.captureId, durableAck: report.recovery.durableAck,
    resumedAck: report.recovery.resumedAck, firstSeqAfterRestart: report.recovery.firstSeqAfterRestart,
    sameCapture: report.recovery.sameCapture, exactAckPlusOne: report.recovery.exactAckPlusOne,
    ingestProcessRestarted: report.recovery.ingestProcessRestarted, newEpochReset: report.recovery.newEpochReset },
  { captureId: 'c9-r0-s0', durableAck: 1, resumedAck: 1, firstSeqAfterRestart: 2,
    sameCapture: true, exactAckPlusOne: true, ingestProcessRestarted: true, newEpochReset: true });
  assert.notEqual(report.recovery.oldEpoch, report.recovery.newEpoch);
  assert.equal(frameHeaders.length, 5);
  assert.deepEqual(frameHeaders.map(value => [value['x-ingest-chunk'], value['x-ingest-reset'] ?? null]),
    [['0', '1'], ['0', '1'], ['0', '1'], ['0', '1'], ['1', null]]);
  assert.notEqual(frameHeaders[0]['x-ingest-epoch'], frameHeaders[1]['x-ingest-epoch']);
  assert.notEqual(frameHeaders[1]['x-ingest-epoch'], frameHeaders[2]['x-ingest-epoch']);
  assert.notEqual(frameHeaders[2]['x-ingest-epoch'], frameHeaders[3]['x-ingest-epoch']);
  assert.equal(frameHeaders[3]['x-ingest-epoch'], frameHeaders[4]['x-ingest-epoch']);
  assert(report.factToDurableRoomEvent.fromUploadSend.samples > 0);
  assert(report.factToDurableRoomEvent.fromServerFrameAcceptance.samples > 0);
  assert.equal(report.websiteProjection.passed, true);
  assert.equal(report.websiteProjection.cursor, report.websiteProjection.ingestLastCursor);
  assert.equal(report.websiteProjection.applicationCount, report.roomEventCount);
  assert.deepEqual({ expectedEvents: report.load.expectedEvents, uploadedEvents: report.load.uploadedEvents,
    acknowledgedEvents: report.load.acknowledgedEvents, expectedFrameRequests: report.load.expectedFrameRequests,
    logicalFrames: report.load.logicalFrames, frameRequests: report.load.frameRequests, captures: report.load.captures,
    completeCaptures: report.load.completeCaptures, rooms: report.load.rooms,
    completeRooms: report.load.completeRooms, failures: report.load.failures, retries: report.load.retries },
  { expectedEvents: 3, uploadedEvents: 3, acknowledgedEvents: 3, expectedFrameRequests: 3,
    logicalFrames: 3, frameRequests: 5, captures: 1, completeCaptures: 1, rooms: 1,
    completeRooms: 1, failures: 2, retries: 2 });
  assert(report.load.requestBodyBytes > 0); assert(report.load.ackLatency.samples === 3);
  assert(report.load.ackLatency.p99Ms > 0); assert(report.load.scenarioWallMs > 0);
  assert.equal(report.correctness.length, 1); assert.equal(report.correctness[0].equal, true);
  assert.equal(report.correctness[0].expectedCount, report.correctness[0].actualCount);
  assert.deepEqual(report.correctness[0].integrity,
    { passed: true, acceptedFrames: 3, snapshotNotifications: 3, errors: [] });
});
