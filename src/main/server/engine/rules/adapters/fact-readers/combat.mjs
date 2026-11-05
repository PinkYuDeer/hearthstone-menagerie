import { keyObject, active, human, selected, mergeRows, recordKeys, integer, effectiveFactEvents,
  canonicalFactKey, uniqueRefs, roomScope, sameScope, withinProjection } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { coverageFor, terminal } from '#server/engine/rules/adapters/fact-readers/timing.mjs';
import { requestAnimal } from '#server/engine/rules/adapters/fact-readers/legacy-timing.mjs';
import { animalKeyFor } from '#server/engine/rules/ruleset.mjs';
import { inRequest, scopedKey } from '#server/engine/rules/adapters/fact-readers/qualification.mjs';

const damageIdentity = entry => canonicalFactKey(Object.fromEntries(['killerId', 'gameRound', 'damage', 'outcome']
  .map(name => [name, entry[name] ?? null])));
export function sourceRefs(room, row, collection) {
  const requestId = row.skillRequestId ?? row.requestId;
  const identity = { ...(collection === 'combatEvents' ? { eventId: row.id } : { reportId: row.reportId ?? row.id }),
    ...(requestId != null ? { requestId } : {}) };
  if (collection === 'damageReports') {
    if (row.entryData.id != null) identity.entryId = row.entryData.id;
    else identity.entry = damageIdentity(row.entryData);
  }
  // Historical records may predate ids; use their business coordinates, never array order.
  if (identity.eventId == null && identity.reportId == null) Object.assign(identity,
    Object.fromEntries(['playerId', 'killerId', 'victimId', 'gameRound', 'metric'].map(name => [name, row[name] ?? null])));
  const key = { ...Object.fromEntries(['id', 'reportId', 'eventId', 'entry', 'playerId', 'killerId', 'victimId',
    'gameRound', 'opponentId', 'metric'].filter(name => row[name] != null).map(name => [name, row[name]])),
  ...(row.id == null && row.reportId == null && row.factCollection ? { factCollection: row.factCollection } : {}),
  ...(requestId != null ? { requestId } : {}) };
  if (collection === 'damageReports') {
    delete key.entry;
    Object.assign(key, row.entryData.id != null ? { entryId: row.entryData.id } : { entryIdentity: identity.entry });
  }
  const ledger = room.current?.ingestCombatLedger;
  const registrations = sameScope(ledger?.scope, roomScope(room)) ? Object.values(ledger.registrations ?? {})
    .filter(saved => saved.recordId === row.id && saved.logicalKey === row.ingestCombat?.logicalKey) : [];
  const evidenceRefs = uniqueRefs([...(row.evidenceRefs ?? []), ...(row.ingestCombat?.evidenceRefs ?? []),
    ...registrations.flatMap(saved => saved.appliedPlan?.evidenceRefs ?? [])]);
  return [{ identity: canonicalFactKey(identity), key: canonicalFactKey(key), source: human(row) ? 'human' : collection,
    ...(evidenceRefs.length ? { evidenceRefs } : {}),
    ...(collection === 'damageReports' ? { qualification: { judgeApproved: row.status === 'approved',
      timing: row.entryData.gameRound == null ? 'request_window' : 'recorded', damageProvided: row.entryData.damage != null } } : {}) }];
}
const references = (room, collection) => ({ refs: row => sourceRefs(room, row, row.factCollection ?? collection) });

// Retired reports remain audit records; only current rows participate in a
// fact query. Pending/conflicting current rows must still request review.
const currentRecord = row => active(row) && !row.withdrawn
  && !['rejected', 'withdrawn', 'superseded', 'suspended', 'revoked'].includes(row.status);
// Approved combat reports already have a real event. Only unresolved claims
// add a source here, so approval cannot duplicate a physical kill.
const killRows = (room, context) => [...effectiveFactEvents(room, context).filter(row => row.lethal !== false)
  .map(row => ({ ...row, factCollection: 'combatEvents' })),
...(room.current?.combatReports ?? []).filter(row => currentRecord(row) && withinProjection(row, context) && row.lethal !== false
  && ['pending', 'conflict'].includes(row.status)).map(row => ({ ...row, factCollection: 'combatReports' }))];
