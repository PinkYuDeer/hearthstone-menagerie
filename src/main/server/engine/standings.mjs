const finiteScore = (value) => typeof value === 'number' && Number.isFinite(value);

// Only archived, confirmed settlements contribute to the tie breakers. The
// editable current-game preview is deliberately never read here.
export function standingStats(room) {
  const participants = [...(room.roster.players ?? []), ...(room.roster?.god ? [room.roster?.god] : [])];
  const rounds = room.games ?? [];
  const stats = Object.fromEntries(participants.map(({ id }) => [id, {
    total: finiteScore(room.totals?.[id]) ? room.totals[id] : 0,
    highest: null,
    last: null,
    rounds: 0,
    scores: Array(rounds.length).fill(null),
  }]));
  for (const [index, round] of rounds.entries()) {
    const results = [...(round.results ?? []), ...(round.godResult ? [round.godResult] : [])];
    for (const result of results) {
      const stat = stats[result.playerId];
      if (!stat || !finiteScore(result.finalScore)) continue;
      stat.highest = stat.highest === null ? result.finalScore : Math.max(stat.highest, result.finalScore);
      if (index === rounds.length - 1) stat.last = result.finalScore;
      stat.scores[index] = result.finalScore;
      stat.rounds += 1;
    }
  }
  return stats;
}

function compareScore(a, b) {
  const scoreA = finiteScore(a) ? a : -Infinity;
  const scoreB = finiteScore(b) ? b : -Infinity;
  return scoreA < scoreB ? -1 : scoreA > scoreB ? 1 : 0;
}

// Negative means a is below b. Exact equality intentionally excludes the draw
// number so genuine ties remain tied when deciding the champion.
export function compareStanding(a, b) {
  const primary = compareScore(a?.total, b?.total) || compareScore(a?.highest, b?.highest);
  if (primary) return primary;
  const historyA = Array.isArray(a?.scores) ? a.scores : [a?.last];
  const historyB = Array.isArray(b?.scores) ? b.scores : [b?.last];
  for (let offset = 1; offset <= Math.max(historyA.length, historyB.length); offset++) {
    const compared = compareScore(historyA[historyA.length - offset], historyB[historyB.length - offset]);
    if (compared) return compared;
  }
  return 0;
}

export function standingWinners(room, stats = standingStats(room)) {
  const participants = [...(room.roster.players ?? []), ...(room.roster?.god ? [room.roster?.god] : [])];
  const best = participants.reduce((leader, player) => !leader || compareStanding(stats[player.id], stats[leader.id]) > 0 ? player : leader, null);
  return best ? participants.filter(player => compareStanding(stats[player.id], stats[best.id]) === 0).map(player => player.id) : [];
}
