import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';

function fixture({ filled = 1, locked = false } = {}) {
  const engine = new TournamentEngine({}, { randomInt: () => 0 });
  const judge = engine.createSession({ name: '恢复测试裁判', role: 'judge' });
  const player = engine.createSession({ name: '重新连接的选手', role: 'player' });
  const room = engine.createRoom(judge.token, { title: '断线自动恢复座位' });
  const action = (actor, type, payload = {}) => engine.action(room.id, actor.token, { type, revision: engine.getRoom(room.id).revision, ...payload });
  for (let seat = 1; seat <= filled; seat++) action(judge, 'set_seat', { seat, name: seat === 1 ? player.name : `同场选手${seat}` });
  action(player, 'join', { seat: 1 });
  if (locked) action(judge, 'begin_ban');
  const playerId = engine.getRoom(room.id).players.find(item => item.name === player.name).id;
  return { engine, judge, player, roomId: room.id, playerId, action, current: () => engine.getRoom(room.id), privateRoom: () => engine.getPrivateRoom(room.id) };
}

test('a disconnected lobby player returns to the original seat with the same identity and current ownership', () => {
  const h = fixture();
  assert.ok(h.engine.expirePlayer(h.roomId, h.playerId, h.player.token));
  assert.equal(h.current().players.length, 0);
  const next = h.engine.createSession({ name: h.player.name, role: 'player' });
  const room = h.action(next, 'rejoin');
  assert.equal(room.players.length, 1);
  assert.equal(room.players[0].id, h.playerId);
  assert.equal(room.players[0].seat, 1);
  assert.equal(room.players[0].membership, 'active');
  assert.equal(room.players[0].connected, true);
  assert.equal(h.engine.ownedPlayer(h.privateRoom(), next).id, h.playerId);
  assert.equal(room.lastMembershipChange.type, 'rejoin');
  assert.deepEqual(h.privateRoom().offlineDepartures, {});
});

test('disconnect recovery preserves locked numbers, roles, totals, skills and complete round history', () => {
  const h = fixture({ filled: 8, locked: true });
  const original = h.privateRoom();
  original.phase = 'playing';
  original.players.find(item => item.id === h.playerId).number = 5;
  original.current.picks[h.playerId] = 17;
  original.current.rankings[7] = h.playerId;
  original.current.adjustments[h.playerId] = 2;
  original.current.notes[h.playerId] = '裁判登记';
  original.current.skills.push({ id: 'retained-skill', playerId: h.playerId, roleId: 17, status: 'rejected', payload: { targetIds: ['a', 'b', 'c'] } });
  original.totals[h.playerId] = 19.5;
  original.rounds.push({ number: 1, picks: { [h.playerId]: 9 }, results: [{ playerId: h.playerId, finalScore: 19.5 }] });
  // Reconcile passive uses before taking the preserved gameplay snapshot.
  h.action(h.judge, 'rename_room', { title: original.title });
  const before = structuredClone(h.privateRoom());
  h.engine.expirePlayer(h.roomId, h.playerId, h.player.token);
  const offline = h.current().players.find(item => item.id === h.playerId);
  assert.equal(offline.membership, 'active');
  assert.equal(offline.seat, 1);
  assert.equal(offline.connected, false);
  const next = h.engine.createSession({ name: h.player.name, role: 'player' });
  const room = h.action(next, 'rejoin');
  assert.equal(room.players.find(item => item.id === h.playerId).number, 5);
  assert.equal(room.players.find(item => item.id === h.playerId).seat, 1);
  assert.deepEqual(room.current.picks, before.current.picks);
  assert.deepEqual(room.current.skills, before.current.skills);
  assert.deepEqual(room.current.rankings, before.current.rankings);
  assert.deepEqual(room.totals, before.totals);
  assert.deepEqual(room.rounds, before.rounds);
});

