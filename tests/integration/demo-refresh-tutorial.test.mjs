import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoRooms } from '../../lib/demo-rooms.mjs';

function fixture() {
  let now = 0, seed = 29;
  const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
  const rooms = new DemoRooms({ now: () => now, random: max => Math.floor(random() * max) });
  const demo = rooms.create({ accountId: 'registered-tutorial-account' });
  const entry = rooms.rooms.get(demo.room.id);
  entry.controller.random = random;
  entry.engine.randomInt = max => Math.floor(random() * max);
  const act = payload => rooms.action(demo.room.id, demo.session.token, payload).room;
  const read = () => rooms.read(demo.room.id, demo.session.token).room;
  const next = room => act({ type: 'demo_next', guideKey: room.demo.guide.key });
  const tick = milliseconds => { now += milliseconds; return read(); };
  let room = act({ type: 'demo_mode', mode: 'player' });
  room = next(room);
  room = act({ type: 'join', seat: 7, revision: room.revision });
  room = act({ type: 'demo_fill' });
  for (let seat = 0; seat < 8; seat++) room = tick(2000);
  room = next(room);
  room = next(room);
  const refresh = (current, operationId = 'tutorial-real-refresh-once', expectedRoleId = current.current.picks[current.demo.viewerPlayerId]) =>
    act({ type: 'refresh_animal', operationId, expectedRoleId, revision: current.revision });
  const ready = (current, isReady = true) => act({ type: 'confirm_draw_animal', ready: isReady,
    expectedRoleId: current.current.picks[current.demo.viewerPlayerId], revision: current.revision });
  return { rooms, entry, act, next, tick, read, refresh, ready, room };
}

test('the first tutorial draw refreshes the actual visitor animal into a deer through formal actions and shared receipts', () => {
  const g = fixture();
  let room = g.room;
  const viewerId = room.demo.viewerPlayerId;
  const identities = room.players.map(player => ({ id: player.id, number: player.number, seat: player.seat, name: player.name }));
  const sessions = structuredClone(g.entry.engine.serialize().sessions);
  assert.equal(room.players.find(player => player.id === viewerId).number, 1);
  assert.equal(room.current.picks[viewerId], 2);
  assert.equal(Object.values(room.current.picks).includes(4), false, 'the deer stays available for the visitor');
  assert.equal(room.demo.guide.kind, 'refresh');
  assert.deepEqual(room.demo.refreshCoins, { balance: 2, simulated: true, clockOffsetMs: 0 });
  assert.equal(room.demo.automation.manual, true);
  assert.throws(() => g.next(room), { status: 409 }, 'the guide button cannot replace the actual refresh control');
  assert.throws(() => g.refresh(room), { status: 409 }, 'the first draw animation must finish');
  assert.throws(() => g.ready(room), { status: 409 }, 'the visitor must complete the refresh lesson');
  assert.throws(() => g.act({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  room = g.tick(7200);
  assert.equal(room.current.animalRefreshes.length, 0, 'polling never refreshes for the visitor');
  assert.equal(room.current.animalDrawConfirmed[viewerId], undefined);
  assert.equal(Object.keys(room.current.animalDrawConfirmed).length, 7, 'other simulated players use formal readiness');
  room = g.refresh(room);
  const receipt = structuredClone(room.current.animalRefreshes[0]);
  assert.equal(room.current.picks[viewerId], 4);
  assert.deepEqual(receipt, { operationId: 'tutorial-real-refresh-once', playerId: viewerId,
    fromRoleId: 2, toRoleId: 4, cost: 1, godSelectionReset: false, createdAt: receipt.createdAt });
  assert.equal(Date.parse(room.animalRefresh.opensAt), Date.parse(receipt.createdAt) + 2800);
  assert.equal(room.demo.refreshCoins.balance, 1);
  assert.equal(room.demo.guide.step, 'ready');
  assert.equal(room.demo.guide.roleId, 4);
  assert.equal(room.demo.guide.waiting, true);
  assert.equal(room.demo.guide.payload.revealUntil, Date.parse(receipt.createdAt) + 2800);
  const retry = g.refresh(room, receipt.operationId, 2);
  assert.deepEqual(retry.current.animalRefreshes, [receipt], 'a duplicate operation reuses its committed receipt');
  assert.equal(retry.demo.refreshCoins.balance, 1);
  assert.throws(() => g.ready(room), { status: 409 });
  assert.throws(() => g.next(room), { status: 409 });
  assert.equal(g.tick(2799).demo.guide.waiting, true);
  room = g.tick(1);
  assert.equal(room.demo.guide.waiting, false);
  room = g.ready(room);
  assert.equal(room.demo.guide.kind, 'god');
  assert.equal(room.current.animalDrawConfirmed[viewerId].confirmedBy, 'player');
  assert.deepEqual(room.players.map(player => ({ id: player.id, number: player.number, seat: player.seat, name: player.name })), identities);
  assert.deepEqual(g.entry.engine.serialize().sessions, sessions, 'refresh never creates real account sessions');
  assert.deepEqual(room.current.animalRefreshes, [receipt]);
  room = g.act({ type: 'demo_auto', automationKey: room.demo.automation.key });
  room = g.act({ type: 'demo_auto', automationKey: room.demo.automation.key });
  assert.equal(room.phase, 'pregame');
  assert.equal(room.demo.guide.kind, 'player');
  assert.equal(room.demo.guide.roleId, 4, 'the deer skill lesson uses the refreshed animal');
});

test('pause, reload and cancel readiness preserve the single tutorial refresh and require the actual ready button', () => {
  const g = fixture();
  let room = g.refresh(g.tick(7200));
  const receipt = structuredClone(room.current.animalRefreshes[0]);
  const viewerId = room.demo.viewerPlayerId;
  room = g.act({ type: 'demo_pause' });
  assert.equal(room.demo.automation, null);
  room = g.tick(10000);
  assert.throws(() => g.ready(room), { status: 409 });
  assert.deepEqual(room.current.animalRefreshes, [receipt]);
  assert.equal(room.demo.refreshCoins.balance, 1);
  room = g.act({ type: 'demo_resume' });
  room = g.read();
  assert.equal(room.demo.guide.step, 'ready');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.current.animalDrawConfirmed[viewerId], undefined);
  assert.throws(() => g.next(room), { status: 409 });
  room = g.ready(room);
  assert.equal(room.demo.guide.kind, 'god');
  for (let count = 0; count < 2; count++) {
    room = g.ready(room, false);
    assert.equal(room.current.animalDrawConfirmed[viewerId], undefined);
    assert.deepEqual(g.read().current.animalRefreshes, [receipt]);
    assert.equal(g.read().current.animalDrawConfirmed[viewerId], undefined, 'polling never readies the visitor');
    room = g.ready(room);
    assert.equal(room.current.animalDrawConfirmed[viewerId].confirmedBy, 'player');
  }
  assert.equal(room.current.picks[viewerId], 4);
  assert.equal(room.demo.refreshCoins.balance, 1);
  assert.throws(() => g.refresh(room, 'tutorial-real-refresh-again'), { status: 409 }, 'later lessons keep the refreshed deer');
});
