import { canonicalJson, contentHash } from "#server/ingest/service/store.mjs";
import { combatScope, sameCombatScope } from "./ingest-combat-state.mjs";

export { combatScope, sameCombatScope };

export const combatInteger = (value, min = 1, max = 100) => Number.isSafeInteger(value) && value >= min && value <= max;
export const combatText = value => typeof value === 'string' && value.length > 0 && value.length <= 512;
export const combatHash = contentHash;
export const combatSame = (left, right) => canonicalJson(left) === canonicalJson(right);
export const combatOrdered = values => [...new Map(values.map(value => [canonicalJson(value), value])).values()]
  .sort((left, right) => canonicalJson(left).localeCompare(canonicalJson(right)));
export const combatIds = values => [...new Set(values.filter(combatText))].sort();
export const combatRoster = room => (room.roster.players ?? []).filter(player => !player.managed
  && !['left', 'retired'].includes(player.membership) && combatInteger(player.seat, 1, 8));
export const combatRef = (source, record) => ({ sourceId: source.sourceId, seq: record.seq,
  eventId: record.proof?.eventId, intervalId: record.sourceContext?.intervalId ?? null });
export const combatFactRef = record => ({ eventId: record.eventId, sealId: record.sealId, cursor: record.cursor });
export const combatInverse = outcome => ({ win: 'loss', loss: 'win', tie: 'tie' })[outcome] ?? null;
export const combatFreeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(combatFreeze); Object.freeze(value);
  }
  return value;
};
export function combatAccepted(record, scope, valid = () => true) {
  return !!record && record.status === 'accepted' && !record.dispute
    && ['automatic', 'human'].includes(record.authority) && sameCombatScope(record.scope, scope)
    && combatText(record.eventId) && combatText(record.sealId) && combatInteger(record.cursor, 1, Number.MAX_SAFE_INTEGER)
    && combatInteger(record.roomRev, 0, Number.MAX_SAFE_INTEGER)
    && combatInteger(record.contextRevision, 0, Number.MAX_SAFE_INTEGER) && valid(record.value);
}
export function combatPrimary(room, snapshot, source, round, record, own = true) {
  const context = record.sourceContext, owner = combatRoster(room).find(player => player.id === context?.localPlayerId);
  return !!owner && context.localRole === 'player' && context.perspectiveOwner === owner.id
    && ['normal', 'friendly'].includes(context.gameType) && combatText(context.gameUuid)
    && (!owner.accountId || owner.accountId === source.accountId)
    && (!own || record.playerId === owner.id) && combatInteger(record.seq, 1, source.throughSeq)
    && source.throughSeq === snapshot.sourceWatermarks[source.sourceId]
    && record.observedRound === round.round && combatText(record.proof?.eventId);
}
export function combatInterrupted(snapshot, source, round, fromSeq, throughSeq, sections = []) {
  const intersects = record => (record.value?.appliesFromSeq ?? record.seq) <= throughSeq
    && (record.value?.appliesThroughSeq ?? record.seq) >= fromSeq;
  return source.rounds.some(value => (value.sections?.continuity ?? []).some(intersects))
    || [...snapshot.missing, ...snapshot.conflicts].some(issue => issue.sourceId === source.sourceId
      && issue.reason !== 'section_missing' && (issue.round == null || issue.round === round || issue.round === 0)
      && (issue.seq == null || issue.seq >= fromSeq && issue.seq <= throughSeq)
      && (issue.section === 'continuity' || sections.includes(issue.section)));
}
