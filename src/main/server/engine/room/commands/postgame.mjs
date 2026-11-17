/** @typedef {import('../records/room-record-types.js').DraftRecordPatch} DraftRecordPatch */
/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
/** Stage changes consume the last command's projection and recheck the executor's
 * one current derivation. Commands record human choices, never scores or phases. */
import { reject } from '#server/engine/room/authority.mjs';
import { lastLifecycle, missingPostgameDeclarations, finishTarget, requirePostgameAdvance } from './phase-gates.mjs';
import { POSTGAME_CHECK_COMMANDS } from '#server/engine/room/commands/postgame-checks.mjs';
import { POSTGAME_DECISION_COMMANDS } from '#server/engine/room/commands/postgame-decisions.mjs';

function exact(payload, allowed = []) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...allowed].includes(key))) reject('赛后推进包含无效字段');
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
  validate(room, payload, ctx) { exact(payload); const d = lastLifecycle(room); requirePostgameAdvance(room, d, finishTarget(d, ctx.options), payload); },
/** @param {DraftRoom} room */
  write(room, payload, ctx) { const d = lastLifecycle(room); return { patch: dispatch(room, finishTarget(d, ctx.options), payload, ctx) }; },
  advance(room, payload, ctx) { const to = finishTarget(ctx.derivation, ctx.options); requirePostgameAdvance(room, ctx.derivation, to, payload); return to; } };
const prepare = { type: 'prepare_settlement', authority: ['judge'], phases: ['postgame', 'settlement'], receipts: true,
  recordPaths: ['current.records.decisions.declarationWaivers', 'current.records.decisions.phaseTransitions'],
/** @param {DraftRoom} room */
  validate(room, payload) {
    exact(payload, ['skipPostgamePlayerIds']);
    if (room.meta?.phase === 'settlement' && !room.current.postgameSkipped) reject('请先返回赛后核对', 409);
    requirePostgameAdvance(room.meta?.phase === 'settlement' ? { ...room, meta: { ...room.meta, phase: 'postgame' } } : room, lastLifecycle(room), 'settlement', payload);
  },
/** @param {DraftRoom} room */
  write(room, payload, ctx) {
    const d = lastLifecycle(room), waived = Array.isArray(payload.skipPostgamePlayerIds)
      ? missingPostgameDeclarations(d) : [];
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
    requirePostgameAdvance(room.meta?.phase === 'settlement' ? { ...room, meta: { ...room.meta, phase: 'postgame' } } : room, ctx.derivation, 'settlement', current);
    return 'settlement';
  } };
const back = { type: 'back_to_results', authority: ['judge'], phases: ['settlement'],
   recordPaths: ['current.records.decisions.phaseTransitions'],
/** @param {DraftRoom} room */
  validate(room, payload) { exact(payload); },
/** @param {DraftRoom} room */
  write(room, payload, ctx) { return { patch: dispatch(room, 'postgame', payload, ctx) }; }, advance: () => 'postgame' };
export const POSTGAME_COMMANDS = [finish, prepare, back, ...POSTGAME_CHECK_COMMANDS, ...POSTGAME_DECISION_COMMANDS];