export const combatKeys = (room, context) => killRows(room, context).map(row => ({
  id: row.id, requestId: row.skillRequestId ?? row.requestId, playerId: row.playerId, gameRound: row.gameRound,
  opponentId: row.opponentId, killerId: row.killerId, victimId: row.victimId, metric: row.metric,
}));
export const battleKeys = (room, context = {}) => recordKeys('battleReports', row => currentRecord(row)
  && withinProjection(row, context) && row.outcome != null && inRequest(row, context)
  && (context.subjectId == null || row.playerId === context.subjectId))(room);
export const opponentKeys = room => [...recordKeys('battleReports', row => currentRecord(row) && !!row.opponentId)(room),
  ...recordKeys('ingestOpeningRegistrations', row => !!row.conclusion?.opponentId)(room)];
function currentArmorContext(room, row, context) {
  if (row.armorContext == null) return true;
  const finish = context?.get ? context.get('game.terminal', { kind: 'rules' }) : terminal(room, { kind: 'rules' });
  if (finish.state === 'conflict') return false;
  const end = finish.state === 'known' ? finish.value : null;
  const ranks = context?.get ? (room.players ?? []).map(player => ({ id: player.id,
    outcome: context.get('placement.final', { playerId: player.id }) })) : null;
  const pair = ranks ? [1, 2].map(rank => ranks.find(item => item.outcome.state === 'known' && item.outcome.value === rank)?.id ?? null)
    : [room.current?.rankings?.[0] ?? null, room.current?.rankings?.[1] ?? null];
  return row.armorContext === JSON.stringify([...pair, end])
    || end != null && Number(row.gameRound) === end && row.armorContext === JSON.stringify([...pair, null]);
}
export const terminalArmorKeys = (room, context = {}) => recordKeys('battleReports', row => currentRecord(row)
  && row.metric === 'armored_win' && currentArmorContext(room, row, context))(room);
const currentUse = row => currentRecord(row) && row.status === 'approved' && row.withdrawnAt == null
  && row.withdrawnWithRequestId == null && !(row.judgeUpdates ?? []).some(update => update.kind === 'withdrawal');
function survivalReport(room, row) {
  if (row.metric != null && row.metric !== 'survival') return null;
  if (row.metric != null && row.playerId != null) return row;
  // Old battle rows omitted these fields. Decode only an unambiguous current
  // dog use with its actual owner/grant; never guess from observation values.
  const requestId = row.skillRequestId ?? row.requestId;
  const aliases = (room.current?.skills ?? []).filter(use => requestId != null && use.id === requestId);
  if (aliases.length !== 1) return null;
  const request = aliases[0];
  if (!currentUse(request) || (request.kind ?? request.payload?.mode) === 'copy'
    || !(room.players ?? []).some(player => player.id === request.playerId && !player.managed)
    || row.playerId != null && row.playerId !== request.playerId) return null;
  const god = request.actorType === 'god';
  if (god && (room.god?.id !== request.ownerId || room.current?.god?.boundPlayerId !== request.playerId)) return null;
  const role = god ? room.current?.god?.borrowedRoleId : room.current?.picks?.[request.playerId];
  try {
    if (role == null || animalKeyFor(role) !== animalKeyFor(request.roleId ?? role)) return null;
    const current = { ...room, current: { ...room.current, skills: (room.current.skills ?? []).filter(currentUse) } };
    if (requestAnimal(current, request) !== 'dog') return null;
  } catch { return null; }
  return { ...row, metric: 'survival', playerId: request.playerId };
}
const survivorRows = (room, context) => [...(room.current?.battleReports ?? []).filter(row => currentRecord(row) && withinProjection(row, context))
  .map(row => survivalReport(room, row)).filter(row => row?.metric === 'survival')
  .map(row => ({ ...row, factCollection: 'battleReports' })),
  ...effectiveFactEvents(room, context).filter(row => currentRecord(row) && (row.lethal === false || row.hasIceBlock === true)
    && ['killable', 'survivedKillable', 'couldBeKilled', 'hasIceBlock'].some(name => typeof row[name] === 'boolean'))
    .map(row => ({ ...row, factCollection: 'combatEvents', playerId: row.victimId, opponentId: row.killerId, survived: row.lethal === false,
      killable: [row.killable, row.survivedKillable, row.couldBeKilled].some(value => value === true) ? true
        : [row.killable, row.survivedKillable, row.couldBeKilled].some(value => value === false) ? false : null }))];
