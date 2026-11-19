/**
 * 取证约束：
 * 战斗开场生命与本人造成的实际伤害要求同源、同回合、同区间的可靠开场和战果；全跨度区间切出再返回也不能关联。胜利取对手实
 * 际生命/护甲损失之和，负/平取零，不使用攻击上限；事实层不判断生命差和奖励阈值。独立半份证明只用于发现矛盾，不能拼成完整
 * 事实。
 */
import { factPlayerId, factGameRound } from '#server/engine/rules/shared/fact-records.mjs';
import { factRecordRows, factInput, factReviewState, factWithdrawn } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { countField } from '#server/engine/rules/facts/manual-input.mjs';
import { metricCoverage } from '#server/engine/rules/facts/kill-coverage.mjs';
import { integer } from '#server/engine/rules/facts/support/common.mjs';
import { mergeRows } from '#server/engine/rules/facts/support/common.mjs';
import { selected } from '#server/engine/rules/facts/support/common.mjs';
import { sourceRefs } from '#server/engine/rules/facts/support/record-refs.mjs';
import { inRequest } from '#server/engine/rules/facts/support/qualification.mjs';
import { scopedKey } from '#server/engine/rules/facts/support/qualification.mjs';
import { active } from '#server/engine/rules/facts/support/common.mjs';
import { recordKeys } from '#server/engine/rules/facts/support/common.mjs';
import { provenObservations, intervalInterrupted } from '#server/ingest/storage/continuity.mjs';
import { isCombatStartObservation, observedOpponent } from '#server/engine/rules/facts/opponent-actual.mjs';
import battleResultFact from '#server/engine/rules/facts/battle-result.mjs';

function openingHealth(record, gameRound) {
  if (!isCombatStartObservation(record)) return null;
  const v = record.value, selfHealth = v.players?.find(row => row.playerId === record.playerId)?.health;
  const opponentHealth = v.players?.find(row => row.playerId === v.opponentPlayerId)?.health;
  const identities = !(record.missing ?? []).some(issue => /^players:/.test(issue) || /^players.*playerId:/.test(issue));
  const partial = identities ? {
    ...(integer(selfHealth, 1, 1_000_000) ? { selfHealth } : {}),
    ...(integer(opponentHealth, 1, 1_000_000) ? { opponentHealth } : {}),
  } : {};
  const complete = Object.keys(partial).length === 2;
  return { key: { playerId: record.playerId, gameRound }, state: complete ? 'known' : 'unknown',
    value: complete ? partial : null, partial, record,
    intervalId: record.sourceContext.intervalId ?? null };
}

