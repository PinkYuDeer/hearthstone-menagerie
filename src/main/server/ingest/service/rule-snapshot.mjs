import { bindGamePlayer, classifySource, websitePlayerId } from "./classification.mjs";
import { canonicalJson, contentHash } from "./store.mjs";
import { ruleSnapshotContentHash } from "./rule-snapshot-storage.mjs";
import { memoryCombatRows } from "./extractors.mjs";
import { SNAPSHOT_LISTS, keepAnnotation, keepObservation } from "#server/ingest/storage/observations.mjs";

// Server-only evidence. This is deliberately independent of declarations,
// verdicts and public room events. Its caller must persist the returned value
// with the seal, rather than reconstructing an old seal from newer summaries.
export const RULE_SNAPSHOT_VERSION = 1;
export const RULE_SNAPSHOT_EXTRACTION_REVISION = 12;
const own = (value, key) => Object.hasOwn(value ?? {}, key);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 256
  && !/[\u0000-\u001f\u007f]/.test(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const identifier = value => text(value) || integer(value);
const fail = field => { throw new TypeError(`invalid_rule_snapshot:${field}`); };
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
};
const compare = (left, right) => { const a = canonicalJson(left), b = canonicalJson(right); return a < b ? -1 : a > b ? 1 : 0; };
const ordered = values => [...new Map(values.map(value => [canonicalJson(value), value])).values()].sort(compare);
// Only frozen SourceReducer rounds are memoized; mutable fixture inputs always
// take the pure path. A context/identity correction invalidates authorization.
const normalizedRounds = new WeakMap();
const PRIVATE = new Set(['combatOpenings', 'protections', 'affordability', 'selections', 'recruitment', 'coinCaps']);

/** Same roster binding the website can recompute without ingest account or
 * source binding details. Only active seats should be supplied by callers. */
export function ruleSnapshotRosterDigest(players) {
  if (!Array.isArray(players)) fail('roster');
  const rows = players.map(player => {
    checkedObject(player, 'roster.player');
    const id = websitePlayerId(player), name = player.fullBattleTag ?? player.name ?? null;
    if (!text(id) || name !== null && !text(name)) fail('roster.player');
    return { playerId: id, name: name === null ? null : name.normalize('NFC') };
  });
  if (new Set(rows.map(row => row.playerId)).size !== rows.length) fail('roster.duplicate');
  return contentHash(rows.sort((a, b) => a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0));
}

// Separate evidence identity from the website's mutation counter. Consuming a
// notification increments that counter and must not manufacture another seal.
export function ruleSnapshotContextSignature(context) {
  const players = (context.players ?? []).map(player => ({ id: websitePlayerId(player),
    name: (player.fullBattleTag ?? player.name ?? null)?.normalize('NFC') ?? null,
    accountId: player.accountId ?? null, gamePlayerId: player.gamePlayerId ?? null,
    accountHi: player.accountHi ?? null, accountLo: player.accountLo ?? null })).sort(compare);
  return contentHash({ roomId: context.roomId, roomRound: context.roomRound ?? null,
    gameUuid: context.gameUuid ?? null, attemptId: context.attemptId ?? null,
    active: context.active !== false, players, bindings: context.bindings ?? {}, sourceGameUuids: context.sourceGameUuids ?? {},
    ...(context.sourceRosterAliases ? { sourceRosterAliases: context.sourceRosterAliases } : {}),
    ...(context.lobbyFingerprint ? { lobbyFingerprint: context.lobbyFingerprint,
      sourceLobbyFingerprints: context.sourceLobbyFingerprints ?? {},
      sourceRosterBindingConflicts: context.sourceRosterBindingConflicts ?? {} } : {}) });
}

function checkedObject(value, label) {
  if (!object(value)) fail(label);
  // Trusted inputs still cannot execute accessors while we select fields.
  if (Reflect.ownKeys(value).some(key => typeof key !== 'string'
      || !own(Object.getOwnPropertyDescriptor(value, key), 'value'))) fail(`${label}.accessor`);
}

function mappedPlayer(room, source, raw) {
  if (raw == null) return null;
  const identity = object(raw) ? raw : source.summary.identities?.[raw] ?? raw;
  return bindGamePlayer(room, source.sourceId, identity);
}

