import { deathRoundOf } from '#server/tournament/demo-rules.mjs';
import { legacyIdFor } from '#server/engine/rules/index.mjs';

/** Independent teaching board at the declared effect boundary. This creates a
 * simulated observation only; the ordinary judge action selects the living last
 * place and the rule projection derives the rest. The driver hands in the
 * private room because the public room redacts the rule projection. */
export function demoLionBoardPlan(room, judgeToken, requestId = null) {
  if (!['playing', 'postgame'].includes(room.phase) || room.players.length !== 8) return null;
  const projection = room.current.ruleProjection ?? {};
  const terminal = projection.terminal;
  const finalRound = terminal?.state === 'known' ? Number(terminal.value) : null;
  for (const request of room.current.skills ?? []) {
    if (requestId && request.id !== requestId || request.status !== 'approved'
      || (request.kind ?? request.payload?.mode) === 'copy') continue;
    const state = projection.executionStates?.[request.id];
    if (!state || Number(state.effectiveRoleId) !== legacyIdFor('lion') || state.lionTargetState !== 'awaiting_board') continue;
    const gameRound = Number(request.payload?.effectiveRound ?? request.payload?.gameRound + 1);
    if (!Number.isSafeInteger(gameRound) || finalRound != null && finalRound < gameRound) continue;
    // Seats provide an independent simulated game order, never a final-rank
    // fallback. A same-round death happens after this round's recruit start.
    const players = [...room.players].sort((a, b) => a.seat - b.seat).map((player, index) => {
      const death = deathRoundOf(room, player.id);
      return { playerId: player.id, place: index + 1, health: death != null && death < gameRound ? 0 : 30 - index };
    });
    if (!players.some(player => player.health > 0)) continue;
    return { token: judgeToken, playerId: request.playerId, roleId: legacyIdFor('lion'), lesson: 'lion-survivor-board',
      payload: { type: 'record_lion_survivor_board', requestId: request.id, gameRound, players, confirmed: true,
        note: `独立演示：模拟第 ${gameRound} 回合招募开始的完整八人游戏榜；榜位与生命只属于本演示。` } };
  }
  return null;
}
