/** Pure admission of sealed source observations. No actions, runtime creation,
 * rule derivation, target verdicts, penalties or obligation receipts. */
import { contentHash } from '#server/ingest/service/store.mjs';
import { RULE_SNAPSHOT_VERSION, ruleSnapshotRosterDigest } from '#server/ingest/service/rule-snapshot.mjs';
import { validateIngestRuleSnapshot } from '#server/ingest/integration/ingest-rule-evidence.mjs';
import { buildIngestFactPool } from '#server/engine/rules/adapters/ingest-facts.mjs';
import { roomScope, sameScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';

const clone = structuredClone;
const own = (value, key) => Object.hasOwn(value ?? {}, key);
const text = value => typeof value === 'string' && value.length > 0;
const formalFields = ['enabled', 'version', 'roomRound', 'gameUuid', 'ingest', 'gameClock', 'gameClockBinding', 'gameClockRevision',
  'gameNames', 'leaderboards', 'actualBattles', 'battles', 'rosterStatus', 'coinCaps', 'gameOver', 'healthRounds', 'heroRounds', 'roundStartPlaces'];
const rawFormal = value => Object.fromEntries(formalFields.filter(key => own(value, key)).map(key => [key, clone(value[key])]));
const fail = message => { throw Object.assign(new Error(message), { status: 409 }); };
const roster = room => (room.players ?? []).filter(player => !player.managed
  && !['left', 'retired'].includes(player.membership) && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8);
export function plainData(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value) || typeof value === 'number' && Number.isFinite(value)) return true;
  if (!value || typeof value !== 'object' || seen.has(value) || Object.getOwnPropertySymbols(value).length
    || !Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  const next = new Set(seen).add(value);
  if (Array.isArray(value) && Object.keys(value).length !== value.length) return false;
  return Object.keys(value).every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return own(descriptor, 'value') && plainData(descriptor.value, next);
  });
}
function scopeFor(room, snapshot) { return { ...roomScope(room), gameUuid: snapshot.gameUuid }; }
function previousEvidence(room, snapshot) {
  const previous = room.current?.ingestEvidence;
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
      source: 'ingest_auto', reason: 'independent_companion_observations', refs };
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
  if (!room || !['playing', 'postgame', 'settlement'].includes(room.phase)) fail('当前房间不能接纳对局证据');
  const players = roster(room);
  if (players.length !== 8 || new Set(players.map(player => player.id)).size !== 8) fail('采集证据需要完整八人名单');
  if (!plainData(snapshot) || snapshot.version !== RULE_SNAPSHOT_VERSION || !text(snapshot.gameUuid)) fail('采集快照结构无效');
  try {
    validateIngestRuleSnapshot(snapshot, { snapshotId: `rules-${snapshot.digest}`, digest: snapshot.digest,
      roomId: snapshot.roomId, roomRound: snapshot.roomRound, gameUuid: snapshot.gameUuid, contextRevision: snapshot.contextRevision });
  } catch (error) { fail(`采集快照封印无效：${error.message}`); }
  if (snapshot.roomId !== room.id || snapshot.roomRound !== room.roundNumber
    || snapshot.attemptId !== (room.current?.companionAttemptId ?? null)
    || snapshot.contextRevision > room.revision || snapshot.rosterDigest !== ruleSnapshotRosterDigest(players)) fail('采集快照范围与当前房间不符');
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
  const formal = room.formalCompanion;
  if (formal?.roomRound === room.roundNumber && text(formal.gameUuid) && formal.gameUuid !== snapshot.gameUuid) fail('采集快照属于另一场实际游戏');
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

/** Only observational inputs are returned. Callers apply the patch inside their
 * existing atomic command transaction and derive once after all writes succeed. */
export function acceptIngestSnapshot(room, snapshot, { at, id, getVerifiedCardCatalog, kind = 'facts', force = false } = {}) {
  if (!validateIngestSnapshot(room, snapshot)) return { changed: false, patch: {} };
  const previous = previousEvidence(room, snapshot);
  if (!force && previous?.digest === snapshot.digest) return { changed: false, patch: {} };
  if (!text(at) || typeof id !== 'function' || !text(kind)) throw new TypeError('Evidence admission requires injected time, id and audit kind');
  const formal = { ...rawFormal(room.formalCompanion), enabled: true, version: 2,
    roomRound: room.roundNumber, gameUuid: snapshot.gameUuid };
  const ledger = room.current?.ingestSettlementLedger, oldScope = ledger?.scope;
  const adoptLedger = oldScope && oldScope.gameUuid === null
    && ['roomId', 'roomRound', 'attemptId'].every(key => oldScope[key] === roomScope(room)[key])
    ? { ...clone(ledger), scope: { ...clone(oldScope), gameUuid: snapshot.gameUuid } } : null;
  const ownership = room.current.records.facts.settlementOwnership, humanScope = ownership.scope;
  const adoptOwnership = humanScope && humanScope.gameUuid === null
    && ['roomId', 'roomRound', 'attemptId'].every(key => humanScope[key] === roomScope(room)[key])
    ? { ...clone(ownership), scope: { ...clone(humanScope), gameUuid: snapshot.gameUuid } } : null;
  const current = { ...room.current, ...(adoptLedger ? { ingestSettlementLedger: adoptLedger } : {}),
    ...(adoptOwnership ? { records: { ...room.current.records, facts: { ...room.current.records.facts,
      settlementOwnership: adoptOwnership } } } : {}) };
  const input = { ...room, formalCompanion: formal, current };
  // Build before constructing any patch; extractor failures are never swallowed.
  const extracted = buildIngestFactPool(input, snapshot, { getVerifiedCardCatalog });
  const pool = { ...extracted, facts: mergeObservations(extracted.facts, previous?.observations) };
  const hashes = sourceDigests(snapshot), sources = snapshot.sources.map(source => ({ sourceId: source.sourceId,
    accountId: source.accountId, throughSeq: source.throughSeq, digest: hashes[source.sourceId],
    refs: [...new Set(source.rounds.flatMap(round => [...Object.values(round.sections ?? {}).flat(), ...(round.players ?? [])]
      .map(record => record.proof?.eventId).filter(text)))].sort() }));
  const metadata = { id: id(), at, kind, digest: snapshot.digest, contextRevision: snapshot.contextRevision,
    sourceWatermarks: clone(snapshot.sourceWatermarks), sourceDigests: hashes };
  if (!text(metadata.id)) throw new TypeError('Evidence admission id must be nonempty');
  const evidence = { scope: scopeFor(room, snapshot), digest: snapshot.digest, contextRevision: snapshot.contextRevision,
    sourceWatermarks: clone(snapshot.sourceWatermarks), sourceDigests: hashes, sources,
    snapshot: clone(snapshot), observations: clone(previous?.observations ?? []), history: [...clone(previous?.history ?? []), metadata] };
  return { changed: true, patch: { 'current.ingestFactPool': pool, 'current.ingestEvidence': evidence,
    ...(adoptLedger ? { 'current.ingestSettlementLedger': adoptLedger } : {}),
    ...(adoptOwnership ? { 'current.records.facts.settlementOwnership': adoptOwnership } : {}),
    ...(!formalMatches(room.formalCompanion, formal) ? { formalCompanion: clone(formal) } : {}) } };
}
function formalMatches(previous, next) {
  return previous?.enabled === next.enabled && previous.version === next.version
    && previous.roomRound === next.roomRound && previous.gameUuid === next.gameUuid;
}
