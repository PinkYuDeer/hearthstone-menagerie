/** Builders and readers shared by the extraction tests (engine/rules/ingest-facts.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { opponentFactSnapshot, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const query = s => ({ playerId: s.id(0), gameRound: 4 });

export const apply = (s, options) => applyEvidence(s, opponentFactSnapshot(s, options));
