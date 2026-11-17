import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { buildRoom, setStored, stored } from '#test/server/support/room-builder.mjs';

const at = '2026-11-08T08:00:00.000Z';
function setup(extra = {}) {
  let next = 0, calls = 0, code = 0;
  const engine = new RoomEngine({}, { now: () => at, id: () => `room-event-${++next}`, randomInt: () => 0,
    joinCodeRandomInt: max => code++ % max,
    derive: (set, input) => { calls++; return deriveScores(set, input); }, ...extra });
  const judge = engine.createSession({ name: 'Judge#100', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'Synthetic rooms', plannedRounds: 3 });
  const player = name => engine.createSession({ name, role: 'player' });
  const act = (session, type, payload = {}, id = room.id) => engine.action(id, session.token,
    { type, revision: engine.roomRevision(id), ...payload });
  return { engine, judge, room, player, act, calls: () => calls };
}

test('real session → room → join: trusted identities, short code, detached queries and one derivation per changed room', () => {
  const f = setup(), alice = f.player('Alice#1');
  assert.equal(f.room.phase, 'lobby'); assert.equal(f.room.workflowVersion, undefined);
  assert.match(f.room.joinCode, /^[A-Z0-9]{6}$/);
  assert.equal(f.engine.resolveRoomId(f.room.joinCode.toLowerCase()), f.room.id);
  const before = f.calls();
  const dto = f.act(alice, 'join', { seat: 1, role: 'judge' });
  assert.equal(f.calls() - before, 1);
  assert.equal(dto.players.length, 1); assert.equal(dto.players[0].name, 'Alice#1');
  assert.equal(dto.players[0].sessionToken, undefined);
  assert.equal(stored(f.engine.getPrivateRoom(f.room.id)).players[0].sessionToken, alice.token);
  assert.deepEqual(dto.totals, { [dto.players[0].id]: 0, [dto.god.id]: 0 });
  const state = f.engine.serialize(), queriesBefore = f.calls();
  f.engine.getRoom(f.room.id); f.engine.getPrivateRoom(f.room.id); f.engine.listRooms(); f.engine.serialize();
  assert.equal(f.calls(), queriesBefore); assert.deepEqual(f.engine.serialize(), state);
  const session = f.engine.session(alice.token); session.name = 'not committed';
  assert.equal(f.engine.session(alice.token).name, 'Alice#1');
  dto.players[0].name = 'also detached';
  assert.equal(stored(f.engine.getPrivateRoom(f.room.id)).players[0].name, 'Alice#1');
});

test('create validations and failed join preserve all sessions/rooms; payload role cannot grant judge access', () => {
  const f = setup(), alice = f.player('Alice#1'), bob = f.player('Bob#2');
  assert.throws(() => f.engine.createSession({ role: 'observer', name: 'Bad#1' }), { status: 400 });
  assert.throws(() => f.engine.createRoom(alice.token, { title: 'Forbidden' }), { status: 403 });
  assert.throws(() => f.engine.createRoom(f.judge.token, { title: '', baseScores: [] }), { status: 400 });
  f.act(alice, 'join', { seat: 1 });
  const state = f.engine.serialize();
  assert.throws(() => f.act(bob, 'join', { seat: 1 }), { status: 409 });
  assert.throws(() => f.act(alice, 'rename_room', { title: 'forged', role: 'judge' }), { status: 403 });
  assert.deepEqual(f.engine.serialize(), state);
});

test('seat movement swaps occupants and player cannot move or rename another real player', () => {
  const f = setup(), alice = f.player('Alice#1'), bob = f.player('Bob#2');
  f.act(alice, 'join', { seat: 1 }); f.act(bob, 'join', { seat: 2 });
  const [first, second] = stored(f.engine.getPrivateRoom(f.room.id)).players;
  f.act(alice, 'move_seat', { seat: 2 });
  assert.equal(stored(f.engine.getPrivateRoom(f.room.id)).players.find(p => p.id === first.id).seat, 2);
  assert.equal(stored(f.engine.getPrivateRoom(f.room.id)).players.find(p => p.id === second.id).seat, 1);
  assert.throws(() => f.act(alice, 'move_seat', { playerId: second.id, seat: 3 }), { status: 403 });
  assert.throws(() => f.act(alice, 'rename', { playerId: second.id, name: 'Forged#3' }), { status: 403 });
  f.act(f.judge, 'set_seat', { seat: 1, name: 'Renamed#4' });
  assert.equal(f.engine.session(bob.token).name, 'Renamed#4');
  assert.equal(stored(f.engine.getPrivateRoom(f.room.id)).players.find(p => p.id === second.id).name, 'Renamed#4');
});

