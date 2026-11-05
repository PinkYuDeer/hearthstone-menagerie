import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, playerField, roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { known, unknown, conflict, mergeRows, selected, effectiveFactEvents, withinProjection, keyObject, uniqueRefs, human }
  from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { currentRecord } from '#server/engine/rules/adapters/fact-readers/qualification.mjs';
import { metricCoverage } from '#server/engine/rules/facts/kill-coverage.mjs';
import { sourceRefs } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';

/** Raw survival, lethal potential and protection observations. No animal threshold or score. */
function observations(room, context = {}) {
  const reports = (room.current?.battleReports ?? []).filter(row => currentRecord(row)
    && withinProjection(row, context) && (row.metric === 'survival' || row.metric == null && row.killable != null))
    .map(row => {
      const aliases = (room.current?.skills ?? []).filter(use => use.id === (row.skillRequestId ?? row.requestId));
      return { ...row, playerId: row.playerId ?? (aliases.length === 1 ? aliases[0].playerId : undefined),
        collection: 'battleReports' };
    });
  const physical = effectiveFactEvents(room, context).filter(row => currentRecord(row)
    && (row.lethal === false || row.hasIceBlock === true)
    && [row.killable, row.survivedKillable, row.couldBeKilled, row.hasIceBlock].some(value => typeof value === 'boolean'))
    .map(row => ({ ...row, playerId: row.victimId, opponentId: row.killerId, survived: row.lethal === false,
      killable: row.killable ?? row.survivedKillable ?? row.couldBeKilled ?? null, collection: 'combatEvents' }));
  return [...reports, ...physical].filter(row => context.subjectId == null || row.playerId === context.subjectId);
}
function survivalKeys(room, context) {
  return [...new Map(observations(room, context).map(row => [JSON.stringify([row.playerId, row.gameRound]),
    { playerId: row.playerId, gameRound: row.gameRound }])).values()];
}
function survival(room, key, context = {}) {
  const query = keyObject(key);
  const current = observations(room, context);
  const matched = current.filter(row => selected(row, query));
  if (!matched.length) return unknown('fact_missing', 'survival');
  const sameEvent = current.filter(row => matched.some(other => other.playerId === row.playerId && other.gameRound === row.gameRound));
  const manual = sameEvent.filter(human), rows = manual.length ? manual : sameEvent;
  const outcomes = rows.map(row => mergeRows([row], value => value, row.collection,
    { refs: value => sourceRefs(room, value, value.collection) }));
  const refs = uniqueRefs(outcomes.flatMap(row => row.refs));
  const unresolved = outcomes.find(row => row.state === 'conflict') ?? outcomes.find(row => row.state !== 'known');
  if (unresolved) return { ...unresolved, refs };
  if (rows.some(row => !(room.players ?? []).some(player => player.id === row.playerId)))
    return { ...unknown('survival_subject_missing'), refs };
  if (rows.some(row => !Number.isSafeInteger(row.gameRound)))
    return { ...unknown('survival_timing_missing'), refs };
  if (rows.some(row => row.opponentId === row.playerId || !(room.players ?? []).some(player => player.id === row.opponentId)
    || ![true, false, null, undefined].includes(row.killable) || typeof row.survived !== 'boolean'
    || ![true, false, null, undefined].includes(row.hasIceBlock)))
    return { ...conflict('survival_observation_invalid'), refs };
  const values = {};
  for (const name of ['killable', 'survived', 'hasIceBlock', 'opponentId']) {
    const observed = [...new Set(rows.map(row => row[name]).filter(value => value != null))];
    if (observed.length > 1) return { ...conflict('survival_observations_disagree'), refs };
    values[name] = observed[0] ?? null;
  }
  return known({ playerId: rows[0].playerId, gameRound: rows[0].gameRound, ...values },
    outcomes.some(row => row.source === 'human') ? 'human' : 'survival', { refs });
}

export default defineFact({
  manual: manualInput({ title: '战斗致死条件与保护', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { opponentId: playerField('实际对手'), killable: field('boolean', '保护前是否可被击杀', { nullable: true }),
      survived: field('boolean', '是否存活'), hasIceBlock: field('boolean', '是否有寒冰屏障', { nullable: true }) },
    check: (_room, key, value) => key.playerId !== value.opponentId }),
  ...{"kind":"survival.killable","scope":"turnPlayer","shape":{"killable":"boolean|null","survived":"boolean","hasIceBlock":"boolean|null"},"boundary":"combatResult","coverage":"survival","visibility":"owner_private","sources":{"manual":{"formKey":"survival","authority":"judge"},"ingest":{"claimKinds":["battle.damage"],"sections":["battles","combatOpenings","protections"]}},"merge":"humanOverAuto"},
  read: survival, keys: survivalKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('survival'),
});
