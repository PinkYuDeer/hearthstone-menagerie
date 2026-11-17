import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

const at = '2026-11-08T13:00:00.000Z';
const operationId = 'koi-lock-operation-00001';
function setup(sequence = [0, 5], extra = {}, animal = 'koi') {
  let next = 0, randomCalls = 0;
  const engine = new RoomEngine({}, { now: () => at, id: () => `koi-event-${++next}`, joinCodeRandomInt: () => 0,
    randomInt: max => { assert.equal(max, 6); return sequence[randomCalls++ % sequence.length]; }, ...extra });
  const judge = engine.createSession({ role: 'judge', name: 'Judge#1' });
  const room = engine.createRoom(judge.token, { title: 'Synthetic koi locks' });
  const players = [];
  const act = (session, type, payload = {}) => engine.action(room.id, session.token,
    { type, revision: engine.roomRevision(room.id), ...payload });
  for (let seat = 1; seat <= 8; seat++) {
    const session = engine.createSession({ role: 'player', name: `Player${seat}#${seat}` }); players.push(session); act(session, 'join', { seat });
  }
  const saved = engine.serialize(), raw = saved.rooms[room.id]; setStored(raw, 'phase', 'postgame');
  stored(raw).draft.picks[stored(raw).players[0].id] = animal;
  const scope = { roomId: room.id, roomRound: 1, attemptId: null };
  stored(raw).facts.entries = [{ id: 'real-terminal', kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 20 },
    scope, status: 'accepted', authority: 'human', version: 1, createdAt: at, history: [] }];
  engine.restore(saved);
  return { engine, judge, room, players, act, raw: () => engine.getPrivateRoom(room.id), randomCalls: () => randomCalls };
}
function koiScore(input, useId) {
  return deriveScores(RULE_SET, input).effects.find(effect => effect.source.useId === useId && effect.source.animalKey === 'koi');
}

test('write locks two injected dice by operationId and the real animal derives their signed score without payload dice', () => {
  const f = setup(); f.act(f.players[0], 'request_skill', { payload: {}, operationId });
  const raw = f.raw(), use = declarationUses(raw)[0];
  assert.deepEqual(stored(raw).declarations.diceRolls.find(row => row.useId === use.id).dice, [1, 6]); assert.equal(f.randomCalls(), 2);
  assert.equal(stored(raw).receipts.declarationReceipts.find(row => row.id === use.id).operationId, operationId); assert.notEqual(use.id, operationId);
  assert.deepEqual(use.payload, {}); assert.equal(use.koiRoll, undefined);
  const lock = stored(raw).declarations.diceRolls.find(row => row.useId === use.id);
  assert.equal(lock.useId, use.id); assert.equal(lock.id, operationId); assert.deepEqual(lock.dice, [1, 6]);
  assert.equal(lock.source, 'server'); assert.equal(lock.authority, 'server');
  const effect = koiScore(raw, use.id);
  assert.equal(effect.delta, -3);
  assert.ok(effect.refs.some(ref => ref.identity?.useId === use.id && ref.identity?.id === operationId));
});

test('exact operation replay and serialize/restore preserve dice, public result and zero additional RNG calls', () => {
  const f = setup([5, 5]);
  const first = f.act(f.players[0], 'request_skill', { payload: {}, operationId });
  const saved = f.engine.serialize(); f.engine.restore(saved);
  const restored = f.engine.serialize();
  const replay = f.act(f.players[0], 'request_skill', { payload: {}, operationId });
  assert.deepEqual(replay, first); assert.deepEqual(f.engine.serialize(), restored); assert.equal(f.randomCalls(), 2);
  const use = declarationUses(f.raw())[0]; assert.equal(koiScore(f.raw(), use.id).delta, 6);
});

test('one owner/actual koi per game includes invalidated records: new operation after judge withdrawal never rerolls', () => {
  const f = setup(); f.act(f.players[0], 'request_skill', { payload: {}, operationId });
  const use = declarationUses(f.raw())[0];
  f.act(f.judge, 'resolve_skill', { requestId: use.id, approved: false });
  const state = f.engine.serialize();
  assert.throws(() => f.act(f.players[0], 'request_skill', { payload: {}, operationId: 'koi-lock-operation-00002' }), { status: 409 });
  assert.equal(f.randomCalls(), 2); assert.deepEqual(f.engine.serialize(), state);
});