test('lobby disconnect releases and remembers a seat; correct token rejoin restores identity, stale expiry is a no-op', () => {
  const f = setup(), alice = f.player('Alice#1'); f.act(alice, 'join', { seat: 1 });
  const original = stored(f.engine.getPrivateRoom(f.room.id)).players[0], state = f.engine.serialize();
  assert.equal(f.engine.expirePlayer(f.room.id, original.id, 'stale-token'), null);
  assert.deepEqual(f.engine.serialize(), state);
  const expired = f.engine.expirePlayer(f.room.id, original.id, alice.token);
  assert.equal(expired.players.length, 0);
  const departure = stored(f.engine.getPrivateRoom(f.room.id)).offlineDepartures[original.id];
  assert.equal(departure.playerSnapshot.sessionToken, undefined);
  f.act(alice, 'rejoin');
  const returned = stored(f.engine.getPrivateRoom(f.room.id)).players[0];
  assert.equal(returned.id, original.id); assert.equal(returned.seat, 1); assert.equal(returned.connected, true);
  assert.deepEqual(stored(f.engine.getPrivateRoom(f.room.id)).offlineDepartures, {});
});

test('intentional leave does not permit automatic recovery; auxiliary judge expiry cannot remove God owner', () => {
  const f = setup(), alice = f.player('Alice#1'); f.act(alice, 'join', { seat: 1 });
  f.act(alice, 'leave'); f.act(alice, 'rejoin');
  assert.equal(stored(f.engine.getPrivateRoom(f.room.id)).players.length, 0);
  const helper = f.engine.createSession({ name: 'Helper#2', role: 'judge' });
  f.act(helper, 'join_judge');
  const room = f.engine.getPrivateRoom(f.room.id), helperSeat = stored(room).judges.find(j => j.name === helper.name);
  assert.equal(f.engine.expireAuxiliaryJudge(f.room.id, stored(room).judges.find(j => j.name === f.judge.name).id), null);
  assert.ok(f.engine.expireAuxiliaryJudge(f.room.id, helperSeat.id));
  assert.equal(stored(f.engine.getPrivateRoom(f.room.id)).judges.some(j => j.id === helperSeat.id), false);
});

test('cross-room identity rename is all-or-nothing and updates same-name browser sessions but not player IDs', () => {
  const f = setup(), alice = f.player('Alice#1'), sameTab = f.player('Alice#1');
  const other = f.engine.createRoom(f.judge.token, { title: 'Second synthetic room' });
  f.act(alice, 'join', { seat: 1 }); f.act(alice, 'join', { seat: 2 }, other.id);
  const collision = f.player('Taken#8'); f.act(collision, 'join', { seat: 3 }, other.id);
  const state = f.engine.serialize();
  assert.throws(() => f.engine.updateSessionIdentity(alice.token, { name: 'Taken#8' }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), state);
  const ids = Object.values(state.rooms).map(r => stored(r).players.find(p => p.name === alice.name).id);
  const result = f.engine.updateSessionIdentity(alice.token, { name: 'Updated#9' });
  assert.equal(result.previousName, 'Alice#1'); assert.equal(result.session.requiresBattleTag, false);
  assert.equal(result.rooms.length, 2); assert.equal(f.engine.session(sameTab.token).name, 'Updated#9');
  assert.deepEqual(Object.values(f.engine.serialize().rooms).map(r => stored(r).players.find(p => p.name === 'Updated#9').id), ids);
});

test('failed public return rolls back creation/session changes and container state is never exposed mutable', () => {
  let armed = false;
  const f = setup({ publicRoom: room => { if (armed) throw new Error('synthetic-render-failure'); return structuredClone(room); } });
  const before = f.engine.serialize(); armed = true;
  assert.throws(() => f.engine.createRoom(f.judge.token, { title: 'Must roll back' }), /synthetic-render-failure/);
  assert.deepEqual(f.engine.serialize(), before);
});

