import assert from 'node:assert/strict';
import test from 'node:test';
import { contractRoom, publicRoomSample } from '#test/server/support/public-room-contract.mjs';

function fixture(balance = 9, testRoom = false) {
  let time = Date.parse('2026-11-17T12:00:00Z');
  const s = contractRoom(testRoom ? { betaTest: true } : {}, { refreshAnimalEnabled: true,
    testRoomsEnabled: testRoom, ...(testRoom && { settlementGuard() {} }),
    now: () => new Date(time).toISOString(), refreshCoinBalance: () => balance, randomInt: max => max - 1 });
  s.act('draw');
  const page = who => s.engine.getRoomPage(s.roomId, who?.token);
  const row = (who, kind, id = '') => page(who).registrations.find(r => r.id === `draw:${kind}${id ? ':' + id : ''}`);
  const send = (who, { command }, data = {}) => s.act(command.type, { ...command.payload, ...data }, who);
  return { s, page, row, send, clock(value) { time = Date.parse(value); } };
}

test('抽签与刷新有真实服务端时间窗：定时只读重取，与准备、取消、裁判代离线及付费资格一致', () => {
  const { s, page, row, send, clock } = fixture();
  const [me, other, offline] = s.players, [a, b, c] = [s.id(0), s.id(1), s.id(2)];
  const initial = page(me).display.draw;
  assert.equal(initial.startedAt, '2026-11-17T12:00:00.000Z');
  assert.equal(initial.nextChangeAt, initial.revealAt);
  assert.equal(initial.serverNow, initial.startedAt);
  assert.equal(page(null).display.draw.nextChangeAt, null);
  assert.ok(!row(me, 'ready', a) && !row(me, 'refresh', a));
  assert.ok(row(s.judge, 'redraw').confirmation);
  const untouched = s.engine.serialize();
  clock(new Date(Date.parse(initial.revealAt) - 1).toISOString());
  assert.ok(!row(me, 'refresh', a));
  clock(initial.revealAt);
  assert.ok(row(me, 'refresh', a)?.confirmation);
  assert.equal(page(me).display.draw.nextChangeAt, null);
  assert.deepEqual(s.engine.serialize(), untouched);
  send(other, row(other, 'ready', b));
  s.engine.expirePlayer(s.roomId, c, offline.token);
  for (const [role, who] of [['judge', s.judge], ['player', me], ['observer', null]]) {
    const { display, registrations, control } = page(who);
    assert.equal(display.draw.seats.find(seat => seat.playerId === b).confirmed, true);
    assert.equal(!!display.draw.refresh, role === 'player');
    assert.equal(display.participants.find(p => p.id === a).animalKey === null, role === 'observer');
    assert.ok(!registrations.some(r => r.id === 'draw:redraw'));
    const work = registrations.filter(r => r.id.startsWith('draw:') || r.id === 'setup:god-role');
    publicRoomSample(`draw-phase-${role}`, { display: { stage: display.stage, roomId: display.roomId, gameNumber: display.gameNumber,
      viewingAs: display.viewingAs, participants: display.participants, draw: display.draw, symbiosis: display.symbiosis, referees: display.referees },
    registrations: work, control });
  }
  assert.ok(!row(s.judge, 'ready', a), '在线只能本人确认');
  send(s.judge, row(s.judge, 'ready', c));
  send(other, row(other, 'ready', b));
  assert.equal(page(null).display.participants.find(p => p.id === b).animalKey, null);
  const refresh = row(me, 'refresh', a);
  send(me, refresh, { operationId: 'draw-page-owner-refresh-0001' });
  const waiting = page(me).display.draw;
  assert.equal(waiting.refresh.remaining, 4);
  assert.equal(waiting.nextChangeAt, waiting.refresh.opensAt);
  assert.equal(Date.parse(waiting.nextChangeAt) - Date.parse(waiting.serverNow), 2800);
  assert.ok(!row(me, 'ready', a) && !row(me, 'refresh', a));
  assert.equal(page(null).display.draw.seats.find(seat => seat.playerId === a).refreshedAt, null);
  clock(waiting.nextChangeAt);
  assert.ok(row(me, 'ready', a));
  assert.notEqual(row(me, 'refresh', a).command.payload.expectedAnimalKey, refresh.command.payload.expectedAnimalKey);
});

test('余额为零或未取得余额时不发消费指令；有测试人机的房间与普通房间一样使用账户刷新币', () => {
  for (const [balance, testRoom] of [[0, false], [undefined, false], [0, true], [9, true]]) {
    const { s, page, row, clock } = fixture(balance === undefined ? null : balance, testRoom);
    const owner = s.players[0];
    clock(page(owner).display.draw.revealAt);
    const { refresh } = page(owner).display.draw;
    assert.equal(refresh.balance, balance ?? null, 'the wallet shows whatever the line-up');
    if (balance) {
      assert.equal(refresh.reason, null);
      const offer = row(owner, 'refresh', s.id(0));
      assert.equal(offer?.command.type, 'refresh_animal', 'a room with test bots offers the paid refresh too');
    } else {
      assert.ok(refresh.reason);
      assert.ok(!row(owner, 'refresh', s.id(0)));
    }
    assert.equal(page(s.judge).display.draw.refresh, null);
  }
});
