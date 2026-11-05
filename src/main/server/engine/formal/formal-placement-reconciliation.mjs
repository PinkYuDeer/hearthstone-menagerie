const object = value => value && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.length > 0 && value.length <= 512;
const rank = value => Number.isInteger(value) && value >= 1 && value <= 8;

/** Plan a complete trusted terminal correction using only normal rank actions.
 * Provenance is server-owned and scoped to the website round. A current slot
 * may be changed only if it still equals its last automatic write, or is the
 * engine's explicitly identified inferred winner. Never apply partial plans. */
export function planFormalPlacementReconciliation({ rankings, automaticPlacements = [], terminalPlacements, roundNumber, autoWinnerId = null } = {}) {
  const conflicts = [];
  const invalid = reason => ({ ok: false, actions: [], conflicts: [{ kind: 'invalid_input', reason }],
    rankings: Array.isArray(rankings) ? structuredClone(rankings) : [], automaticPlacements: [] });
  if (!Array.isArray(rankings) || rankings.length !== 8 || rankings.some(value => value !== null && !id(value))) return invalid('现有名次必须为八个选手或空位');
  if (new Set(rankings.filter(value => value !== null)).size !== rankings.filter(value => value !== null).length) return invalid('现有名次存在重复选手，须先核对');
  if (!Number.isInteger(roundNumber) || roundNumber < 1 || !Array.isArray(automaticPlacements)) return invalid('自动名次必须绑定当前网站局次');
  if (!Array.isArray(terminalPlacements) || terminalPlacements.length !== 8
      || terminalPlacements.some(p => !object(p) || !id(p.playerId) || !rank(p.rank))
      || new Set(terminalPlacements.map(p => p.playerId)).size !== 8 || new Set(terminalPlacements.map(p => p.rank)).size !== 8) return invalid('完整终局必须包含唯一八人和1–8名');
  const terminal = terminalPlacements.toSorted((a, b) => a.rank - b.rank), target = terminal.map(p => p.playerId);
  const currentAutomatic = automaticPlacements.filter(p => object(p) && p.source === 'companion' && p.roundNumber === roundNumber && id(p.playerId) && rank(p.rank));
  const automaticAt = (playerId, position) => currentAutomatic.some(p => p.playerId === playerId && p.rank === position);
  const inferredWinner = autoWinnerId !== null && autoWinnerId === rankings[0] && id(autoWinnerId);
  for (let index = 0; index < 8; index++) {
    const playerId = rankings[index];
    if (playerId === null || playerId === target[index]) continue;
    if (!target.includes(playerId)) { conflicts.push({ kind: 'foreign_player', playerId, rank: index + 1 }); continue; }
    if (!automaticAt(playerId, index + 1) && !(index === 0 && inferredWinner)) conflicts.push({ kind: 'manual_placement', playerId,
      rank: index + 1, terminalRank: target.indexOf(playerId) + 1 || null });
  }
  if (conflicts.length) return { ok: false, actions: [], conflicts, rankings: [...rankings], automaticPlacements: structuredClone(currentAutomatic) };
  // Clearing rank one explicitly removes an old inferred-winner flag. Every
  // remaining action still traverses the ordinary engine rank validator.
  const changes = terminal.filter(p => rankings[p.rank - 1] !== p.playerId);
  const clears = changes.filter(p => rankings[p.rank - 1] !== null).toSorted((a, b) => a.rank - b.rank)
    .map(p => ({ type: 'rank', rank: p.rank, playerId: null }));
  const writes = changes.toSorted((a, b) => b.rank - a.rank).map(p => ({ type: 'rank', rank: p.rank, playerId: p.playerId }));
  const automaticallyWritten = new Set(changes.map(p => p.playerId));
  const nextAutomatic = terminal.filter(p => automaticallyWritten.has(p.playerId) || automaticAt(p.playerId, p.rank))
    .map(p => ({ playerId: p.playerId, rank: p.rank, roundNumber, source: 'companion',
      ...(Number.isInteger(p.gameRound) && p.gameRound >= 1 ? { gameRound: p.gameRound } : {}) }));
  return { ok: true, actions: [...clears, ...writes], conflicts: [], rankings: target, automaticPlacements: nextAutomatic };
}

/** Reorder only an already automatic, complete same-death-round permutation.
 * The unobserved living places remain empty, and manual changes block the group. */
export function planSettledEliminationReconciliation({ rankings, automaticPlacements = [], placements, roundNumber } = {}) {
  const invalid = reason => ({ ok: false, actions: [], conflicts: [{ kind: 'settlement_conflict', reason }] });
  if (!Array.isArray(rankings) || rankings.length !== 8 || !Array.isArray(placements) || placements.length < 2 || placements.length > 7
      || new Set(placements.map(p => p.playerId)).size !== placements.length
      || placements.some(p => !id(p.playerId) || !rank(p.rank) || !rank(p.previousRank) || p.rank === 1 || p.previousRank === 1
        || !Number.isInteger(p.gameRound) || p.gameRound < 1)) return invalid('无效的同轮淘汰结算');
  for (const gameRound of new Set(placements.map(p => p.gameRound))) {
    const peers = placements.filter(p => p.gameRound === gameRound);
    if (JSON.stringify(peers.map(p => p.rank).sort()) !== JSON.stringify(peers.map(p => p.previousRank).sort())) return invalid('只能置换同淘汰回合的名次');
  }
  if (placements.some(p => rankings[p.previousRank - 1] !== p.playerId && rankings[p.rank - 1] !== p.playerId
      || !automaticPlacements.some(a => a.source === 'companion' && a.roundNumber === roundNumber
        && a.playerId === p.playerId && a.rank === rankings.indexOf(p.playerId) + 1))) return invalid('自动登记已被人工更改或尚未完整');
  const target = [...rankings];
  for (const p of placements) target[p.rank - 1] = p.playerId;
  if (new Set(target.filter(Boolean)).size !== target.filter(Boolean).length) return invalid('结算名次重复');
  const changed = placements.filter(p => rankings[p.rank - 1] !== p.playerId);
  const actions = [...changed.map(p => ({ type: 'rank', rank: p.rank, playerId: null })),
    ...changed.toSorted((a, b) => b.rank - a.rank).map(p => ({ type: 'rank', rank: p.rank, playerId: p.playerId }))];
  return { ok: true, actions, conflicts: [], rankings: target,
    automaticPlacements: [...automaticPlacements.filter(p => !placements.some(v => v.playerId === p.playerId)),
      ...placements.map(p => ({ playerId: p.playerId, rank: p.rank, gameRound: p.gameRound, roundNumber, source: 'companion' }))] };
}