function automaticBattleHealth(room, snapshot) {
  const openings = provenObservations(room, snapshot, 'combatOpenings', openingHealth).map(row => {
    if (row.reason) return row;
    const pair = observedOpponent(room, row.record, row.key.gameRound);
    const opponentId = pair?.value?.opponentId ?? pair?.partial?.opponentId;
    return { ...row, state: pair?.state === 'conflict' ? 'conflict'
      : row.state === 'known' && pair?.state === 'known' && pair.value.ghost === false ? 'known' : 'unknown',
    value: row.value && pair?.value ? { ...row.value, opponentId: pair.value.opponentId } : null,
    partial: opponentId ? { ...row.partial, opponentId } : null };
  });
  const raw = provenObservations(room, snapshot, 'combatResults', (record, gameRound) => ({
    key: { playerId: record.playerId, gameRound }, state: 'known', value: record.value,
  }));
  const results = battleResultFact.automatic.extract(room, snapshot);
  const observations = results.filter(row => row.outcome != null
    && raw.some(result => result.sourceId === row.sourceId && result.seq === row.seq)).map(result => {
    const source = snapshot.sources.find(source => source.sourceId === result.sourceId);
    const damage = raw.find(row => row.sourceId === result.sourceId && row.seq === result.seq);
    const related = openings.filter(row => row.sourceId === result.sourceId && row.key.playerId === result.key.playerId
      && row.key.gameRound === result.key.gameRound && row.seq < result.seq && row.intervalId === result.intervalId
      && !intervalInterrupted(snapshot, source, row.seq, result.seq, result.intervalId, ['combatOpenings', 'combatResults']));
    const known = related.filter(row => row.state === 'known');
    const conflict = result.state === 'conflict' || related.some(row => row.state === 'conflict')
      || new Set(known.map(row => JSON.stringify(row.value))).size > 1
      || known.some(row => result.value && row.value.opponentId !== result.value.opponentId);
    const opponentId = result.value?.opponentId ?? result.partial?.opponentId;
    let outgoing = null;
    if (damage.state === 'known') outgoing = damage.value.outcome === 'win' ? damage.value.damageApplied : 0;
    const validDamage = integer(outgoing, 0, 1_000_000);
    const complete = !conflict && result.state === 'known' && result.value.ghost === false
      && validDamage && known.length > 0;
    return { ...result, refs: [...result.refs, ...related.flatMap(row => row.refs)],
      state: conflict ? 'conflict' : complete ? 'known' : 'unknown', value: complete ? { ...known[0].value,
        damage: outgoing } : null, partial: !complete && validDamage && opponentId
        ? { opponentId, damage: outgoing } : null,
      ...(complete ? {} : { reason: 'combat_opening_health_unproven' }) };
  });
  const partials = openings.map(row => ({ ...row, state: row.state === 'conflict' ? 'conflict' : 'unknown',
    partial: row.state === 'known' ? row.value : row.partial, value: null, reason: 'combat_damage_unproven' }));
  return [...observations, ...partials];
}

const current = row => factInput(row)?.metric === 'courage' && active(row) && !factWithdrawn(row)
  && !['rejected', 'withdrawn', 'superseded', 'revoked'].includes(factReviewState(row));

const number = value => typeof value === 'number' && Number.isFinite(value);

const player = value => typeof value === 'string' && value.length > 0;

const courageKeys = (room, context = {}) => recordKeys('battleReports', row => current(row)
  && inRequest(row, context))(room);

function battleCourage(room, key, context = {}) {
  const rows = factRecordRows(room, 'battleClaims').filter(row => current(row) && inRequest(row, context)
    && selected(row, context.subjectId == null ? key : scopedKey(key, context)));
  const result = mergeRows(rows, row => factReviewState(row) === 'approved' && integer(factGameRound(row))
    && player(factPlayerId(row)) && player(factInput(row).opponentId) && factPlayerId(row) !== factInput(row).opponentId
    && number(factInput(row).selfHealth) && factInput(row).selfHealth > 0 && number(factInput(row).opponentHealth) && factInput(row).opponentHealth > 0
    && number(factInput(row).damage) && factInput(row).damage >= 0
    ? { playerId: factPlayerId(row), opponentId: factInput(row).opponentId, gameRound: factGameRound(row),
      selfHealth: factInput(row).selfHealth, opponentHealth: factInput(row).opponentHealth, damage: factInput(row).damage } : null,
  'battleReports', { refs: row => sourceRefs(room, row, 'battleReports') });
  return result;
}


/** Raw opening health and actual loss; the animal owns their scoring comparison. */
export default defineFact({
  automatic: { extract: automaticBattleHealth },
  manual: manualInput({ title: '战斗开场生命与实际损失', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { opponentId: playerField('实际对手'), selfHealth: countField('本人开战生命'), opponentHealth: countField('对手开战生命'),
      damage: countField('本人造成的对手实际损失') }, check: (_room, key, value) => key.playerId !== value.opponentId }),
  kind: 'battle.courage', scope: 'event',
  shape: { playerId: 'player', opponentId: 'player', gameRound: 'integer',
    selfHealth: 'number', opponentHealth: 'number', damage: 'number', eligibility: 'fact' },
  boundary: 'combatResult', coverage: 'courage', visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'battle-courage', authority: 'judge' },
    ingest: { claimKinds: ['battle.damage', 'player.health_observed'], sections: ['battles', 'combatOpenings'] } },
  read: battleCourage, keys: courageKeys, readCoverage: metricCoverage('courage'), sourceModule: import.meta.url,
});
