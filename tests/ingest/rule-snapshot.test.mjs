import test from 'node:test';
import assert from 'node:assert/strict';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';
import { contentHash } from '../../services/ingest/store.mjs';

const clone = value => structuredClone(value);
const context = () => ({ roomId: 'room', roomRound: 2, gameUuid: 'game', attemptId: 'attempt', revision: 11,
  players: [{ id: 'p1', accountId: 'a1', fullBattleTag: 'One#1234' },
    { id: 'p2', accountId: 'a2', fullBattleTag: 'Two#1234' }],
  bindings: { s1: { 1: 'p1', 2: 'p2' }, s2: { 1: 'p2', 2: 'p1' } } });
const sourceContext = () => ({ gameUuid: 'game', gameType: 'friendly', localRole: 'player',
  localPlayerId: 1, perspectiveOwner: 1, intervalId: 'own' });
const record = (seq, value, extra = {}) => ({ seq, observedRound: 1, phase: 'combat',
  visibility: 'owner_private', ownerPlayerId: 1, evidence: { eventId: `s1:${seq}`,
    sourceEventId: `log-${seq}`, sourceSequence: seq, raw: 'OMIT_PROOF' },
  sourceContext: sourceContext(), value, ...extra });
const board = (seq = 3) => record(seq, { localPlayerId: 1, opponentPlayerId: 2,
  quality: 'complete', trigger: 'combat_setup_complete', friendlyBoardComplete: true,
  opponentBoardComplete: true, friendlyBoard: [{ entityId: 21, controller: 1, cardId: 'BG_A', attack: 2,
    health: 3, races: ['BEAST'], keywordFlags: '1', tags: { TAUNT: '1', SECRET: 'OMIT_TAG' },
    metadata: { name: 'OMIT_METADATA', races: ['BEAST'], catalogBuild: '123456' },
    effects: [{ kind: 'dark_gift', cardId: 'BG_GIFT', raw: 'OMIT_EFFECT' }] }],
  opponentBoard: [], hand: ['OMIT_HAND'], shop: ['OMIT_SHOP'], privateTarget: 'OMIT_TARGET' });
const affordability = () => record(4, { playerId: 1, trigger: 'recruit_start', quality: 'complete',
  canUpgrade: false, upgradeCost: 10, availableCoins: 1, boardMinionCount: 1, handMinionCount: 2,
  coinSpellCount: 1, bloodCoinSpellCount: 1, corruptedCoinSpellCount: 1, shortfall: 1,
  boardComplete: true, handComplete: true, tavernTier: 2, maximumTavernTier: 7,
  hand: [{ cardId: 'OMIT_HAND' }], shop: [{ cardId: 'OMIT_SHOP' }] }, { phase: 'recruit' });
const round = () => ({ round: 1, firstSeq: 1, lastSeq: 6, closed: true,
  confirmedBy: { eventId: 's1:6', sourceSequence: 6, secret: 'OMIT_CLOSURE' },
  combatOpenings: [board()], protections: [], affordability: [affordability()], activities: [],
  selections: {}, recruitment: [], buildObservations: [], boundaries: [], continuity: [], players: {} });
const source = (value = round()) => ({ sourceId: 's1', accountId: 'a1', summary: { captureId: 's1', throughSeq: 6,
  context: sourceContext(), identities: {}, rounds: { 1: value }, raw: 'OMIT_SUMMARY_RAW' } });
const snapshot = sources => createRuleSnapshot({ context: context(), sources: sources ?? [source()] });
const section = (value, name) => value.sources[0].rounds[0].sections[name];

test('snapshot binds the room, attempt, context revision, complete source watermarks and original proofs', () => {
  const value = snapshot();
  assert.deepEqual([value.version, value.roomId, value.roomRound, value.gameUuid, value.attemptId,
    value.contextRevision], [1, 'room', 2, 'game', 'attempt', 11]);
  assert.deepEqual(value.sourceWatermarks, { s1: 6 });
  const observed = section(value, 'combatOpenings')[0];
  assert.equal(observed.playerId, 'p1');
  assert.equal(observed.value.localPlayerId, 'p1');
  assert.equal(observed.value.opponentPlayerId, 'p2');
  assert.equal(observed.value.friendlyBoard[0].controller, 'p1');
  assert.equal(observed.value.friendlyBoard[0].metadata.catalogBuild, '123456');
  assert.deepEqual(observed.proof, { eventId: 's1:3', sourceEventId: 'log-3', sourceSequence: 3 });
  assert.equal(value.sources[0].rounds[0].confirmedBy.eventId, 's1:6');
  assert.equal(value.sources[0].rounds[0].lastSeq, 6);
  const { digest, ...bound } = value;
  assert.equal(digest, contentHash(bound));
});

