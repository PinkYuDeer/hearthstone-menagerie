import { FORMAL_ANIMAL_REGISTRATION_FORMS } from "./formal-animal-automation.mjs";

// All rank-based animals consume this one authoritative room leaderboard.
// Never turn a missing first/second place into a guessed final placement.
export function formalFinalPlacements(room, requirements = []) {
  const remaining = requirements.filter(item => item.kind !== 'final_placements');
  if (!['playing', 'postgame', 'settlement'].includes(room.phase)) return { requirements: remaining, registration: null };
  // Playing/postgame retain the locked round roster in room.players even when
  // somebody leaves the page/seat. Their recorded finish still belongs here.
  const players = room.players.filter(p => !p.managed);
  const ids = new Set(players.map(p => p.id)), ranks = room.current.rankings ?? [];
  const complete = players.length === 8 && ranks.length === 8 && ranks.every(id => ids.has(id)) && new Set(ranks).size === 8;
  if (complete) return { requirements: remaining, registration: { type: 'final_placements_complete', source: 'room_records',
    payload: { placements: ranks.map((playerId, index) => ({ playerId, rank: index + 1,
      ...(Number.isInteger(room.current.eliminationRounds?.[playerId]) ? { gameRound: room.current.eliminationRounds[playerId] } : {}) })) } } };
  return { requirements: [...remaining, { key: `placements:${room.roundNumber}`, kind: 'final_placements', shared: true,
    animal: '最终名次与出局记录', missingPlayerIds: players.filter(p => !ranks.includes(p.id)).map(p => p.id),
    reason: '所有依赖最终名次的动物共用上方出局记录。完整后自动归入登记信息；第一、第二名缺少可靠采集证据时，继续手动登记。',
    fields: ['finalPlacements'], registrationForms: FORMAL_ANIMAL_REGISTRATION_FORMS[2].filter(f => f.reportType === 'final_placements'),
    deadline: '实际出局后、局后共同核对前' }], registration: null };
}
