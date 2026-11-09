/** Pure admission of sealed source observations. No actions, runtime creation,
 * rule derivation, target verdicts, penalties or obligation receipts. */
import { contentHash } from '#server/ingest/service/store.mjs';
import { RULE_SNAPSHOT_VERSION, ruleSnapshotRosterDigest } from '#server/ingest/service/rule-snapshot.mjs';
import { validateIngestRuleSnapshot } from '#server/ingest/integration/ingest-rule-evidence.mjs';
import { buildIngestFactPool } from '#server/engine/rules/adapters/ingest-facts.mjs';
import { roomScope, sameScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { animalForUse, deriveGrants } from '#server/engine/rules/kernel/grants.mjs';

const clone = structuredClone;
const own = (value, key) => Object.hasOwn(value ?? {}, key);
const text = value => typeof value === 'string' && value.length > 0;
const formalFields = ['enabled', 'version', 'roomRound', 'gameUuid', 'ingest', 'gameClock', 'gameClockBinding', 'gameClockRevision',
  'gameNames', 'leaderboards', 'actualBattles', 'battles', 'rosterStatus', 'coinCaps', 'gameOver', 'healthRounds', 'heroRounds', 'roundStartPlaces'];
const rawFormal = value => Object.fromEntries(formalFields.filter(key => own(value, key)).map(key => [key, clone(value[key])]));
const fail = message => { throw Object.assign(new Error(message), { status: 409 }); };
const roster = room => (room.players ?? []).filter(player => !player.managed
  && !['left', 'retired'].includes(player.membership) && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8);
function plainData(value, seen = new Set()) {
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
function mergeObservations(facts, observations = []) {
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
  if (!room || !['playing', 'postgame', 'settlement'].includes(room.phase) || room.workflowVersion !== 2) fail('当前房间不能接纳对局证据');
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
  const input = { ...room, formalCompanion: formal,
    ...(adoptLedger ? { current: { ...room.current, ingestSettlementLedger: adoptLedger } } : {}) };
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
    ...(!formalMatches(room.formalCompanion, formal) ? { formalCompanion: clone(formal) } : {}) } };
}
/** Narrow authenticated companion observations. Rule outcomes are forbidden;
 * unsupported raw shapes must gain their own tested observation mapping first. */
