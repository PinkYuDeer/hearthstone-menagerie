import { formalPlayerEvidenceStreams } from "./formal-shared-player-evidence.mjs";
import { eliminationRoundFor } from "#server/engine/skills.mjs";

/** The first game's God uses the complete round-eight leaderboard, including
 * eliminated players. This is deliberately different from Lion's living-last
 * target. An immutable positive boundary does not require whole-game coverage.
 */
export function formalGodRoundEightBinding(room, projections = []) {
  if (room.roundNumber !== 1 || room.phase !== 'playing' || !room.god?.id || room.god.automatic
      || !room.current?.god || room.current.god.boundPlayerId) return null;
  const roster = new Set(room.players.filter(player => !player.managed).map(player => player.id));
  if (roster.size !== 8) return null;
  const frames = [];
  for (const stream of formalPlayerEvidenceStreams(room, projections, { allowObservationGaps: true })) {
    for (const fact of stream.journal) {
      const event = fact.payload, data = event.data, players = data.players;
      if (fact.kind !== 'player_snapshot' || event.gameRound !== 8 || event.phase !== 'recruit'
          || data.boundary !== 'round_start' || data.round !== undefined && data.round !== 8
          || data.quality === 'coverage_gap' || !Array.isArray(players) || players.length !== 8
          || players.some(player => !player || !roster.has(stream.bindings[player.playerId])
            || !Number.isSafeInteger(player.placement) || player.placement < 1 || player.placement > 8
            || !Number.isFinite(player.health))
          || new Set(players.map(player => stream.bindings[player.playerId])).size !== 8
          || new Set(players.map(player => player.placement)).size !== 8) continue;
      const ordered = players.toSorted((a, b) => a.placement - b.placement);
      const firstEliminated = ordered.findIndex(player => player.health <= 0);
      if (firstEliminated >= 0 && ordered.slice(firstEliminated).some(player => player.health > 0)) continue;
      frames.push({ rankings: ordered.map(player => stream.bindings[player.playerId]),
        alivePlayerIds: ordered.filter(player => player.health > 0).map(player => stream.bindings[player.playerId]),
        factId: fact.factId, ownerPlayerId: stream.projection.ownerPlayerId });
    }
  }
  if (!frames.length) return null;
  const targets = new Set(frames.map(frame => frame.rankings.at(-1)));
  const livingSets = new Set(frames.map(frame => JSON.stringify(frame.alivePlayerIds.toSorted())));
  const registeredLast = room.current.rankings?.[7];
  // Final placements recorded after this boundary do not describe the old
  // recruit leaderboard. Only a proven earlier elimination can contradict it.
  const registeredDeath = registeredLast ? eliminationRoundFor(room, registeredLast) : undefined;
  if (targets.size !== 1 || livingSets.size !== 1
      || registeredDeath < 8 && !targets.has(registeredLast)) return { status: 'conflict',
    evidenceFactIds: frames.map(frame => frame.factId), ownerPlayerIds: frames.map(frame => frame.ownerPlayerId) };
  return { status: 'ready', payload: { gameRound: 8, playerId: frames[0].rankings.at(-1),
    rankings: frames[0].rankings, alivePlayerIds: frames[0].alivePlayerIds },
    evidenceFactIds: frames.map(frame => frame.factId), ownerPlayerIds: frames.map(frame => frame.ownerPlayerId) };
}
