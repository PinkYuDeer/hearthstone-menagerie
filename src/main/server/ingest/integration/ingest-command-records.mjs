/** Pure admission of sealed source observations. No actions, runtime creation,
 * rule derivation, target verdicts, penalties or obligation receipts. */
import { contentHash } from '#server/ingest/service/store.mjs';
import { RULE_SNAPSHOT_VERSION, ruleSnapshotRosterDigest } from '#server/ingest/service/rule-snapshot.mjs';
import { validateIngestRuleSnapshot } from '#server/ingest/integration/ingest-rule-evidence.mjs';
import { extractAutomaticFactPool as buildIngestFactPool } from '#server/engine/rules/automatic-observations.mjs';
import { roomScope, sameScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { appendObservationAdmission, stageAdmissionSourceInputs,
  replaceAdmissionSourceInputs } from '#server/engine/room/records/observation-admissions.mjs';

const clone = structuredClone;
const own = (value, key) => Object.hasOwn(value ?? {}, key);
/** @param {unknown} value @returns {value is string} */
const text = value => typeof value === 'string' && value.length > 0;
/** @returns {never} */
const fail = message => { throw Object.assign(new Error(message), { status: 409 }); };
const roster = room => (room.roster.players ?? []).filter(player => !player.managed
  && !['left', 'retired'].includes(player.membership) && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8);
export function plainData(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value) || typeof value === 'number' && Number.isFinite(value)) return true;
  if (!value || typeof value !== 'object' || seen.has(value) || Object.getOwnPropertySymbols(value).length
    || !Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  const next = new Set(seen).add(value);
  if (Array.isArray(value) && Object.keys(value).length !== value.length) return false;
  return Object.keys(value).every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return !!descriptor && own(descriptor, 'value') && plainData(descriptor.value, next);
  });
}
function scopeFor(room, snapshot) {
  return { ...roomScope(room), attemptId: snapshot.attemptId ?? null, gameUuid: snapshot.gameUuid };
}
function previousEvidence(room, snapshot) {
  const records = room.current?.records.observations;
  const previous = records?.scope && { scope: records.scope, ...records.watermarks };
  return sameScope(previous?.scope, scopeFor(room, snapshot)) ? previous : null;
}
export function mergeObservations(facts, observations = []) {
  const result = clone(facts);
  for (const observation of observations) {
    const index = result.findIndex(row => row.kind === observation.kind && contentHash(row.key) === contentHash(observation.key));
    if (index < 0) { result.push(clone(observation)); continue; }
    const previous = result[index], refs = [...(previous.refs ?? []), ...(observation.refs ?? [])];
    const left = previous.value ?? previous.partial ?? {}, right = observation.value ?? observation.partial ?? {};
    const disagree = Object.keys(left).some(key => own(right, key) && contentHash(left[key]) !== contentHash(right[key]));
    if (previous.state !== 'conflict' && observation.state !== 'conflict' && !disagree) {
      const complete = [previous, observation].find(row => row.state === 'known');
      result[index] = complete ? { ...complete, refs } : { ...previous, partial: { ...left, ...right }, refs };
    } else result[index] = { kind: observation.kind, key: clone(observation.key), state: 'conflict', value: null,
      source: 'automatic', reason: 'independent_companion_observations', refs };
  }
  return result;
}
function sourceDigests(snapshot) {
  return Object.fromEntries(snapshot.sources.map(source => [source.sourceId, contentHash(source)]));
}

/** Validate a server-private immutable seal and the exact game/roster/attempt.
 * Return false for an obsolete source watermark; malformed/conflicting input
 * throws. This function does not consume ids or perform extraction/derivation. */
