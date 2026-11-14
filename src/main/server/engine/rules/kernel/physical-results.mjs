/** Compare physical observations before any animal can project a different result. */
export function physicalResultConflicts(facts, players) {
  const kinds = new Set(facts.definitions.map(({ kind }) => kind));
  if (!kinds.has('placement.final') || !kinds.has('eliminationRound')) return [];
  const registrations = new Map();
  const observe = (kind, key) => {
    const outcome = facts.get(kind, key);
    if (outcome.state !== 'known') return null;
    registrations.set(JSON.stringify([kind, key]), { kind, key, value: outcome.value,
      source: outcome.source ?? null, refs: outcome.refs ?? [], evidenceRefs: outcome.evidenceRefs ?? [] });
    return outcome.value;
  };
  const terminalKey = { kind: 'rules' };
  const terminalRound = kinds.has('game.terminal') ? observe('game.terminal', terminalKey) : null;
  const rows = players.map(({ id }) => ({ playerId: id,
    rank: observe('placement.final', { playerId: id }), gameRound: observe('eliminationRound', { playerId: id }) }))
    .filter(row => row.gameRound != null);
  const records = (...coordinates) => coordinates.map(([kind, key]) => registrations.get(JSON.stringify([kind, key]))).filter(Boolean);
  const playerRecords = row => records(['placement.final', { playerId: row.playerId }], ['eliminationRound', { playerId: row.playerId }]);
  const conflicts = [];
  for (const row of rows) {
    if (row.rank === 1) conflicts.push({ code: 'winner_eliminated', ...row, registrations: playerRecords(row) });
    if (terminalRound != null && row.gameRound > terminalRound) {
      conflicts.push({ code: 'elimination_after_terminal', ...row, terminalRound,
        registrations: [...playerRecords(row), ...records(['game.terminal', terminalKey])] });
    }
    if (row.rank == null || row.rank === 1) continue;
    for (const other of rows) {
      if (other.rank != null && other.rank > row.rank && row.gameRound < other.gameRound) {
        conflicts.push({ code: 'elimination_order_disagrees', earlier: row, later: other,
          registrations: [...playerRecords(row), ...playerRecords(other)] });
      }
    }
  }
  return conflicts;
}
