import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createEvidenceRuleReader } from '../../services/ingest/evidence-rules.mjs';

const event = (seq, kind, payload, extra = {}) => ({ seq, kind, gameRound: 2, phase: 'recruit', payload,
  visibility: 'public', evidence: { eventId: `fidelity:${seq}` }, ...extra });
const privateEvent = (seq, kind, payload) => event(seq, kind, payload,
  { visibility: 'owner_private', evidence: { eventId: `fidelity:${seq}`, ownerPlayerId: 1 } });

const affordability = { playerId: 1, round: 2, trigger: 'recruit_start', quality: 'complete', canUpgrade: false,
  upgradeCost: 10, availableCoins: 1, boardMinionCount: 1, handMinionCount: 2,
  coinSpellCount: 1, bloodCoinSpellCount: 1, corruptedCoinSpellCount: 1, shortfall: 1,
  boardComplete: true, handComplete: true, tavernTier: 2, maximumTavernTier: 7,
  evidence: ['frozen_after_trinket_choice'] };

test('SourceReducer keeps actual life and armor loss distinct from attack and applied damage', () => {
  const source = createSourceReducer({ captureId: 'fidelity' });
  source.applyBatch([event(1, 'combat_result', { localPlayerId: 1, opponentPlayerId: 2,
    outcome: 'loss', attackerEntityId: 10, defenderEntityId: 11, attackValue: 30,
    damageApplied: 15, healthLost: 6, armorLost: 9, damageCap: 15,
    issues: [], lethal: false, quality: 'complete' }, { phase: 'combat' })]);
  const reader = createEvidenceRuleReader(source.getSummary(), { includePrivate: true });
  const battle = reader.section('battles')[0].value.value;
  assert.equal(battle.attackValue, 30);
  assert.equal(battle.damageApplied, 15);
  assert.equal(battle.healthLost + battle.armorLost, 15);
  assert.equal(battle.healthLost, 6);
  assert.equal(battle.armorLost, 9);
  assert.equal(battle.attackerEntityId, 10);
  assert.equal(battle.defenderEntityId, 11);
  assert.deepEqual(battle.issues, []);

  source.applyBatch([event(2, 'combat_result', { localPlayerId: 1, opponentPlayerId: 2,
    outcome: 'draw', healthLost: null, armorLost: 0, issues: ['health_loss_unavailable'] }, { phase: 'combat' })]);
  const latest = source.getRound(2).battles[1].value;
  assert.equal(latest.healthLost, null);
  assert.equal(latest.armorLost, 0);
  assert.equal(Object.hasOwn(latest, 'attackValue'), false);
  assert.deepEqual(latest.issues, ['health_loss_unavailable']);
});

test('real affordability counters and upgrade tier transitions survive batching and restart without copying hand or shop', () => {
  const inputs = [privateEvent(1, 'tavern_upgrade_affordability', { ...affordability,
    hand: [{ cardId: 'PRIVATE_HAND' }], shop: [{ cardId: 'PRIVATE_SHOP' }], unknownTrace: 'PRIVATE_TRACE' }),
  event(2, 'tavern_upgraded', { playerId: 1, action: 'upgrade', fromTier: 2, toTier: 3 }),
  privateEvent(3, 'tavern_upgrade_affordability', { ...affordability, canUpgrade: null, upgradeCost: null,
    availableCoins: 0, boardComplete: false, handComplete: false, maximumTavernTier: null })];
  const source = createSourceReducer({ captureId: 'fidelity' });
  source.applyBatch(inputs.slice(0, 1));
  const restored = createSourceReducer({ captureId: 'fidelity', snapshot: source.snapshot() });
  restored.applyBatch(inputs.slice(1));
  const full = createSourceReducer({ captureId: 'fidelity' });
  full.applyBatch(inputs);
  assert.deepEqual(restored.getRound(2), full.getRound(2));
  const reader = createEvidenceRuleReader(restored.getSummary(), { includePrivate: true });
  const { resourceProof, ...first } = reader.section('affordability')[0].value.value;
  assert.deepEqual(first, affordability);
  assert.equal(resourceProof.validated, true);
  assert.equal(resourceProof.complete, false);
  assert.equal(resourceProof.counts, null);
  assert.ok(resourceProof.missing.includes('board:invalid'));
  const incomplete = reader.section('affordability')[1].value.value;
  assert.equal(incomplete.canUpgrade, null);
  assert.equal(incomplete.upgradeCost, null);
  assert.equal(incomplete.availableCoins, 0);
  assert.equal(incomplete.boardComplete, false);
  assert.equal(incomplete.handComplete, false);
  assert.equal(incomplete.maximumTavernTier, null);
  assert.deepEqual(reader.section('activities')[0].value.value,
    { kind: 'tavern_upgraded', playerId: 1, action: 'upgrade', fromTier: 2, toTier: 3 });
  assert.doesNotMatch(JSON.stringify(restored.getRound(2)), /PRIVATE_HAND|PRIVATE_SHOP|PRIVATE_TRACE/);
});

