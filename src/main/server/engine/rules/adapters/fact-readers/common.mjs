/** Read-only room facts. A missing observation is never a zero. */
import { effectiveCombatEvents, sourceActiveCombatEvents, consistentCombatDeath } from '#server/ingest/combat/ingest-combat-state.mjs';

export const known = (value, source, extra = {}) => ({ state: 'known', value, source, ...extra });
export const unknown = (reason, source = null) => ({ state: 'unknown', value: null, source, reason });
export const conflict = (reason, source = null) => ({ state: 'conflict', value: null, source, reason });
export const integer = (value, min = 1, max = 100) => Number.isSafeInteger(value) && value >= min && value <= max;
export const roundNumber = value => typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
export const requestedBounds = window => {
  const selected = window.rounds?.filter(value => value >= window.from && value <= window.until);
  return { from: selected ? Math.min(...selected) : window.from, until: selected ? Math.max(...selected) : window.until };
};
export const keyObject = key => key && typeof key === 'object' ? key : { playerId: key };
export const active = row => !!row && (!row.ingestCombat || row.ingestCombat.state === 'active');
export const approved = row => active(row) && row.status === 'approved';
export const human = row => row?.authority === 'human' || row?.source === 'judge' || !!row?.reviewedAt
  || row?.ingestCombat?.authority === 'human' || !row?.ingestCombat && !row?.authority && !row?.source
    && (row?.killerId != null || row?.skillRequestId != null);
export const roomScope = room => ({ roomId: room.id, roomRound: room.roundNumber ?? 0,
  attemptId: room.current?.companionAttemptId ?? null,
  gameUuid: room.formalCompanion && room.formalCompanion.roomRound === room.roundNumber
    ? room.formalCompanion.gameUuid ?? null : null });
