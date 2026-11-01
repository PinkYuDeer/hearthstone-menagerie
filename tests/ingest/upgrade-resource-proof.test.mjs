import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';
import { evaluateIngestPangolin } from '../../lib/ingest-pangolin-rule.mjs';
import { pangolinFixture, pangolinSnapshot } from './pangolin-fixtures.mjs';

const sourceContext = { gameUuid: 'resource-game', gameType: 'friendly', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 };
const context = { roomId: 'resource-room', roomRound: 1, gameUuid: 'resource-game', attemptId: 'resource-attempt', revision: 1,
  players: [1, 2].map(id => ({ playerId: `p${id}`, accountId: `a${id}`, gamePlayerId: id })),
  bindings: { resource: { 1: 'p1', 2: 'p2' } } };
const event = (seq, kind, payload, extra = {}) => ({ seq, kind, gameRound: 2, phase: 'recruit', visibility: 'public',
  payload, evidence: { eventId: `resource:${seq}` }, ...extra });
const card = (entityId, extra = {}) => ({ entityId, controller: 1, definitionComplete: true,
  cardId: 'PRIVATE_MINION', cardType: 'MINION', zone: 'PLAY', ...extra });
const value = () => ({ playerId: 1, round: 2, trigger: 'round_start', quality: 'observed_complete', canUpgrade: false,
  upgradeCost: 10, availableCoins: 1, boardMinionCount: 2, handMinionCount: 1, coinSpellCount: 2,
  bloodCoinSpellCount: 1, corruptedCoinSpellCount: 1, shortfall: 1, boardComplete: true, handComplete: true,
  tavernTier: 3, maximumTavernTier: null, evidence: ['coin_spells:exact_revealed_card_ids'],
  board: [card(1, { golden: true }), card(2, { tags: { CANT_BE_SOLD: '1' } })],
  hand: [card(3, { zone: 'HAND', cardType: '4' }),
    ...['TB_BaconShop_HP_008a', 'BG28_810', 'BG28_571', 'BG36_303', 'GAME_005', 'BG20_GEM']
      .map((cardId, index) => card(4 + index, { zone: 'HAND', cardType: index % 2 ? '42' : 'SPELL', cardId }))] });
const affordabilityEvent = (payload = value(), seq = 1) => event(seq, 'tavern_upgrade_affordability', payload,
  { visibility: 'owner_private', evidence: { eventId: `resource:${seq}`, ownerPlayerId: 1 } });
function source(events) {
  const reducer = createSourceReducer({ captureId: 'resource', sourceContext }); reducer.applyBatch(events); return reducer;
}
const snapshot = reducer => {
  const { captureId, throughSeq, identities, rounds } = reducer.getSummary();
  return createRuleSnapshot({ context, sources: [{ sourceId: 'resource', accountId: 'a1', summary: { captureId, throughSeq, identities, rounds } }] });
};
const proof = reducer => reducer.getRound(2).affordability[0].value.resourceProof;

test('already captured entities produce exact minimal count proof and no raw private resources in summaries or fixed snapshots', () => {
  const reducer = source([affordabilityEvent()]), computed = proof(reducer);
  assert.deepEqual(computed.counts, { boardMinionCount: 2, handMinionCount: 1, coinSpellCount: 2,
    bloodCoinSpellCount: 1, corruptedCoinSpellCount: 1 });
  assert.deepEqual([computed.version, computed.validated, computed.complete, computed.playerId, computed.missing], [1, true, true, 1, []]);
  assert.match(computed.inputDigest, /^[a-f0-9]{64}$/); assert.deepEqual(computed.inputProof, { eventId: 'resource:1' });
  const fixed = snapshot(reducer), retained = fixed.sources[0].rounds[0].sections.affordability[0].value;
  assert.deepEqual(retained.resourceProof, { ...computed, playerId: 'p1' });
  assert.equal(retained.shortfall, 1); assert.deepEqual(retained.evidence, ['coin_spells:exact_revealed_card_ids']);
  for (const output of [reducer.getSummary(), fixed]) assert.doesNotMatch(JSON.stringify(output), /PRIVATE_MINION|BG28_810|BG28_571|BG36_303|"hand"|"board"/);
  assert.equal(Object.isFrozen(computed.counts), true);
});

test('proof classifies actual card types and exact coin IDs while keeping golden and locked minions worth one', () => {
  const input = value();
  input.hand.push(card(20, { zone: '3', cardType: '5', cardId: 'BG36_303_FAKE' }),
    card(21, { zone: 'HAND', cardType: 'MINION', cardId: 'BG28_810' }));
  const computed = proof(source([affordabilityEvent(input)]));
  assert.equal(computed.complete, true);
  assert.deepEqual(computed.counts, { boardMinionCount: 2, handMinionCount: 2, coinSpellCount: 2,
    bloodCoinSpellCount: 1, corruptedCoinSpellCount: 1 });
});

