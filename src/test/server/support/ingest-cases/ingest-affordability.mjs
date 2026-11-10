/** Builders and readers shared by the extraction tests (engine/rules/ingest-affordability.test.mjs) and the room-layer
 * tests (engine/room/ingest-manual-priority.test.mjs) of this topic; moved unchanged in stage 08b task 4. */
import { opponentFactSnapshot, roomFacts, applyEvidence } from '#test/server/support/opponent-facts.mjs';

export const entity = (entityId, cardType, cardId, zone) => ({ entityId, controller: 1, cardType, cardId, zone, definitionComplete: true });

export const payload = (overrides = {}) => ({ round: 4, playerId: 1, trigger: 'round_start', quality: 'observed_complete',
  canUpgrade: false, upgradeCost: 7, availableCoins: 1, boardMinionCount: 1, handMinionCount: 1,
  coinSpellCount: 1, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 1, shortfall: 1,
  boardComplete: true, handComplete: true, tavernTier: 3, maximumTavernTier: 6,
  board: [entity(11, 'MINION', 'test_minion', 'PLAY')], hand: [entity(12, 'MINION', 'test_minion', 'HAND'),
    entity(13, 'SPELL', 'BG28_810', 'HAND'), entity(14, 'SPELL', 'BG36_303', 'HAND')],
  evidence: ['complete_resource_boundary'], ...overrides });

export const frame = (value = payload(), seq = 3) => ({ seq, gameRound: 4, kind: 'tavern_upgrade_affordability', phase: 'recruit',
  visibility: 'owner_private', evidence: { ownerPlayerId: 1 }, payload: value });

export const capture = (frames = [frame()], events = [], extra = {}) => ({ next: false, actual: false, frames, events, ...extra });

export const apply = (s, captures = [capture()]) => applyEvidence(s, opponentFactSnapshot(s, { captures }));

export const key = s => ({ playerId: s.id(0), gameRound: 4 });

export const fact = s => roomFacts(s).get('tavern.affordability', key(s));

export const choice = (seq, picked = false, overrides = {}) => ({ seq, section: 'selections', phase: 'recruit', visibility: 'owner_private',
  value: { playerId: 1, kind: picked ? 'selection_picked' : 'selection_snapshot', category: 'trinket', choiceId: 'trinket-choice',
    quality: picked ? 'server_confirmed' : 'observed', selected: picked ? [21] : [], ...overrides } });
