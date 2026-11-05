import { eliminationRoundFor, finishedGameRoundFor, godSkillEffectState, roleForSkill } from "#server/engine/skills.mjs";
import { CURRENT_LION_SELECTION, currentLionBinding, isLionRole, lionSelectionFor } from "#server/engine/lion-rule.mjs";

/** Independent teaching board at the declared effect boundary. This creates
 * sample facts only; the ordinary judge action selects the living last place. */
export function demoLionBoardPlan(room, judgeToken, requestId = null) {
  if (!['playing', 'postgame'].includes(room.phase) || room.players.length !== 8) return null;
  for (const request of room.current.skills ?? []) {
    if (requestId && request.id !== requestId || request.status !== 'approved'
      || (request.kind ?? request.payload?.mode) === 'copy'
      || lionSelectionFor(request) !== CURRENT_LION_SELECTION || !isLionRole(room, roleForSkill(room, request))
      || request.lionTargetState && request.lionTargetState !== 'awaiting_board' || currentLionBinding(room, request)) continue;
    const state = godSkillEffectState(room, request);
    if (state.awaitingBinding || state.effectStatus === 'ineffective') continue;
    const gameRound = Number(request.payload.effectiveRound), finalRound = finishedGameRoundFor(room);
    if (!Number.isSafeInteger(gameRound) || finalRound != null && finalRound < gameRound) continue;
    // Seats provide an independent simulated game order, never a final-rank
    // fallback. A same-round death happens after this round's recruit start.
    const players = [...room.players].sort((a, b) => a.seat - b.seat).map((player, index) => ({
      playerId: player.id, place: index + 1,
      health: eliminationRoundFor(room, player.id) < gameRound ? 0 : 30 - index,
    }));
    if (!players.some(player => player.health > 0)) continue;
    return { token: judgeToken, playerId: request.playerId, roleId: roleForSkill(room, request), lesson: 'lion-survivor-board',
      payload: { type: 'record_lion_survivor_board', requestId: request.id, gameRound, players, confirmed: true,
        note: `独立演示：模拟第 ${gameRound} 回合招募开始的完整八人游戏榜；榜位与生命只属于本演示。` } };
  }
  return null;
}
