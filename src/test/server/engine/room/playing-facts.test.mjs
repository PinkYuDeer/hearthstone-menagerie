import test from 'node:test';
import assert from 'node:assert/strict';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { sourceScenario, declare } from '#test/server/support/room.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

const at = '2026-11-08T13:00:00.000Z';
function setup(animal = 'lion', payload = { gameRound: 10, effectiveRound: 11 }) {
  let id = 0, calls = 0;
  const engine = new RoomEngine({}, { now: () => at, id: () => `measurement-event-${++id}`, randomInt: () => 0,
    joinCodeRandomInt: () => 0, derive: (set, room) => { calls++; return deriveScores(set, room); } });
  const judge = engine.createSession({ role: 'judge', name: 'Judge#1' });
  const room = engine.createRoom(judge.token, { title: 'Synthetic physical measurements' });
  const players = [];
  const act = (who, type, data = {}) => engine.action(room.id, who.token,
    { type, revision: engine.roomRevision(room.id), ...data });
  for (let seat = 1; seat <= 8; seat++) {
    const session = engine.createSession({ role: 'player', name: `Player${seat}#${seat}` }); players.push(session); act(session, 'join', { seat });
  }
  const saved = engine.serialize(), raw = saved.rooms[room.id]; setStored(raw, 'phase', 'playing');
  stored(raw).players.forEach((player, index) => { stored(raw).draft.picks[player.id] = (index ? 'elephant' : animal); });
  setDeclarations(raw, { uses: [submittedUse({ id: 'measurement-use', playerId: stored(raw).players[0].id, animalKey: animal,
    payload, submittedAt: at, submittedPhase: 'during' })], reviews: [{ id: 'measurement-use', status: 'approved', reviewAuthority: 'system', approvedAt: at, resolvedAt: at, judgeUpdates: [] }] });
  engine.restore(saved);
  return { engine, judge, players, room, act, raw: () => engine.getPrivateRoom(room.id), calls: () => calls };
}
const ids = f => stored(f.raw()).players.map(player => player.id);
const facts = f => createRoomFacts(f.raw());
const record = (f, kind, key, value, operationId = 'measurement-record-operation-0001') =>
  f.act(f.judge, 'record_rule_fact', { kind, key, value, operationId });
const board = f => ids(f).map((playerId, index) => ({ playerId, place: index + 1, health: 40 - index }));

// Commands use public transactions over directly restored canonical room inputs;
// these are not old-engine reachability fixtures or imported private databases.
test('generic manual fact records are scoped, readable and exactly replayed without a second derivation', () => {
  const f = setup(), count = f.calls(), operationId = 'measurement-clock-operation-0001';
  record(f, 'game.clock', {}, { gameRound: 11, phase: 'recruit' }, operationId);
  const state = f.engine.serialize(); assert.equal(f.calls() - count, 1);
  assert.equal(facts(f).get('game.clock').value.gameRound, 11);
  record(f, 'game.clock', {}, { gameRound: 11, phase: 'recruit' }, operationId);
  assert.equal(f.calls() - count, 1); assert.deepEqual(f.engine.serialize(), state);
  assert.equal(stored(f.raw()).facts.entries[0].authority, 'human');
});

test('generic revision/withdrawal preserve original history and reject stale versions atomically', () => {
  const f = setup(); record(f, 'eliminationRound', { playerId: ids(f)[1] }, { gameRound: 10 });
  const first = stored(f.raw()).facts.entries[0];
  f.act(f.judge, 'revise_rule_fact', { factId: first.id, version: 1, key: first.key, value: { gameRound: 12 },
    note: 'correct actual time', operationId: 'measurement-revise-operation-0001' });
  const state = f.engine.serialize();
  assert.equal(facts(f).get('eliminationRound', first.key).value, 12);
  assert.throws(() => f.act(f.judge, 'revise_rule_fact', { factId: first.id, version: 1, key: first.key,
    value: { gameRound: 15 }, note: 'stale', operationId: 'measurement-stale-operation-0001' }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), state);
  f.act(f.judge, 'withdraw_rule_fact', { factId: first.id, version: 2, note: 'withdraw observation', operationId: 'measurement-withdraw-operation-01' });
  const saved = stored(f.raw()).facts.entries[0];
  assert.deepEqual(saved.history.map(row => row.value.gameRound), [10, 12, 12]);
  assert.equal(saved.status, 'withdrawn'); assert.equal(facts(f).get('eliminationRound', first.key).state, 'unknown');
});