test('every retained payload has a whitelist; raw hand, shop, declarations and unknown nested fields are absent', () => {
  const current = source();
  current.summary.rounds[1].selections = { choice: [record(5, { kind: 'selection_picked', playerId: 1,
    choiceId: 42, category: 'dark_gift', quality: 'complete', source: { entityId: 9, raw: 'OMIT_SOURCE' },
    candidates: [{ cardId: 'BG_B', hand: 'OMIT_CANDIDATE' }], selected: [{ cardId: 'BG_B' }],
    origin: { kind: 'hero_power', sourceEntityId: 9, evidence: 'OMIT_TRACE' },
    opportunity: { playerId: 1, remaining: 2, used: 1, raw: 'OMIT_OPPORTUNITY' },
    declarationId: 'OMIT_DECLARATION', animalKey: 'OMIT_ANIMAL' })] };
  const value = snapshot([current]);
  assert.doesNotMatch(JSON.stringify(value), /OMIT_|declarationId|animalKey|"hand"|"shop"|"raw"/);
  assert.equal(section(value, 'affordability')[0].value.handMinionCount, 2);
  assert.deepEqual(section(value, 'selections')[0].value.selected, [{ cardId: 'BG_B' }]);
  assert.equal(section(value, 'selections')[0].value.opportunity.playerId, 'p1');
});

test('only event-time primary sources authorize private evidence, even after the current view changes', () => {
  const current = source();
  current.summary.context = { ...sourceContext(), localRole: 'spectator', perspectiveOwner: 2 };
  assert.equal(section(snapshot([current]), 'combatOpenings').length, 1);
  for (const role of ['spectator', 'player_eliminated_watching', 'unknown']) {
    const changed = source(); changed.summary.rounds[1].combatOpenings[0].sourceContext.localRole = role;
    assert.equal(section(snapshot([changed]), 'combatOpenings').length, 0);
  }
});

test('nullable and malformed optional selection objects stay unknown without aborting the snapshot', () => {
  for (const input of [null, false, 7, 'malformed', []]) {
    const current = source();
    current.summary.rounds[1].selections = { choice: [record(5, { kind: 'selection_picked', playerId: 1,
      choiceId: 42, category: 'dark_gift', quality: 'server_confirmed', selected: [],
      source: input, origin: input, opportunity: input })] };
    const value = snapshot([current]), row = section(value, 'selections')[0];
    for (const key of ['source', 'origin', 'opportunity']) {
      assert.equal(Object.hasOwn(row.value, key), false);
      assert.ok(row.missing.includes(`${key}:${input === null ? 'missing' : 'invalid'}`));
    }
    assert.equal(value.sources[0].throughSeq, 6);
  }
});

test('nullable or malformed entity metadata tags and effects never invent complete empty objects or effects', () => {
  for (const input of [null, false, 7, 'malformed', [], [null], [7]]) {
    const current = source(), observed = current.summary.rounds[1].combatOpenings[0];
    Object.assign(observed.value.friendlyBoard[0], { metadata: input, tags: input, effects: input });
    const value = snapshot([current]), row = section(value, 'combatOpenings')[0], result = row.value.friendlyBoard[0];
    assert.equal(Object.hasOwn(result, 'metadata'), false);
    assert.equal(Object.hasOwn(result, 'tags'), false);
    assert.equal(Object.hasOwn(result, 'effects'), Array.isArray(input) && input.length === 0);
    assert.ok(row.missing.includes(`friendlyBoard.0.metadata:${input === null ? 'missing' : 'invalid'}`));
    if (Array.isArray(input) && input.length) assert.ok(row.missing.some(reason => reason.startsWith('friendlyBoard.0.effects.0:')));
    assert.equal(result.entityId, 21);
  }
});

