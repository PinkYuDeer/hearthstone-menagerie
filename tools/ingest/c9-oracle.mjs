import { isDeepStrictEqual } from 'node:util';
import { createRoomConsumer } from '../../services/ingest/room-consumer.mjs';
import { createSourceReducer, SOURCE_REDUCER_VERSION } from '../../services/ingest/source-reducer.mjs';
import { canonicalJson, contentHash, createIngestStore } from '../../services/ingest/store.mjs';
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

export function canonicalRoomEvent(event) {
  if (!event || typeof event !== 'object') throw new Error('room event must be an object');
  return { roomId: event.roomId, roomRev: event.roomRev, eventId: event.eventId, key: event.key,
    value: clone(event.value), evidence: clone(event.evidence ?? []), sealId: event.sealId,
    contextRevision: event.contextRevision, type: event.type ?? 'fact' };
}

// These assertions derive scope and coverage from the input schedule, rather
// than comparing two executions of the producer. Strict event comparison is
// a separate check, so missing notifications and changed batch cuts still fail.
export function auditAcceptedRoomSnapshots({ context, sources, batches, acceptanceOrder, events, snapshots }) {
  const errors = [], notices = events.filter(event => event.type === 'rule_snapshot');
  const watermarks = {}, byId = typeof snapshots === 'function' ? null
    : new Map(snapshots.map(snapshot => [`rules-${snapshot.digest}`, snapshot]));
  const readSnapshot = typeof snapshots === 'function' ? snapshots : id => byId.get(id);
  const roster = context.players.map(player => ({ playerId: player.playerId ?? player.id,
    name: (player.fullBattleTag ?? player.name ?? null)?.normalize('NFC') ?? null }))
    .sort((a, b) => a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0);
  const check = (valid, reason) => { if (!valid) errors.push(reason); };
  check(notices.length === acceptanceOrder.length, 'snapshot_notification_coverage');
  const inputs = new Map(sources.map((source, index) => [source.captureId,
    new Map(batches[index].flatMap(batch => batch.events).map(event => [event.seq, event]))]));
  const privateKeys = new Set(['raw', 'hand', 'shop', 'animalKey', 'declarationId']);
  function privateFree(value) {
    return !value || typeof value !== 'object' || Object.entries(value).every(([key, child]) =>
      !privateKeys.has(key) && privateFree(child));
  }
  for (const [index, step] of acceptanceOrder.entries()) {
    const source = sources[step.sourceIndex], batch = batches[step.sourceIndex][step.batchIndex];
    watermarks[source.captureId] = batch.events.at(-1).seq;
    const notice = notices[index], snapshot = notice ? readSnapshot(notice.value?.snapshotId) : null;
    check(Boolean(snapshot), `snapshot_missing:${index}`);
    if (!snapshot) continue;
    check(notice.roomId === context.roomId && notice.contextRevision === context.revision
      && notice.key === [context.roomId, context.roomRound, context.gameUuid, 'game', 'rule.snapshot', 'game']
        .map(encodeURIComponent).join('/'), `notification_scope:${index}`);
    check(isDeepStrictEqual(Object.keys(notice.value).sort(), ['digest', 'snapshotId'])
      && notice.evidence.length === 0, `notification_privacy:${index}`);
    check(snapshot.roomId === context.roomId && snapshot.roomRound === context.roomRound
      && snapshot.gameUuid === context.gameUuid && snapshot.attemptId === (context.attemptId ?? null)
      && snapshot.contextRevision === context.revision && snapshot.rosterDigest === contentHash(roster), `snapshot_scope:${index}`);
    check(isDeepStrictEqual(snapshot.sourceWatermarks, watermarks), `snapshot_watermarks:${index}`);
    check(isDeepStrictEqual(snapshot.sources.map(value => value.sourceId).sort(), Object.keys(watermarks).sort()),
      `snapshot_source_coverage:${index}`);
    const { digest, ...body } = snapshot;
    check(digest === notice.value.digest && digest === contentHash(body), `snapshot_digest:${index}`);
    check(privateFree(snapshot), `snapshot_private_fields:${index}`);
    for (const observed of snapshot.sources) {
      const definition = sources.find(value => value.captureId === observed.sourceId);
      check(observed.accountId === definition?.accountId && observed.throughSeq === watermarks[observed.sourceId],
        `source_binding:${index}:${observed.sourceId}`);
      for (const round of observed.rounds) {
        check(isDeepStrictEqual(Object.keys(round.sections).sort(), ['pairings', 'combatResults', 'combatOpenings', 'protections', 'affordability',
          'activities', 'selections', 'recruitment', 'buildObservations', 'boundaries', 'continuity', 'outcomes', 'coinCaps'].sort()),
        `section_completeness:${index}:${round.round}`);
        for (const [section, rows] of Object.entries(round.sections)) {
          const coverage = round.sectionCoverage[section];
          check(coverage?.accepted === rows.length && (coverage.observed === null
            || Number.isSafeInteger(coverage.observed) && coverage.observed >= rows.length), `section_coverage:${index}:${section}`);
        }
        for (const row of [...Object.values(round.sections).flat(), ...round.players]) {
          const input = inputs.get(observed.sourceId)?.get(row.seq);
          check(row.seq <= watermarks[observed.sourceId] && input?.evidence?.eventId === row.proof.eventId,
            `record_proof:${index}:${observed.sourceId}:${row.seq}`);
        }
        for (const row of round.sections.pairings ?? []) {
          const input = inputs.get(observed.sourceId)?.get(row.seq);
          check(input?.kind === 'combat_pairing' && row.value.kind === 'combat_pairing',
            `pairing_origin:${index}:${observed.sourceId}:${row.seq}`);
          for (const field of ['source', 'boundary', 'pairingScope']) {
            const expected = input?.payload?.[field];
            if (typeof expected === 'string' && expected.length > 0 && expected.length <= 256)
              check(row.value[field] === expected, `pairing_provenance:${index}:${observed.sourceId}:${row.seq}:${field}`);
          }
        }
        for (const row of round.sections.combatResults ?? []) {
          const input = inputs.get(observed.sourceId)?.get(row.seq), value = row.value;
          const label = `${index}:${observed.sourceId}:${row.seq}`;
          check(input?.kind === 'combat_result' && value.kind === 'combat_result', `combat_origin:${label}`);
          check(row.sourceContext?.localRole === 'player' && row.sourceContext.localPlayerId === row.playerId
            && row.sourceContext.perspectiveOwner === row.playerId && value.localPlayerId === row.playerId,
          `combat_authority:${label}`);
          for (const field of ['outcome', 'healthLost', 'armorLost', 'damageApplied', 'lethal', 'ghost', 'pairingScope']) {
            const expected = input?.payload?.[field];
            const valid = expected === null || (['outcome', 'pairingScope'].includes(field)
              ? typeof expected === 'string' && expected.length > 0 && expected.length <= 256 && !/[\u0000-\u001f\u007f]/.test(expected)
              : ['lethal', 'ghost'].includes(field) ? typeof expected === 'boolean'
                : typeof expected === 'number' && Number.isFinite(expected) && expected >= 0);
            if (Object.hasOwn(input?.payload ?? {}, field) && valid)
              check(Object.hasOwn(value, field) && isDeepStrictEqual(value[field], expected), `combat_provenance:${label}:${field}`);
            else if (!Object.hasOwn(input?.payload ?? {}, field) || !valid)
              check(!Object.hasOwn(value, field), `combat_fabrication:${label}:${field}`);
          }
          for (const field of ['kind', 'evidence']) if (typeof input?.payload?.source?.[field] === 'string')
            check(value.source?.[field] === input.payload.source[field], `combat_provenance:${label}:source.${field}`);
        }
        for (const row of round.sections.coinCaps ?? []) {
          const input = inputs.get(observed.sourceId)?.get(row.seq), value = row.value;
          const label = `${index}:${observed.sourceId}:${row.seq}`;
          const owner = definition?.sourceContext?.localPlayerId, mappedOwner = context.bindings[observed.sourceId]?.[owner];
          check(input?.kind === 'coin_cap_snapshot' && value.kind === 'coin_cap_snapshot', `coin_cap_origin:${label}`);
          check(input?.visibility === 'owner_private' && owner != null && mappedOwner === row.playerId
            && [input?.evidence?.ownerPlayerId, input?.subjectPlayerId, input?.payload?.playerId]
              .every(id => id != null && String(id) === String(owner))
            && row.sourceContext?.localRole === 'player' && row.sourceContext.localPlayerId === row.playerId
            && row.sourceContext.perspectiveOwner === row.playerId && value.playerId === row.playerId,
          `coin_cap_authority:${label}`);
          const text = value => typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value);
          const fields = { coinCap: value => value === null || Number.isSafeInteger(value) && value >= 0 && value <= 1000,
            coinCapEvidence: value => value === null || text(value), trigger: text, stateQuality: text, final: value => typeof value === 'boolean' };
          for (const [field, valid] of Object.entries(fields)) {
            const expected = input?.payload?.[field];
            if (Object.hasOwn(input?.payload ?? {}, field) && valid(expected))
              check(Object.hasOwn(value, field) && isDeepStrictEqual(value[field], expected), `coin_cap_provenance:${label}:${field}`);
            else check(!Object.hasOwn(value, field), `coin_cap_fabrication:${label}:${field}`);
          }
          check(Object.keys(value).every(field => ['kind', 'playerId', ...Object.keys(fields)].includes(field)), `coin_cap_minimal_fields:${label}`);
        }
      }
    }
  }
  return { passed: errors.length === 0, acceptedFrames: acceptanceOrder.length,
    snapshotNotifications: notices.length, errors };
}

