import { isDeepStrictEqual } from 'node:util';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { canonicalJson } from '../../services/ingest/store.mjs';
import { batchTimeline } from './loadgen-fixture.mjs';

const clone = value => structuredClone(value);
const positive = (value, name) => {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive safe integer`);
  return value;
};

function seatOf(source, index) {
  const seat = source?.seat ?? source?.perspectiveOwner ?? index + 1;
  return positive(seat, `source ${index} seat`);
}

export function createOracleRoomContext({ roomId, gameUuid, roomRound = 1, sources,
  captureIdForSource = (_source, index) => `capture-${index + 1}`,
  accountIdForSource = (_source, index) => `account-${index + 1}` } = {}) {
  if (typeof roomId !== 'string' || !roomId || typeof gameUuid !== 'string' || !gameUuid
      || !Array.isArray(sources) || !sources.length) throw new Error('roomId, gameUuid, and fixture sources are required');
  positive(roomRound, 'roomRound');
  const seats = sources.map(seatOf);
  if (new Set(seats).size !== seats.length) throw new Error('fixture source seats must be unique');
  const players = sources.map((source, index) => {
    const seat = seats[index], accountId = accountIdForSource(source, index);
    if (typeof accountId !== 'string' || !accountId) throw new Error(`source ${index} accountId is required`);
    return { playerId: `seat-${seat}`, gamePlayerId: seat, accountId,
      fullBattleTag: `Capacity${seat}#${String(1000 + seat)}` };
  });
  const bindings = Object.fromEntries(sources.map((source, index) => {
    const captureId = captureIdForSource(source, index);
    if (typeof captureId !== 'string' || !captureId) throw new Error(`source ${index} captureId is required`);
    return [captureId, { [seats[index]]: players[index].playerId }];
  }));
  return { roomId, roomRound, gameUuid, revision: 1, active: true, players, bindings };
}

function defaultSchedule(batches) {
  return batches.flatMap((sourceBatches, sourceIndex) => sourceBatches.map((batch, batchIndex) => ({
    sourceIndex, batchIndex, offsetMs: batch.offsetMs,
  }))).sort((left, right) => left.offsetMs - right.offsetMs
    || left.sourceIndex - right.sourceIndex || left.batchIndex - right.batchIndex);
}

function validateSchedule(schedule, batches) {
  if (!Array.isArray(schedule)) throw new Error('acceptanceOrder must be an array');
  const seen = new Set(), previous = new Map();
  for (const [index, step] of schedule.entries()) {
    const sourceIndex = step?.sourceIndex, batchIndex = step?.batchIndex;
    if (!Number.isInteger(sourceIndex) || sourceIndex < 0 || sourceIndex >= batches.length
        || !Number.isInteger(batchIndex) || batchIndex < 0 || batchIndex >= batches[sourceIndex].length)
      throw new Error(`invalid acceptanceOrder step ${index}`);
    const key = `${sourceIndex}:${batchIndex}`;
    if (seen.has(key)) throw new Error(`duplicate acceptanceOrder step ${key}`);
    if (batchIndex !== (previous.get(sourceIndex) ?? -1) + 1)
      throw new Error(`source ${sourceIndex} batches must remain sequential`);
    seen.add(key); previous.set(sourceIndex, batchIndex);
  }
  const expected = batches.reduce((count, values) => count + values.length, 0);
  if (seen.size !== expected) throw new Error(`acceptanceOrder covers ${seen.size} of ${expected} batches`);
}

function latestRound(summary) {
  return Math.max(0, ...Object.keys(summary?.rounds ?? {}).map(Number).filter(Number.isFinite));
}

export function canonicalRoomEvent(event) {
  if (!event || typeof event !== 'object') throw new Error('room event must be an object');
  return { roomId: event.roomId, roomRev: event.roomRev, eventId: event.eventId, key: event.key,
    value: clone(event.value), evidence: clone(event.evidence ?? []), sealId: event.sealId,
    contextRevision: event.contextRevision };
}

/** Replays the same production reducers and per-ACK room seals used by ingest.
 * acceptanceOrder should be captured by the online driver when requests commit. */