test('incomplete, duplicated, foreign, unknown or wrong-zone resources cannot inherit an uploaded complete proof', () => {
  const cases = [
    ['cross-zone duplicate', input => { input.hand[0].entityId = input.board[0].entityId; }],
    ['board duplicate', input => { input.board[1].entityId = input.board[0].entityId; }],
    ['foreign controller', input => { input.hand[0].controller = 2; }],
    ['foreign owner', input => { input.hand[0].ownerPlayerId = 2; }],
    ['unknown definition', input => { input.board[0].definitionComplete = false; }],
    ['missing card', input => { delete input.hand[0].cardId; }],
    ['unknown card type', input => { input.hand[0].cardType = 'UNKNOWN'; }],
    ['spell in minion board', input => { input.board[0].cardType = 'SPELL'; }],
    ['wrong zone', input => { input.hand[0].zone = 'PLAY'; }],
    ['unknown entity', input => { input.hand[0].entityId = 0; }],
    ['out-of-range entity', input => { input.hand[0].entityId = 1_000_001; }],
    ['null entity', input => { input.hand[0] = null; }],
    ['missing board', input => { delete input.board; }],
    ['missing hand', input => { delete input.hand; }],
    ['unknown board completeness', input => { input.boardComplete = false; }],
    ['unknown hand completeness', input => { input.handComplete = null; }],
    ['board limit', input => { input.board = Array.from({ length: 8 }, (_, index) => card(100 + index)); }],
    ['hand limit', input => { input.hand = Array.from({ length: 21 }, (_, index) => card(100 + index, { zone: 'HAND' })); }],
  ];
  for (const [name, mutate] of cases) {
    const input = value(); mutate(input);
    input.resourceProof = { version: 1, validated: true, complete: true, playerId: 1, counts: { handMinionCount: 999 }, missing: [] };
    const reducer = source([affordabilityEvent(input)]), computed = proof(reducer);
    assert.equal(computed.validated, true, name); assert.equal(computed.complete, false, name);
    assert.equal(computed.counts, null, name); assert.ok(computed.missing.length, name);
    assert.equal(snapshot(reducer).sources[0].rounds[0].sections.affordability[0].value.resourceProof.complete, false, name);
    assert.doesNotMatch(JSON.stringify(reducer.getSummary()), /PRIVATE_MINION|999/);
  }
});

test('proof digest is deterministic through batching, replay and unrelated card metadata changes', () => {
  const first = value(), later = value();
  later.board.reverse(); later.hand.reverse(); later.hand[0].name = 'PRIVATE_NAME'; later.board[0].attack = 999;
  const original = source([affordabilityEvent(first)]), changed = source([affordabilityEvent(later)]);
  assert.equal(proof(original).inputDigest, proof(changed).inputDigest);
  const resumed = createSourceReducer({ captureId: 'resource', sourceContext, snapshot: original.snapshot() });
  resumed.applyBatch([event(2, 'player_activity', { playerId: 1, action: 'upgrade_tavern', fromValue: 3, toValue: 4, evidence: 'persistent_tier_tag' })]);
  const once = source([affordabilityEvent(first), event(2, 'player_activity', {
    playerId: 1, action: 'upgrade_tavern', fromValue: 3, toValue: 4, evidence: 'persistent_tier_tag' })]);
  assert.deepEqual(resumed.getRound(2), once.getRound(2));
  const activity = snapshot(resumed).sources[0].rounds[0].sections.activities[0].value;
  assert.deepEqual(activity, { kind: 'player_activity', action: 'upgrade_tavern', evidence: 'persistent_tier_tag', fromValue: 3, toValue: 4, playerId: 'p1' });
});

test('signed shortfalls and explicit maximum-tier evidence survive without inventing hand completeness', () => {
  for (const shortfall of [-9, 0, 1]) {
    const input = value(); input.shortfall = shortfall;
    const row = snapshot(source([affordabilityEvent(input)])).sources[0].rounds[0].sections.affordability[0];
    assert.equal(row.value.shortfall, shortfall); assert.equal(row.missing.includes('shortfall:invalid'), false);
  }
  const input = { playerId: 1, round: 2, trigger: 'round_start', quality: 'observed_maximum_tier',
    canUpgrade: false, tavernTier: 7, maximumTavernTier: 7, upgradeCost: null, availableCoins: null, shortfall: null,
    boardComplete: false, handComplete: false, evidence: ['maximum_tavern_tier_observed'] };
  const row = snapshot(source([affordabilityEvent(input)])).sources[0].rounds[0].sections.affordability[0];
  assert.deepEqual(row.value.evidence, ['maximum_tavern_tier_observed']);
  assert.equal(row.value.shortfall, null); assert.equal(row.value.resourceProof.complete, false);
  assert.equal(row.value.handComplete, false); assert.ok(row.missing.includes('handComplete:unproven'));
});