test('private owner, subject, local player, account and perspective must all agree', () => {
  const changes = [
    input => { input.accountId = 'a2'; },
    input => { input.summary.rounds[1].combatOpenings[0].ownerPlayerId = 2; },
    input => { input.summary.rounds[1].combatOpenings[0].value.localPlayerId = 2; },
    input => { input.summary.rounds[1].combatOpenings[0].value.playerId = 2; },
    input => { input.summary.rounds[1].combatOpenings[0].sourceContext.localPlayerId = 2; },
    input => { input.summary.rounds[1].combatOpenings[0].sourceContext.perspectiveOwner = 2; },
    input => { input.summary.rounds[1].combatOpenings[0].sourceContext.accountId = 'a2'; },
    input => { input.summary.rounds[1].combatOpenings[0].sourceContext.gameUuid = 'another-game'; },
  ];
  for (const change of changes) {
    const input = source(); change(input);
    const value = snapshot([input]);
    assert.equal(section(value, 'combatOpenings').length, 0);
    assert.ok(value.missing.some(item => item.section === 'combatOpenings'));
  }
});

test('forging a public bit never supplies a missing private owner or grants another player access', () => {
  for (const owner of [null, 2]) {
    const current = source(), observed = current.summary.rounds[1].combatOpenings[0];
    observed.visibility = 'public'; observed.ownerPlayerId = owner;
    assert.equal(section(snapshot([current]), 'combatOpenings').length, 0);
  }
  const current = source(); current.summary.rounds[1].combatOpenings[0].visibility = 'public';
  const value = snapshot([current]);
  assert.equal(section(value, 'combatOpenings').length, 1);
  assert.equal(Object.hasOwn(section(value, 'combatOpenings')[0], 'visibility'), false);
});

test('unknown historical owners cannot be filled from a later perspective or identity', () => {
  const current = source();
  current.summary.identities = { 1: { playerId: 1, fullBattleTag: 'One#1234' } };
  current.summary.rounds[1].combatOpenings[0].sourceContext.perspectiveOwner = null;
  const value = snapshot([current]);
  assert.equal(section(value, 'combatOpenings').length, 0);
  assert.ok(value.missing.some(item => item.reason === 'event_owner_unknown'));
  delete current.summary.rounds[1].combatOpenings[0].sourceContext;
  assert.equal(section(snapshot([current]), 'combatOpenings').length, 0);
});

test('late exact identities can bind an explicitly known event owner without changing a different interval', () => {
  const room = context(); room.bindings = {};
  const current = source();
  current.summary.rounds[1].combatOpenings.push({ ...clone(board()), seq: 5,
    evidence: { eventId: 's1:5' }, sourceContext: { ...sourceContext(), perspectiveOwner: null, intervalId: 'unknown' } });
  const before = createRuleSnapshot({ context: room, sources: [current] });
  assert.equal(section(before, 'combatOpenings').length, 0);
  current.summary.identities = { 1: { playerId: 1, fullBattleTag: 'One#1234' }, 2: { playerId: 2, fullBattleTag: 'Two#1234' } };
  const after = createRuleSnapshot({ context: room, sources: [current] });
  assert.equal(section(after, 'combatOpenings').length, 1);
  assert.ok(after.missing.some(item => item.seq === 5 && item.reason === 'event_owner_unknown'));
  assert.notEqual(before.digest, after.digest);
});

test('public combat protection uses only its explicit own localPlayerId exception and keeps unknown protection unknown', () => {
  const current = source();
  current.summary.rounds[1].protections = [record(5, { localPlayerId: 1, opponentPlayerId: 2,
    trigger: 'combat_setup_complete', quality: 'complete', localProtection: { playerId: 1, health: 24, armor: 0 },
    opponentProtection: { playerId: 2, health: 5, armor: 0, immune: null, iceBlock: null, damageCap: null,
      secret: 'OMIT_PROTECTION' } }, { visibility: 'public', ownerPlayerId: null })];
  let value = snapshot([current]);
  const proof = section(value, 'protections')[0].value;
  assert.equal(proof.opponentProtection.playerId, 'p2');
  assert.equal(proof.opponentProtection.immune, null);
  assert.equal(proof.localProtection.armor, 0);
  assert.doesNotMatch(JSON.stringify(value), /OMIT_PROTECTION/);
  delete current.summary.rounds[1].protections[0].value.localPlayerId;
  value = snapshot([current]);
  assert.equal(section(value, 'protections').length, 0);
});

