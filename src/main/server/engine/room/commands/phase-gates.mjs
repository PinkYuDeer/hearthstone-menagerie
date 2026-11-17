/** Lifecycle gates read the last committed projection or the executor's fresh derivation.
 * Commands reject with the first reason; a permitted viewer can see all distinct reasons. */
import { RoomError, reject } from '#server/engine/room/authority.mjs';
import { canAdvance, hasPostgameObligations } from '#server/engine/rules/kernel/lifecycle.mjs';

/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom */
export class PhaseBlocked extends RoomError {
  /** @param {string[]} blockers */
  constructor(blockers) {
    super(blockers[0], 409);
    this.blockers = [...new Set(blockers)];
  }
}

/** @param {DraftRoom} room */
export function lastLifecycle(room) {
  const state = room.current.ruleProjection?.lifecycle;
  if (!state) reject('请等待当前事实完成投影', 409);
  return { ...state, obligationState: room.current.obligations ?? {} };
}

export function gateMessages(outcome, fallback) {
  return outcome.blockers.map(row => row.message ?? fallback);
}

export function finishTarget(derivation, options) {
  return typeof options.formalSettlementGuard === 'function' || hasPostgameObligations(derivation) ? 'postgame' : 'settlement';
}

export function afterArchive(archivedCount, plannedGames) {
  return archivedCount >= plannedGames ? 'finished' : 'ban';
}

export function missingPostgameDeclarations(derivation) {
  return Object.values(derivation.obligationState ?? {}).filter(row => row.state === 'open' && row.kind === 'review'
    && row.content?.purpose === 'declaration' && row.content.stage === 'post' && row.content.enforced
    && !row.content.uses.some(use => use.status === 'pending') && row.blocks.includes('postgame->settlement'));
}

function checkSkip(derivation, values) {
  if (values === undefined) return;
  const expected = [...new Set(missingPostgameDeclarations(derivation).map(row => row.content.ownerId))];
  if (!Array.isArray(values) || new Set(values).size !== values.length || values.length !== expected.length
    || values.some(id => !expected.includes(id))) reject('未发动名单已变化，请重新确认', 409);
}

/** @param {DraftRoom} room */
export function requirePostgameAdvance(room, derivation, to, payload) {
  if (to === 'settlement' && room.meta.phase === 'postgame') checkSkip(derivation, payload.skipPostgamePlayerIds);
  const gate = canAdvance(room, derivation, room.meta.phase, to, payload);
  const blockers = gateMessages(gate, '请先完成当前赛后义务');
  if (derivation.terminal?.state !== 'known') blockers.push('请先登记真实终局回合');
  if (to === 'settlement' && (derivation.settlement?.state !== 'ready' || !Array.isArray(derivation.settlement.results)
    || derivation.settlement.results.length !== room.roster.players.length || !derivation.settlement.results.length)) {
    blockers.push('当前结算事实尚未完整，不能进入空结算');
  }
  if (blockers.length) throw new PhaseBlocked(blockers);
}