test('manual facts reject client role forgery and stale game scope with no input/operation changes', () => {
  const f = setup(), state = f.engine.serialize();
  assert.throws(() => f.act(f.players[0], 'record_rule_fact', { kind: 'game.clock', key: {}, value: { gameRound: 11, phase: 'recruit' },
    operationId: 'measurement-forged-operation-0001', role: 'judge' }), { status: 403 });
  assert.throws(() => record(f, 'darkGift.total', { playerId: ids(f)[1] }, { used: 2 }), { status: 400 });
  assert.throws(() => f.act(f.judge, 'record_rule_fact', { kind: 'game.clock', key: {}, value: { gameRound: 11, phase: 'recruit' },
    expectedScope: { roomId: f.room.id, roomRound: 1, attemptId: 'other' }, operationId: 'measurement-scope-operation-0001' }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), state);
});

test('lion original full recruitment board is a shared physical fact and never rewrites skill target/status fields', () => {
  const f = setup(), skills = stored(f.raw()).decisions.declarationReviews, count = f.calls(), players = board(f);
  f.act(f.judge, 'record_lion_survivor_board', { requestId: 'measurement-use', gameRound: 11, players, confirmed: true, note: 'actual recruit board' });
  assert.deepEqual(stored(f.raw()).decisions.declarationReviews, skills); assert.equal(f.calls() - count, 1);
  assert.equal(facts(f).get('board.recruitStart', { gameRound: 11 }).state, 'known');
  assert.deepEqual(stored(f.raw()).facts.entries[0].value.players, players);
  assert.equal(stored(f.raw()).decisions.ruleHistory[0].scope.roomId, f.room.id);
  assert.equal(stored(f.raw()).live.lionSurvivorBoards, undefined);
});

test('lion partial/wrong-turn boards and future clock are rejected before commit', () => {
  const f = setup(), state = f.engine.serialize();
  assert.throws(() => f.act(f.judge, 'record_lion_survivor_board', { requestId: 'measurement-use', gameRound: 11,
    players: board(f).slice(1), confirmed: true, note: 'incomplete' }), { status: 400 });
  assert.throws(() => f.act(f.judge, 'record_lion_survivor_board', { requestId: 'measurement-use', gameRound: 12,
    players: board(f), confirmed: true, note: 'wrong turn' }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), state);
  record(f, 'game.clock', {}, { gameRound: 10, phase: 'recruit' }); const before = f.engine.serialize();
  assert.throws(() => f.act(f.judge, 'record_lion_survivor_board', { requestId: 'measurement-use', gameRound: 11,
    players: board(f), confirmed: true, note: 'future' }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), before);
});

test('fox manual actual pairing writes physical coordinates, supports real correction and never binds declaration payload', () => {
  const f = setup('fox', { gameRound: 10, effectiveRound: 11 }), skills = stored(f.raw()).decisions.declarationReviews;
  f.act(f.judge, 'bind_fox_opponent', { requestId: 'measurement-use', targetId: ids(f)[1], gameRound: 11, source: 'manual' });
  assert.equal(facts(f).get('opponent.actual', { playerId: ids(f)[0], gameRound: 11 }).value.opponentId, ids(f)[1]);
  assert.equal(facts(f).get('opponent.next', { playerId: ids(f)[0], gameRound: 11 }).state, 'unknown');
  f.act(f.judge, 'bind_fox_opponent', { requestId: 'measurement-use', targetId: ids(f)[2], gameRound: 11, corpse: true, version: 1 });
  assert.equal(facts(f).get('opponent.actual', { playerId: ids(f)[0], gameRound: 11 }).value.corpse, true);
  assert.equal(stored(f.raw()).facts.entries[0].history.length, 2); assert.deepEqual(stored(f.raw()).decisions.declarationReviews, skills);
});

