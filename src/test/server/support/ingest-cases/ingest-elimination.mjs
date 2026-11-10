/** Builders and readers shared by the extraction tests (engine/rules/ingest-elimination.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const capture = frames => ({ next: false, actual: false, frames });

export const board = (round, health = 30, player = 8) => ({ seq: round, kind: 'player_snapshot', gameRound: round, phase: 'recruit',
  payload: { boundary: 'round_start', quality: 'observed_partial', players: Array.from({ length: 8 }, (_, index) => ({
    playerId: index + 1, health: index + 1 === player ? health : 30, placement: index + 1,
  })) } });

export const proof = (round = 4) => ({ heroEntityId: 100, transitionRound: round, transitionLine: 30,
  healthBefore: 10, healthAfter: -2, transitionTag: 'DAMAGE', confirmationRound: round + 1,
  confirmationLine: 50, confirmationBoundary: 'next_recruitment_boundary' });

export const outcome = (value = {}) => ({ seq: 6, kind: 'player_outcome', gameRound: 5, phase: 'recruit',
  payload: { playerId: 8, playState: 'LOST', eliminated: true, placementStatus: 'unknown',
    eliminationRound: 4, eliminationEvidence: proof(), ...value } });

export const apply = (s, frames, options = {}) => applyEvidence(s,
  opponentFactSnapshot(s, { captures: [{ ...capture(frames), ...options }] }));

export const fact = (s, player = 7) => roomFacts(s).get('eliminationRound', { playerId: s.id(player) });
