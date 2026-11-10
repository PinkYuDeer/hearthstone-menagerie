/** Builders and readers shared by the extraction tests (engine/rules/ingest-recruit-board.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const board = () => Array.from({ length: 8 }, (_, index) => ({ seq: 1, phase: 'recruit', section: 'players', value: {
  playerId: index + 1, kind: 'player_snapshot', boundary: 'round_start', quality: 'observed_partial',
  framePlayerCount: 8, framePlayerIdsUnique: true,
  frameBoundary: 'round_start', frameQuality: 'observed_partial',
  leaderboardPlace: index + 1, health: index === 7 ? 0 : 30 } }));

export const capture = events => ({ next: false, actual: false, events });

export const apply = (s, events, options = {}) => applyEvidence(s,
  opponentFactSnapshot(s, { captures: [{ ...capture(events), ...options }] }));

export const fact = s => roomFacts(s).get('board.recruitStart', { gameRound: 4 });