export function validateIngestSnapshot(room, snapshot) {
  if (!room || !['playing', 'postgame', 'settlement'].includes(room.meta?.phase)) fail('当前房间不能接纳对局证据');
  const players = roster(room);
  if (players.length !== 8 || new Set(players.map(player => player.id)).size !== 8) fail('采集证据需要完整八人名单');
  if (!plainData(snapshot) || snapshot.version !== RULE_SNAPSHOT_VERSION || !text(snapshot.gameUuid)) fail('采集快照结构无效');
  try {
    validateIngestRuleSnapshot(snapshot, { snapshotId: `rules-${snapshot.digest}`, digest: snapshot.digest,
      roomId: snapshot.roomId, roomRound: snapshot.roomRound, gameUuid: snapshot.gameUuid, contextRevision: snapshot.contextRevision });
  } catch (error) { fail(`采集快照封印无效：${error.message}`); }
  if (snapshot.roomId !== room.id || snapshot.roomRound !== room.meta?.gameNumber
    || snapshot.attemptId !== (room.current?.records.observations.attempt?.id ?? null)
    || snapshot.contextRevision > room.meta?.revision || snapshot.rosterDigest !== ruleSnapshotRosterDigest(players)) fail('采集快照范围与当前房间不符');
  for (const source of snapshot.sources) {
    if (!text(source.accountId)) fail('采集来源账号无效');
    const rounds = new Set();
    for (const round of source.rounds) {
      if (!Number.isSafeInteger(round?.round) || round.round < 0 || round.round > 100 || rounds.has(round.round)
        || !round.sections || typeof round.sections !== 'object' || Array.isArray(round.sections)
        || !Array.isArray(round.players) || Object.values(round.sections).some(records => !Array.isArray(records))) fail('采集来源回合结构无效');
      rounds.add(round.round);
      for (const record of [...Object.values(round.sections).flat(), ...round.players]) {
        if (!record || !Number.isSafeInteger(record.seq) || record.seq < 1 || record.seq > source.throughSeq
          || !text(record.proof?.eventId) || !record.sourceContext || !record.value || typeof record.value !== 'object') fail('采集原始观测结构无效');
      }
    }
  }
  const bound = room.current.records.observations.scope;
  if (bound?.roomRound === room.meta?.gameNumber && text(bound.gameUuid) && bound.gameUuid !== snapshot.gameUuid) fail('采集快照属于另一场实际游戏');
  const previous = previousEvidence(room, snapshot);
  if (!previous) return true;
  if (snapshot.digest === previous.digest) return true;
  if (snapshot.contextRevision < previous.contextRevision) return false;
  const watermarks = previous.sourceWatermarks ?? {}, incoming = snapshot.sourceWatermarks;
  if (Object.entries(watermarks).some(([sourceId, seq]) => !own(incoming, sourceId) || incoming[sourceId] < seq)) return false;
  const nextHashes = sourceDigests(snapshot), oldHashes = previous.sourceDigests ?? {};
  for (const [sourceId, seq] of Object.entries(watermarks)) if (incoming[sourceId] === seq && nextHashes[sourceId] !== oldHashes[sourceId])
    fail('同一来源序列的封印原证发生冲突');
  const sameSources = Object.keys(watermarks).length === Object.keys(incoming).length;
  if (sameSources && Object.entries(watermarks).every(([sourceId, seq]) => incoming[sourceId] === seq))
    fail('同一来源水位集合不能更换快照封印');
  return true;
}

function snapshotInputRows(snapshot, admission, watermarks) {
  const origin = { source: admission.document, path: ['payload'] };
  const base = { origin, authority: 'automatic',
    sourceState: { activity: 'active', status: null, withdrawal: 'live', reportedDispute: 'none' },
    coordinates: {}, binding: {}, reference: { identity: {}, key: {}, evidenceRefs: [] }, missing: [] };
  const inputs = [{ ...base, kind: 'snapshot', data: snapshot },
    { ...base, kind: 'context', data: { enabled: true, version: 2, roomRound: snapshot.roomRound, gameUuid: snapshot.gameUuid } }];
  if (watermarks.gameClockBinding?.snapshotDigest === snapshot.digest) inputs.push({ ...base, kind: 'clock',
    data: { binding: clone(watermarks.gameClockBinding), revision: watermarks.gameClockRevision } });
  for (const update of admission.coinCapUpdates ?? []) inputs.push({ ...base, kind: 'coin-cap',
    binding: { playerId: update.playerId }, reference: { identity: { reportId: update.reportId },
      key: { id: update.reportId, playerId: update.playerId }, evidenceRefs: [] }, data: {} });
  return inputs;
}

/** Finalize the same actual admission after coin identifiers and clock witnesses were recorded.
 * @param {import('#server/engine/room/records/room-record-types.js').DraftRoom} room
 * @param {import('./observation-repository-types.js').ObservationSourceTransaction} sourceView */
