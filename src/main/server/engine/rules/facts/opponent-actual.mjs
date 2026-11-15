import { automaticObservationField, observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { factRecordRows, factInput, factReviewState, factWithdrawn, observedFact } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { withinProjection } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { active } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { recordKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { ingestObservations, observedOpponent, isCombatStartObservation } from '#server/engine/rules/adapters/ingest-observations.mjs';

const currentRecord = row => active(row) && !factWithdrawn(row)
  && !['rejected', 'withdrawn', 'superseded', 'suspended', 'revoked'].includes(factReviewState(row));

const opponentKeys = room => [...recordKeys('battleReports', row => currentRecord(row) && !!factInput(row).opponentId)(room),
  ...recordKeys('ingestOpeningRegistrations', row => !!row.conclusion?.opponentId)(room)];

function battles(room, key, predicate = () => true, context = {}) {
  return factRecordRows(room, 'battleClaims').filter(row => currentRecord(row) && withinProjection(row, context) && selected(row, key) && predicate(row));
}

function opponent(room, key) {
  const rows = battles(room, key, row => !!factInput(row).opponentId);
  if (rows.length) return mergeRows(rows, row => ({ playerId: factInput(row).playerId, gameRound: factInput(row).gameRound, opponentId: factInput(row).opponentId }), 'battleReports');
  const { requestId, playerId, gameRound } = keyObject(key);
  const registrations = (automaticObservationField(room, observationScope(room), 'ingestOpeningRegistrations').value ?? [])
    .map(observedFact).filter(row => (requestId == null || factInput(row).requestId === requestId)
    && (playerId == null || factInput(row).playerId === playerId) && (gameRound == null || factInput(row).gameRound === gameRound));
  return mergeRows(registrations, row => factInput(row).conclusion?.opponentId ? {
    playerId: factInput(row).playerId, gameRound: factInput(row).gameRound, opponentId: factInput(row).conclusion.opponentId,
  } : null, 'ingestOpeningRegistrations');
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: (room, snapshot) => [
    ...ingestObservations(room, snapshot, 'combatOpenings', (record, gameRound) => {
      if (!isCombatStartObservation(record)) return null;
      return observedOpponent(room, record, gameRound);
    }),
    ...ingestObservations(room, snapshot, 'combatResults', (record, gameRound) => {
      if (record.value?.kind !== 'combat_result' || (record.missing ?? []).some(issue => issue.startsWith('actual:')))
        return null;
      return observedOpponent(room, record, gameRound);
    }),
  ] },
  manual: manualInput({ title: '战斗开始实际对位',
    key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { opponentId: playerField('实际对手'), ghost: field('boolean', '对手是否为幽灵') },
    check: (_room, key, value) => key.playerId !== value.opponentId }),
  kind: 'opponent.actual', scope: 'turnPlayer', shape: { opponentId: 'player', ghost: 'boolean' },
  boundary: 'combatStart', coverage: null, visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'actual-opponent', authority: 'judge' },
    ingest: { claimKinds: ['battle.pair'], sections: ['battles', 'combatOpenings'] } },
  read: opponent, keys: opponentKeys, sourceModule: import.meta.url,
});