test('fox self/incorrect-round and forged companion origin are rejected atomically', () => {
  const f = setup('fox', { gameRound: 10, effectiveRound: 11 }), before = f.engine.serialize();
  assert.throws(() => f.act(f.judge, 'bind_fox_opponent', { requestId: 'measurement-use', targetId: ids(f)[0], gameRound: 11 }), { status: 400 });
  assert.throws(() => f.act(f.judge, 'bind_fox_opponent', { requestId: 'measurement-use', targetId: ids(f)[1], gameRound: 12 }), { status: 409 });
  assert.throws(() => f.act(f.judge, 'bind_fox_opponent', { requestId: 'measurement-use', targetId: ids(f)[1], gameRound: 11, source: 'companion' }), { status: 403 });
  assert.deepEqual(f.engine.serialize(), before);
});

test('hawk initial armor uses complete eight-player physical map and retains original approved declaration unchanged', () => {
  const f = setup('goshawk', {}), before = stored(f.raw()).decisions.declarationReviews, values = Object.fromEntries(ids(f).map((id, index) => [id, index]));
  f.act(f.judge, 'declare_hawk_armor', { requestId: 'measurement-use', payload: { initialArmorByPlayer: values } });
  assert.deepEqual(facts(f).get('armor.initial').value, values); assert.deepEqual(stored(f.raw()).decisions.declarationReviews, before);
  const state = f.engine.serialize(); delete values[ids(f)[7]];
  assert.throws(() => f.act(f.judge, 'declare_hawk_armor', { requestId: 'measurement-use', payload: { initialArmorByPlayer: values }, version: 1 }), { status: 400 });
  assert.deepEqual(f.engine.serialize(), state);
});

test('real hawk owner submits pending physical measurement, judge accepts the same version and wrong owner cannot impersonate reviewer', () => {
  const f = setup('goshawk', {}), values = Object.fromEntries(ids(f).map((id, index) => [id, index]));
  f.act(f.players[0], 'declare_hawk_armor', { requestId: 'measurement-use', payload: { initialArmorByPlayer: values } });
  const pending = stored(f.raw()).facts.entries[0];
  assert.equal(pending.status, 'pending'); assert.equal(pending.authority, 'human');
  assert.equal(pending.history[0].actor.role, 'player'); assert.equal(pending.history[0].actor.playerId, ids(f)[0]);
  assert.equal(facts(f).get('armor.initial').state, 'unknown');
  const before = f.engine.serialize();
  assert.throws(() => f.act(f.players[1], 'declare_hawk_armor', { requestId: 'measurement-use', payload: { initialArmorByPlayer: values } }), { status: 403 });
  assert.deepEqual(f.engine.serialize(), before);
  f.act(f.judge, 'revise_rule_fact', { factId: pending.id, version: 1, key: {}, value: pending.value,
    note: 'verified all eight initial values', operationId: 'measurement-initial-accept-0001' });
  assert.equal(facts(f).get('armor.initial').state, 'known'); assert.deepEqual(facts(f).get('armor.initial').value, values);
});

test('hawk window observation stores cumulative audit without inventing per-turn counts or execution receipts', () => {
  const f = setup('goshawk', {});
  const payload = { requestId: 'measurement-use', playerId: ids(f)[1], fromRound: 1, throughRound: 4, used: 3,
    digest: 'a'.repeat(64), terminalKind: 'none', windowClosed: false, thirdChoiceRound: 4, note: 'three measured selections' };
  f.act(f.judge, 'record_hawk_manual_evidence', payload);
  assert.equal(stored(f.raw()).facts.entries.length, 0); assert.equal(stored(f.raw()).decisions.ruleHistory[0].observation.used, 3);
  assert.deepEqual(stored(f.raw()).receipts.executionConfirmations, []);
  f.act(f.judge, 'record_hawk_manual_evidence', { ...payload, fromRound: 4, throughRound: 4 });
  assert.equal(facts(f).get('darkGift.count', { playerId: ids(f)[1], gameRound: 4 }).value.used, 3);
  assert.equal(stored(f.raw()).live.formalExecutionEvidence, undefined);
});

