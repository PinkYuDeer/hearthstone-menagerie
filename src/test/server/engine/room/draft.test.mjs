import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { buildRoom, setStored, stored } from '#test/server/support/room-builder.mjs';

const initial = '2026-11-08T10:00:00.000Z';
function setup(extra = {}) {
  let next = 0, calls = 0, randomCalls = 0, instant = Date.parse(initial);
  const engine = new RoomEngine({}, { now: () => new Date(instant).toISOString(), id: () => `draft-event-${++next}`,
    randomInt: () => { randomCalls++; return 0; }, derive: (set, room) => { calls++; return deriveScores(set, room); }, ...extra });
  const judge = engine.createSession({ role: 'judge', name: 'Judge#1' });
  const room = engine.createRoom(judge.token, { title: 'Synthetic latest draft' });
  const players = [];
  const act = (session, type, payload = {}) => engine.action(room.id, session.token,
    { type, revision: engine.roomRevision(room.id), ...payload });
  for (let seat = 1; seat <= 8; seat++) {
    const session = engine.createSession({ role: 'player', name: `Player${seat}#${seat}` });
    players.push(session); act(session, 'join', { seat });
  }
  return { engine, judge, room, players, act, calls: () => calls, randomCalls: () => randomCalls,
    advanceClock(ms) { instant += ms; }, raw: () => engine.getPrivateRoom(room.id) };
}
function laterRound(f) {
  const saved = f.engine.serialize(), room = saved.rooms[f.room.id];
  setStored(room, 'phase', 'ban'); setStored(room, 'game', 2);
  stored(room).players.forEach((player, index) => { player.number = index + 1; });
  setStored(room, 'games', [{ number: 1, records: stored(buildRoom()).records, confirmedAt: initial, rankings: stored(room).players.map(player => player.id),
    results: stored(room).players.map((player, index) => ({ playerId: player.id, rank: index + 1, finalScore: 8 - index })),
    combatEvents: [], skillTrace: [], godResult: null }]);
  f.engine.restore(saved); return f.raw();
}
function sessionFor(f, id) { return f.players.find(session => stored(f.raw()).players.find(player => player.id === id)?.sessionToken === session.token); }
function available(f) {
  const room = f.raw(), excluded = new Set([...Object.values(stored(room).draft.picks), ...Object.values(stored(room).draft.bans).flat()]);
  return productionRuleSet().animals.filter(animal => animal.status === 'released').map(animal => animal.key).filter(id => !excluded.has(id));
}
function finishStages(f) {
  for (let index = 0; index < 3; index++) {
    const room = f.raw(), id = stored(room).live.draftTurnId, choices = available(f);
    f.act(sessionFor(f, id), 'stage_draft', { playerId: id, animalKey: choices[0], roles: choices.slice(1, index + 2), confirmed: true,
      draftRound: stored(room).game, draftPhase: 'ban' });
  }
}

test('first-game draw commits real random number/animal records once and transitions with at most two derivations', () => {
  const f = setup(), before = f.calls(), randomBefore = f.randomCalls();
  f.act(f.judge, 'begin_ban', { operationId: 'draft-first-operation-0001' });
  const drawn = stored(f.raw());
  assert.equal(drawn.phase, 'draw'); assert.equal(f.calls() - before, 2);
  assert.equal(new Set(drawn.players.map(player => player.number)).size, 8);
  const keys = Object.values(drawn.draft.picks).map(role => animalKeyOf(role));
  assert.equal(new Set(keys).size, 8); assert.equal(keys.includes('lion'), false); assert.equal(keys.includes('monkey'), false);
  assert.deepEqual(drawn.live.pickOrder, []); assert.deepEqual(drawn.live.banOrder, []);
  assert.deepEqual(drawn.live.lockedPickIds, []); assert.equal(drawn.live.draftTurnId, null);
  const randomAfter = f.randomCalls(); assert.ok(randomAfter > randomBefore);
  f.act(f.judge, 'begin_ban', { operationId: 'draft-first-operation-0001' });
  assert.equal(f.randomCalls(), randomAfter, 'exact replay never reshuffles');
  f.act(f.judge, 'advance'); assert.equal(stored(f.raw()).phase, 'pregame');
  const unused = available(f)[0], rawBeforeChoice = f.raw(), counts = f.calls();
  f.act(f.judge, 'choose_god_role', { animalKey: unused });
  const after = f.raw(); assert.equal(stored(after).draft.godAnimalKey, unused);
  assert.equal(stored(after).draft.godChosenAt, initial); assert.deepEqual(stored(after).receipts.declarationReceipts, []);
  assert.equal(f.calls() - counts, 1); assert.deepEqual(stored(after).games, stored(rawBeforeChoice).games);
});

