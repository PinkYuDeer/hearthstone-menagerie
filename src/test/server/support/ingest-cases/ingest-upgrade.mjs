/** Builders and readers shared by the extraction tests (engine/rules/ingest-upgrade.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const query = s => ({ playerId: s.id(0), gameRound: 4 });

export const upgrade = (seq, fromTier, toTier, overrides = {}) => ({ seq, section: 'activities', phase: 'recruit',
  value: { kind: 'tavern_upgraded', action: 'upgrade_tavern', playerId: 1, fromTier, toTier,
    evidence: 'hero_player_tech_level_change', ...overrides } });

export const tier = (seq, round, tavernTier, overrides = {}) => ({ seq, round, section: 'combatOpenings',
  visibility: 'owner_private', value: { round, localPlayerId: 1, opponentPlayerId: 4,
    quality: 'complete', trigger: 'combat_setup_complete', players: [{ playerId: 1, tavernTier }], ...overrides } });

export const apply = (s, events, capture = {}) => applyEvidence(s,
  opponentFactSnapshot(s, { captures: [{ next: false, actual: false, events, ...capture }] }));

export const fact = s => roomFacts(s).get('tavern.upgrade', query(s));
