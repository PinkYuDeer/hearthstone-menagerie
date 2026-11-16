import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { animalKeyOf } from '#server/engine/rules/ruleset.mjs';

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
  room.meta.phase = 'ban'; room.meta.gameNumber = 2;
  room.players.forEach((player, index) => { player.number = index + 1; });
  room.games = [{ number: 1, records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords(), facts: createFactRecords() }, confirmedAt: initial, rankings: room.players.map(player => player.id),
    results: room.players.map((player, index) => ({ playerId: player.id, rank: index + 1, finalScore: 8 - index })),
    combatEvents: [], skillTrace: [], godResult: null }];
  f.engine.restore(saved); return f.raw();
}
function sessionFor(f, id) { return f.players.find(session => f.raw().players.find(player => player.id === id)?.sessionToken === session.token); }
function available(f) {
  const room = f.raw(), excluded = new Set([...Object.values(room.current.records.draft.picks), ...Object.values(room.current.records.draft.bans).flat()]);
  return RULE_SET.animals.filter(animal => animal.status === 'released').map(animal => animal.key).filter(id => !excluded.has(id));
}
function finishStages(f) {
  for (let index = 0; index < 3; index++) {
    const room = f.raw(), id = room.current.draftTurnId, choices = available(f);
    f.act(sessionFor(f, id), 'stage_draft', { playerId: id, animalKey: choices[0], roles: choices.slice(1, index + 2), confirmed: true,
      draftRound: room.meta.gameNumber, draftPhase: 'ban' });
  }
}

test('first-game draw commits real random number/animal records once and transitions with at most two derivations', () => {
  const f = setup(), before = f.calls(), randomBefore = f.randomCalls();
  const drawn = f.act(f.judge, 'begin_ban', { operationId: 'draft-first-operation-0001' });
  assert.equal(drawn.phase, 'draw'); assert.equal(f.calls() - before, 2);
  assert.equal(new Set(drawn.players.map(player => player.number)).size, 8);
  const keys = Object.values(drawn.current.picks).map(role => animalKeyOf(role));
  assert.equal(new Set(keys).size, 8); assert.equal(keys.includes('lion'), false); assert.equal(keys.includes('monkey'), false);
  assert.deepEqual(drawn.current.pickOrder, []); assert.deepEqual(drawn.current.banOrder, []);
  assert.deepEqual(drawn.current.lockedPickIds, []); assert.equal(drawn.current.draftTurnId, null);
  const randomAfter = f.randomCalls(); assert.ok(randomAfter > randomBefore);
  f.act(f.judge, 'begin_ban', { operationId: 'draft-first-operation-0001' });
  assert.equal(f.randomCalls(), randomAfter, 'exact replay never reshuffles');
  const pre = f.act(f.judge, 'advance'); assert.equal(pre.phase, 'pregame');
  const unused = available(f)[0], rawBeforeChoice = f.raw(), counts = f.calls();
  f.act(f.judge, 'choose_god_role', { animalKey: unused });
  const after = f.raw(); assert.equal(after.current.records.draft.godAnimalKey, unused);
  assert.equal(after.current.records.draft.godChosenAt, initial); assert.deepEqual(after.current.records.receipts.declarationReceipts, []);
  assert.equal(f.calls() - counts, 1); assert.deepEqual(after.games, rawBeforeChoice.games);
});

test('configured release-pool order stays the deterministic draw input rather than catalog order', () => {
  const first = ['deer', 'weasel', 'mouse', 'fox', 'cat', 'rabbit', 'spider', 'mandarin-duck'];
  const ordered = [...first, ...RULE_SET.animals.map(animal => animal.key).filter(key => !first.includes(key))];
  const f = setup({ randomInt: maximum => maximum - 1, allowedAnimalKeys: ordered.map(key => key) });
  f.act(f.judge, 'draw');
  assert.deepEqual(f.raw().players.map(player => animalKeyOf(f.raw().current.records.draft.picks[player.id])), first);
});

test('first draw readiness enforces shared reveal deadline, real owner confirmation and judge offline-only delegation', () => {
  const f = setup({ refreshAnimalEnabled: true }); f.act(f.judge, 'draw');
  const first = f.raw().players[0];
  assert.throws(() => f.act(f.players[0], 'confirm_draw_animal', { expectedAnimalKey: f.raw().current.records.draft.picks[first.id] }), { status: 409 });
  f.advanceClock(8000);
  assert.throws(() => f.act(f.judge, 'confirm_draw_animal', { playerId: first.id, expectedAnimalKey: f.raw().current.records.draft.picks[first.id] }), { status: 409 });
  for (const session of f.players) {
    const player = f.raw().players.find(player => player.sessionToken === session.token);
    f.act(session, 'confirm_draw_animal', { expectedAnimalKey: f.raw().current.records.draft.picks[player.id] });
  }
  assert.throws(() => f.act(f.judge, 'draw'), { status: 409 });
  assert.equal(f.act(f.judge, 'advance').phase, 'pregame');
});