test('tier-only player observations inherit real top-level boundaries and preserve per-player explicit boundaries', () => {
  const reducer = source([event(1, 'player_snapshot', { boundary: 'round_start', quality: 'observed_complete',
    players: [{ playerId: 1, tavernTier: 3 }, { playerId: 2, tavernTier: 4, boundary: 'explicit_other_boundary' }] }),
  event(2, 'board_snapshot', { trigger: 'combat_setup_complete', quality: 'complete',
    players: [{ playerId: 1, tavernTier: 3 }], localPlayerId: 1, opponentPlayerId: 2,
    friendlyBoard: [], opponentBoard: [], friendlyBoardComplete: true, opponentBoardComplete: true },
  { phase: 'combat', visibility: 'owner_private', evidence: { eventId: 'resource:2', ownerPlayerId: 1 } })]);
  const rows = snapshot(reducer).sources[0].rounds[0].players;
  assert.deepEqual(rows.map(row => [row.seq, row.playerId, row.value.boundary, row.value.tavernTier]).sort(),
    [[1, 'p1', 'round_start', 3], [1, 'p2', 'explicit_other_boundary', 4], [2, 'p1', 'combat_setup_complete', 3]]);
  assert.equal(rows.find(row => row.seq === 1 && row.playerId === 'p1').value.kind, 'player_snapshot');
});

test('role, perspective and session context transitions remain visible or explicitly rejected at their source sequence', () => {
  const inputs = [event(1, 'player_snapshot', { boundary: 'round_start', players: [{ playerId: 1, tavernTier: 3 }] }),
    event(2, 'session_context', { localRole: 'spectator', perspectiveOwner: 2 }),
    event(3, 'session_context', { localRole: 'player', perspectiveOwner: 1 }),
    event(4, 'perspective_changed', { after: 2 }), event(5, 'perspective_changed', { after: 1 }),
    event(6, 'role_changed', { after: 'spectator' }), event(7, 'role_changed', { after: 'player' }),
    event(8, 'session_context', { localRole: 'player', perspectiveOwner: 1, ignoredSecret: 'PRIVATE_CONTEXT' }),
    event(9, 'player_snapshot', { boundary: 'combat_setup_complete', players: [{ playerId: 1, tavernTier: 3 }] }, { phase: 'combat' })];
  const reducer = source(inputs), full = reducer.getRound(2);
  assert.deepEqual(full.continuity.map(row => row.seq), [2, 3, 4, 5, 6, 7]);
  const fixed = snapshot(reducer), retained = fixed.sources[0].rounds[0].sections.continuity;
  assert.deepEqual(retained.map(row => row.seq).sort(), [3, 5, 7]);
  for (const seq of [2, 4, 6]) assert.ok(fixed.missing.some(row => row.section === 'continuity' && row.seq === seq));
  const returned = retained.find(row => row.seq === 3);
  assert.equal(returned.value.kind, 'session_context');
  assert.equal(returned.value.beforeContext.localRole, 'spectator');
  assert.equal(returned.value.beforeContext.perspectiveOwner, 'p2');
  assert.equal(returned.value.afterContext.perspectiveOwner, 'p1');
  assert.doesNotMatch(JSON.stringify(fixed), /PRIVATE_CONTEXT/);
  const split = createSourceReducer({ captureId: 'resource', sourceContext });
  split.applyBatch(inputs.slice(0, 4));
  const resumed = createSourceReducer({ captureId: 'resource', sourceContext, snapshot: split.snapshot() }); resumed.applyBatch(inputs.slice(4));
  assert.deepEqual(resumed.getRound(2), full);
});

test('unrelated upgrade metadata changes snapshot identity while preserving C15 scoped verdict identity', () => {
  const g = pangolinFixture(), first = pangolinSnapshot(g, [{ count: 1 }]);
  const later = pangolinSnapshot(g, [{ count: 1 }], sources => {
    const current = sources[0], round = current.summary.rounds[1], template = round.combatOpenings[0];
    current.summary.throughSeq = 2; round.lastSeq = 2;
    round.activities = [{ ...template, seq: 2, phase: 'recruit', evidence: { eventId: 's3:2' },
      value: { playerId: 3, kind: 'tavern_upgraded', action: 'upgrade_tavern', fromTier: 3, toTier: 4, evidence: 'persistent_tier_tag' } }];
  });
  const evaluate = current => evaluateIngestPangolin({ room: g.room(), snapshot: current, requestId: g.requestId, playerId: g.ids[2], gameRound: 1 });
  assert.notEqual(first.digest, later.digest);
  assert.equal(evaluate(first).verdict.evidence.digest, evaluate(later).verdict.evidence.digest);
});
