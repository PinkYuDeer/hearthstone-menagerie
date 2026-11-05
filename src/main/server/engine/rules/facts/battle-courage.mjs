import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { countField } from '#server/engine/rules/facts/manual-input.mjs';
import { metricCoverage } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { selected } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { sourceRefs } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { inRequest } from '#server/engine/rules/adapters/fact-readers/qualification.mjs';
import { scopedKey } from '#server/engine/rules/adapters/fact-readers/qualification.mjs';
import { active } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { recordKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const current = row => row?.metric === 'courage' && active(row) && !row.withdrawn
  && !['rejected', 'withdrawn', 'superseded', 'revoked'].includes(row.status);

const number = value => typeof value === 'number' && Number.isFinite(value);

const player = value => typeof value === 'string' && value.length > 0;

const courageKeys = (room, context = {}) => recordKeys('battleReports', row => current(row)
  && inRequest(row, context))(room);

function battleCourage(room, key, context = {}) {
  const rows = (room.current?.battleReports ?? []).filter(row => current(row) && inRequest(row, context)
    && selected(row, context.subjectId == null ? key : scopedKey(key, context)));
  const result = mergeRows(rows, row => row.status === 'approved' && integer(row.gameRound)
    && player(row.playerId) && player(row.opponentId) && row.playerId !== row.opponentId
    && number(row.selfHealth) && row.selfHealth > 0 && number(row.opponentHealth) && row.opponentHealth > 0
    && number(row.damage) && row.damage >= 0
    ? { playerId: row.playerId, opponentId: row.opponentId, gameRound: row.gameRound,
      selfHealth: row.selfHealth, opponentHealth: row.opponentHealth, damage: row.damage } : null,
  'battleReports', { refs: row => sourceRefs(room, row, 'battleReports') });
  return result;
}


/** Raw opening health and actual loss; the animal owns their scoring comparison. */
export default defineFact({
  manual: manualInput({ title: '战斗开场生命与实际损失', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { opponentId: playerField('实际对手'), selfHealth: countField('本人开战生命'), opponentHealth: countField('对手开战生命'),
      damage: countField('本人本战实际损失') }, check: (_room, key, value) => key.playerId !== value.opponentId }),
  kind: 'battle.courage', scope: 'event',
  shape: { playerId: 'player', opponentId: 'player', gameRound: 'integer',
    selfHealth: 'number', opponentHealth: 'number', damage: 'number', eligibility: 'fact' },
  boundary: 'combatResult', coverage: 'courage', visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'battle-courage', authority: 'judge' },
    ingest: { claimKinds: ['battle.damage', 'player.health_observed'], sections: ['battles', 'combatOpenings'] } },
  read: battleCourage, keys: courageKeys, readCoverage: metricCoverage('courage'), sourceModule: import.meta.url,
});