test('selection choice objects retain server-rule fields and are queryable by the real keyed summary shape', () => {
  const source = createSourceReducer({ captureId: 'fidelity' });
  const selection = { choiceId: 42, category: 'dark_gift', choiceType: 'GENERAL', playerId: 1,
    source: { entityId: 11, cardId: 'BG_SOURCE', ignoredSecret: 'PRIVATE_SOURCE_TRACE' },
    candidates: [{ entityId: 12, cardId: 'BG_OPTION_A', ignoredSecret: 'PRIVATE_CANDIDATE_TRACE' }],
    selected: [{ entityId: 12, cardId: 'BG_OPTION_A' }], countMin: 1, countMax: 1, quality: 'complete',
    evidence: 'choice-confirmed', origin: { kind: 'hero_power', sourceEntityId: 11, sourceCardId: 'BG_SOURCE',
      round: 2, order: 7, evidence: 'source-proof', secret: 'PRIVATE_ORIGIN_TRACE' },
    opportunity: { playerId: 1, buttonEntityId: 11, remaining: 2, used: 1, evidence: 'button-proof',
      secret: 'PRIVATE_OPPORTUNITY_TRACE' } };
  source.applyBatch([privateEvent(1, 'selection_snapshot', selection), privateEvent(2, 'selection_picked', selection)]);
  const reader = createEvidenceRuleReader(source.getSummary(), { includePrivate: true });
  const rows = reader.section('selections', { gameRound: 2 });
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.gameRound, 2);
    assert.equal(row.value.value.choiceId, 42);
    assert.equal(row.value.value.choiceType, 'GENERAL');
    assert.equal(row.value.value.source.cardId, 'BG_SOURCE');
    assert.deepEqual(row.value.value.candidates, [{ entityId: 12, cardId: 'BG_OPTION_A' }]);
    assert.deepEqual(row.value.value.selected, [{ entityId: 12, cardId: 'BG_OPTION_A' }]);
    assert.equal(row.value.value.countMin, 1);
    assert.equal(row.value.value.countMax, 1);
    assert.equal(row.value.value.origin.sourceEntityId, 11);
    assert.equal(row.value.value.opportunity.used, 1);
  }
  assert.equal(reader.evidence('goshawk').evidence.filter(row => row.kind === 'selections').length, 2);
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE_/);
});

test('public readers cannot bypass section privacy through rounds, context or players.latest', () => {
  const source = createSourceReducer({ captureId: 'fidelity', sourceContext: {
    gameUuid: 'game', localPlayerId: 1, perspectiveOwner: 1, localPlayer: { accountHi: 'PRIVATE_ACCOUNT' } } });
  source.applyBatch([
    event(1, 'player_snapshot', { players: [{ playerId: 1, health: 30, armor: 0,
      handCount: 5, accountHi: 'PRIVATE_ACCOUNT' }] }),
    privateEvent(2, 'player_snapshot', { players: [{ playerId: 1, health: 23, handCount: 6 }] }),
    // A forged public bit cannot publish intrinsically private section types.
    event(3, 'tavern_upgrade_affordability', { ...affordability, availableCoins: 918273 }),
    event(4, 'selection_picked', { choiceId: 42, selected: 'PRIVATE_TARGET' }),
    event(5, 'board_snapshot', { localPlayerId: 1, friendlyBoardComplete: true,
      friendlyBoard: [{ cardId: 'PRIVATE_BOARD' }] }),
    event(6, 'recruitment_snapshot', { viewPlayerId: 1, board: [{ cardId: 'PRIVATE_RECRUIT' }], tavernTier: 2 }),
  ]);
  const summary = source.getSummary();
  const internal = createEvidenceRuleReader(summary, { includePrivate: true });
  assert.equal(internal.section('players').length, 1);
  assert.equal(internal.section('players')[0].value.latest.health, 23);
  assert.equal(internal.section('players')[0].value.latest.handCount, 6);
  assert.equal(internal.section('recruitment')[0].value.value.tavernTier, 2);
  const reader = createEvidenceRuleReader(summary);
  assert.equal(reader.section('players')[0].value.latest.health, 30);
  assert.equal(reader.section('players')[0].value.latest.armor, 0);
  assert.equal(reader.claims('player.health_observed').length, 0, 'a later private observation is not republished as public');
  for (const name of ['selections', 'affordability', 'combatOpenings', 'protections', 'recruitment'])
    assert.deepEqual(reader.section(name), []);
  assert.doesNotMatch(JSON.stringify(reader), /PRIVATE_|918273|handCount|accountHi|sourceContext/);
  const players = reader.section('players');
  players[0].value.latest.health = 999;
  assert.equal(reader.section('players')[0].value.latest.health, 30);
  assert.throws(() => { reader.rounds[0].players[1].latest.health = 999; }, TypeError);
});
