/** Builders and readers shared by the extraction tests (engine/rules/ingest-dark-gift-count.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const start = (seq = 1, gameRound = 4) => ({ seq, kind: 'player_snapshot', gameRound, phase: 'recruit',
  payload: { boundary: 'round_start', quality: 'observed_partial', players: [{ playerId: 1, health: 30, armor: 2 }] } });

export const end = (seq = 8, gameRound = 4, overrides = {}) => ({ seq, kind: 'combat_result', gameRound, phase: 'combat',
  payload: { localPlayerId: 1, opponentPlayerId: 4, quality: 'observed', outcome: 'win',
    healthLost: 3, armorLost: 0, damageApplied: 3, lethal: false, issues: [],
    source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...overrides } });

export const pick = (choiceId = 11, seq = 3, overrides = {}) => ({ seq, kind: 'selection_picked', gameRound: 4, phase: 'recruit',
  visibility: 'owner_private', evidence: { ownerPlayerId: 1 },
  payload: { playerId: 1, choiceId, category: 'dark_gift_discover', quality: 'server_confirmed',
    selected: [{ entityId: 100 + Number(choiceId), cardId: 'TEST_DARK_GIFT' }],
    origin: { kind: 'active_dark_gift', sourceCardId: 'BG36_Button_DarkGift', sourceEntityId: 40 },
    opportunity: { playerId: 1, remaining: 0, used: 3 }, ...overrides } });

export const capture = (frames, extra = {}) => ({ next: false, actual: false, frames, ...extra });

export const apply = (s, frames, { throughSeq = 20, ...extra } = {}) => applyEvidence(s,
  opponentFactSnapshot(s, { throughSeq, captures: [capture(frames, extra)] }));

export const key = s => ({ playerId: s.id(0), gameRound: 4 });

export const fact = (s, gameRound = 4) => roomFacts(s).get('darkGift.count', { ...key(s), gameRound });
