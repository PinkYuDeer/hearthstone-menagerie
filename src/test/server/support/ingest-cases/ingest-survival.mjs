/** Builders and readers shared by the extraction tests (engine/rules/ingest-survival.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';
import { boardUnit, combatBoardCapture } from '#test/server/support/combat-board-facts.mjs';

export const key = s => ({ playerId: s.id(0), gameRound: 4 });

export const read = s => roomFacts(s).get('survival.killable', key(s));

export const self = extra => ({ playerId: 1, health: 3, armor: 2, immune: false, iceBlock: false,
  damageCapEnabled: false, damageCap: null, tavernTier: 3,
  evidence: ['persistent_hero_life_observation', 'observed_protection_tags'], ...extra });

export const protection = (extra = {}) => ({ seq: 3, section: 'protections', phase: 'combat', value: {
  round: 4, trigger: 'combat_setup_complete', quality: 'observed_setup_boundary',
  players: [self(extra), { playerId: 4, health: 30, armor: 0, tavernTier: 6,
    evidence: ['persistent_hero_life_observation'] }],
} });

export const result = extra => ({ seq: 5, section: 'battles', phase: 'combat', value: {
  kind: 'combat_result', quality: 'observed', localPlayerId: 1, opponentPlayerId: 4,
  outcome: 'loss', healthLost: 1, armorLost: 2, damageApplied: 3, lethal: false, issues: [],
  source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...extra,
} });

export function capture({ own = {}, opening = {}, board = [boardUnit('NEUTRAL', 1, 4)], battle = {},
  protections = [protection(own)], withResult = true, ...extra } = {}) {
  const value = combatBoardCapture({ opponent: board, players: [
    { playerId: 1, health: 3, armor: 2, tavernTier: 3 }, { playerId: 4, health: 30, armor: 0, tavernTier: 6 },
  ], ...opening });
  value.events.push(...protections, ...(withResult ? [result(battle)] : []));
  return { ...value, ...extra };
}

export const apply = (s, captures, getVerifiedCardCatalog) => applyEvidence(s,
  opponentFactSnapshot(s, { captures }), { getVerifiedCardCatalog });
