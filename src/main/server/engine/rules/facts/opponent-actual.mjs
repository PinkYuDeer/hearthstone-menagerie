/**
 * 取证约束：
 * 招募预告按来源取最新；实际开场是同一物理时点的观察，后续缺字段战果不能抹掉已知开场，矛盾仍保留冲突。幽灵状态缺证不默认
 * 存活，人工更正优先于自动事实。
 */
import { sourcesOf } from '#server/engine/rules/shared/source-inputs.mjs';
import { factRecordRows, factInput, factReviewState, factWithdrawn, factRequestId, factPlayerId, factGameRound } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { keyObject } from '#server/engine/rules/facts/support/common.mjs';
import { mergeRows } from '#server/engine/rules/facts/support/common.mjs';
import { selected } from '#server/engine/rules/facts/support/common.mjs';
import { withinProjection } from '#server/engine/rules/facts/support/common.mjs';
import { active } from '#server/engine/rules/facts/support/common.mjs';
import { recordKeys } from '#server/engine/rules/facts/support/common.mjs';
import { provenObservations } from '#server/ingest/storage/continuity.mjs';
import { actualCombatResult } from '#server/engine/rules/facts/support/combat-result.mjs';

const combatStartQualities = new Set(['complete', 'observed_complete', 'combat_setup_complete',
  'observed_setup_boundary', 'log_local_binding', 'manual_identity_binding']);

export const isCombatStartObservation = record => record.phase === 'combat'
  && record.value?.trigger === 'combat_setup_complete' && combatStartQualities.has(record.value.quality)
  && record.value.complete !== false;

/** A pairing identifies a player even when its opponent is a dead player's ghost.
 * Absence of death evidence is not evidence that the opponent is alive. */
export function observedOpponent(room, record, gameRound) {
  const value = record.value, playerId = value?.localPlayerId, opponentId = value?.opponentPlayerId;
  if (record.playerId !== playerId || playerId === opponentId
    || !room.roster.players.some(player => !player.managed && player.id === opponentId)) return null;
  const key = { playerId, gameRound };
  const unresolved = (reason, partial = null) => ({ key, state: 'unknown', value: null, reason, partial });
  if (value.round != null && value.round !== gameRound) return unresolved('opponent_round_mismatch');
  if ((record.missing ?? []).some(issue => /^(localPlayerId|opponentPlayerId|players)([.:])/.test(issue)
    && !/\.(armor|tavernTier):unknown$/.test(issue) && !/\.health:unknown$/.test(issue)))
    return unresolved('opponent_identity_incomplete');
  const opponent = value.players?.find(player => player.playerId === opponentId);
  const dead = opponent && (Number.isFinite(opponent.health) && opponent.health <= 0
    || ['LOST', 'CONCEDED', 'DEAD'].includes(opponent.playState));
  const alive = opponent && (Number.isFinite(opponent.health) && opponent.health > 0
    || ['PLAYING', 'ALIVE'].includes(opponent.playState));
  const ghost = dead ? true : alive ? false : null;
  if (typeof value.ghost === 'boolean' && ghost !== null && value.ghost !== ghost)
    return { key, state: 'conflict', value: null, reason: 'opponent_ghost_disagrees' };
  const confirmed = typeof value.ghost === 'boolean' ? value.ghost : ghost;
  return confirmed === null ? unresolved('opponent_ghost_unproven', { opponentId })
    : { key, state: 'known', value: { opponentId, ghost: confirmed } };
}

const currentRecord = row => active(row) && !factWithdrawn(row)
  && !['rejected', 'withdrawn', 'superseded', 'suspended', 'revoked'].includes(factReviewState(row));

const opponentKeys = room => [...recordKeys('battleReports', row => currentRecord(row) && !!factInput(row).opponentId)(room),
  ...recordKeys('ingestOpeningRegistrations', row => !!factInput(row).opponentId)(room)];

function battles(room, key, predicate = () => true, context = {}) {
  return factRecordRows(room, 'battleClaims').filter(row => currentRecord(row) && withinProjection(row, context) && selected(row, key) && predicate(row));
}

function opponent(room, key) {
  const rows = battles(room, key, row => !!factInput(row).opponentId);
  if (rows.length) return mergeRows(rows, row => ({ playerId: factPlayerId(row), gameRound: factGameRound(row), opponentId: factInput(row).opponentId }), 'battleReports');
  const { requestId, playerId, gameRound } = keyObject(key);
  const registrations = sourcesOf(room, 'opening-observation').map(source => ({ source, claim: null, review: null }))
    .filter(row => (requestId == null || factRequestId(row) === requestId)
    && (playerId == null || factPlayerId(row) === playerId) && (gameRound == null || factGameRound(row) === gameRound));
  return mergeRows(registrations, row => factInput(row).opponentId ? {
    playerId: factPlayerId(row), gameRound: factGameRound(row), opponentId: factInput(row).opponentId,
  } : null, 'ingestOpeningRegistrations');
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: (room, snapshot) => [
    ...provenObservations(room, snapshot, 'combatOpenings', (record, gameRound) => {
      if (!isCombatStartObservation(record)) return null;
      return observedOpponent(room, record, gameRound);
    }),
    ...provenObservations(room, snapshot, 'combatResults', (record, gameRound) => {
      if (!actualCombatResult(record, gameRound)) return null;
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
