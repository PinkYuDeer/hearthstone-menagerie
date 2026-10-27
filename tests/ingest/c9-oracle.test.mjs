import test from 'node:test';
import assert from 'node:assert/strict';
import { compareRoomEvents, createCaptureResumeCheckpoint, createOfflineRoomOracle,
  createOracleRoomContext, verifyCaptureResume } from '../../tools/ingest/c9-oracle.mjs';

const event = (seq, kind, playerId, health) => ({ seq, kind, gameRound: 1, phase: 'recruit',
  observedAt: `2026-10-27T00:00:0${seq}.000Z`, visibility: 'public', subjectPlayerId: playerId,
  payload: kind === 'session_context'
    ? { gameUuid: 'game-1', gameType: 'normal', localRole: 'player', perspectiveOwner: playerId }
    : { players: [{ playerId, health }] }, evidence: { eventId: `fixture:${playerId}:${seq}` } });

function fixture() {
  return { schema: 1, scenarioId: 'standard-8-sources', sources: [1, 2].map(playerId => ({
    sourceId: `sim-${playerId}`, seat: playerId, role: 'player', perspectiveOwner: playerId,
    events: [event(1, 'session_context', playerId), event(2, 'player_snapshot', playerId, 40 - playerId)]
      .map((value, index) => ({ offsetMs: index * 300, event: value })),
  })) };
}

test('offline oracle uses production reducers and reproduces each accepted batch seal', () => {
  const prepared = fixture();
  const result = createOfflineRoomOracle({ prepared, roomId: 'room-1', gameUuid: 'game-1',
    captureIdForSource: (_source, index) => `load-room-0-${index}`,
    accountIdForSource: (_source, index) => `load-0-${index}` });
  assert.deepEqual(result.schedule.map(step => [step.sourceIndex, step.batchIndex]), [[0, 0], [1, 0], [0, 1], [1, 1]]);
  assert.equal(result.seals.length, 4);
  assert.equal(result.seals.at(-1).throughSeq, 2);
  assert.deepEqual(result.events.filter(value => value.key.includes('player.health_observed')).map(value => value.value), [39, 38]);
  assert(result.events.every((value, index) => value.roomRev === index + 1));
  assert.equal(result.context.bindings['load-room-0-0'][1], 'seat-1');
  assert.equal(result.context.bindings['load-room-0-1'][2], 'seat-2');
});

test('oracle accepts the measured commit order but rejects duplicates, omissions, and source reordering', () => {
  const prepared = fixture(), options = { prepared, roomId: 'room-1', gameUuid: 'game-1',
    batchOptions: { maximumEvents: 1 } };
  const acceptanceOrder = [{ sourceIndex: 1, batchIndex: 0 }, { sourceIndex: 0, batchIndex: 0 },
    { sourceIndex: 1, batchIndex: 1 }, { sourceIndex: 0, batchIndex: 1 }];
  assert.deepEqual(createOfflineRoomOracle({ ...options, acceptanceOrder }).schedule, acceptanceOrder);
  assert.throws(() => createOfflineRoomOracle({ ...options, acceptanceOrder: acceptanceOrder.slice(1) }),
    /must remain sequential|covers/);
  assert.throws(() => createOfflineRoomOracle({ ...options,
    acceptanceOrder: [acceptanceOrder[0], acceptanceOrder[0], ...acceptanceOrder.slice(1)] }), /duplicate/);
  assert.throws(() => createOfflineRoomOracle({ ...options, acceptanceOrder: [
    { sourceIndex: 0, batchIndex: 1 }, { sourceIndex: 0, batchIndex: 0 },
    { sourceIndex: 1, batchIndex: 0 }, { sourceIndex: 1, batchIndex: 1 },
  ] }), /must remain sequential/);
});

test('room event comparison is strict except for the database cursor', () => {
  const expected = createOfflineRoomOracle({ prepared: fixture(), roomId: 'room-1', gameUuid: 'game-1' }).events;
  const online = expected.map((value, index) => ({ cursor: 100 + index, ...structuredClone(value) }));
  assert.equal(compareRoomEvents(expected, online).equal, true);
  online[0].value = 999;
  const mismatch = compareRoomEvents(expected, online);
  assert.equal(mismatch.equal, false); assert.equal(mismatch.mismatches.length, 1); assert.equal(mismatch.mismatches[0].index, 0);
  assert.notEqual(mismatch.expectedDigest, mismatch.actualDigest);
});

test('restart checkpoint requires the same capture and resumes exactly at durable ack plus one', () => {
  const checkpoint = createCaptureResumeCheckpoint({ captureId: 'capture-a', durableAck: 63, totalEvents: 100 });
  assert.deepEqual(checkpoint, { captureId: 'capture-a', durableAck: 63, nextSeq: 64, totalEvents: 100,
    remainingEvents: 37, transport: { epoch: null, chunk: 0, reset: true } });
  assert.deepEqual(verifyCaptureResume({ checkpoint, captureId: 'capture-a', firstSeq: 64, finalAck: 100 }), {
    captureId: 'capture-a', resumedFromAck: 63, firstSeq: 64, finalAck: 100,
    acknowledgedAfterRestart: 37, complete: true });
  assert.throws(() => verifyCaptureResume({ checkpoint, captureId: 'capture-b', firstSeq: 64, finalAck: 100 }), /same capture/);
  assert.throws(() => verifyCaptureResume({ checkpoint, captureId: 'capture-a', firstSeq: 65, finalAck: 100 }), /ack\+1/);
  assert.throws(() => createCaptureResumeCheckpoint({ captureId: 'capture-a', durableAck: 101, totalEvents: 100 }), /at least durableAck/);
});

test('oracle room context rejects duplicate fixture seats', () => {
  const sources = fixture().sources.map(value => ({ ...value, seat: 1 }));
  assert.throws(() => createOracleRoomContext({ roomId: 'room-1', gameUuid: 'game-1', sources }), /unique/);
});
