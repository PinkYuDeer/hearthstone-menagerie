/** Builders and readers shared by the extraction tests (engine/rules/physical-coverage.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { at } from '#server/engine/rules/shared/windows.mjs';
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const board = (dead = []) => ({ seq: 8, kind: 'player_snapshot', gameRound: 5, phase: 'recruit', payload: {
  boundary: 'round_start', quality: 'observed_partial', players: Array.from({ length: 8 }, (_, index) => ({
    playerId: index + 1, leaderboardPlace: index + 1, health: dead.includes(index) ? 0 : 30,
  })),
} });

export const result = (overrides = {}) => ({ seq: 5, section: 'battles', phase: 'combat', value: {
  kind: 'combat_result', quality: 'observed', localPlayerId: 1, opponentPlayerId: 4,
  outcome: 'win', ghost: false, healthLost: 3, armorLost: 0, damageApplied: 3, lethal: false, issues: [],
  source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...overrides,
} });

export const capture = (overrides = {}, options = {}) => ({ next: false, events: [result(overrides)], frames: [board()], ...options });

export const apply = (s, captures = [capture()]) => applyEvidence(s, opponentFactSnapshot(s, { captures }));

export const read = (s, metric, window = at(4), playerId = s.id(0)) =>
  roomFacts(s).coverage('kill.coverage', window, { playerId, metric });

export let operation = 0;

export const record = (s, kind, key, value) => s.act('record_rule_fact', {
  kind, key, value, operationId: `physical-coverage-operation-${++operation}`,
});