function authorized(record, section, value, env, fallbackSubject) {
  const context = record.sourceContext;
  if (section === 'coinCaps' && record.visibility !== 'owner_private') return { reason: 'coin_cap_requires_private' };
  if (!object(context) || !own(context, 'perspectiveOwner') || context.perspectiveOwner === null)
    return { reason: 'event_owner_unknown' };
  checkedObject(context, 'sourceContext');
  if (own(context, 'accountId') && context.accountId !== env.source.accountId) return { reason: 'event_account_mismatch' };
  const scoped = { ...env.source, summary: { context, identities: env.source.summary.identities ?? {} } };
  const classification = classifySource(env.room, scoped);
  if (classification.classification !== 'player_primary') return { reason: classification.reason };
  const local = mappedPlayer(env.room, env.source, context.localPlayerId ?? context.localPlayer);
  if (local === null || local !== classification.perspectiveOwner) return { reason: 'local_owner_mismatch' };
  const rawSubject = fallbackSubject ?? value.localPlayerId ?? value.viewPlayerId ?? value.playerId;
  if (section === 'protections' && Array.isArray(value.players)
      && value.players.filter(player => object(player) && mappedPlayer(env.room, env.source, player.playerId) === local).length > 1)
    return { reason: 'duplicate_local_protection' };
  const coreProtection = section === 'protections' && record.visibility === 'public' && record.ownerPlayerId == null
    && !own(value, 'localPlayerId') && Array.isArray(value.players)
    && value.players.filter(player => object(player) && mappedPlayer(env.room, env.source, player.playerId) === local).length === 1;
  const subject = rawSubject == null && (!PRIVATE.has(section) || coreProtection) ? local : mappedPlayer(env.room, env.source, rawSubject);
  if (PRIVATE.has(section) || record.visibility === 'owner_private') {
    const subjects = [record.subjectPlayerId, value.playerId, value.viewPlayerId, value.localPlayerId].filter(value => value != null);
    if (subjects.some(value => mappedPlayer(env.room, env.source, value) !== local)) return { reason: 'private_subject_mismatch' };
    const owner = mappedPlayer(env.room, env.source, record.ownerPlayerId);
    // This one public BaseKind is emitted without owner metadata. Its explicit
    // localPlayerId must prove the same own-view binding; no other private
    // section can use its public visibility bit to bypass an unknown owner.
    const publicProtection = section === 'protections' && record.visibility === 'public'
      && record.ownerPlayerId == null && (own(value, 'localPlayerId')
        && mappedPlayer(env.room, env.source, value.localPlayerId) === local || coreProtection);
    if (owner === null && !publicProtection) return { reason: 'private_owner_unknown' };
    if ((!publicProtection && owner !== local) || subject !== local) return { reason: 'private_owner_mismatch' };
  } else if (record.visibility !== 'public') return { reason: 'visibility_unknown' };
  // Public player observations may describe the other seven players, but only
  // their small public stat whitelist is retained below.
  if (!['players', 'outcomes', 'publicCombats'].includes(section) && subject !== local) return { reason: 'subject_owner_mismatch' };
  if (subject === null) return { reason: 'subject_unbound' };
  return { playerId: subject, context: {
    gameUuid: context.gameUuid, gameType: classification.gameType,
    localRole: 'player', localPlayerId: local, perspectiveOwner: local,
    ...(identifier(context.intervalId) ? { intervalId: context.intervalId } : {}),
  } };
}

function normalizeRecord(record, section, round, env, fallbackSubject) {
  checkedObject(record, 'record');
  const rejected = reason => { env.issue({ round, section, seq: integer(record.seq) ? record.seq : null, reason }); return null; };
  if (!integer(record.seq) || record.seq < 1 || record.seq > env.source.summary.throughSeq) return rejected('sequence_outside_watermark');
  if (!object(record.value)) return rejected('value_missing');
  checkedObject(record.value, 'record.value');
  const auth = authorized(record, section, record.value, env, fallbackSubject);
  if (auth.reason) return rejected(auth.reason);
  if (!object(record.evidence) || !text(record.evidence.eventId)) return rejected('event_proof_missing');
  const missing = section === 'outcomes' ? [...(record.outcomeMissing ?? [])] : [];
  const proof = keepAnnotation('proof', record.evidence, missing, 'proof.');
  const bind = raw => mappedPlayer(env.room, env.source, raw);
  if (section === 'players') {
    // The row's subject is the authorized player; its raw id is not a second binding to check.
    const { playerId: _subject, ...row } = record.value;
    const value = keepObservation(section, row, bind, missing);
    if (value.kind !== 'player_outcome' && !own(value, 'health') && !own(value, 'armor')
      && !own(value, 'endHealth') && !own(value, 'tavernTier')) return null;
    return finishRecord(record, section, round, env, auth, proof, { ...value, playerId: auth.playerId }, missing);
  }
  const value = keepObservation(section, record.value, bind, missing);
  if (['coverage_gap', 'unknown'].includes(value.quality) || value.complete === false) missing.push('quality:incomplete');
  return finishRecord(record, section, round, env, auth, proof, value, missing);
}