export function finalizeSnapshotSourceInputs(room, sourceView) {
  const records = room.current.records.observations;
  const admission = records.admissions.findLast(row => 'digest' in row
    && row.digest === records.watermarks.digest && row.document.documentHash === records.watermarks.snapshot?.documentHash);
  if (!admission || !('digest' in admission) || !records.scope) throw new TypeError('Selected snapshot admission is missing');
  const original = sourceView.resolve(admission.document);
  if (original?.kind !== 'sealed_snapshot') throw new TypeError('Selected snapshot original is missing');
  const reference = stageAdmissionSourceInputs(records.scope, admission,
    snapshotInputRows(original.payload, admission, records.watermarks), sourceView);
  return { 'current.records.observations.sources': replaceAdmissionSourceInputs(records.sources, reference, sourceView) };
}

/** Only observational inputs are returned. Callers apply the patch inside their
 * existing atomic command transaction and derive once after all writes succeed. */
/** @param {import('#server/engine/room/records/room-record-types.js').DraftRoom} room
 * @param {import('#server/engine/room/records/observation-input-types.js').SealedRuleSnapshot} snapshot
 * @param {{at?:string,id?:()=>string,observationSources?:import('./observation-repository-types.js').ObservationSourceTransaction,
 * getVerifiedCardCatalog?:(...args:unknown[])=>unknown,kind?:string,force?:boolean}} [options] */
export function acceptIngestSnapshot(room, snapshot,
  { at, id, getVerifiedCardCatalog, observationSources, kind = 'facts', force = false } = {}) {
  if (!validateIngestSnapshot(room, snapshot)) return { changed: false, patch: {} };
  const previous = previousEvidence(room, snapshot);
  if (!force && previous?.digest === snapshot.digest) return { changed: false, patch: {} };
  if (!text(at) || typeof id !== 'function' || !text(kind)) throw new TypeError('Evidence admission requires injected time, id and audit kind');
  if (!observationSources?.stage) throw new TypeError('Evidence admission requires an observation source transaction');
  const scope = scopeFor(room, snapshot), ownership = room.current.records.facts.settlementOwnership, humanScope = ownership.scope;
  const adoptOwnership = humanScope && humanScope.gameUuid === null
    && ['roomId', 'roomRound', 'attemptId'].every(key => humanScope[key] === roomScope(room)[key])
    ? { ...clone(ownership), scope: { ...clone(humanScope), gameUuid: snapshot.gameUuid } } : null;
  const current = { ...room.current, records: { ...room.current.records,
    observations: { ...room.current.records.observations, scope },
    facts: { ...room.current.records.facts, ...(adoptOwnership ? { settlementOwnership: adoptOwnership } : {}) } } };
  // Extraction errors remain part of the atomic admission; no source is committed on failure.
  buildIngestFactPool({ ...room, current }, snapshot, { getVerifiedCardCatalog });
  const hashes = sourceDigests(snapshot), sources = snapshot.sources.map(source => ({ sourceId: source.sourceId,
    accountId: source.accountId, throughSeq: source.throughSeq, digest: hashes[source.sourceId],
    refs: [...new Set(source.rounds.flatMap(round => [...Object.values(round.sections ?? {}).flat(), ...(round.players ?? [])]
      .map(record => record.proof?.eventId).filter(text)))].sort() }));
  const document = observationSources.stage({ kind: 'sealed_snapshot', payload: snapshot });
  const players = roster(room).map(({ id: playerId, seat, name, accountId, fullBattleTag }) => ({
    id: playerId, seat, name: name ?? null, accountId: accountId ?? null,
    ...(fullBattleTag == null ? {} : { fullBattleTag }),
  }));
  const metadata = { id: id(), at, kind, document, digest: snapshot.digest, contextRevision: snapshot.contextRevision,
    players, sourceWatermarks: clone(snapshot.sourceWatermarks), sourceDigests: hashes };
  if (!text(metadata.id)) throw new TypeError('Evidence admission id must be nonempty');
  const watermarks = { ...clone(previous ?? {}), digest: snapshot.digest, contextRevision: snapshot.contextRevision,
    sourceWatermarks: clone(snapshot.sourceWatermarks), sourceDigests: hashes, sourceDescriptors: sources, snapshot: document };
  delete watermarks.scope;
  const inputReference = stageAdmissionSourceInputs(scope, metadata, snapshotInputRows(snapshot, metadata, watermarks), observationSources);
  return { changed: true, patch: { ...appendObservationAdmission(room, scope, metadata, watermarks, inputReference, observationSources),
    ...(adoptOwnership ? { 'current.records.facts.settlementOwnership': adoptOwnership } : {}) } };
}