test('copy withdrawal and replacement copy of koi do not reset the same owner historical lock', () => {
  const f = setup([2, 3], {}, 'parrot'), saved = f.engine.serialize(), raw = saved.rooms[f.room.id];
  const donor = stored(raw).players[1].id;
  stored(raw).draft.picks[donor] = 'koi';
  setStored(raw, 'phase', 'pregame'); f.engine.restore(saved);
  f.act(f.players[0], 'request_skill', { payload: { mode: 'copy', targetId: donor } });
  const firstCopy = declarationUses(f.raw()).at(-1);
  const playing = f.engine.serialize(); setStored(playing.rooms[f.room.id], 'phase', 'postgame'); f.engine.restore(playing);
  f.act(f.players[0], 'request_skill', { kind: 'use', payload: { mode: 'use', copiedAnimalKey: 'koi' }, operationId });
  f.act(f.judge, 'resolve_skill', { requestId: firstCopy.id, approved: false });
  const next = f.engine.serialize(), current = next.rooms[f.room.id]; setStored(current, 'phase', 'pregame');
  f.engine.restore(next);
  f.act(f.players[0], 'request_skill', { kind: 'copy', payload: { mode: 'copy', targetId: donor } });
  const post = f.engine.serialize(); setStored(post.rooms[f.room.id], 'phase', 'postgame'); f.engine.restore(post);
  const before = f.engine.serialize();
  assert.throws(() => f.act(f.players[0], 'request_skill', { kind: 'use', payload: { mode: 'use', copiedAnimalKey: 'koi' },
    operationId: 'koi-lock-operation-00003' }), { status: 409 });
  assert.equal(f.randomCalls(), 2); assert.deepEqual(f.engine.serialize(), before);
});

test('invalid requests and revalidation never roll: operation required, client dice refused, judge changes cannot replace locked dice', () => {
  const f = setup(), before = f.engine.serialize();
  assert.throws(() => f.act(f.players[0], 'request_skill', { payload: {} }), { status: 400 });
  assert.throws(() => f.act(f.players[0], 'request_skill', { payload: { dice: [6, 6] }, operationId }), { status: 400 });
  assert.equal(f.randomCalls(), 0); assert.deepEqual(f.engine.serialize(), before);
  f.act(f.players[0], 'request_skill', { payload: {}, operationId });
  const use = declarationUses(f.raw())[0];
  f.act(f.judge, 'resolve_skill', { requestId: use.id, approved: true });
  assert.equal(f.randomCalls(), 2);
  const state = f.engine.serialize();
  assert.throws(() => f.act(f.players[0], 'revise_skill', { requestId: use.id, version: use.revision, payload: { dice: [1, 1] } }), { status: 400 });
  assert.equal(f.randomCalls(), 2); assert.deepEqual(f.engine.serialize(), state);
});

test('canonical operation without a lock never falls back to old payload dice or koiRoll', () => {
  const f = setup(); f.act(f.players[0], 'request_skill', { payload: {}, operationId });
  const raw = f.raw(), use = declarationUses(raw)[0];
  stored(raw).declarations.diceRolls = [];
  Object.assign(declarationReview(raw, use), { payload: { dice: [6, 6] }, koiRoll: { dice: [6, 6] } });
  assert.deepEqual(stored(raw).declarations.diceRolls, []);
  const derived = deriveScores(RULE_SET, raw);
  assert.equal(derived.effects.some(effect => effect.source.useId === use.id), false);
  assert.ok(derived.needs.some(need => need.query.kind === 'lock.dice'));
});

for (const failure of ['random', 'derive', 'render']) test(`failed ${failure} leaves no dice, declaration or replay ledger committed`, () => {
  let armed = false, calls = 0;
  const extra = failure === 'random' ? { randomInt: () => { calls++; return 6; } }
    : failure === 'derive' ? { derive: (set, input) => { if (armed) throw new Error('synthetic-derive-failure'); return deriveScores(set, input); } }
      : { publicRoom: room => { if (armed) throw new Error('synthetic-render-failure'); return structuredClone(room); } };
  const f = setup([1, 4], extra), before = f.engine.serialize(); armed = true;
  assert.throws(() => f.act(f.players[0], 'request_skill', { payload: {}, operationId }), failure === 'random' ? /随机|骰子/ : /synthetic-/);
  assert.deepEqual(f.engine.serialize(), before);
  if (failure === 'random') assert.equal(calls, 1);
});