test('opponent protection requires a bound distinct opponent and never defaults missing immune or armor', () => {
  const current = source();
  current.summary.rounds[1].protections = [record(5, { localPlayerId: 1, opponentPlayerId: 99,
    trigger: 'combat_setup_complete', quality: 'complete', opponentProtection: { playerId: 99, health: 5 } },
  { visibility: 'public', ownerPlayerId: null })];
  const value = snapshot([current]);
  assert.equal(Object.hasOwn(section(value, 'protections')[0].value, 'opponentProtection'), false);
  assert.ok(value.missing.some(item => item.reason === 'opponentProtection.playerId:unbound'));
});

test('real Core protection array cannot authorize missing or duplicated local players, spectator views or another paired account', () => {
  const base = source();
  base.summary.rounds[1].protections = [record(5, { trigger: 'combat_setup_complete', quality: 'observed_setup_boundary',
    players: [{ playerId: 1, health: 30, armor: 0, damageCap: 15, immune: false, iceBlock: false, tavernTier: 3 },
      { playerId: 2, health: 20, armor: 0, damageCap: null, immune: null, iceBlock: null, tavernTier: 3 }] },
  { visibility: 'public', ownerPlayerId: null })];
  assert.equal(section(snapshot([base]), 'protections').length, 1);
  const changes = [
    input => { input.summary.rounds[1].protections[0].value.players.shift(); },
    input => { input.summary.rounds[1].protections[0].value.players.push({ playerId: 1, health: 25 }); },
    input => { input.summary.rounds[1].protections[0].sourceContext.localRole = 'spectator'; },
    input => { input.summary.rounds[1].protections[0].sourceContext.perspectiveOwner = null; },
    input => { input.accountId = 'a2'; },
  ];
  for (const change of changes) {
    const input = clone(base); change(input);
    assert.equal(section(snapshot([input]), 'protections').length, 0);
  }
});

test('public player evidence keeps eight-player stat observations with zero armor but no hand or latest-state shortcut', () => {
  const current = source();
  current.summary.rounds[1].players = { 2: { playerId: 2, latest: { armor: 99, hand: ['OMIT_LATEST'] },
    observations: [record(2, { playerId: 2, health: 30, armor: 0, boundary: 'combat_start', handCount: 7,
      accountHi: 'OMIT_ACCOUNT' }, { visibility: 'public', ownerPlayerId: null })] } };
  const value = snapshot([current]), observed = value.sources[0].rounds[0].players[0];
  assert.equal(observed.playerId, 'p2');
  assert.equal(observed.value.armor, 0);
  assert.equal(observed.value.health, 30);
  assert.doesNotMatch(JSON.stringify(value), /OMIT_|handCount|latest/);
});

test('source, round, selection-key and record arrival order do not affect canonical snapshot or digest', () => {
  const first = source(), second = source();
  second.sourceId = 's2'; second.accountId = 'a2'; second.summary.captureId = 's2';
  first.summary.rounds[1].combatOpenings.push(board(2));
  first.summary.rounds[2] = { ...clone(round()), round: 2, closed: false };
  const baseline = snapshot([first, second]);
  const reordered = clone(first);
  reordered.summary.rounds = Object.fromEntries(Object.entries(reordered.summary.rounds).reverse());
  reordered.summary.rounds[1].combatOpenings.reverse();
  assert.deepEqual(snapshot([second, reordered]), baseline);
});

test('watermark, attempt, context, substantive evidence and lawful event-context corrections change the digest', () => {
  const baseline = snapshot();
  const modified = source(); modified.summary.rounds[1].combatOpenings[0].value.friendlyBoard[0].attack = 5;
  assert.notEqual(snapshot([modified]).digest, baseline.digest);
  const watermark = source(); watermark.summary.throughSeq = 7;
  assert.notEqual(snapshot([watermark]).digest, baseline.digest);
  const changed = context(); changed.attemptId = 'attempt-2';
  assert.notEqual(createRuleSnapshot({ context: changed, sources: [source()] }).digest, baseline.digest);
  changed.attemptId = 'attempt'; changed.revision++;
  assert.notEqual(createRuleSnapshot({ context: changed, sources: [source()] }).digest, baseline.digest);
  const correction = source(); correction.summary.rounds[1].combatOpenings[0].sourceContext.intervalId = 'corrected-own';
  assert.notEqual(snapshot([correction]).digest, baseline.digest);
});