function fullRoster(f) {
  const sessions = [];
  for (let seat = 1; seat <= 8; seat++) {
    const session = f.player(`Player${seat}#${seat}`); sessions.push(session); f.act(session, 'join', { seat });
  }
  return sessions;
}
function restorePhase(f, phase) {
  const saved = f.engine.serialize(), room = saved.rooms[f.room.id]; setStored(room, 'phase', phase);
  if (phase === 'draw') {
    const animals = ['deer', 'mouse', 'weasel', 'viper', 'flamingo', 'owl', 'peacock', 'wolf'];
    stored(room).draft.picks = Object.fromEntries(stored(room).players.map((player, index) => [player.id, animals[index]]));
    stored(room).draft.drawStartedAt = '2026-11-08T07:00:00.000Z';
  }
  f.engine.restore(saved); return f.engine.getPrivateRoom(f.room.id);
}

test('locked presence retains seat and records; exact token resumes without touching frozen archives', () => {
  const f = setup(), sessions = fullRoster(f); restorePhase(f, 'playing');
  const before = f.engine.getPrivateRoom(f.room.id), player = stored(before).players[0];
  f.engine.expirePlayer(f.room.id, player.id, sessions[0].token);
  const disconnected = f.engine.getPrivateRoom(f.room.id);
  assert.equal(stored(disconnected).players.length, 8); assert.equal(stored(disconnected).players[0].seat, 1);
  assert.equal(stored(disconnected).players[0].connected, false);
  assert.equal(f.engine.resumePlayer(f.room.id, player.id, 'stale'), null);
  f.engine.resumePlayer(f.room.id, player.id, sessions[0].token);
  assert.equal(stored(f.engine.getPrivateRoom(f.room.id)).players[0].connected, true);
  assert.deepEqual(stored(f.engine.getPrivateRoom(f.room.id)).games, stored(before).games);
});

test('finished metadata actions leave every archived result byte unchanged and do not derive', () => {
  const f = setup(), sessions = fullRoster(f), saved = f.engine.serialize(), room = saved.rooms[f.room.id];
  setStored(room, 'phase', 'finished'); const rankings = stored(room).players.map(player => player.id);
  const results = stored(room).players.map((player, index) => ({ playerId: player.id, rank: index + 1, finalScore: 8 - index }));
  setStored(room, 'games', [{ number: 1, records: structuredClone(stored(room).records), confirmedAt: at, rankings, results, skillTrace: [], godResult: null }]);
  const archive = structuredClone(stored(room).games); f.engine.restore(saved); const calls = f.calls();
  f.act(f.judge, 'rename_room', { title: 'Finished renamed' });
  f.act(sessions[0], 'rename', { name: 'FinishedPlayer#1' });
  assert.deepEqual(stored(f.engine.storedRoom(f.room.id)).games, archive); assert.equal(f.calls(), calls);
  assert.equal(stored(f.engine.getPrivateRoom(f.room.id)).title, 'Finished renamed');
});

test('replacement inherits frozen lineage totals, never writes an editable cumulative score', () => {
  const f = setup(), sessions = fullRoster(f), saved = f.engine.serialize(), room = saved.rooms[f.room.id];
  const original = stored(room).players[0]; setStored(room, 'phase', 'ban'); setStored(room, 'game', 2);
  const { decisions, declarations, draft, facts } = stored(buildRoom());
  setStored(room, 'games', [{ number: 1, records: { decisions, declarations, draft, facts }, confirmedAt: at, rankings: stored(room).players.map(player => player.id),
    results: stored(room).players.map((player, index) => ({ playerId: player.id, rank: index + 1, finalScore: 8 - index })),
    combatEvents: [], skillTrace: [], godResult: null }]);
  f.engine.restore(saved); f.act(sessions[0], 'leave');
  const newcomer = f.player('Replacement#9');
  assert.throws(() => f.act(newcomer, 'join', { seat: 1 }), { status: 409 });
  f.act(newcomer, 'join', { seat: 1, confirmInheritance: true, inheritPlayerId: original.id });
  const after = f.engine.getPrivateRoom(f.room.id), replacement = stored(after).players.find(player => player.name === newcomer.name);
  assert.equal(replacement.inheritedFromPlayerId, original.id); assert.ok(replacement.lineageIds.includes(original.id));
  assert.equal(after.totals[replacement.id], 8); assert.deepEqual(stored(after).games, stored(room).games);
});

