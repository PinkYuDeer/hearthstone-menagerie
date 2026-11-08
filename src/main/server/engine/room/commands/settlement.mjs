/** Settlement confirmation freezes a completed projection as a new record.
 * Historical archives are never interpreted as live scoring inputs or edited. */
import { reject } from '#server/engine/room/authority.mjs';
import { emptyCurrent } from '#server/engine/room/commands/room-roster.mjs';
import { canAdvance } from '#server/engine/rules/kernel/lifecycle.mjs';

const clone = structuredClone;
// Only original current-game inputs are copied alongside the confirmed results.
// Projections (including cached rankings and skill enums) are not new records.
const archiveFields = ['rulesVersion', 'draftWorkflowVersion', 'bans', 'banConfirmed', 'picks', 'pickReady',
  'pickReadinessOverride', 'drawStartedAt', 'animalDrawConfirmed', 'animalRefreshes', 'companionAttemptId', 'companionAttemptStartedAt',
  'physicalRankings', 'eliminationRounds', 'adjustments', 'notes', 'skills', 'combatEvents', 'combatReports', 'battleReports',
  'damageReports', 'achievementReports', 'postgameCombatChecks', 'postgameCombatCheckHistory', 'referees',
  'ruleFacts', 'ruleFactOperations', 'settlementFacts', 'settlementFactOperations', 'locks', 'declarationWaivers',
  'notificationConfirmations', 'executionConfirmations', 'obligationRecords', 'combatCoverageLedger',
  'manualEarlyGameEnd', 'manualEarlyGameEndHistory', 'manualEarlyGameEndGeneration', 'earlyGameEndObservations',
  'manualRuleHistory', 'ingestRuleObservations', 'ingestFactPool', 'ingestSettlementLedger', 'ingestEvidence', 'ingestReviewDecisions',
  'ingestCoinCapLedger', 'formalExecutionPenalties', 'postgameTransitions'];
const select = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value ?? {}, key)).map(key => [key, clone(value[key])]));
function exact(payload) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId'].includes(key))) reject('结算确认不接受额外结果或阶段字段');
}
function ready(room, payload) {
  exact(payload);
  const projection = room.current.ruleProjection, lifecycle = projection?.lifecycle, snapshot = projection?.settlementArchive;
  if (!lifecycle || !snapshot) reject('当前结算投影尚未完成，请等待事实重评', 409);
  const gate = canAdvance(room, { ...lifecycle, obligationState: room.current.obligations ?? {} }, 'settlement', 'committed');
  if (!gate.ok) reject(gate.blockers[0]?.message ?? '请先补齐当前结算事实', 409);
  const players = room.players.map(player => player.id), results = snapshot.results;
  if (lifecycle.settlement?.state !== 'ready' || !Array.isArray(results) || results.length !== 8
    || players.length !== 8 || new Set(results.map(row => row.playerId)).size !== 8
    || results.some(row => !players.includes(row.playerId) || !Number.isFinite(row.finalScore)
      || !Number.isInteger(row.rank) || row.rank < 1 || row.rank > 8)
    || new Set(results.map(row => row.rank)).size !== 8) reject('结算结果不完整，不能归档空结果', 409);
  if (room.god && (!snapshot.godResult || snapshot.godResult.playerId !== room.god.id
    || !Number.isFinite(snapshot.godResult.finalScore))) reject('上帝结算结果尚未完整', 409);
  if ((room.rounds ?? []).length !== room.roundNumber - 1 || room.rounds?.some(round => round.number === room.roundNumber))
    reject('本局归档序号已变化，不能重复确认', 409);
  return snapshot;
}
function archivedRound(room, snapshot, ctx) {
  const record = select(room.current, archiveFields);
  return { ...record, number: room.roundNumber, rankings: snapshot.results.toSorted((left, right) => left.rank - right.rank).map(row => row.playerId),
    results: clone(snapshot.results), godResult: clone(snapshot.godResult ?? null), skillTrace: clone(snapshot.skillTrace ?? []),
    god: { ...select(room.current.god, ['borrowedRoleId', 'chosenAt', 'manualBinding']),
      boundPlayerId: snapshot.godResult?.boundPlayerId ?? null, judgeName: snapshot.godResult?.judgeName ?? null,
      ...(room.god?.automatic ? { automatic: true } : {}) },
    confirmedAt: ctx.at, confirmation: { id: ctx.id(), actor: { role: ctx.actor.role, id: ctx.actor.id },
      scope: clone(ctx.scope), ...(ctx.operationId ? { operationId: ctx.operationId } : {}) } };
}
const confirm = {
  type: 'confirm_settlement', authority: ['judge'], phases: ['settlement'],
  appendArchives: true, resetCurrent: true, recordPaths: ['rounds', 'roundNumber', 'current'],
  validate(room, payload) { ready(room, payload); },
  write(room, payload, ctx) {
    const snapshot = ready(room, payload), rounds = [...clone(room.rounds ?? []), archivedRound(room, snapshot, ctx)];
    const next = rounds.length < room.plannedRounds;
    const patch = { rounds };
    if (next) {
      const current = emptyCurrent(); current.draftWorkflowVersion = room.settings?.draftWorkflowVersion ?? 3;
      patch.current = current; patch.roundNumber = room.roundNumber + 1;
    }
    return { patch };
  },
  advance(room) { return room.rounds.length >= room.plannedRounds ? 'finished' : 'ban'; },
};
export const SETTLEMENT_COMMANDS = [confirm];