export function createOfflineRoomOracle({ prepared, roomId, gameUuid, roomRound = 1,
  captureIdForSource, accountIdForSource, acceptanceOrder, batchOptions } = {}) {
  if (!prepared || !Array.isArray(prepared.sources) || !prepared.sources.length)
    throw new Error('prepared fixture sources are required');
  const capture = captureIdForSource ?? ((_source, index) => `capture-${index + 1}`);
  const account = accountIdForSource ?? ((_source, index) => `account-${index + 1}`);
  const context = createOracleRoomContext({ roomId, gameUuid, roomRound, sources: prepared.sources,
    captureIdForSource: capture, accountIdForSource: account });
  const room = createRoomAggregator({ context });
  const reducers = prepared.sources.map((source, index) => createSourceReducer({
    captureId: capture(source, index), sourceContext: {
      gameUuid, gameType: 'normal', localRole: source.role ?? 'player',
      localPlayerId: seatOf(source, index), perspectiveOwner: source.perspectiveOwner ?? seatOf(source, index),
    },
  }));
  const batches = prepared.sources.map(source => batchTimeline(source.events, batchOptions));
  const schedule = acceptanceOrder ? acceptanceOrder.map(clone) : defaultSchedule(batches);
  validateSchedule(schedule, batches);
  const events = [], seals = [];
  for (const step of schedule) {
    const source = prepared.sources[step.sourceIndex], reducer = reducers[step.sourceIndex];
    const captureId = capture(source, step.sourceIndex), accountId = account(source, step.sourceIndex);
    const batch = batches[step.sourceIndex][step.batchIndex];
    reducer.applyBatch(batch.events);
    const summary = reducer.getSummary();
    room.updateSource({ sourceId: captureId, accountId, summary,
      webState: { state: 'in_room', roomId }, classification: 'player_primary' });
    const round = latestRound(summary), sealId = `auto-${captureId}-${summary.throughSeq}`;
    const sealed = room.seal({ sealId, gameRound: round || null,
      final: summary.gameClaims?.some(value => value.kind === 'game.ended') === true });
    events.push(...sealed.events.map(canonicalRoomEvent));
    seals.push({ sourceIndex: step.sourceIndex, batchIndex: step.batchIndex, captureId,
      throughSeq: summary.throughSeq, sealId, emitted: sealed.events.length });
  }
  return { context, schedule, seals, events, state: room.snapshot() };
}

export function compareRoomEvents(expected, actual) {
  if (!Array.isArray(expected) || !Array.isArray(actual)) throw new Error('expected and actual room events must be arrays');
  const left = expected.map(canonicalRoomEvent), right = actual.map(canonicalRoomEvent);
  const mismatches = [];
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    if (!isDeepStrictEqual(left[index], right[index])) mismatches.push({ index,
      expected: left[index] ?? null, actual: right[index] ?? null });
  }
  return { equal: mismatches.length === 0, expectedCount: left.length, actualCount: right.length,
    expectedDigest: canonicalJson(left), actualDigest: canonicalJson(right), mismatches };
}

export function createCaptureResumeCheckpoint({ captureId, durableAck, totalEvents } = {}) {
  if (typeof captureId !== 'string' || !captureId) throw new Error('captureId is required');
  if (!Number.isSafeInteger(durableAck) || durableAck < 0) throw new Error('durableAck must be a nonnegative safe integer');
  if (!Number.isSafeInteger(totalEvents) || totalEvents < durableAck) throw new Error('totalEvents must be at least durableAck');
  return { captureId, durableAck, nextSeq: durableAck + 1, totalEvents,
    remainingEvents: totalEvents - durableAck, transport: { epoch: null, chunk: 0, reset: true } };
}

export function verifyCaptureResume({ checkpoint, captureId, firstSeq, finalAck } = {}) {
  if (!checkpoint || captureId !== checkpoint.captureId) throw new Error('restart must continue the same capture');
  if (firstSeq !== checkpoint.nextSeq) throw new Error(`restart must resume at ack+1 (${checkpoint.nextSeq})`);
  if (!Number.isSafeInteger(finalAck) || finalAck < checkpoint.durableAck || finalAck > checkpoint.totalEvents)
    throw new Error('finalAck is outside the capture recovery range');
  return { captureId, resumedFromAck: checkpoint.durableAck, firstSeq,
    finalAck, acknowledgedAfterRestart: finalAck - checkpoint.durableAck,
    complete: finalAck === checkpoint.totalEvents };
}