test('configured release-pool order stays the deterministic draw input rather than catalog order', () => {
  const first = ['deer', 'weasel', 'mouse', 'fox', 'cat', 'rabbit', 'spider', 'mandarin-duck'];
  const ordered = [...first, ...productionRuleSet().animals.map(animal => animal.key).filter(key => !first.includes(key))];
  const f = setup({ randomInt: maximum => maximum - 1, allowedAnimalKeys: ordered.map(key => key) });
  f.act(f.judge, 'draw');
  assert.deepEqual(stored(f.raw()).players.map(player => animalKeyOf(stored(f.raw()).draft.picks[player.id])), first);
});

test('first draw readiness enforces shared reveal deadline, real owner confirmation and judge offline-only delegation', () => {
  const f = setup({ refreshAnimalEnabled: true }); f.act(f.judge, 'draw');
  const first = stored(f.raw()).players[0];
  assert.throws(() => f.act(f.players[0], 'confirm_draw_animal', { expectedAnimalKey: stored(f.raw()).draft.picks[first.id] }), { status: 409 });
  f.advanceClock(8000);
  assert.throws(() => f.act(f.judge, 'confirm_draw_animal', { playerId: first.id, expectedAnimalKey: stored(f.raw()).draft.picks[first.id] }), { status: 409 });
  for (const session of f.players) {
    const player = stored(f.raw()).players.find(player => player.sessionToken === session.token);
    f.act(session, 'confirm_draw_animal', { expectedAnimalKey: stored(f.raw()).draft.picks[player.id] });
  }
  assert.throws(() => f.act(f.judge, 'draw'), { status: 409 });
  f.act(f.judge, 'advance');
  assert.equal(stored(f.raw()).phase, 'pregame');
});

test('latest sequential order derives from frozen score records; only current turn can confirm one/two/three bans', () => {
  const f = setup(), initialRoom = laterRound(f), archive = structuredClone(stored(initialRoom).games);
  assert.deepEqual(stored(initialRoom).live.pickOrder, stored(initialRoom).players.map(player => player.id).reverse());
  assert.deepEqual(stored(initialRoom).live.banOrder, stored(initialRoom).live.pickOrder.slice(0, 3));
  const turn = stored(initialRoom).live.draftTurnId, wrong = stored(initialRoom).live.banOrder[1], choices = available(f);
  const before = f.engine.serialize();
  assert.throws(() => f.act(sessionFor(f, wrong), 'stage_draft', { animalKey: choices[0], roles: [choices[1]], confirmed: true }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), before);
  const calls = f.calls();
  f.act(sessionFor(f, turn), 'stage_draft', { animalKey: choices[0], roles: [choices[1]], confirmed: true,
    draftRound: 2, draftPhase: 'ban' });
  assert.equal(f.calls() - calls, 1); assert.deepEqual(stored(f.raw()).live.lockedPickIds, [turn]);
  for (let index = 1; index < 3; index++) {
    const room = f.raw(), pick = available(f);
    f.act(sessionFor(f, stored(room).live.draftTurnId), 'stage_draft', { animalKey: pick[0], roles: pick.slice(1, index + 2), confirmed: true });
  }
  assert.equal(stored(f.raw()).phase, 'pick'); assert.equal(stored(f.raw()).live.draftTurnId, null);
  assert.equal(stored(f.raw()).live.lockedPickIds.length, 3); assert.deepEqual(stored(f.raw()).games, archive);
  assert.throws(() => f.act(f.judge, 'stageDraft', {}), { status: 400 });
});

