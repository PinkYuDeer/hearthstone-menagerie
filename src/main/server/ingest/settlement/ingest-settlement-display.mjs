/** Safe candidates for the shared judge form. Evidence and ownership stay private. */
export function settlementReviewCurrentValue(room, review) {
  const value = review?.currentValue;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const ids = new Set((room.roster.players ?? []).map(player => player.id));
  const round = number => Number.isSafeInteger(number) && number >= 1 && number <= 100;
  const rank = number => Number.isSafeInteger(number) && number >= 1 && number <= 8;
  const requestId = typeof value.requestId === 'string' ? value.requestId : review.requestId;
  switch (review.requirement) {
    case 'final_placements': {
      const placements = Array.isArray(value.placements) ? value.placements : [];
      if (!placements.length || placements.length > 8 || placements.some(row => !ids.has(row?.playerId) || !rank(row.rank))) return undefined;
      return { placements: placements.map(({ playerId, rank }) => ({ playerId, rank })) };
    }
    case 'elimination_round':
      return ids.has(value.playerId) && round(value.gameRound) ? { playerId: value.playerId, gameRound: value.gameRound } : undefined;
    case 'viper_target':
      if (!Number.isSafeInteger(value.hitIndex) || value.hitIndex < 0 || value.hitIndex > 7 || !round(value.gameRound)
          || !rank(value.targetRank) || value.targetId !== null && !ids.has(value.targetId)) return undefined;
      return { requestId, hitIndex: value.hitIndex, gameRound: value.gameRound, targetRank: value.targetRank, targetId: value.targetId };
    case 'panda_order': {
      const overrides = Array.isArray(value.overrides) ? value.overrides : [];
      if (overrides.length > 7 || overrides.some(row => !ids.has(row?.playerId) || ![-1, 0, 1].includes(row.delta))) return undefined;
      return { requestId, overrides: overrides.map(({ playerId, delta }) => ({ playerId, delta })) };
    }
    default: return undefined;
  }
}