test('a occupied former seat falls back to an empty seat without moving anyone else', () => {
  const h = fixture({ filled: 2 });
  h.engine.expirePlayer(h.roomId, h.playerId, h.player.token);
  const other = h.current().players[0];
  h.action(h.judge, 'move_seat', { playerId: other.id, seat: 1 });
  const room = h.action(h.player, 'rejoin', { seat: 1 });
  assert.equal(room.players.find(item => item.id === h.playerId).seat, 2);
  assert.equal(room.players.find(item => item.id === other.id).seat, 1);
});

test('a full room leaves a disconnected lobby entrant watching, then permits recovery after a seat opens', () => {
  const h = fixture({ filled: 8 });
  h.engine.expirePlayer(h.roomId, h.playerId, h.player.token);
  const replacement = h.engine.createSession({ name: '新的入座选手', role: 'player' });
  const history = h.current().seatHistory['1'];
  h.action(replacement, 'join', { seat: 1, inheritPlayerId: history.playerId, confirmInheritance: true });
  const before = h.current();
  assert.deepEqual(h.action(h.player, 'rejoin'), before);
  assert.equal(h.privateRoom().offlineDepartures[h.playerId], undefined);
  h.action(replacement, 'leave');
  assert.equal(h.action(h.player, 'rejoin').players.some(item => item.id === h.playerId), false);
});

test('an old lobby entrant remains a spectator if the replacement roster has already started', () => {
  const h = fixture({ filled: 8 });
  h.engine.expirePlayer(h.roomId, h.playerId, h.player.token);
  const replacement = h.engine.createSession({ name: '正式名单新选手', role: 'player' });
  const history = h.current().seatHistory['1'];
  h.action(replacement, 'join', { seat: 1, inheritPlayerId: history.playerId, confirmInheritance: true });
  h.action(h.judge, 'begin_ban');
  const before = h.current();
  assert.deepEqual(h.action(h.player, 'rejoin'), before);
  assert.equal(h.current().players.some(item => item.id === h.playerId), false);
});

for (const locked of [false, true]) {
  for (const type of ['leave', 'kick']) {
    test(`intentional ${type} does not auto-seat in a ${locked ? 'locked' : 'lobby'} room even with a forged offline reason`, () => {
      const h = fixture({ filled: locked ? 8 : 1, locked });
      h.action(type === 'kick' ? h.judge : h.player, type, { playerId: h.playerId, reason: 'offline', automatic: true });
      const before = h.current();
      const next = h.engine.createSession({ name: h.player.name, role: 'player' });
      assert.deepEqual(h.action(next, 'rejoin'), before);
      assert.equal(h.privateRoom().offlineDepartures?.[h.playerId], undefined);
    });
  }
}

test('kicking an offline player clears recovery permission without erasing tournament records', () => {
  const h = fixture({ filled: 8, locked: true });
  h.engine.expirePlayer(h.roomId, h.playerId, h.player.token);
  h.action(h.judge, 'kick', { playerId: h.playerId });
  const before = h.current();
  assert.deepEqual(h.action(h.player, 'rejoin'), before);
  assert.equal(h.privateRoom().offlineDepartures?.[h.playerId], undefined);
  assert.equal(h.current().players.find(item => item.id === h.playerId).membership, 'kicked');
});

test('an existing named seat can be reclaimed without a seat argument and repeated recovery is idempotent', () => {
  const h = fixture({ filled: 8, locked: true });
  const next = h.engine.createSession({ name: h.player.name, role: 'player' });
  const room = h.action(next, 'rejoin');
  assert.equal(room.players.find(item => item.id === h.playerId).seat, 1);
  assert.equal(h.engine.ownedPlayer(h.privateRoom(), next).id, h.playerId);
  assert.throws(() => h.engine.ownedPlayer(h.privateRoom(), h.player), /请先以选手身份/);
  assert.deepEqual(h.action(next, 'rejoin'), room);
});

test('new names and judges cannot use recovery to create player seats', () => {
  const h = fixture();
  const observer = h.engine.createSession({ name: '尚未入座的选手', role: 'player' });
  const before = h.current();
  assert.deepEqual(h.action(observer, 'rejoin', { seat: 2, playerId: h.playerId, offline: true }), before);
  assert.throws(() => h.action(h.judge, 'rejoin'), /请选择选手身份/);
});