/** Replays the current durable consumer, including fixed private snapshots.
 * The independent schedule/scope checks above remain outside this pipeline. */
export function replayAcceptedRoom({ context, sources, batches, acceptanceOrder, retainSnapshots = false } = {}) {
  validateSchedule(acceptanceOrder, batches);
  const store = createIngestStore({ sourceFactory: createSourceReducer, reducerVersion: SOURCE_REDUCER_VERSION, now: () => 1000 });
  const consumer = createRoomConsumer(store, { now: () => 1000 });
  store.setFrameHooks({ afterAppend: id => consumer.accept(id), onRollback: ids => consumer.invalidate(ids) });
  try {
    store.putRoomContext(context.roomId, context);
    for (const source of sources) store.createCapture({ ...source, gameUuid: context.gameUuid,
      context, classification: 'player_primary' });
    const seals = [];
    for (const step of acceptanceOrder) {
      const source = sources[step.sourceIndex], events = batches[step.sourceIndex][step.batchIndex].events;
      const result = store.appendFramesBatch([{ captureId: source.captureId,
        frame: { schema: 2, captureId: source.captureId, firstSeq: events[0].seq, lastSeq: events.at(-1).seq, events } }])[0];
      if (result.error) throw result.error;
      seals.push({ ...step, captureId: source.captureId, throughSeq: result.result.ack });
    }
    const events = store.readRoomEventsForRoom(context.roomId).map(canonicalRoomEvent);
    const controls = store.readControlRecords(context.roomId), emitted = new Map();
    for (const event of events) emitted.set(event.sealId, (emitted.get(event.sealId) ?? 0) + 1);
    for (const [index, seal] of seals.entries()) Object.assign(seal,
      { sealId: controls[index].controlId, emitted: emitted.get(controls[index].controlId) ?? 0 });
    const snapshots = retainSnapshots ? events.filter(event => event.type === 'rule_snapshot')
      .map(event => store.getRuleSnapshot(event.value.snapshotId)) : null;
    const integrity = auditAcceptedRoomSnapshots({ context, sources, batches, acceptanceOrder, events,
      snapshots: snapshots ?? (id => store.getRuleSnapshot(id)) });
    return { events, snapshots, seals, integrity, state: consumer.status(context.roomId) };
  } finally { store.close(); }
}