export const sameScope = (left, right) => !!left && !!right
  && ['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => left[key] === right[key]);
export const lionScope = room => ({ ...roomScope(room), gameUuid: room.formalCompanion?.gameUuid ?? null });
export const rosterKeys = room => (room.players ?? []).map(({ id }) => ({ playerId: id }));
export const recordKeys = (field, predicate = () => true) => room => (room.current?.[field] ?? []).filter(predicate).map(row => ({
  id: row.id, requestId: row.skillRequestId ?? row.requestId, playerId: row.playerId, gameRound: row.gameRound,
  opponentId: row.opponentId, killerId: row.killerId, victimId: row.victimId, metric: row.metric,
}));
export const selected = (row, key) => Object.entries(keyObject(key)).every(([name, value]) => value == null
  || stable(name === 'requestId' ? row.requestId ?? row.skillRequestId : name === 'id' ? row.id : row[name]) === stable(value));
const stable = value => JSON.stringify(value, (_key, child) => child && typeof child === 'object' && !Array.isArray(child)
  ? Object.fromEntries(Object.entries(child).sort(([a], [b]) => a.localeCompare(b))) : child);
export const canonicalFactKey = value => JSON.parse(stable(value));
export const uniqueRefs = refs => [...new Map(refs.map(ref => [stable(ref), canonicalFactKey(ref)])).values()]
  .sort((left, right) => stable(left).localeCompare(stable(right)));
const disputed = row => ['conflict', 'suspended'].includes(row.status ?? row.verdict)
  || row.verdict === 'conflict' || row.currentIngestEvidence?.state === 'conflict';
const unavailable = row => ['withdrawn', 'pending', 'rejected'].includes(row.status)
  || row.withdrawn || row.currentIngestEvidence?.state === 'pending_evidence';
export function mergeRows(rows, value, source, { allowEmpty = false, refs = null } = {}) {
  const manual = rows.filter(human), candidates = manual.length ? manual : rows;
  const finish = result => refs ? { ...result, refs: uniqueRefs(candidates.flatMap(refs)) } : result;
  if (!candidates.length) return finish(allowEmpty ? known([], source) : unknown('fact_missing', source));
  if (candidates.some(disputed)) return finish(conflict('fact_conflict', source));
  if (candidates.some(unavailable)) return finish(unknown('fact_unavailable', source));
  const values = candidates.map(value);
  if (values.some(item => item == null)) return finish(unknown('fact_incomplete', source));
  if (new Set(values.map(stable)).size > 1) return finish(conflict('independent_values', source));
  return finish(known(values[0], manual.length ? 'human' : source));
}
export function acceptedFact(room, row, validate, scope = roomScope(room)) {
  if (!row || !sameScope(row.scope, scope)) return unknown('accepted_fact_missing_or_scope');
  if (row.status === 'conflict' || row.dispute) return conflict('accepted_fact_disputed', row.authority);
  if (row.status !== 'accepted' || !['human', 'ingest_auto'].includes(row.authority)
    || typeof row.eventId !== 'string' || !row.eventId || typeof row.sealId !== 'string' || !row.sealId
    || !integer(row.cursor, 1, Number.MAX_SAFE_INTEGER) || !integer(row.roomRev, 0, Number.MAX_SAFE_INTEGER)
    || !integer(row.contextRevision, 0, Number.MAX_SAFE_INTEGER) || !validate(row.value)) return unknown('accepted_fact_incomplete', row.authority);
  return known(row.value, row.authority, { evidenceRefs: [{ eventId: row.eventId, sealId: row.sealId, cursor: row.cursor }] });
}
export function canonicalOwner(room, group, id) {
  const ledger = room.current?.ingestSettlementLedger;
  return sameScope(ledger?.scope, roomScope(room)) ? ledger.ownership?.[group]?.[id] : null;
}
export const effectiveEvents = effectiveCombatEvents;
/** Strict facts keep their declared human-over-auto merge contract. Availability
 * survives projection so an unresolved late record cannot certify a complete set.
 * The temporary legacy timing projection retains its existing source semantics. */
export function withinProjection(row, context = {}) {
  const gameRound = roundNumber(row.gameRound), projection = context.projection;
  if (!projection || !integer(gameRound)) return true;
  if (projection.terminal?.state === 'known' && gameRound > projection.terminal.value) return false;
  return [row.playerId, row.killerId, row.victimId, row.opponentId].filter(id => id != null).every(id => {
    const death = projection.eliminations?.find(item => item.playerId === id)?.outcome;
    return death?.state !== 'known' || gameRound <= death.value;
  });
}
export function effectiveFactEvents(room, context = {}) {
  const raw = sourceActiveCombatEvents(room).filter(row => consistentCombatDeath(room, row) && withinProjection(row, context));
  const manualDeaths = new Set(raw.filter(row => row.lethal !== false && human(row)).map(row => row.victimId));
  const priority = raw.filter(row => row.lethal === false || !manualDeaths.has(row.victimId) || human(row));
  const resolved = priority.filter(row => !disputed(row) && !unavailable(row));
  const eliminationRounds = { ...room.current?.eliminationRounds }, automatic = { ...room.current?.pufferfishAutomaticEliminations };
  for (const { playerId, outcome } of context.projection?.eliminations ?? []) {
    delete eliminationRounds[playerId]; delete automatic[playerId];
    if (outcome.state === 'known') eliminationRounds[playerId] = outcome.value;
  }
  const projected = new Set(effectiveCombatEvents({ ...room, current: { ...room.current, combatEvents: resolved,
    eliminationRounds, pufferfishAutomaticEliminations: automatic } }));
  return priority.filter(row => disputed(row) || unavailable(row) || projected.has(row));
}
export function verdictFact(verdict, source) {
  if (!verdict) return unknown('verdict_missing', source);
  if (verdict.state === 'conflict') return conflict('evidence_conflict', source);
  if (['pending_evidence', 'unknown'].includes(verdict.state)) return unknown('evidence_incomplete', source);
  return known(verdict, source);
}
