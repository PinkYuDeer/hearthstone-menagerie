/** Builders and readers shared by the extraction tests (engine/rules/ingest-initial-armor.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const frame = (players = Array.from({ length: 8 }, (_, index) => ({ playerId: index + 1, armor: index }))) => ({
  seq: 1, kind: 'player_snapshot', gameRound: 1, phase: 'recruit',
  payload: { boundary: 'round_start', quality: 'observed_partial', players },
});

export const capture = frames => ({ next: false, actual: false, frames });

export const apply = (s, frames, options = {}) => applyEvidence(s,
  opponentFactSnapshot(s, { captures: [{ ...capture(frames), ...options }] }));

export const fact = (s, query = {}) => roomFacts(s).get('armor.initial', query);