export function createOfflineRoomOracle({ prepared, roomId, gameUuid, roomRound = 1,
  captureIdForSource, accountIdForSource, acceptanceOrder, batchOptions } = {}) {
  if (!prepared || !Array.isArray(prepared.sources) || !prepared.sources.length)
    throw new Error('prepared fixture sources are required');
  const capture = captureIdForSource ?? ((_source, index) => `capture-${index + 1}`);
  const account = accountIdForSource ?? ((_source, index) => `account-${index + 1}`);
  const context = createOracleRoomContext({ roomId, gameUuid, roomRound, sources: prepared.sources,
    captureIdForSource: capture, accountIdForSource: account });
  const sources = prepared.sources.map((source, index) => ({
    captureId: capture(source, index), accountId: account(source, index), sourceContext: {
      gameUuid, gameType: 'normal', localRole: source.role ?? 'player',
      localPlayerId: seatOf(source, index), perspectiveOwner: source.perspectiveOwner ?? seatOf(source, index),
    },
  }));
  const batches = prepared.sources.map(source => batchTimeline(source.events, batchOptions));
  const schedule = acceptanceOrder ? acceptanceOrder.map(clone) : defaultSchedule(batches);
  validateSchedule(schedule, batches);
  return { context, schedule, ...replayAcceptedRoom({ context, sources, batches, acceptanceOrder: schedule, retainSnapshots: true }) };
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