export const survivalKeys = (room, context) => survivorRows(room, context).map(row => ({ id: row.id, playerId: row.playerId,
  ...(row.id == null ? { factCollection: row.factCollection } : {}),
  requestId: row.skillRequestId ?? row.requestId, gameRound: row.gameRound, opponentId: row.opponentId }));
export const tribeKeys = (room, context = {}) => recordKeys('battleReports', row => currentRecord(row)
  && withinProjection(row, context) && (row.selfCount != null || row.opponentCount != null) && inRequest(row, context)
  && (context.subjectId == null || row.playerId === context.subjectId))(room);
export const metricCoverage = metric => (room, window, key, context) => coverageFor(room, window, { ...keyObject(key), metric }, context);
export function kill(room, key, context = {}) {
  const rows = killRows(room, context).filter(row => selected(row, key));
  return mergeRows(rows, row => ({ id: row.id, killerId: row.killerId, victimId: row.victimId,
    gameRound: row.gameRound, lethal: true, alivePlayerIds: row.alivePlayerIds ?? null,
    ...Object.fromEntries(['ingestEvidenceVersion', 'ingestKillCoverageThroughRound']
      .filter(name => Object.hasOwn(row, name)).map(name => [name, row[name]])) }), 'combatEvents', references(room, 'combatEvents'));
}
const damageRows = (room, context) => [...(room.current?.damageReports ?? []).filter(currentRecord).flatMap(row =>
  (row.entries ?? []).map((entryData, entry) => ({ ...row, factCollection: 'damageReports', reportId: row.id, entry, entryData,
    requestId: row.skillRequestId ?? row.requestId, gameRound: entryData.gameRound, killerId: entryData.killerId }))),
...effectiveFactEvents(room, context).filter(row => currentRecord(row) && row.damage != null).map(row => ({ ...row, factCollection: 'combatEvents',
  eventId: row.id, entry: 0, playerId: row.victimId, requestId: row.skillRequestId ?? row.requestId }))]
  .filter(row => withinProjection(row, context));
export const damageKeys = (room, context) => damageRows(room, context).map(row => ({
  ...(row.factCollection === 'damageReports' ? { reportId: row.reportId, entry: row.entry } : { id: row.id, eventId: row.id }),
  requestId: row.requestId, playerId: row.playerId, gameRound: row.gameRound }));