test('latest sequential order derives from frozen score records; only current turn can confirm one/two/three bans', () => {
  const f = setup(), initialRoom = laterRound(f), archive = structuredClone(initialRoom.games);
  assert.deepEqual(initialRoom.current.pickOrder, initialRoom.players.map(player => player.id).reverse());
  assert.deepEqual(initialRoom.current.banOrder, initialRoom.current.pickOrder.slice(0, 3));
  const turn = initialRoom.current.draftTurnId, wrong = initialRoom.current.banOrder[1], choices = available(f);
  const before = f.engine.serialize();
  assert.throws(() => f.act(sessionFor(f, wrong), 'stage_draft', { animalKey: choices[0], roles: [choices[1]], confirmed: true }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), before);
  const calls = f.calls();
  f.act(sessionFor(f, turn), 'stage_draft', { animalKey: choices[0], roles: [choices[1]], confirmed: true,
    draftRound: 2, draftPhase: 'ban' });
  assert.equal(f.calls() - calls, 1); assert.deepEqual(f.raw().current.lockedPickIds, [turn]);
  for (let index = 1; index < 3; index++) {
    const room = f.raw(), pick = available(f);
    f.act(sessionFor(f, room.current.draftTurnId), 'stage_draft', { animalKey: pick[0], roles: pick.slice(1, index + 2), confirmed: true });
  }
  assert.equal(f.raw().meta.phase, 'pick'); assert.equal(f.raw().current.draftTurnId, null);
  assert.equal(f.raw().current.lockedPickIds.length, 3); assert.deepEqual(f.raw().games, archive);
  assert.throws(() => f.act(f.judge, 'stageDraft', {}), { status: 400 });
});

test('crowd picks preserve staged locks, priority takeover clears stale ready, exact waiting list gates advance', () => {
  const f = setup(); laterRound(f); finishStages(f);
  const room = f.raw(), [high, low] = room.current.pickOrder.slice(3, 5), chosen = available(f)[0];
  f.act(sessionFor(f, low), 'pick', { animalKey: chosen });
  f.act(sessionFor(f, low), 'confirm_pick_animal', { expectedAnimalKey: chosen, draftRound: 2 });
  f.act(sessionFor(f, high), 'pick', { animalKey: chosen });
  assert.equal(f.raw().current.records.draft.picks[low], undefined); assert.equal(f.raw().current.records.draft.pickConfirmations[low], undefined);
  const locked = f.raw().current.lockedPickIds[0];
  assert.throws(() => f.act(sessionFor(f, low), 'pick', { animalKey: f.raw().current.records.draft.picks[locked] }), { status: 409 });
  for (const id of f.raw().current.pickOrder.slice(3)) if (!f.raw().current.records.draft.picks[id]) f.act(sessionFor(f, id), 'pick', { animalKey: available(f)[0] });
  const waiting = f.raw().current.pickOrder.slice(3), before = f.engine.serialize();
  assert.throws(() => f.act(f.judge, 'advance', { skipPickReadyPlayerIds: waiting.slice(1) }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), before);
  assert.equal(f.act(f.judge, 'advance', { skipPickReadyPlayerIds: waiting }).phase, 'pregame');
  assert.deepEqual(f.raw().current.records.decisions.pickReadinessOverride.playerIds, waiting);
});

test('locked eight-player roster survives a released seat through judge advance and God choice', () => {
  const f = setup(); laterRound(f); finishStages(f);
  for (const id of f.raw().current.pickOrder.slice(3)) f.act(sessionFor(f, id), 'pick', { animalKey: available(f)[0] });
  const leaver = f.raw().current.pickOrder.at(-1), session = sessionFor(f, leaver);
  f.act(session, 'leave');
  const raw = f.raw(), archived = structuredClone(raw.games), waiting = raw.players.filter(player => !raw.current.lockedPickIds.includes(player.id)).map(player => player.id);
  assert.equal(raw.players.length, 8); assert.equal(raw.players.find(player => player.id === leaver).seat, null);
  assert.equal(f.act(f.judge, 'advance', { skipPickReadyPlayerIds: waiting }).phase, 'pregame');
  const chosen = available(f)[0];
  f.act(f.judge, 'choose_god_role', { animalKey: chosen });
  assert.equal(f.raw().current.records.draft.godAnimalKey, chosen);
  assert.deepEqual(f.raw().games, archived);
});

test('God choice is an authenticated input only; ordinary animals cannot duplicate picked/banned roles except skunk', () => {
  const f = setup(); f.act(f.judge, 'draw');
  const player = f.raw().players[0], roleId = f.raw().current.records.draft.picks[player.id];
  assert.throws(() => f.act(f.players[0], 'choose_god_role', { animalKey: available(f)[0] }), { status: 403 });
  if (animalKeyOf(roleId) !== 'skunk') assert.throws(() => f.act(f.judge, 'choose_god_role', { animalKey: roleId }), { status: 409 });
  const state = f.engine.serialize();
  assert.throws(() => f.act(f.judge, 'choose_god_role', { animalKey: -1 }), { status: 400 });
  assert.deepEqual(f.engine.serialize(), state);
  const calls = f.calls(), saved = f.engine.serialize();
  f.engine.getRoom(f.room.id); f.engine.getPrivateRoom(f.room.id); f.engine.serialize();
  assert.equal(f.calls(), calls); assert.deepEqual(f.engine.serialize(), saved);
});
