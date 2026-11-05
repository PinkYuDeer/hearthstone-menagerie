/** Current survival evidence, qualified once for the bound ability. */
import { survival as rawSurvival, survivalKeys as rawKeys, sourceRefs } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { effectiveFactEvents, selected, mergeRows, known, unknown, conflict, integer, human, withinProjection } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { currentRecord, inRequest, factRefs } from '#server/engine/rules/adapters/fact-readers/qualification.mjs';

function rows(room, context) {
  const reports = (room.current?.battleReports ?? []).filter(row => currentRecord(row)
    && withinProjection(row, context) && row.metric === 'survival' && row.playerId === context.subjectId && inRequest(row, context))
    .map(row => ({ ...row, collection: 'battleReports' }));
  const physical = effectiveFactEvents(room, context).filter(row => currentRecord(row) && row.victimId === context.subjectId
    && (row.lethal === false || row.hasIceBlock === true)
    && (typeof row.killable === 'boolean' || typeof row.hasIceBlock === 'boolean'))
    .map(row => ({ ...row, playerId: row.victimId, opponentId: row.killerId,
      survived: row.lethal === false, killable: row.killable ?? null, collection: 'combatEvents' }));
  return [...reports, ...physical];
}
export function survivalKeys(room, context = {}) {
  if (context.subjectId == null) return rawKeys(room, context);
  return rows(room, context).map(row => ({ id: row.id, playerId: row.playerId, gameRound: row.gameRound }));
}
function qualify(room, row) {
  const result = mergeRows([row], value => value, row.collection,
    { refs: value => sourceRefs(room, value, value.collection) });
  if (result.state !== 'known') return result;
  if (row.opponentId === row.playerId || !(room.players ?? []).some(player => player.id === row.opponentId)
    || ![true, false, null].includes(row.killable) || typeof row.survived !== 'boolean'
    || row.hasIceBlock != null && typeof row.hasIceBlock !== 'boolean') throw new TypeError('Invalid survival evidence');
  if (row.gameRound == null) return { ...unknown('survival_timing_missing', result.source), refs: result.refs };
  if (!integer(row.gameRound)) throw new TypeError('Invalid survival round');
  if (row.hasIceBlock === true || !row.survived || row.killable === false)
    return { ...result, value: { triggered: false, protected: row.hasIceBlock === true } };
  const reason = row.killable !== true ? 'survival_qualification_missing'
    : row.hasIceBlock == null && !human(row) ? 'survival_protection_missing' : null;
  return reason ? { ...unknown(reason, result.source), refs: result.refs }
    : { ...result, value: { triggered: true } };
}
export function survival(room, key = {}, context = {}) {
  if (context.subjectId == null) return rawSurvival(room, key, context);
  const current = rows(room, context), matched = current.filter(row => selected(row, key));
  if (!matched.length) return unknown('fact_missing', 'survival');
  const gameRound = matched[0].gameRound, group = current.filter(row => row.gameRound === gameRound);
  const outcomes = group.map(row => qualify(room, row)), refs = factRefs(outcomes.flatMap(row => row.refs ?? []));
  const disputed = outcomes.find(row => row.state === 'conflict'), unavailable = outcomes.find(row => row.state !== 'known');
  if (disputed) return { ...conflict(disputed.reason, disputed.source), refs };
  if (unavailable) return { ...unknown(unavailable.reason, unavailable.source), refs };
  const positives = group.filter((_row, index) => outcomes[index].value.triggered);
  const protectedRound = outcomes.some(row => row.value.protected), triggered = !protectedRound && positives.length > 0;
  return known({ playerId: context.subjectId, gameRound, triggered },
  outcomes.some(row => row.source === 'human') ? 'human' : 'survival', { refs });
}
