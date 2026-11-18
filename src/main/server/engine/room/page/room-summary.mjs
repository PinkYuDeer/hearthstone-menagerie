/** One row of the hall's room list (`GET /api/rooms`). */
import { activePlayer } from '#server/engine/rules/kernel/lifecycle.mjs';
import { standingStats } from '#server/engine/standings.mjs';

function winners(room) {
  const stats = standingStats(room), winnerIds = new Set(room.winnerIds ?? []);
  return [...room.roster.players, ...(room.roster.god ? [room.roster.god] : [])].filter(player => winnerIds.has(player.id))
    .map(player => ({ id: player.id, name: player.name, score: stats[player.id].total }));
}

export function roomSummary(room) {
  const { id, meta } = room, players = room.roster.players;
  return { id, joinCode: meta?.joinCode, title: meta?.title, phase: meta?.phase, roundNumber: meta?.gameNumber,
    occupied: players.filter(activePlayer).length,
    ...(Object.hasOwn(meta ?? {}, 'plannedGames') ? { plannedRounds: meta.plannedGames } : {}),
    ...(meta?.testRoom?.enabled ? { betaTest: { enabled: true } } : {}),
    ...(meta?.phase === 'finished' ? { winners: winners(room) } : {}) };
}