test('manual affordability retains actual resources and independent cannot-upgrade decision instead of execution completion', () => {
  const f = setup('rabbit', { gameRound: 9, effectiveRound: 10 }), playerId = ids(f)[1];
  const assessment = { upgradeCost: 10, availableCoins: 1, boardMinionCount: 1, handMinionCount: 1,
    coinSpellCount: 0, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 0, canUpgrade: false };
  f.act(f.judge, 'record_upgrade_affordability', { requestId: 'measurement-use', playerId, gameRound: 10,
    assessment, acceptedCannotUpgrade: true, note: 'verified actual resources' });
  const value = facts(f).get('tavern.affordability', { playerId, gameRound: 10 }).value;
  assert.equal(value.canUpgrade, false); assert.equal(value.exceptionAccepted, true); assert.equal(value.shortfall, 7);
  assert.deepEqual(stored(f.raw()).decisions.ruleHistory[0].observation.resources, assessment);
  assert.equal(stored(f.raw()).live.formalExecutionEvidence, undefined);
  const before = f.engine.serialize(), calls = f.calls(); f.engine.getRoomPage(f.room.id); f.engine.serialize();
  assert.equal(f.calls(), calls); assert.deepEqual(f.engine.serialize(), before);
});

for (const [description, decision] of [['省略裁判豁免选项', {}], ['裁判豁免选项为否', { acceptedCannotUpgrade: false }]]) {
  test(`已确认满本时自动豁免未升本扣分（${description}）`, () => {
    const f = setup('rabbit', { gameRound: 9, effectiveRound: 10 });
    const key = { playerId: ids(f)[1], gameRound: 10 };
    const assessment = { upgradeCost: 10, availableCoins: 1, boardMinionCount: 1, handMinionCount: 1, coinSpellCount: 0,
      bloodCoinSpellCount: 0, corruptedCoinSpellCount: 0, atMaximumTier: true, tavernTier: 7, maximumTavernTier: 7 };
    record(f, 'game.terminal', { kind: 'rules' }, { gameRound: 12 }, 'measurement-terminal-operation-01');
    record(f, 'tavern.upgrade', key, { upgraded: false, fromTier: 7, toTier: 7, explicitEvent: false });
    f.act(f.judge, 'record_upgrade_affordability', { requestId: 'measurement-use', ...key, assessment, ...decision });
    const { decisions, live } = stored(f.raw());
    const penalties = live.ruleProjection.executionPenalties.filter(row => row.active && row.requirement === 'upgrade_tavern');
    assert.deepEqual(penalties.map(({ playerId, gameRound, delta }) => ({ playerId, gameRound, delta })), []);
    assert.deepEqual(facts(f).get('tavern.affordability', key).value,
      { ...key, canUpgrade: false, exceptionAccepted: true, shortfall: null });
    assert.deepEqual(decisions.ruleHistory[0].observation.resources, assessment);
    assert.equal(decisions.ruleHistory[0].observation.acceptedCannotUpgrade, decision.acceptedCannotUpgrade ?? null);
  });
}

test('登记命令只接收定义中匹配该command的有效声明，不把另一项fact-record权限当通用许可', () => {
  const s = sourceScenario('fox', 'native');
  s.start();
  const use = declare(s, { gameRound: 10, effectiveRound: 11 });
  const before = s.engine.serialize();
  const initialArmorByPlayer = Object.fromEntries(s.stored().players.map((player, index) => [player.id, index]));
  assert.throws(() => s.act('declare_hawk_armor', { requestId: use.id,
    payload: { initialArmorByPlayer } }), { status: 409 });
  assert.throws(() => s.act('record_lion_survivor_board', { requestId: use.id, gameRound: 11,
    players: s.stored().players.map((player, index) => ({ playerId: player.id, place: index + 1, health: 30 })),
    confirmed: true, note: 'a different fact-record command is not authorized' }), { status: 409 });
  assert.throws(() => s.act('record_upgrade_affordability', { requestId: use.id, playerId: s.id(1),
    gameRound: 11, assessment: {}, acceptedCannotUpgrade: true }), { status: 409 });
  assert.deepEqual(s.engine.serialize(), before);
  s.act('bind_fox_opponent', { requestId: use.id, targetId: s.id(1), gameRound: 11, source: 'manual' });
  const observed = createRoomFacts(s.engine.getPrivateRoom(s.roomId)).get('opponent.actual', { playerId: s.id(0), gameRound: 11 });
  assert.equal(observed.state, 'known');
  assert.equal(observed.value.opponentId, s.id(1));
});
