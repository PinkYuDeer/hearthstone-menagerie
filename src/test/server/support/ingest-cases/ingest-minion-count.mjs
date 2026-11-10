/** Builders and readers shared by the extraction tests (engine/rules/ingest-minion-count.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const query = s => ({ playerId: s.id(0), gameRound: 4 });

export const board = count => Array.from({ length: count }, (_, index) => ({ entityId: index + 5000,
  controller: 1, cardType: 'MINION', zone: 'PLAY', position: index + 1, definitionComplete: true }));

export const opening = (count, overrides = {}) => ({ seq: 2, section: 'combatOpenings', visibility: 'owner_private',
  value: { round: 4, localPlayerId: 1, opponentPlayerId: 4, quality: 'complete', trigger: 'combat_setup_complete',
    friendlyBoardComplete: true, friendlyBoard: board(count), ...overrides } });

export const apply = (s, events, capture = {}) => applyEvidence(s,
  opponentFactSnapshot(s, { captures: [{ next: false, actual: false, events, ...capture }] }));

export const fact = s => roomFacts(s).get('board.minionCount', query(s));
