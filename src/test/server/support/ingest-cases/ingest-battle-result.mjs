/** Builders and readers shared by the extraction tests (engine/rules/ingest-battle-result.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const query = s => ({ playerId: s.id(0), gameRound: 4 });

export const result = (overrides = {}) => ({ seq: 5, section: 'battles', phase: 'combat', value: {
  kind: 'combat_result', quality: 'observed', localPlayerId: 1, opponentPlayerId: 4,
  pairingScope: 'actual_participant_result', outcome: 'win', healthLost: 3, armorLost: 0,
  damageApplied: 3, lethal: false, issues: [],
  source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...overrides } });

export const apply = (s, capture = {}) => applyEvidence(s,
  opponentFactSnapshot(s, { captures: [{ next: false, ...capture }] }));

export const fact = s => roomFacts(s).get('battle.result', query(s));