function finishRecord(record, section, round, env, auth, proof, value, missing) {
  if (!['hero_select', 'recruit', 'combat', 'complete'].includes(record.phase)) missing.push('phase:unknown');
  if (record.observedRound != null && record.observedRound !== round) missing.push('observedRound:mismatch');
  const result = { seq: record.seq, playerId: auth.playerId,
    phase: ['hero_select', 'recruit', 'combat', 'complete'].includes(record.phase) ? record.phase : null,
    observedRound: record.observedRound ?? null, sourceContext: auth.context,
    proof, value, missing: [...new Set(missing)].sort() };
  for (const reason of result.missing) env.issue({ round, section, seq: record.seq, reason });
  return result;
}

function recordsFor(round, section) {
  if (section === 'publicCombats') return (round.battles ?? []).filter(record => record.value?.kind === 'public_combat_memory')
    .flatMap(record => memoryCombatRows({ gameRound: record.observedRound, phase: record.phase, payload: record.value }).map(row => ({
      ...record, value: { kind: 'public_combat_memory', ...row, ghost: row.ghost === true } })));
  if (section === 'outcomes') {
    checkedObject(round.players ?? {}, 'players');
    const playerObservations = Object.values(round.players ?? {}).flatMap(player => {
      checkedObject(player, 'player');
      return player.observations ?? [];
    });
    return (round.placements ?? []).flatMap(record => {
      checkedObject(record, 'outcome');
      if (record.value != null) checkedObject(record.value, 'outcome.value');
      const rawId = record.value?.playerId;
      const observations = playerObservations.filter(row => {
        checkedObject(row, 'observation'); if (row.value != null) checkedObject(row.value, 'observation.value');
        return row.seq === record.seq && row.value?.playerId === rawId;
      });
      if (!observations.length) return [{ ...record, outcomeMissing: ['observation:missing'] }];
      return observations.map(observation => {
        // A summary's placement and its original player observation must refer
        // to this exact event, never a nearby event or the mutable latest row.
        const missing = [];
        for (const row of [record, observation]) for (const key of ['evidence', 'sourceContext'])
          if (row[key] != null) checkedObject(row[key], `outcome.${key}`);
        if (record.evidence?.eventId !== observation.evidence?.eventId) missing.push('observation:event_mismatch');
        if (canonicalJson(record.sourceContext ?? null) !== canonicalJson(observation.sourceContext ?? null)) missing.push('observation:context_mismatch');
        const value = { ...record.value };
        const rank = observation.value.finalPlacement ?? observation.value.placement ?? observation.value.rank ?? observation.value.leaderboardPlace;
        if (rank !== record.value.rank) missing.push('observation:rank_mismatch');
        for (const key of ['kind', 'boundary', 'quality', 'complete', 'final', 'placementStatus', 'eliminated', 'playState',
          'terminalEvidence', 'eliminationRound', 'eliminationEvidence', 'settlement'])
          if (own(observation.value, key)) value[key] = observation.value[key];
        if (own(observation.value, 'evidence')) value.outcomeEvidence = observation.value.evidence;
        // Undefined occurrence fields are absence, not fabricated null evidence.
        for (const key of Object.keys(value)) if (value[key] === undefined) delete value[key];
        return { ...record, value, outcomeMissing: missing };
      });
    });
  }
  if (['pairings', 'combatResults'].includes(section)) return Array.isArray(round.battles)
    ? round.battles.filter(record => record.value?.kind === (section === 'pairings' ? 'combat_pairing' : 'combat_result')) : [];
  const value = round[section];
  if (section === 'selections' && object(value)) return Object.values(value).flatMap(rows => Array.isArray(rows) ? rows : []);
  return Array.isArray(value) ? value : [];
}

function sourceRounds(source) {
  const values = source.rounds ?? source.summary.rounds ?? {};
  if (Array.isArray(values)) return values.map(value => [value.round, value]);
  checkedObject(values, 'rounds');
  return Object.entries(values).map(([round, value]) => [Number(round), value]);
}

/** Build a detached canonical server-private snapshot. Unknown fields are
 * discarded at every retained payload level. Missing facts remain explicit;
 * this module never decides that an animal is satisfied or has no trigger. */