test('judge companion test start fills only missing seats with atomic private sessions', () => {
  const f = setup({ formalSettlementGuard() {}, betaTestRoomsEnabled: true });
  const human = f.player('Human#1'); f.act(human, 'join', { seat: 1 });
  f.act(f.judge, 'start_beta_test');
  const room = f.engine.getPrivateRoom(f.room.id);
  assert.equal(stored(room).players.length, 8); assert.equal(stored(room).players.filter(player => player.testBot).length, 7);
  assert.equal(stored(room).players.find(player => !player.testBot).sessionToken, human.token);
  assert.ok(stored(room).players.filter(player => player.testBot).every(player => f.engine.session(player.sessionToken).role === 'player'));
  const snapshot = f.engine.serialize();
  assert.throws(() => f.act(human, 'start_beta_test'), { status: 403 });
  assert.deepEqual(f.engine.serialize(), snapshot);
});

test('synthetic restored draw refresh uses last projection, replays one debit and rejects another player declaration link', () => {
  const f = setup({ refreshAnimalEnabled: true }), sessions = fullRoster(f), before = restorePhase(f, 'draw');
  const own = stored(before).players[0], expectedAnimalKey = stored(before).draft.picks[own.id], operationId = 'room-refresh-operation-0001';
  const result = f.act(sessions[0], 'refresh_animal', { expectedAnimalKey, operationId });
  assert.notEqual(result.current.picks[own.id], expectedAnimalKey);
  f.act(sessions[0], 'refresh_animal', { expectedAnimalKey, operationId });
  const after = f.engine.getPrivateRoom(f.room.id);
  assert.equal(stored(after).draft.refreshes.length, 1); assert.equal(stored(after).draft.refreshes[0].cost, 1);
  const saved = f.engine.serialize(), raw = saved.rooms[f.room.id], other = stored(raw).players[1];
  stored(raw).declarations.uses.push(submittedUse({ id: 'deer-link', playerId: other.id, animalKey: 'deer', kind: 'use', payload: { targetId: own.id }, submittedAt: at }));
  stored(raw).decisions.declarationReviews.push({ id: 'deer-link', status: 'approved', reviewAuthority: 'human', approvedAt: at, resolvedAt: at, judgeUpdates: [] });
  stored(raw).draft.picks[other.id] = 'deer';
  f.engine.restore(saved);
  assert.equal(f.engine.animalRefreshAvailability(f.engine.getPrivateRoom(f.room.id), own.id).available, false);
  assert.throws(() => f.act(sessions[0], 'refresh_animal', { expectedAnimalKey: stored(raw).draft.picks[own.id], operationId: 'room-refresh-operation-0002' }), { status: 409 });
});

test('join-code entropy stays independent from fixed draft randomness and pure legacy authority helpers are available', () => {
  const f = setup({ joinCodeRandomInt: undefined, randomInt: max => max - 1 });
  const second = f.engine.createRoom(f.judge.token, { title: 'Independent short-code entropy' });
  assert.notEqual(second.joinCode, f.room.joinCode);
  assert.equal(f.engine.judge(f.engine.getPrivateRoom(f.room.id), f.engine.session(f.judge.token)), undefined);
  const alice = f.player('AuthorityPlayer#1'); f.act(alice, 'join', { seat: 1 });
  const raw = f.engine.getPrivateRoom(f.room.id);
  assert.equal(f.engine.ownedPlayer(raw, f.engine.session(alice.token)).id, stored(raw).players[0].id);
  assert.throws(() => f.engine.judge(raw, f.engine.session(alice.token)), { status: 403 });
});

test('automatic test-room creation gates site options and human creator role without fabricating a referee membership', () => {
  const f = setup({ formalSettlementGuard() {}, betaTestRoomsEnabled: true });
  const alice = f.player('Alice#1');
  const room = f.engine.createRoom(alice.token, { title: 'Synthetic automatic', settings: { betaTest: true } });
  const raw = f.engine.getPrivateRoom(room.id);
  assert.equal(stored(raw).hostName, alice.name); assert.equal(stored(raw).god.automatic, true);
  assert.deepEqual(stored(raw).judges, []); assert.equal(stored(raw).testRoom.enabled, true);
  assert.equal(stored(raw).testRoom.started, false);
  assert.equal(stored(raw).binding.boundPlayerId, null);
});
