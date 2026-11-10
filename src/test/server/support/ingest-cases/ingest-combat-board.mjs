/** Builders and readers shared by the extraction tests (engine/rules/ingest-combat-board.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';
import { combatBoardSnapshot } from '#test/server/support/combat-board-facts.mjs';

export const query = s => ({ playerId: s.id(0), gameRound: 4 });

export const read = s => roomFacts(s).get('board.combatStart', query(s));

export const apply = (s, captures, getVerifiedCardCatalog) => applyEvidence(s,
  combatBoardSnapshot(s, captures), { getVerifiedCardCatalog });
