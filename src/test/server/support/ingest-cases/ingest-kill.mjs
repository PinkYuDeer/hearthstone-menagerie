/** Builders and readers shared by the extraction tests (engine/rules/ingest-kill.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const result = (overrides = {}) => ({ seq: 5, section: 'battles', phase: 'combat', value: {
  kind: 'combat_result', quality: 'observed', localPlayerId: 1, opponentPlayerId: 4,
  outcome: 'loss', ghost: false, healthLost: 8, armorLost: 2, damageApplied: 10, lethal: true, issues: [],
  source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...overrides } });

export const board = (health = 0, round = 5, seq = 8) => ({ seq, kind: 'player_snapshot', gameRound: round, phase: 'recruit',
  payload: { boundary: 'round_start', quality: 'observed_partial', players: Array.from({ length: 8 }, (_, index) => ({
    playerId: index + 1, leaderboardPlace: index + 1, health: index === 0 ? health : 30,
  })) } });

export const capture = (events = [result()], frames = [board()], extra = {}) => ({ next: false, actual: false, events, frames, ...extra });

export const apply = (s, captures = [capture()]) => applyEvidence(s, opponentFactSnapshot(s, { captures }));

export const key = s => ({ victimId: s.id(0), gameRound: 4 });

export const fact = s => roomFacts(s).get('kill', key(s));