test('crowd picks preserve staged locks, priority takeover clears stale ready, exact waiting list gates advance', () => {
  const f = setup(); laterRound(f); finishStages(f);
  const room = f.raw(), [high, low] = stored(room).live.pickOrder.slice(3, 5), chosen = available(f)[0];
  f.act(sessionFor(f, low), 'pick', { animalKey: chosen });
  f.act(sessionFor(f, low), 'confirm_pick_animal', { expectedAnimalKey: chosen, draftRound: 2 });
  f.act(sessionFor(f, high), 'pick', { animalKey: chosen });
  assert.equal(stored(f.raw()).draft.picks[low], undefined); assert.equal(stored(f.raw()).draft.pickConfirmations[low], undefined);
  const locked = stored(f.raw()).live.lockedPickIds[0];
  assert.throws(() => f.act(sessionFor(f, low), 'pick', { animalKey: stored(f.raw()).draft.picks[locked] }), { status: 409 });
  for (const id of stored(f.raw()).live.pickOrder.slice(3)) if (!stored(f.raw()).draft.picks[id]) f.act(sessionFor(f, id), 'pick', { animalKey: available(f)[0] });
  const waiting = stored(f.raw()).live.pickOrder.slice(3), before = f.engine.serialize();
  assert.throws(() => f.act(f.judge, 'advance', { skipPickReadyPlayerIds: waiting.slice(1) }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), before);
  f.act(f.judge, 'advance', { skipPickReadyPlayerIds: waiting });
  assert.equal(stored(f.raw()).phase, 'pregame');
  assert.deepEqual(stored(f.raw()).decisions.pickReadinessOverride.playerIds, waiting);
});

test('locked eight-player roster survives a released seat through judge advance and God choice', () => {
  const f = setup(); laterRound(f); finishStages(f);
  for (const id of stored(f.raw()).live.pickOrder.slice(3)) f.act(sessionFor(f, id), 'pick', { animalKey: available(f)[0] });
  const leaver = stored(f.raw()).live.pickOrder.at(-1), session = sessionFor(f, leaver);
  f.act(session, 'leave');
  const raw = f.raw(), archived = structuredClone(stored(raw).games), waiting = stored(raw).players.filter(player => !stored(raw).live.lockedPickIds.includes(player.id)).map(player => player.id);
  assert.equal(stored(raw).players.length, 8); assert.equal(stored(raw).players.find(player => player.id === leaver).seat, null);
  f.act(f.judge, 'advance', { skipPickReadyPlayerIds: waiting });
  assert.equal(stored(f.raw()).phase, 'pregame');
  const chosen = available(f)[0];
  f.act(f.judge, 'choose_god_role', { animalKey: chosen });
  assert.equal(stored(f.raw()).draft.godAnimalKey, chosen);
  assert.deepEqual(stored(f.raw()).games, archived);
});

test('God choice is an authenticated input only; ordinary animals cannot duplicate picked/banned roles except skunk', () => {
  const f = setup(); f.act(f.judge, 'draw');
  const player = stored(f.raw()).players[0], roleId = stored(f.raw()).draft.picks[player.id];
  assert.throws(() => f.act(f.players[0], 'choose_god_role', { animalKey: available(f)[0] }), { status: 403 });
  if (animalKeyOf(roleId) !== 'skunk') assert.throws(() => f.act(f.judge, 'choose_god_role', { animalKey: roleId }), { status: 409 });
  const state = f.engine.serialize();
  assert.throws(() => f.act(f.judge, 'choose_god_role', { animalKey: -1 }), { status: 400 });
  assert.deepEqual(f.engine.serialize(), state);
  const calls = f.calls(), saved = f.engine.serialize();
  f.engine.getRoomPage(f.room.id); f.engine.getPrivateRoom(f.room.id); f.engine.serialize();
  assert.equal(f.calls(), calls); assert.deepEqual(f.engine.serialize(), saved);
});