export function damage(room, key = {}, context = {}) {
  const { entryId, entryIdentity, ...locator } = keyObject(key);
  const filter = entryId != null || entryIdentity != null ? locator : { entry: 0, ...locator };
  const rows = damageRows(room, context).filter(row => selected(row, filter) && !row.noTrigger
    && (entryId == null || row.entryData?.id === entryId)
    && (entryIdentity == null || row.entryData != null
      && JSON.stringify(damageIdentity(row.entryData)) === JSON.stringify(canonicalFactKey(entryIdentity))));
  return mergeRows(rows, row => row.factCollection === 'damageReports'
    ? { ...row.entryData, playerId: row.playerId, requestId: row.requestId, reportId: row.reportId }
    : { id: row.id, playerId: row.playerId, killerId: row.killerId, gameRound: row.gameRound, damage: row.damage,
      ...(row.outcome != null ? { outcome: row.outcome } : {}) }, 'damageReports', references(room, 'damageReports'));
}
function battles(room, key, predicate = () => true, context = {}) {
  return (room.current?.battleReports ?? []).filter(row => currentRecord(row) && withinProjection(row, context) && selected(row, key) && predicate(row));
}
export function battleResult(room, key, context = {}) {
  const query = scopedKey(key, context), current = battles(room, {}, row => row.outcome != null && inRequest(row, context)
    && (context.subjectId == null || row.playerId === context.subjectId), context);
  const matched = current.filter(row => selected(row, query));
  const rows = context.subjectId == null ? matched
    : current.filter(row => matched.some(item => item.gameRound === row.gameRound));
  const result = mergeRows(rows, row => ['win', 'loss', 'tie'].includes(row.outcome)
    ? { id: JSON.stringify([row.playerId, row.opponentId, row.gameRound]), playerId: row.playerId,
      opponentId: row.opponentId, gameRound: row.gameRound, outcome: row.outcome } : null,
  'battleReports', references(room, 'battleReports'));
  const ids = [...new Set((result.refs ?? []).map(ref => ref.identity?.reportId).filter(id => typeof id === 'string' && id))];
  return context.subjectId != null && result.state === 'known' && ids.length !== 1
    ? { ...result, state: 'conflict', value: null, reason: 'report_identity_ambiguous' } : result;
}
export function opponent(room, key) {
  const rows = battles(room, key, row => !!row.opponentId);
  if (rows.length) return mergeRows(rows, row => ({ playerId: row.playerId, gameRound: row.gameRound, opponentId: row.opponentId }), 'battleReports');
  const { requestId, playerId, gameRound } = keyObject(key);
  const registrations = (room.current?.ingestOpeningRegistrations ?? []).filter(row => (requestId == null || row.requestId === requestId)
    && (playerId == null || row.playerId === playerId) && (gameRound == null || row.gameRound === gameRound));
  return mergeRows(registrations, row => row.conclusion?.opponentId ? {
    playerId: row.playerId, gameRound: row.gameRound, opponentId: row.conclusion.opponentId,
  } : null, 'ingestOpeningRegistrations');
}
export function terminalArmor(room, key, context = {}) {
  return mergeRows(battles(room, key, row => row.metric === 'armored_win' && currentArmorContext(room, row, context), context), row => integer(row.armor, 0)
    ? { playerId: row.playerId, gameRound: row.gameRound, armor: row.armor } : null, 'battleReports', references(room, 'battleReports'));
}
export function survival(room, key, context = {}) {
  return mergeRows(survivorRows(room, context).filter(row => active(row) && row.status !== 'rejected' && selected(row, key)), row =>
    (typeof row.killable === 'boolean' || row.killable === null && row.hasIceBlock === true)
      && typeof row.survived === 'boolean' && (row.hasIceBlock == null || typeof row.hasIceBlock === 'boolean')
      ? { playerId: row.playerId, opponentId: row.opponentId, gameRound: row.gameRound,
        killable: row.killable, survived: row.survived, hasIceBlock: row.hasIceBlock ?? null } : null,
  'survival_records', references(room, 'battleReports'));
}
export function tribeCount(room, key, context = {}) {
  const query = scopedKey(key, context), current = battles(room, {}, row => (row.selfCount != null || row.opponentCount != null)
    && inRequest(row, context) && (context.subjectId == null || row.playerId === context.subjectId), context);
  const matched = current.filter(row => selected(row, query));
  const rows = context.subjectId == null ? matched
    : current.filter(row => matched.some(item => item.gameRound === row.gameRound));
  const result = mergeRows(rows, row => integer(row.selfCount, 0) && integer(row.opponentCount, 0)
    ? { id: JSON.stringify([row.playerId, row.opponentId, row.gameRound]), playerId: row.playerId, opponentId: row.opponentId,
      gameRound: row.gameRound, selfCount: row.selfCount, opponentCount: row.opponentCount } : null,
  'battleReports', references(room, 'battleReports'));
  const ids = [...new Set((result.refs ?? []).map(ref => ref.identity?.reportId).filter(id => typeof id === 'string' && id))];
  return context.subjectId != null && result.state === 'known' && ids.length !== 1
    ? { ...result, state: 'conflict', value: null, reason: 'report_identity_ambiguous' } : result;
}
