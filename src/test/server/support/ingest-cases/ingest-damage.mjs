/** Builders and readers shared by the extraction tests (engine/rules/ingest-damage.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const result = (overrides = {}) => ({ seq: 5, section: 'battles', phase: 'combat', value: {
  kind: 'combat_result', quality: 'observed', localPlayerId: 1, opponentPlayerId: 4,
  outcome: 'loss', ghost: false, healthLost: 8, armorLost: 2, damageApplied: 10,
  attackValue: 100, damageCap: 15, lethal: false, issues: [],
  source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...overrides } });

export const board = (overrides = {}) => ({ seq: 8, kind: 'player_snapshot', gameRound: 5, phase: 'recruit',
  payload: { boundary: 'round_start', quality: 'observed_partial', players: Array.from({ length: 8 }, (_, index) => ({
    playerId: index + 1, leaderboardPlace: index + 1, health: 30 + index, armor: 8,
  })), ...overrides } });

export const capture = (events = [result()], frames = [board()], extra = {}) => ({ next: false, actual: false, events, frames, ...extra });

export const apply = (s, options = {}) => applyEvidence(s,
  opponentFactSnapshot(s, { captures: [capture(options.events, options.frames, options.extra)] }));

export const key = (s, seat = 0) => ({ playerId: s.id(seat), gameRound: 4, occurrence: 1 });

export const fact = (s, seat = 0) => roomFacts(s).get('damage', key(s, seat));
