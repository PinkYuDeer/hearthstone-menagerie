/** Builders and readers shared by the extraction tests (engine/rules/ingest-ghost-coverage.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { at } from '#server/engine/rules/kernel/windows.mjs';
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const result = () => ({ seq: 5, section: 'battles', phase: 'combat', value: {
  kind: 'combat_result', quality: 'observed', localPlayerId: 1, opponentPlayerId: 4,
  outcome: 'win', ghost: true, healthLost: 3, armorLost: 0, damageApplied: 3,
  lethal: false, issues: [], source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' },
} });

export const board = () => ({ seq: 8, kind: 'player_snapshot', gameRound: 5, phase: 'recruit', payload: {
  boundary: 'round_start', quality: 'observed_partial', players: Array.from({ length: 8 }, (_, index) => ({
    playerId: index + 1, leaderboardPlace: index === 3 ? 8 : index > 3 ? index : index + 1,
    health: index === 3 ? 0 : 30, armor: 0,
  })),
} });

export const capture = (events = [result()], frames = [board()], extra = {}) => ({ next: false, actual: false, events, frames, ...extra });

export const apply = (s, captures = [capture()]) => applyEvidence(s, opponentFactSnapshot(s, { captures }));

export const key = (s, metric, seat = 0) => ({ playerId: s.id(seat), metric, fromRound: 4, throughRound: 4 });

export const coverage = (s, metric, seat = 0) => roomFacts(s).coverage('kill.coverage', at(4), key(s, metric, seat));
