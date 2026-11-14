/* Physical conflicts are server-derived observations; the page only labels and compares them. */
const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;

export function physicalConflictIdentity(conflict) {
  const coordinates = conflict.registrations.map(({ kind, key, value }) => JSON.stringify(canonical({ kind, key, value })));
  return JSON.stringify([conflict.code, [...new Set(coordinates)].sort()]);
}

export function physicalConflictText(conflict, players) {
  const name = id => players.find(player => player.id === id)?.name ?? id;
  switch (conflict.code) {
    case 'winner_eliminated':
      return `冠军却登记淘汰：${name(conflict.playerId)}登记为第 1 名，同时登记在第 ${conflict.gameRound} 回合淘汰。`;
    case 'elimination_after_terminal':
      return `淘汰晚于终局：${name(conflict.playerId)}登记在第 ${conflict.gameRound} 回合淘汰，但本局终局为第 ${conflict.terminalRound} 回合。`;
    case 'elimination_order_disagrees': {
      const { earlier, later } = conflict;
      return `名次和淘汰先后矛盾：${name(earlier.playerId)}（第 ${earlier.rank} 名，第 ${earlier.gameRound} 回合淘汰）比${name(later.playerId)}（第 ${later.rank} 名，第 ${later.gameRound} 回合淘汰）更早淘汰。`;
    }
    default: throw new TypeError(`Unknown physical conflict code: ${conflict.code}`);
  }
}

const scope = room => JSON.stringify([room?.id, room?.roundNumber, room?.current?.companionAttemptId ?? null,
  room?.formalCompanion?.gameUuid ?? null]);

/** Compare consecutive accepted snapshots: disappearance permits a later reappearance notification. */
export function newPhysicalConflicts(before, next) {
  const previous = new Set((scope(before) === scope(next) ? before.current?.physicalConflicts ?? [] : []).map(physicalConflictIdentity));
  return (next.current?.physicalConflicts ?? []).filter(conflict => {
    const identity = physicalConflictIdentity(conflict);
    if (previous.has(identity)) return false;
    previous.add(identity);
    return true;
  });
}