test('finished rooms never claim or recover seats automatically', () => {
  for (const offline of [false, true]) {
    const h = fixture({ filled: 8, locked: true });
    if (offline) h.engine.expirePlayer(h.roomId, h.playerId, h.player.token);
    h.privateRoom().phase = 'finished';
    const before = h.current();
    const next = h.engine.createSession({ name: h.player.name, role: 'player' });
    assert.deepEqual(h.action(next, 'rejoin'), before);
    assert.notEqual(h.privateRoom().players.find(item => item.id === h.playerId).sessionToken, next.token);
  }
});

test('stale or forged expiry calls never remove a current player and a timeout cannot expire a replacement session', () => {
  const h = fixture();
  const before = h.current();
  for (const token of [undefined, null, '', 'wrong-token']) assert.equal(h.engine.expirePlayer(h.roomId, h.playerId, token), null);
  assert.equal(h.engine.expirePlayer(h.roomId, 'wrong-player', h.player.token), null);
  assert.deepEqual(h.current(), before);
  const next = h.engine.createSession({ name: h.player.name, role: 'player' });
  h.action(next, 'rejoin');
  assert.equal(h.engine.expirePlayer(h.roomId, h.playerId, h.player.token), null);
  assert.equal(h.privateRoom().players[0].sessionToken, next.token);
  assert.ok(h.engine.expirePlayer(h.roomId, h.playerId, next.token));
  assert.equal(h.engine.expirePlayer(h.roomId, h.playerId, next.token), null);
});

test('disconnected identity and original seat survive engine restart without publishing recovery data or tokens', () => {
  for (const locked of [false, true]) {
    const h = fixture({ filled: locked ? 8 : 1, locked });
    h.engine.expirePlayer(h.roomId, h.playerId, h.player.token);
    const departure = h.privateRoom().offlineDepartures?.[h.playerId];
    if (locked) {
      assert.equal(departure, undefined);
      assert.equal(h.current().players[0].membership, 'active');
      assert.equal(h.current().players[0].connected, false);
    } else {
      assert.equal(JSON.stringify(departure).includes('sessionToken'), false);
      assert.equal(JSON.stringify(departure).includes(h.player.token), false);
    }
    assert.equal(Object.hasOwn(h.current(), 'offlineDepartures'), false);
    const engine = new TournamentEngine(h.engine.serialize());
    const next = engine.createSession({ name: h.player.name, role: 'player' });
    const room = engine.action(h.roomId, next.token, { type: 'rejoin', revision: engine.getRoom(h.roomId).revision });
    assert.equal(room.players.find(item => item.id === h.playerId).seat, 1);
    assert.equal(engine.ownedPlayer(engine.getPrivateRoom(h.roomId), next).id, h.playerId);
    assert.equal(JSON.stringify(room).includes('sessionToken'), false);
    assert.equal(Object.hasOwn(room, 'offlineDepartures'), false);
  }
});

test('judge restoration and manual re-registration supersede old recovery data safely', () => {
  const h = fixture({ filled: 8, locked: true });
  h.action(h.player, 'leave');
  h.action(h.judge, 'restore_player', { playerId: h.playerId, seat: 1 });
  assert.equal(h.privateRoom().offlineDepartures?.[h.playerId], undefined);
  assert.equal(h.action(h.player, 'rejoin').players.find(item => item.id === h.playerId).seat, 1);

  const lobby = fixture();
  lobby.engine.expirePlayer(lobby.roomId, lobby.playerId, lobby.player.token);
  lobby.action(lobby.judge, 'set_seat', { name: lobby.player.name, seat: 3 });
  const registered = lobby.current().players[0];
  assert.notEqual(registered.id, lobby.playerId);
  assert.equal(lobby.privateRoom().offlineDepartures[lobby.playerId], undefined);
  const room = lobby.action(lobby.player, 'rejoin');
  assert.equal(room.players.length, 1);
  assert.equal(room.players[0].id, registered.id);
  assert.equal(room.players[0].seat, 3);
});

