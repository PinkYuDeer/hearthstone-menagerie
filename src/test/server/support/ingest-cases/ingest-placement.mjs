/** Builders and readers shared by the extraction tests (engine/rules/ingest-placement.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const capture = frames => ({ next: false, actual: false, frames });

export const outcome = (playerId = 8, rank = 8, seq = 2, extra = {}) => ({ seq, kind: 'player_outcome', gameRound: 5, phase: 'recruit',
  payload: { playerId, placement: rank, finalPlacement: rank, placementStatus: 'final', eliminated: true,
    evidence: ['stable_outcome_boundary:elimination_rank', 'persistent_hero_lethal_transition',
      `entity:${playerId + 100}:persistent_nonpositive_health`], ...extra } });

export const apply = (s, frames, options = {}) => applyEvidence(s,
  opponentFactSnapshot(s, { throughSeq: 100, captures: [{ ...capture(frames), ...options }] }));

export const fact = (s, index = 7) => roomFacts(s).get('placement.final', { playerId: s.id(index) });

export const transition = (id, players, seq = 10) => players.map((player, index) => outcome(player.playerId, player.rank, seq + index,
  { eliminationRound: player.eliminationRound, settlement: { id, observationRound: 5, players },
    evidence: ['stable_outcome_boundary:recruit_settlement', 'complete_eight_player_settled_eliminations'] }));

export const swap = [{ playerId: 7, previousRank: 7, rank: 8, eliminationRound: 4 },
  { playerId: 8, previousRank: 8, rank: 7, eliminationRound: 4 }];

export const terminal = (seq = 30, ranks = Array.from({ length: 8 }, (_, index) => index + 1)) => [
  ...ranks.map((rank, index) => ({ ...outcome(index + 1, rank, seq + index, { eliminated: rank > 1,
    playState: rank === 1 ? 'WON' : 'LOST', evidence: ['stable_outcome_boundary:game_end', 'complete_eight_player_terminal_leaderboard'] }), phase: 'combat' })),
  { seq: seq + 8, kind: 'player_snapshot', gameRound: 5, phase: 'combat', payload: { boundary: 'game_end', quality: 'observed',
    players: ranks.map((rank, index) => ({ playerId: index + 1, placement: rank, health: rank === 1 ? 20 : -1 })) } },
  { seq: seq + 9, kind: 'game_ended', gameRound: 5, phase: 'combat', payload: { gameUuid: 'facts-public-game' } },
];
