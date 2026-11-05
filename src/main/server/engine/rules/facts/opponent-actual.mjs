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
import { ingestObservations, observedOpponent } from '#server/engine/rules/adapters/ingest-observations.mjs';

const currentRecord = row => active(row) && !row.withdrawn
  && !['rejected', 'withdrawn', 'superseded', 'suspended', 'revoked'].includes(row.status);

const opponentKeys = room => [...recordKeys('battleReports', row => currentRecord(row) && !!row.opponentId)(room),
  ...recordKeys('ingestOpeningRegistrations', row => !!row.conclusion?.opponentId)(room)];

function battles(room, key, predicate = () => true, context = {}) {
  return (room.current?.battleReports ?? []).filter(row => currentRecord(row) && withinProjection(row, context) && selected(row, key) && predicate(row));
}

function opponent(room, key) {
  const rows = battles(room, key, row => !!row.opponentId);
  if (rows.length) return mergeRows(rows, row => ({ playerId: row.playerId, gameRound: row.gameRound, opponentId: row.opponentId }), 'battleReports');
  const { requestId, playerId, gameRound } = keyObject(key);
  const registrations = (room.current?.ingestOpeningRegistrations ?? []).filter(row => (requestId == null || row.requestId === requestId)
    && (playerId == null || row.playerId === playerId) && (gameRound == null || row.gameRound === gameRound));
  return mergeRows(registrations, row => row.conclusion?.opponentId ? {
    playerId: row.playerId, gameRound: row.gameRound, opponentId: row.conclusion.opponentId,
  } : null, 'ingestOpeningRegistrations');
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: (room, snapshot) => [
    ...ingestObservations(room, snapshot, 'combatOpenings', (record, gameRound) => {
      if (record.phase !== 'combat' || record.value?.trigger !== 'combat_setup_complete'
        || !['complete', 'observed_complete', 'combat_setup_complete', 'observed_setup_boundary',
          'log_local_binding', 'manual_identity_binding'].includes(record.value.quality)
        || record.value.complete === false) return null;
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
