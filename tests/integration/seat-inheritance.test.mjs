import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';

function fixture(plannedRounds = 1) {
  const engine = new TournamentEngine({}, { joinCodeRandomInt: () => 0, randomInt: () => 0 });
  const judge = engine.createSession({ name: '空席裁判#1000', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: '空席继承测试', plannedRounds });
  return { engine, judge, roomId: room.id };
}
function revision(engine, id) { return engine.getPrivateRoom(id).revision; }
function action(engine, id, actor, type, payload = {}) {
  return engine.action(id, actor.token, { type, revision: revision(engine, id), ...payload });
}

test('automatic lobby departure leaves a visible seat history and requires confirmation to inherit', () => {
  const { engine, judge, roomId } = fixture();
  const original = engine.createSession({ name: '离线选手#1001', role: 'player' });
  action(engine, roomId, original, 'join', { seat: 1 });
  const old = engine.getPrivateRoom(roomId).players[0];
  engine.expirePlayer(roomId, old.id, old.sessionToken);
  let room = engine.getRoom(roomId);
  assert.equal(room.players.length, 0, 'automatic lobby departure still removes the active record');
  assert.equal(room.seatHistory['1'].name, original.name);
  assert.equal(room.seatHistory['1'].total, 0);
  const newcomer = engine.createSession({ name: '接替选手#1002', role: 'player' });
  assert.throws(() => action(engine, roomId, newcomer, 'join', { seat: 1 }), error => error.status === 409);
  room = action(engine, roomId, newcomer, 'join', {
    seat: 1, inheritPlayerId: room.seatHistory['1'].playerId, confirmInheritance: true,
  });
  assert.equal(room.players.length, 1);
  assert.equal(room.players[0].name, newcomer.name);
  assert.equal(room.players[0].seat, 1);
  assert.notEqual(room.players[0].id, old.id);
  assert.equal(room.totals[room.players[0].id], 0);
});

test('a disconnected locked seat stays reserved across rounds and may be replaced only after an explicit departure', () => {
  const { engine, judge, roomId } = fixture(2);
  const players = [];
  for (let seat = 1; seat <= 8; seat++) {
    const player = engine.createSession({ name: `席位${seat}#10${String(seat).padStart(2, '0')}`, role: 'player' });
    players.push(player);
    action(engine, roomId, player, 'join', { seat });
  }
  const privateRoom = engine.getPrivateRoom(roomId);
  privateRoom.phase = 'settlement';
  privateRoom.roundNumber = 1;
  privateRoom.current.rankings = privateRoom.players.map(player => player.id);
  privateRoom.current.skills = [];
  privateRoom.current.skillResults = [];
  privateRoom.current.adjustments = {};
  privateRoom.current.notes = {};
  privateRoom.current.postgameCombatChecks = [];
  privateRoom.current.postgameSkipped = true;
  privateRoom.revision += 1;
  const old = privateRoom.players.find(player => player.seat === 1);
  engine.expirePlayer(roomId, old.id, old.sessionToken);
  let room = engine.getPrivateRoom(roomId);
  room.phase = 'settlement';
  room.current.postgameSkipped = true;
  room.revision += 1;
  const committed = action(engine, roomId, judge, 'confirm_settlement');
  assert.equal(committed.phase, 'ban');
  assert.equal(committed.players.filter(player => player.seat).length, 8);
  assert.equal(committed.players.find(player => player.id === old.id).connected, false);
  assert.equal(committed.current.pickOrder.length, 8);
  assert.equal(committed.current.pickOrder.includes(old.id), true);
  const newcomer = engine.createSession({ name: '接替席位#1011', role: 'player' });
  assert.throws(() => action(engine, roomId, newcomer, 'join', { seat: 1 }), error => error.status === 409);
  const restored = action(engine, roomId, players[0], 'rejoin');
  assert.equal(restored.players.find(player => player.id === old.id).seat, 1);
  action(engine, roomId, players[0], 'leave');
  const departed = engine.getRoom(roomId);
  assert.equal(departed.seatHistory['1'].name, old.name);
  const joined = action(engine, roomId, newcomer, 'join', {
    seat: 1,
    inheritPlayerId: departed.seatHistory['1'].playerId,
    confirmInheritance: true,
  });
  assert.equal(joined.players.length, 8);
  assert.equal(joined.players.filter(player => player.seat).length, 8);
  assert.equal(joined.players.find(player => player.seat === 1).name, newcomer.name);
  assert.equal(joined.current.banOrder.length, 3, 'the fresh next-round draft is rebuilt for the replacement');
});

test('same-name rejoin keeps the original lobby seat without inheritance prompt', () => {
  const { engine, roomId } = fixture();
  const player = engine.createSession({ name: '原选手#1012', role: 'player' });
  action(engine, roomId, player, 'join', { seat: 2 });
  const old = engine.getPrivateRoom(roomId).players[0];
  engine.expirePlayer(roomId, old.id, old.sessionToken);
  const nextSession = engine.createSession({ name: player.name, role: 'player' });
  const room = action(engine, roomId, nextSession, 'rejoin');
  assert.equal(room.players[0].id, old.id);
  assert.equal(room.players[0].seat, 2);
  assert.equal(room.players[0].membership, 'active');
});
