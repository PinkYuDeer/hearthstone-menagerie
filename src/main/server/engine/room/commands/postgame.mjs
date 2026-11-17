/** @typedef {import('../records/room-record-types.js').DraftRecordPatch} DraftRecordPatch */
/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** Stage changes consume the last command's projection and recheck the executor's
 * one current derivation. Commands record human choices, never scores or phases. */
import { reject } from '#server/engine/room/authority.mjs';
import { canAdvance, hasPostgameObligations } from '#server/engine/rules/kernel/lifecycle.mjs';
import { POSTGAME_CHECK_COMMANDS } from '#server/engine/room/commands/postgame-checks.mjs';
import { POSTGAME_DECISION_COMMANDS } from '#server/engine/room/commands/postgame-decisions.mjs';

function exact(payload, allowed = []) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...allowed].includes(key))) reject('赛后推进包含无效字段');
}
/** @param {DraftRoom} room */
function lastDerivation(room) {
  const state = room.current.ruleProjection?.lifecycle;
  if (!state) reject('请等待当前事实完成投影', 409);
  return { ...state, obligationState: room.current.obligations ?? {} };
}
/** @param {DraftRoom} room */
function missingDeclarations(room, derivation) {
  return Object.values(derivation.obligationState).filter(row => row.state === 'open' && row.kind === 'review'
    && row.content?.purpose === 'declaration' && row.content.stage === 'post' && row.content.enforced
    && !row.content.uses.some(use => use.status === 'pending') && row.blocks.includes('postgame->settlement'));
}
/** @param {DraftRoom} room */
function checkSkip(room, derivation, payload) {
  // The confirmation workflow owns the exact waiver list; other rooms ignore the
  // field exactly like the lifecycle gate's waiveDeclarations.
  if (payload.skipPostgamePlayerIds === undefined) return;
  const expected = [...new Set(missingDeclarations(room, derivation).map(row => row.content.ownerId))];
  const values = payload.skipPostgamePlayerIds;
  if (!Array.isArray(values) || new Set(values).size !== values.length || values.length !== expected.length
    || values.some(id => !expected.includes(id))) reject('未发动名单已变化，请重新确认', 409);
}
/** @param {DraftRoom} room */
function gate(room, derivation, to, payload) {
  if (to === 'settlement') checkSkip(room, derivation, payload);
  const outcome = canAdvance(room, derivation, room.meta?.phase, to, payload);
  if (!outcome.ok) reject(outcome.blockers[0]?.message ?? '请先完成当前赛后义务', 409);
  if (derivation.terminal?.state !== 'known') reject('请先登记真实终局回合', 409);
  if (to === 'settlement' && (derivation.settlement?.state !== 'ready'
    || !Array.isArray(derivation.settlement.results) || derivation.settlement.results.length !== room.roster.players.length
    || !derivation.settlement.results.length)) reject('当前结算事实尚未完整，不能进入空结算', 409);
}
function finishTarget(derivation, ctx) {
  return typeof ctx.options.formalSettlementGuard === 'function' || hasPostgameObligations(derivation) ? 'postgame' : 'settlement';
}
/** @param {DraftRoom} room */
function dispatch(room, to, payload, ctx) {
  const event = { id: ctx.id(), at: ctx.at, from: room.meta?.phase, to, action: payload.type,
    actor: { role: ctx.actor.role, id: ctx.actor.id }, scope: structuredClone(ctx.scope) };
  return /** @satisfies {DraftRecordPatch} */ (
{ 'current.records.decisions.phaseTransitions': [...(room.current.records.decisions.phaseTransitions ?? []), event] }
);
}
const finish = { type: 'finish_game', authority: ['judge'], phases: ['playing'],
  recordPaths: ['current.records.decisions.phaseTransitions'],
/** @param {DraftRoom} room */
  validate(room, payload, ctx) { exact(payload); const d = lastDerivation(room); gate(room, d, finishTarget(d, ctx), payload); },
/** @param {DraftRoom} room */
  write(room, payload, ctx) { const d = lastDerivation(room); return { patch: dispatch(room, finishTarget(d, ctx), payload, ctx) }; },
  advance(room, payload, ctx) { const to = finishTarget(ctx.derivation, ctx); gate(room, ctx.derivation, to, payload); return to; } };
const prepare = { type: 'prepare_settlement', authority: ['judge'], phases: ['postgame', 'settlement'], receipts: true,
  recordPaths: ['current.records.decisions.declarationWaivers', 'current.records.decisions.phaseTransitions'],
/** @param {DraftRoom} room */
  validate(room, payload) {
    exact(payload, ['skipPostgamePlayerIds']);
    if (room.meta?.phase === 'settlement' && !room.current.postgameSkipped) reject('请先返回赛后核对', 409);
    gate(room.meta?.phase === 'settlement' ? { ...room, meta: { ...room.meta, phase: 'postgame' } } : room, lastDerivation(room), 'settlement', payload);
  },
/** @param {DraftRoom} room */
  write(room, payload, ctx) {
    const d = lastDerivation(room), waived = Array.isArray(payload.skipPostgamePlayerIds)
      ? missingDeclarations(room, d) : [];
    const patch = dispatch(room, 'settlement', payload, ctx);
    if (payload.skipPostgamePlayerIds !== undefined) {
      const waiver = { id: ctx.id(), at: ctx.at, actorRole: 'judge', actorId: ctx.actor.id,
        edge: 'postgame->settlement', playerIds: [...payload.skipPostgamePlayerIds].sort(),
        scope: waived.map(row => ({ key: row.key, digest: row.digest, generation: row.generation, active: true })) };
      patch['current.records.decisions.declarationWaivers'] = { ...(room.current.records.decisions.declarationWaivers ?? {}),
         [waiver.id]: waiver };
    }
    return { patch, receipts: waived.map(row => ({ key: row.key, digest: row.digest, generation: row.generation, kind: row.kind })) };
  },
  advance(room, payload, ctx) {
    // The exact owner set was validated before writing authentic judge waivers.
    // Fresh reconciliation must see no NEW missing declarations, not replay the
    // consumed owner list against obligations now completed by those receipts.
    const current = payload.skipPostgamePlayerIds === undefined ? payload : { ...payload, skipPostgamePlayerIds: [] };
    gate(room.meta?.phase === 'settlement' ? { ...room, meta: { ...room.meta, phase: 'postgame' } } : room, ctx.derivation, 'settlement', current);
    return 'settlement';
  } };
const back = { type: 'back_to_results', authority: ['judge'], phases: ['settlement'],
   recordPaths: ['current.records.decisions.phaseTransitions'],
/** @param {DraftRoom} room */
  validate(room, payload) { exact(payload); },
/** @param {DraftRoom} room */
  write(room, payload, ctx) { return { patch: dispatch(room, 'postgame', payload, ctx) }; }, advance: () => 'postgame' };
export const POSTGAME_COMMANDS = [finish, prepare, back, ...POSTGAME_CHECK_COMMANDS, ...POSTGAME_DECISION_COMMANDS];
