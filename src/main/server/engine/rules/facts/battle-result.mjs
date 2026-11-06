import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { sourceRefs } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { metricCoverage } from '#server/engine/rules/facts/kill-coverage.mjs';
import { keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { withinProjection } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { active } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { recordKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { ingestObservations, observedOpponent, isCombatStartObservation } from '#server/engine/rules/adapters/ingest-observations.mjs';
import { openingInterrupted } from '#server/ingest/rules/ingest-opening-proof.mjs';
import { actualBattleValue } from '#server/ingest/service/battle-claims.mjs';

const references = (room, collection) => ({ refs: row => sourceRefs(room, row, row.factCollection ?? collection) });

const currentRecord = row => active(row) && !row.withdrawn
  && !['rejected', 'withdrawn', 'superseded', 'suspended', 'revoked'].includes(row.status);

const battleKeys = (room, context = {}) => [...new Map(recordKeys('battleReports', row => currentRecord(row)
  && withinProjection(row, context) && row.outcome != null
  && (context.subjectId == null || row.playerId === context.subjectId))(room)
  .map(row => [JSON.stringify([row.playerId, row.gameRound]), { playerId: row.playerId, gameRound: row.gameRound }])).values()];

function battles(room, key, predicate = () => true, context = {}) {
  return (room.current?.battleReports ?? []).filter(row => currentRecord(row) && withinProjection(row, context) && selected(row, key) && predicate(row));
}

function battleResult(room, key, context = {}) {
  const query = Object.fromEntries(Object.entries(keyObject(key)).filter(([name]) => name !== 'requestId'));
  const current = battles(room, {}, row => row.outcome != null
    && (context.subjectId == null || row.playerId === context.subjectId), context);
  const matched = current.filter(row => selected(row, query));
  const rows = context.subjectId == null ? matched
    : current.filter(row => matched.some(item => item.gameRound === row.gameRound));
  const result = mergeRows(rows, row => ['win', 'loss', 'tie'].includes(row.outcome)
    ? { id: JSON.stringify([row.playerId, row.opponentId, row.gameRound]), playerId: row.playerId,
      opponentId: row.opponentId, gameRound: row.gameRound, outcome: row.outcome } : null,
  'battleReports', references(room, 'battleReports'));
  return result;
}

function automaticResults(room, snapshot) {
  const openings = ingestObservations(room, snapshot, 'combatOpenings', (record, gameRound) => {
    if (!isCombatStartObservation(record)) return null;
    const observation = observedOpponent(room, record, gameRound);
    return observation && { ...observation, intervalId: record.sourceContext?.intervalId ?? null };
  });
  const results = ingestObservations(room, snapshot, 'combatResults', (record, gameRound) => {
    const v = record.value;
    // Recheck Core semantics after website identity mapping. Numeric stand-ins
    // preserve the strict validator without treating missing ghost as false.
    if ((record.missing ?? []).some(issue => issue.startsWith('actual:'))
      || !actualBattleValue({ kind: v?.kind, gameRound, phase: record.phase,
        payload: { ...v, localPlayerId: 0, opponentPlayerId: 1 } })) return null;
    const observation = observedOpponent(room, record, gameRound);
    return observation && { ...observation,
      ...(observation.partial ? { partial: { ...observation.partial, outcome: v.outcome } } : {}), outcome: v.outcome,
      intervalId: record.sourceContext?.intervalId ?? null };
  });
  const completed = results.map(result => {
    const opponentId = result.value?.opponentId ?? result.partial?.opponentId;
    if (opponentId == null) return result;
    const source = snapshot.sources.find(row => row.sourceId === result.sourceId);
    const related = openings.filter(row => row.sourceId === result.sourceId && result.intervalId != null
      && row.intervalId === result.intervalId && row.key.playerId === result.key.playerId
      && row.key.gameRound === result.key.gameRound && row.seq < result.seq
      && !openingInterrupted(snapshot, source, row.seq, result.seq, ['combatOpenings', 'combatResults']));
    const reliable = related.filter(row => row.state === 'known');
    const disagrees = result.state === 'conflict' || related.some(row => row.state === 'conflict')
      || related.some(row => (row.value?.opponentId ?? row.partial?.opponentId) != null
        && (row.value?.opponentId ?? row.partial?.opponentId) !== opponentId)
      || reliable.some(row => result.state === 'known' && row.value.ghost !== result.value.ghost)
      || new Set(reliable.map(row => row.value.ghost)).size > 1;
    const proof = result.state === 'known' ? result.value : reliable[0]?.value;
    return { ...result, refs: [...result.refs, ...related.flatMap(row => row.refs)],
      state: disagrees ? 'conflict' : proof ? 'known' : 'unknown',
      reason: disagrees ? 'combat_result_opening_disagrees' : 'combat_opponent_ghost_unproven',
      value: disagrees || !proof ? null : { opponentId, outcome: result.outcome, ghost: proof.ghost } };
  });
  // Other primary openings may contradict a result's physical opponent/ghost.
  // They cannot provide its missing outcome or bridge another source's gap.
  const openingPartials = openings.map(row => ({ ...row, value: null,
    state: row.state === 'conflict' ? 'conflict' : 'unknown',
    partial: row.state === 'known' ? row.value : row.partial,
    reason: 'combat_result_missing' }));
  return [...completed, ...openingPartials];
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: automaticResults },
  manual: manualInput({ title: '战斗胜负', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { opponentId: playerField('实际对手'), outcome: field('enum', '胜负', { options: ['win', 'loss', 'tie'],
      optionLabels: { win: '胜', loss: '负', tie: '平' } }),
      ghost: field('boolean', '对手是否为幽灵') },
    check: (_room, key, value) => key.playerId !== value.opponentId,
    project: (value, key) => ({ ...value, ...key, id: JSON.stringify([key.playerId, value.opponentId, key.gameRound]) }) }),
  ...{"kind":"battle.result","scope":"turnPlayer","shape":{"outcome":"win|loss|tie","opponentId":"player"},"boundary":"combatResult","coverage":"battles","visibility":"judge","sources":{"manual":{"formKey":"skill-battle","authority":"judge"},"ingest":{"claimKinds":["battle.result"],"sections":["battles","combatOpenings"]}},"merge":"humanOverAuto"},
  read: battleResult, keys: battleKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('battles'),
});