function observationSource(room, payload) {
  const use = payload.skillRequestId == null ? null : room.current.skills?.find(use => use.id === payload.skillRequestId);
  if (payload.skillRequestId != null && (!use || use.status !== 'approved' || use.withdrawn || use.withdrawnAt
    || (use.kind ?? use.payload?.mode) === 'copy')) fail('伴侣测量关联的声明已失效');
  let playerId = payload.playerId;
  if (use) {
    let key; try { key = animalForUse(room, use); } catch { fail('声明授予关系不明确'); }
    const sourceId = use.actorType === 'god' ? room.current.god?.boundPlayerId : use.playerId;
    if (playerId != null && playerId !== sourceId || payload.actorType != null && payload.actorType !== (use.actorType ?? 'player')
      || payload.ownerId != null && payload.ownerId !== (use.actorType === 'god' ? use.ownerId : use.playerId)) fail('测量选手与声明实际主体不符');
    const grant = deriveGrants(room).find(grant => grant.state === 'active' && grant.subject === sourceId && grant.animalKey === key
      && (grant.origin === 'symbiosis') === (use.actorType === 'god')
      && grant.owner === (use.actorType === 'god' ? use.ownerId : use.playerId));
    if (!grant) fail('测量声明没有当前合法授予来源');
    return { playerId: sourceId, animalKey: key };
  }
  if (!room.players.some(player => player.id === playerId)) fail('实际测量主体不存在');
  if (payload.actorType != null || payload.ownerId != null) fail('没有声明时不能伪造能力归属');
  return { playerId };
}
function directFacts(room, payload) {
  const reject = message => { throw Object.assign(new Error(message), { status: 403 }); };
  const base = ['type', 'revision', 'operationId', 'ingestEvidenceVersion'];
  const exact = fields => { if (Object.keys(payload).some(key => ![...base, ...fields].includes(key))) reject('伴侣观察包含非原始测量字段'); };
  if (payload.type === 'rank' || payload.type === 'set_elimination_round') {
    exact(['playerId', payload.type === 'rank' ? 'rank' : 'gameRound']);
    return [{ kind: payload.type === 'rank' ? 'placement.final' : 'eliminationRound', key: { playerId: payload.playerId },
      value: payload.type === 'rank' ? { rank: payload.rank } : { gameRound: payload.gameRound } }];
  }
  if (payload.type === 'record_combat') {
    exact(['killerId', 'victimId', 'gameRound', 'damage', 'lethal', 'alivePlayerIds']);
    if (typeof payload.lethal !== 'boolean') reject('致死必须为真实明确观察，不能从伤害推断');
    const result = payload.lethal ? [{ kind: 'kill', key: { victimId: payload.victimId, gameRound: payload.gameRound },
      value: { killerId: payload.killerId, lethal: true, ...(payload.alivePlayerIds ? { alivePlayerIds: payload.alivePlayerIds } : {}) } }] : [];
    if (payload.damage !== undefined) result.push({ kind: 'damage', key: { playerId: payload.victimId, gameRound: payload.gameRound, occurrence: 1 },
      value: { killerId: payload.killerId, damage: payload.damage, outcome: 'loss' } });
    if (!result.length) reject('没有可接纳的实际伤害或致死观察');
    return result;
  }
  if (payload.type === 'record_skill_battle') {
    exact(['skillRequestId', 'playerId', 'actorType', 'ownerId', 'opponentId', 'gameRound', 'outcome', 'won', 'ghost', 'lethal']);
    const source = observationSource(room, payload);
    if (payload.ghost !== undefined && typeof payload.ghost !== 'boolean') reject('幽灵观察类型无效');
    if (payload.won !== undefined && typeof payload.won !== 'boolean') reject('胜负观察类型无效');
    const outcome = payload.outcome ?? (payload.won === true ? 'win' : payload.won === false ? 'loss' : null);
    if (payload.outcome != null && payload.won != null && (payload.outcome === 'win') !== payload.won) reject('胜负原始字段矛盾');
    return [{ kind: 'battle.result', key: { playerId: source.playerId, gameRound: payload.gameRound },
      value: { opponentId: payload.opponentId, outcome, ghost: payload.ghost ?? false,
        ...(payload.lethal !== undefined ? { lethal: payload.lethal } : {}) },
      ...(payload.ghost === undefined ? { state: 'unknown', reason: 'battle_ghost_unobserved' } : {}) }];
  }
  if (payload.type === 'report_skunk_damage') {
    exact(['skillRequestId', 'playerId', 'actorType', 'ownerId', 'noTrigger', 'entries']);
    const source = observationSource(room, payload);
    if (typeof payload.noTrigger !== 'boolean' || !Array.isArray(payload.entries) || payload.entries.length > 64) reject('损失观察须为实际条目列表');
    if (payload.noTrigger && payload.entries.length) reject('无触发观察不能同时带实际损失');
    return payload.entries.map((entry, index) => {
      if (!entry || Object.keys(entry).some(key => !['killerId', 'gameRound', 'damage', 'outcome'].includes(key))) reject('损失条目包含非原始测量字段');
      return { kind: 'damage', key: { playerId: source.playerId, gameRound: entry.gameRound, occurrence: index + 1 },
        value: { killerId: entry.killerId, damage: entry.damage, outcome: entry.outcome } };
    });
  }
  reject('此伴侣能力不支持该物理观察类型');
}
export function acceptCompanionObservation(room, payload, { at, id } = {}) {
  if (!payload || !plainData(payload)) throw Object.assign(new Error('伴侣物理观察结构无效'), { status: 400 });
  if (!['rank', 'set_elimination_round', 'record_combat', 'record_skill_battle', 'report_skunk_damage'].includes(payload.type))
    throw Object.assign(new Error('此伴侣能力不支持该物理观察类型'), { status: 403 });
  if (!room || !['playing', 'postgame', 'settlement'].includes(room.phase) || !text(room.formalCompanion?.gameUuid)
    || room.formalCompanion.roomRound !== room.roundNumber) fail('伴侣物理观测尚未绑定当前实际游戏');
  const drafts = directFacts(room, payload), validated = drafts.map(draft => {
    const fact = FACT_DEFINITIONS.find(row => row.kind === draft.kind);
    try {
      // Validate all known coordinates and measurements even when one original
      // observation (ghost) is absent. The substitute never enters stored facts.
      const rawValue = draft.state === 'unknown' ? { ...draft.value, ghost: false } : draft.value;
      const data = fact.manual.validate(room, { key: draft.key, value: rawValue });
      if (draft.state === 'unknown') delete data.value.ghost;
      return { kind: draft.kind, ...data, state: draft.state ?? 'known', ...(draft.reason ? { reason: draft.reason } : {}) };
    } catch (error) { throw Object.assign(new Error(error.message), { status: 400 }); }
  });
  if (!text(at) || typeof id !== 'function') throw new TypeError('Companion observation requires trusted time and identity');
  const recordId = id(), scope = roomScope(room);
  if (!text(recordId)) throw new TypeError('Companion observation identity is missing');
  const previous = sameScope(room.current?.ingestEvidence?.scope, scope) ? room.current.ingestEvidence : null;
  const added = validated.map((row, index) => ({ kind: row.kind, key: row.key, state: row.state,
    value: row.state === 'known' ? row.value : null, ...(row.state === 'unknown' ? { reason: row.reason, partial: row.value } : {}),
    source: 'ingest_auto', refs: [{ kind: row.kind, key: clone(row.key), source: 'ingest_auto', authority: 'companion',
      identity: { recordId, entry: index }, at }] }));
  const observations = [...clone(previous?.observations ?? []), ...added];
  const existingPool = sameScope(room.current?.ingestFactPool?.scope, scope) ? room.current.ingestFactPool : null;
  const pool = !added.length && existingPool ? clone(existingPool) : {
    ...(existingPool ? clone(existingPool) : { scope, sourceWatermarks: {}, facts: [] }),
    snapshotDigest: contentHash({ scope, sealedDigest: previous?.digest ?? null, observations }),
    facts: mergeObservations(existingPool?.facts ?? [], added) };
  const evidence = { ...clone(previous ?? { scope, sourceWatermarks: {}, sourceDigests: {}, sources: [], snapshot: null }), observations,
    history: [...clone(previous?.history ?? []), { id: recordId, at, kind: 'companion_observation', type: payload.type,
      source: 'companion', raw: clone(payload), observations: validated.map(row => ({ kind: row.kind, key: row.key, value: row.value, state: row.state })) }] };
  return { changed: true, patch: { 'current.ingestFactPool': pool, 'current.ingestEvidence': evidence } };
}
function formalMatches(previous, next) {
  return previous?.enabled === next.enabled && previous.version === next.version
    && previous.roomRound === next.roomRound && previous.gameUuid === next.gameUuid;
}