test('manual join after a disconnection uses the saved lobby identity and consumes its recovery record', () => {
  const h = fixture();
  h.engine.expirePlayer(h.roomId, h.playerId, h.player.token);
  const room = h.action(h.player, 'join', { seat: 4 });
  assert.equal(room.players[0].id, h.playerId);
  assert.equal(room.players[0].seat, 4);
  assert.equal(h.privateRoom().offlineDepartures[h.playerId], undefined);
});

test('recovery requires a current room revision and remains atomic on a stale client request', () => {
  const h = fixture();
  const revision = h.current().revision;
  h.engine.expirePlayer(h.roomId, h.playerId, h.player.token);
  const before = h.current();
  assert.throws(() => h.engine.action(h.roomId, h.player.token, { type: 'rejoin', revision }), /房间已更新/);
  assert.deepEqual(h.current(), before);
  assert.ok(h.privateRoom().offlineDepartures[h.playerId]);
});

test('an offline locked player reconnects through the same token without changing identity or tournament data', () => {
  const h = fixture({ filled: 8, locked: true });
  const before = h.current();
  h.engine.expirePlayer(h.roomId, h.playerId, h.player.token);
  assert.equal(h.engine.resumePlayer(h.roomId, h.playerId, 'wrong-token'), null);
  const resumed = h.engine.resumePlayer(h.roomId, h.playerId, h.player.token);
  assert.equal(resumed.players.find(player => player.id === h.playerId).connected, true);
  assert.deepEqual(resumed.current, before.current);
  assert.deepEqual(resumed.players, before.players);
  assert.equal(h.engine.resumePlayer(h.roomId, h.playerId, h.player.token), null);
  h.action(h.judge, 'kick', { playerId: h.playerId });
  assert.equal(h.engine.resumePlayer(h.roomId, h.playerId, h.player.token), null);
});

test('loading an older locked automatic departure restores its seat while intentional departures stay released', () => {
  const h = fixture({ filled: 8, locked: true });
  const state = h.engine.serialize();
  const room = state.rooms[h.roomId];
  const player = room.players.find(item => item.id === h.playerId);
  const { sessionToken, ...snapshot } = structuredClone(player);
  room.offlineDepartures = { [player.id]: { playerId: player.id, name: player.name, seat: player.seat, playerSnapshot: snapshot, total: 0 } };
  Object.assign(player, { membership: 'left', seat: null, connected: false, sessionToken: null });
  const voluntary = room.players[1];
  Object.assign(voluntary, { membership: 'left', seat: null, connected: false, sessionToken: null });
  const kicked = room.players[2];
  Object.assign(kicked, { membership: 'kicked', seat: null, connected: false, sessionToken: null });
  const restored = new TournamentEngine(state);
  const current = restored.getRoom(h.roomId);
  const repaired = current.players.find(item => item.id === player.id);
  assert.equal(repaired.membership, 'active');
  assert.equal(repaired.seat, 1);
  assert.equal(repaired.connected, false);
  assert.equal(current.players.find(item => item.id === voluntary.id).membership, 'left');
  assert.equal(current.players.find(item => item.id === kicked.id).membership, 'kicked');
  assert.deepEqual(restored.getPrivateRoom(h.roomId).current, room.current);
  assert.equal(restored.getPrivateRoom(h.roomId).offlineDepartures[player.id], undefined);
  assert.equal(restored.action(h.roomId, h.player.token, { type: 'rejoin', revision: current.revision }).players.find(item => item.id === player.id).connected, true);
});

test('judge can confirm and reroll an existing draw even when a locked entrant has voluntarily released their seat', () => {
  const h = fixture({ filled: 8, locked: true });
  h.action(h.player, 'leave');
  assert.equal(h.current().players.find(item => item.id === h.playerId).membership, 'left');
  const rerolled = h.action(h.judge, 'draw');
  assert.equal(rerolled.players.length, 8);
  assert.equal(Object.keys(rerolled.current.picks).length, 8);
  assert.equal(h.action(h.judge, 'advance').phase, 'pregame');
});
