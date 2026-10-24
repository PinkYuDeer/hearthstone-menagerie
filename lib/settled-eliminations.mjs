const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const marked = fact => fact.kind === 'player_outcome' && fact.payload.data.evidence?.includes('complete_eight_player_settled_eliminations');
export const settledEliminationOutcome = marked;

/** A complete persistent leaderboard may settle a permutation of already dead
 * players. The marker alone is insufficient: require matching group outcomes,
 * previous unique final ranks, the same death round and a complete dead tail. */
export function settledEliminationProofs(journal, sessionIds) {
  const sessions = new Set(sessionIds), finals = new Map(), deaths = new Map(), pending = [], groups = [];
  let gap = false;
  for (const fact of journal) {
    const event = fact.payload, data = event.data;
    if (!sessions.has(event.sessionId)) continue;
    if (['coverage_gap', 'session_interrupted'].includes(fact.kind)) gap = true;
    if (fact.kind === 'player_outcome' && data.eliminated === true && integer(event.gameRound, 1, 100))
      deaths.set(data.playerId, Math.min(deaths.get(data.playerId) ?? Infinity, event.gameRound));
    if (fact.kind === 'player_changed' && data.before?.health > 0 && data.after?.health <= 0
        && integer(data.before.heroEntityId, 1, Number.MAX_SAFE_INTEGER) && data.before.heroEntityId === data.after.heroEntityId)
      deaths.set(data.playerId, Math.min(deaths.get(data.playerId) ?? Infinity, event.gameRound));
    if (marked(fact)) { pending.push(fact); continue; }
    if (fact.kind === 'player_outcome' && data.placementStatus === 'final' && integer(data.finalPlacement, 2, 8)) {
      const claims = finals.get(data.playerId) ?? new Set(); claims.add(data.finalPlacement); finals.set(data.playerId, claims);
    }
    if (gap || fact.kind !== 'player_snapshot' || data.boundary !== 'elimination_settlement'
        || event.phase !== 'recruit' || data.quality === 'coverage_gap' || !Array.isArray(data.players) || data.players.length !== 8) continue;
    const roster = data.players;
    if (roster.some(p => !integer(p.playerId, 1, 100) || !integer(p.placement, 1, 8) || !Number.isFinite(p.health))
        || new Set(roster.map(p => p.playerId)).size !== 8 || new Set(roster.map(p => p.placement)).size !== 8) continue;
    const dead = roster.filter(p => p.health <= 0);
    if (dead.length < 2 || dead.length >= 8 || dead.some(p => p.placement <= 8 - dead.length)) continue;
    const latest = pending.filter(f => f.payload.gameRound === event.gameRound);
    for (const id of new Set(latest.map(f => f.payload.data.settlement?.id).filter(value => typeof value === 'string'))) {
      const outcomes = latest.filter(f => f.payload.data.settlement?.id === id), group = outcomes[0].payload.data.settlement;
      if (groups.some(g => g.id === id) || group.observationRound !== event.gameRound || !Array.isArray(group.players)
          || group.players.length < 2 || group.players.length > 7 || outcomes.length !== group.players.length
          || new Set(group.players.map(p => p.playerId)).size !== group.players.length
          || group.players.some(p => !integer(p.rank, 2, 8) || !integer(p.previousRank, 2, 8) || p.rank === p.previousRank
            || !integer(p.eliminationRound, 1, event.gameRound - 1)
            || finals.get(p.playerId)?.size !== 1 || !finals.get(p.playerId).has(p.previousRank) || deaths.get(p.playerId) !== p.eliminationRound
            || !dead.some(row => row.playerId === p.playerId && row.placement === p.rank)
            || !outcomes.some(f => f.payload.data.playerId === p.playerId && f.payload.data.finalPlacement === p.rank
              && f.payload.data.eliminated === true && f.payload.data.placementStatus === 'final'
              && JSON.stringify(f.payload.data.settlement) === JSON.stringify(group)))) continue;
      if ([...new Set(group.players.map(p => p.eliminationRound))].some(round => {
        const peers = group.players.filter(p => p.eliminationRound === round);
        return JSON.stringify(peers.map(p => p.rank).sort()) !== JSON.stringify(peers.map(p => p.previousRank).sort());
      })) continue;
      groups.push({ ...group, snapshotFactId: fact.factId, sequence: event.sequence,
        players: group.players.map(p => ({ ...p, outcomeFactId: outcomes.find(f => f.payload.data.playerId === p.playerId).factId })) });
      for (const player of group.players) finals.set(player.playerId, new Set([player.rank]));
    }
  }
  return groups;
}
