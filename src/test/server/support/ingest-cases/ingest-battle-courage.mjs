/** Builders and readers shared by the extraction tests (engine/rules/ingest-battle-courage.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { result as battleResult } from './ingest-battle-result.mjs';
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const opening = (overrides = {}) => ({ seq: 2, section: 'combatOpenings', phase: 'combat', visibility: 'owner_private',
  value: { round: 4, localPlayerId: 1, opponentPlayerId: 4, quality: 'complete', trigger: 'combat_setup_complete',
    players: [{ playerId: 1, health: 12, armor: 2 }, { playerId: 4, health: 30, armor: 0 }],
    friendlyBoardComplete: true, opponentBoardComplete: true, friendlyBoard: [], opponentBoard: [], ...overrides } });

export const result = (overrides = {}) => battleResult({ healthLost: 8, armorLost: 2, damageApplied: 10, attackValue: 100, damageCap: 15, ...overrides });

export const key = s => ({ playerId: s.id(0), gameRound: 4 });

export const capture = (events, extra = {}) => ({ next: false, actual: false, events, ...extra });

export const apply = (s, events, extra) => applyEvidence(s,
  opponentFactSnapshot(s, { captures: [capture(events, extra)] }));

export const fact = s => roomFacts(s).get('battle.courage', key(s));
