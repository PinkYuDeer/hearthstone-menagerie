/** Compare physical observations before any animal can project a different result. */
export function physicalResultConflicts(facts, players) {
  const kinds = new Set(facts.definitions.map(({ kind }) => kind));
  if (!kinds.has('placement.final') || !kinds.has('eliminationRound')) return [];
  const terminal = kinds.has('game.terminal') ? facts.get('game.terminal', { kind: 'rules' }) : null;
  const rows = players.map(({ id }) => {
    const rank = facts.get('placement.final', { playerId: id });
    const death = facts.get('eliminationRound', { playerId: id });
    return { playerId: id, rank: rank.state === 'known' ? rank.value : null, gameRound: death.state === 'known' ? death.value : null };
  }).filter(row => row.gameRound != null);
  const conflicts = [];
  for (const row of rows) {
    if (row.rank === 1) conflicts.push({ code: 'winner_eliminated', ...row });
    if (terminal?.state === 'known' && row.gameRound > terminal.value) {
      conflicts.push({ code: 'elimination_after_terminal', ...row, terminalRound: terminal.value });
    }
    if (row.rank == null || row.rank === 1) continue;
    for (const other of rows) {
      if (other.rank != null && other.rank > row.rank && row.gameRound < other.gameRound) {
        conflicts.push({ code: 'elimination_order_disagrees', earlier: row, later: other });
      }
    }
  }
  return conflicts;
}