test('snapshot is detached and recursively immutable', () => {
  const input = source(), value = snapshot([input]);
  input.summary.rounds[1].combatOpenings[0].value.friendlyBoard[0].attack = 500;
  assert.equal(section(value, 'combatOpenings')[0].value.friendlyBoard[0].attack, 2);
  assert.throws(() => { section(value, 'combatOpenings')[0].value.friendlyBoard.push({}); }, TypeError);
  assert.throws(() => { value.sourceWatermarks.s1 = 999; }, TypeError);
  assert.equal(Object.isFrozen(value.missing), true);
});

test('unknown affordability fields, unavailable full rounds, coverage gaps and missing proofs stay explicit', () => {
  const current = source();
  current.summary.rounds[1].affordability[0].value.upgradeCost = null;
  current.summary.rounds[1].affordability[0].value.handComplete = false;
  delete current.summary.rounds[1].affordability[0].value.corruptedCoinSpellCount;
  current.summary.rounds[1].combatOpenings[0].value.quality = 'unknown';
  current.summary.rounds[1].recruitment = [record(2, { viewPlayerId: 1, board: [] }, { evidence: {} })];
  current.summary.rounds[2] = { round: 2, slim: true, closed: true };
  const value = snapshot([current]);
  assert.equal(section(value, 'affordability')[0].value.upgradeCost, null);
  for (const reason of ['upgradeCost:missing', 'handComplete:unproven', 'corruptedCoinSpellCount:missing', 'quality:incomplete', 'event_proof_missing', 'full_round_required'])
    assert.ok(value.missing.some(item => item.reason === reason), reason);
  assert.equal(Object.hasOwn(section(value, 'affordability')[0].value, 'corruptedCoinSpellCount'), false);
  assert.equal(value.sources[0].rounds[1].closed, true);
  assert.equal(Object.hasOwn(value, 'complete'), false);
});

test('same source observation contradictions are retained for review with deterministic conflict references', () => {
  const current = source(), altered = board(); altered.value.friendlyBoard[0].attack = 9;
  current.summary.rounds[1].combatOpenings.push(altered);
  const value = snapshot([current]);
  assert.equal(section(value, 'combatOpenings').length, 2);
  assert.equal(value.conflicts[0].reason, 'observation_conflict');
  assert.deepEqual(value.conflicts[0].refs, ['s1:3']);
  current.summary.rounds[1].combatOpenings.reverse();
  assert.equal(snapshot([current]).digest, value.digest);
});

test('three contradictory observations keep the same complete conflict set in every arrival order', () => {
  const current = source(), alternatives = [board(), board(), board()];
  alternatives.forEach((value, index) => { value.value.friendlyBoard[0].attack = index; value.evidence.eventId = `conflict:${index}`; });
  current.summary.rounds[1].combatOpenings = alternatives;
  const baseline = snapshot([current]);
  current.summary.rounds[1].combatOpenings = [alternatives[2], alternatives[0], alternatives[1]];
  assert.deepEqual(snapshot([current]), baseline);
  assert.equal(baseline.conflicts[0].refs.length, 3);
  assert.equal(baseline.conflicts[0].valueDigests.length, 3);
});

test('records beyond the bound source watermark are excluded and malformed binding/accessors fail closed', () => {
  const current = source(); current.summary.throughSeq = 2;
  const value = snapshot([current]);
  assert.equal(section(value, 'combatOpenings').length, 0);
  assert.ok(value.missing.some(item => item.reason === 'sequence_outside_watermark'));
  assert.throws(() => snapshot([source(), source()]), /source.binding/);
  const changed = context(); changed.gameUuid = null;
  assert.throws(() => createRuleSnapshot({ context: changed, sources: [] }), /context.binding/);
  const accessor = source();
  Object.defineProperty(accessor.summary.rounds[1].combatOpenings[0].value, 'shop', { enumerable: true, get() { throw new Error('must not execute'); } });
  assert.throws(() => snapshot([accessor]), /record.value.accessor/);
});
