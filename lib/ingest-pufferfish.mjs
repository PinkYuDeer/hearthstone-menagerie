import { pufferfishDeathEvents, pufferfishExplosions } from './skills.mjs';

const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const time = event => (event.evidence ?? []).map(item => item?.observedAt).filter(date).sort()[0];

/** One atomic public leaderboard, never a mixture of rows from different times. */
export function ingestLeaderboardSnapshot(formal, fact, rosterIds) {
  if (fact.kind === 'kill.actor') {
    const at = time(fact.event);
    if (at) ((formal.killObservedAt ??= {})[fact.gameRound] ??= {})[fact.playerId] = at;
    return;
  }
  if (fact.kind !== 'leaderboard.snapshot' || !integer(fact.gameRound, 1, 100)) return;
  const value = fact.value, players = value?.players;
  if (!Array.isArray(players) || players.length !== 8 || rosterIds.length !== 8
      || new Set(players.map(row => row.playerId)).size !== 8
      || new Set(players.map(row => row.place)).size !== 8
      || players.some(row => !rosterIds.includes(row.playerId) || !integer(row.place, 1, 8)
        || !integer(row.health, -1_000_000, 1_000_000))) return;
  const at = time(fact.event);
  if (!at) return;
  const snapshots = formal.leaderboards ??= {};
  const key = value.boundary === 'lethal_combat' && rosterIds.includes(value.victimPlayerId)
    ? `${fact.gameRound}:${value.victimPlayerId}` : value.boundary === 'round_start' && value.phase === 'recruit' ? fact.gameRound : null;
  if (key == null) return;
  const prior = snapshots[key];
  if (prior && Date.parse(prior.at) > Date.parse(at)) return;
  snapshots[key] = { at, phase: value.phase, boundary: value.boundary,
    players: players.toSorted((a, b) => a.place - b.place).map(row => ({ ...row })) };
}

function boardForDeath(room, event) {
  const formal = room.formalCompanion, round = event.gameRound;
  const at = formal.killObservedAt?.[round]?.[event.victimId];
  const same = formal.leaderboards?.[`${round}:${event.victimId}`];
  const next = formal.leaderboards?.[round + 1];
  // Combat setup/start boards precede the lethal attack. A complete board
  // emitted by that attack, or the following recruit boundary, is current.
  const board = same?.boundary === 'lethal_combat' && date(at) && Date.parse(same.at) >= Date.parse(at) ? same
    : next?.phase === 'recruit' && next.boundary === 'round_start' ? next : null;
  if (!board || board.players.find(row => row.playerId === event.victimId)?.health > 0) return null;
  return board;
}

function proposedDeaths(room) {
  const ids = new Set(room.players.filter(player => !player.managed).map(player => player.id));
  return Object.values(room.formalCompanion?.battles ?? {}).filter(battle => {
    if (!integer(battle.gameRound, 1, 100) || !ids.has(battle.playerId)
        || !ids.has(battle.killerPlayerId) || battle.killerPlayerId === battle.playerId) return false;
    const row = room.formalCompanion.rosterStatus?.players.find(player => player.playerId === battle.playerId);
    if (row?.eliminationRound !== battle.gameRound) return false;
    return !Object.values(room.formalCompanion.battles).some(other => other.gameRound === battle.gameRound
      && other.ghost && [other.playerId, other.opponentPlayerId].includes(battle.playerId));
  }).map(battle => ({ killerId: battle.killerPlayerId, victimId: battle.playerId,
    gameRound: battle.gameRound, lethal: true })).sort((a, b) => a.gameRound - b.gameRound);
}

/** Physical placements after a blast cannot overwrite animal-rule places. */
export const pufferfishOwnsRankings = room => !!room.current?.pufferfishPreRankings;

export function pufferfishUploadRequired(room) {
  if (!room.current?.pufferfishPreRankings || !['playing', 'postgame', 'settlement'].includes(room.phase)) return true;
  const blast = pufferfishExplosions(room).at(-1);
  return !blast || blast.protectedPlayerIds.length > 1 && room.current.rankings.some(id => !id)
    || room.current.rankings.length !== 8 || new Set(room.current.rankings.filter(Boolean)).size !== 8;
}

/** Reuses the rule engine's bear immunity and ordered skunk reflection ledger. */
export function settleIngestPufferfish(engine, room) {
  if (room.workflowVersion !== 2 || !['playing', 'postgame'].includes(room.phase) || !room.formalCompanion) return;
  const apply = payload => engine.applyCompanionAction(room.id, payload);
  for (const candidate of proposedDeaths(engine.rooms[room.id] ?? room)) {
    let current = engine.rooms[room.id] ?? room;
    const prior = current.current.combatEvents.find(event => event.victimId === candidate.victimId
      && event.killerId === candidate.killerId && event.gameRound === candidate.gameRound && event.lethal !== false);
    const simulated = { ...current, current: { ...current.current,
      combatEvents: [...current.current.combatEvents, candidate] } };
    if (!pufferfishDeathEvents(simulated).some(event => event === candidate || event === prior)) continue;
    const board = boardForDeath(current, candidate);
    if (!board) continue;
    const attempt = JSON.stringify([candidate, board]);
    if (current.formalCompanion.pufferfishRejected?.includes(attempt)) continue;
    try {
      if (!prior) apply({ type: 'record_combat', ...candidate,
        alivePlayerIds: board.players.filter(player => player.health > 0).map(player => player.playerId) });
      current = engine.rooms[room.id] ?? room;
      if (!current.current.pufferfishPreRankings) apply({ type: 'record_pufferfish_order',
        rankings: board.players.map(player => player.playerId), gameRound: candidate.gameRound });
    } catch (error) {
      if (!integer(error?.status, 400, 499)) throw error;
      const formal = (engine.rooms[room.id] ?? room).formalCompanion;
      (formal.pufferfishRejected ??= []).push(attempt);
      (formal.reviews ??= []).push({ kind: 'pufferfish.order', playerId: candidate.victimId,
        value: { gameRound: candidate.gameRound }, reason: error.message });
      formal.reviewCount = formal.reviews.length;
    }
  }
  const current = engine.rooms[room.id] ?? room;
  const blast = pufferfishExplosions(current).at(-1);
  if (!current.current.pufferfishPreRankings || !blast || blast.protectedPlayerIds.length < 2) return;
  const rows = current.formalCompanion.rosterStatus.players;
  const dead = blast.protectedPlayerIds.map(id => rows.find(row => row.playerId === id))
    .filter(row => integer(row?.gameRank, 2, 8)).sort((a, b) => a.gameRank - b.gameRank);
  const living = blast.protectedPlayerIds.filter(id => !dead.some(row => row.playerId === id));
  if (living.length > 1 || new Set(dead.map(row => row.gameRank)).size !== dead.length) return;
  const order = [...living, ...dead.map(row => row.playerId)];
  // Among protected players only their relative finish matters. Blasted
  // players may still be alive in Hearthstone and never move this table.
  for (let index = order.length - 1; index >= 0; index--) {
    if (current.current.rankings[index] === order[index]) continue;
    apply({ type: 'rank', playerId: order[index], rank: index + 1 });
  }
}