export function createRuleSnapshot({ context, sources } = {}) {
  checkedObject(context, 'context');
  if (!text(context.roomId) || !integer(context.roomRound) || !text(context.gameUuid)
      || !integer(context.contextRevision ?? context.revision)
      || own(context, 'contextRevision') && own(context, 'revision') && context.contextRevision !== context.revision
      || context.attemptId != null && !text(context.attemptId) || !Array.isArray(context.players)) fail('context.binding');
  if (!Array.isArray(sources)) fail('sources');
  const playerIds = context.players.map(websitePlayerId);
  if (playerIds.some(id => !text(id)) || new Set(playerIds).size !== playerIds.length) fail('context.players');
  const room = { ...context }, missing = [], conflicts = [], sourceWatermarks = {}, results = [];
  const contextSignature = ruleSnapshotContextSignature(context);
  for (const source of sources) {
    checkedObject(source, 'source'); checkedObject(source.summary, 'summary');
    if (!text(source.sourceId) || !text(source.accountId) || !integer(source.summary.throughSeq)
        || own(source.summary, 'captureId') && source.summary.captureId !== source.sourceId
        || own(sourceWatermarks, source.sourceId)) fail('source.binding');
    Object.defineProperty(sourceWatermarks, source.sourceId, { value: source.summary.throughSeq, enumerable: true });
    const issue = value => missing.push({ sourceId: source.sourceId, ...value });
    const env = { room, source, issue }, rounds = [], roundIds = new Set();
    const authorityKey = contentHash({ contextSignature, sourceId: source.sourceId, accountId: source.accountId,
      identities: source.summary.identities ?? {} });
    for (const [roundNumber, round] of sourceRounds(source)) {
      if (!integer(roundNumber) || roundNumber > 100 || roundIds.has(roundNumber)) fail('round.binding');
      roundIds.add(roundNumber); checkedObject(round, 'round');
      const cacheKey = `${authorityKey}:${roundNumber}:${Math.min(source.summary.throughSeq, round.lastSeq ?? source.summary.throughSeq)}`;
      const cached = Object.isFrozen(round) ? normalizedRounds.get(round) : null;
      if (cached?.key === cacheKey) {
        rounds.push(cached.result); missing.push(...cached.missing); conflicts.push(...cached.conflicts); continue;
      }
      const missingFrom = missing.length, conflictFrom = conflicts.length;
      const sections = {}, result = { round: roundNumber, closed: round.closed === true, sections, players: [] };
      result.sectionCoverage = {};
      for (const key of ['firstSeq', 'lastSeq']) if (own(round, key)) {
        if (integer(round[key]) && round[key] <= source.summary.throughSeq) result[key] = round[key];
        else issue({ round: roundNumber, reason: `${key}:outside_watermark` });
      }
      if (round.slim === true) { issue({ round: roundNumber, reason: 'full_round_required' }); rounds.push(result); continue; }
      if (round.closed === true && object(round.confirmedBy) && text(round.confirmedBy.eventId))
        result.confirmedBy = keepAnnotation('proof', round.confirmedBy, [], 'confirmedBy.');
      else if (round.closed === true) issue({ round: roundNumber, reason: 'closure_proof_missing' });
      for (const section of SNAPSHOT_LISTS) {
        const original = recordsFor(round, section);
        const records = original.map(record => normalizeRecord(record, section, roundNumber, env)).filter(Boolean);
        const present = own(round, ['pairings', 'combatResults', 'publicCombats'].includes(section) ? 'battles' : section === 'outcomes' ? 'placements' : section);
        result.sectionCoverage[section] = { observed: present ? original.length : null, accepted: records.length };
        if (!present) issue({ round: roundNumber, section, reason: 'section_missing' });
        const identities = new Map();
        for (const record of records) {
          const key = `${record.seq}:${record.playerId}`, values = identities.get(key) ?? [];
          values.push(record); identities.set(key, values);
        }
        for (const values of identities.values()) if (ordered(values).length > 1) conflicts.push({ sourceId: source.sourceId,
          round: roundNumber, section, seq: values[0].seq, reason: 'observation_conflict',
          refs: ordered(values.map(value => value.proof.eventId)), valueDigests: ordered(values.map(contentHash)) });
        sections[section] = ordered(records);
      }
      checkedObject(round.players ?? {}, 'players');
      for (const [rawId, player] of Object.entries(round.players ?? {})) {
        checkedObject(player, 'player');
        for (const record of player.observations ?? []) {
          const value = normalizeRecord(record, 'players', roundNumber, env, player.playerId ?? rawId);
          if (value) result.players.push(value);
        }
      }
      result.players = ordered(result.players); rounds.push(result);
      if (Object.isFrozen(round)) normalizedRounds.set(round, { key: cacheKey, result,
        missing: missing.slice(missingFrom), conflicts: conflicts.slice(conflictFrom) });
    }
    results.push({ sourceId: source.sourceId, accountId: source.accountId, throughSeq: source.summary.throughSeq,
      rounds: rounds.sort((a, b) => a.round - b.round) });
  }
  const result = { version: RULE_SNAPSHOT_VERSION, roomId: context.roomId, roomRound: context.roomRound,
    gameUuid: context.gameUuid, attemptId: context.attemptId ?? null,
    contextRevision: context.contextRevision ?? context.revision,
    rosterDigest: ruleSnapshotRosterDigest(context.players),
    sourceWatermarks: Object.fromEntries(Object.entries(sourceWatermarks).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)),
    sources: results.sort((a, b) => a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0),
    missing: ordered(missing), conflicts: ordered(conflicts) };
  freeze(result);
  return freeze({ ...result, digest: ruleSnapshotContentHash(result) });
}
