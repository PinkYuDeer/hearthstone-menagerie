import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from '../../server.mjs';

async function harness(t, { presenceGraceMs = 100, engineOptions = {} } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-presence-'));
  const dataFile = join(directory, 'rooms.json');
  let server;
  let base;
  const controllers = new Set();
  async function start() {
    server = await createServer({ authEnabled: false, dataFile, persistenceMode: 'legacy', presenceGraceMs, engineOptions: { randomInt: () => 0, godWorkflowVersion: 1, draftWorkflowVersion: 2, ...engineOptions } });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() {
    if (!server?.listening) return;
    server.closeEventStreams();
    for (const controller of controllers) controller.abort();
    controllers.clear();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  async function api(path, { method = 'GET', token, body, status = 200 } = {}) {
    const response = await fetch(`${base}${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const result = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(result)}`);
    return result;
  }
  const session = (name, role = 'player') => api('/api/session', { method: 'POST', body: { name: name.includes('#') ? name : `${name}#1000`, role }, status: 201 });
  const room = async id => (await api(`/api/rooms/${id}`)).room;
  async function action(id, actor, type, payload = {}) {
    const current = await room(id);
    return api(`/api/rooms/${id}/actions`, { method: 'POST', token: actor.token, body: { type, revision: current.revision, ...payload } });
  }
  async function events(id, actor) {
    const controller = new AbortController();
    controllers.add(controller);
    const response = await fetch(`${base}/api/rooms/${id}/events?token=${encodeURIComponent(actor.token)}`, { signal: controller.signal });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const initial = new TextDecoder().decode((await reader.read()).value);
    assert.match(initial, /data: \{"room":/);
    return {
      initial,
      close() { controller.abort(); controllers.delete(controller); },
      async next() { const part = await reader.read(); return { done: part.done, text: new TextDecoder().decode(part.value) }; },
    };
  }
  async function waitFor(id, predicate) {
    const limit = Date.now() + 2000;
    do {
      const current = await room(id);
      if (predicate(current)) return current;
      await delay(10);
    } while (Date.now() < limit);
    assert.fail('presence state did not reach its expected result');
  }
  async function waitPersisted(id, predicate) {
    const limit = Date.now() + 2000;
    do {
      const current = JSON.parse(await readFile(dataFile, 'utf8')).rooms[id];
      if (predicate(current)) return current;
      await delay(10);
    } while (Date.now() < limit);
    assert.fail('presence change did not finish persisting');
  }
  return { api, session, room, action, events, waitFor, waitPersisted, start, stop, dataFile, presenceGraceMs, get server() { return server; } };
}

async function fixture(h, { manualSeats = 0, plannedRounds = 1 } = {}) {
  const judge = await h.session('在线裁判', 'judge');
  const player = await h.session('在线选手');
  const { room } = await h.api('/api/rooms', { method: 'POST', token: judge.token, body: { title: '在线状态测试', plannedRounds }, status: 201 });
  for (let seat = 1; seat <= manualSeats; seat++) await h.action(room.id, judge, 'set_seat', { seat, name: seat === 1 ? player.name : `手动登记${seat}#1000` });
  await h.action(room.id, player, 'join', { seat: 1 });
  return { id: room.id, judge, player, playerId: (await h.room(room.id)).players.find(p => p.name === player.name).id };
}

async function judgeFixture(h) {
  const god = await h.session('常驻上帝', 'judge');
  const helper = await h.session('辅助裁判', 'judge');
  const { room } = await h.api('/api/rooms', { method: 'POST', token: god.token, body: { title: '裁判席在线测试' }, status: 201 });
  await h.action(room.id, helper, 'join_judge');
  return { id: room.id, god, helper, helperId: (await h.room(room.id)).judges.find((judge) => judge.name === helper.name).id };
}

test('God stays registered offline while an auxiliary judge without a room stream expires', async t => {
  const h = await harness(t);
  const game = await judgeFixture(h);
  const before = await h.room(game.id);
  const departed = await h.waitFor(game.id, room => room.judges.length === 1);
  assert.equal(departed.judges[0].name, game.god.name);
  assert.equal(departed.lastJudgeChange.judgeId, game.helperId);
  assert.deepEqual(departed.god, before.god);
  assert.deepEqual(departed.totals, before.totals);
  assert.deepEqual(departed.current, before.current);
  assert.deepEqual(departed.rounds, before.rounds);
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).judges.length, 1);
  await h.waitPersisted(game.id, room => room.judges.length === 1);
  await h.api(`/api/rooms/${game.id}/actions`, { method: 'POST', token: game.helper.token, body: { type: 'rename_room', title: '已经离场', revision: departed.revision }, status: 403 });
});

test('a finished tournament retains its auxiliary roster through disconnect and restart', async t => {
  const h=await harness(t);
  const game=await judgeFixture(h);
  const room=h.server.tournamentEngine.getPrivateRoom(game.id);
  room.phase='finished';
  const stream=await h.events(game.id,game.helper);
  await h.action(game.id,game.god,'rename_room',{title:'完赛裁判留档'});
  stream.close();
  await delay(h.presenceGraceMs*2);
  assert.ok((await h.room(game.id)).judges.some(judge=>judge.id===game.helperId));
  await h.stop();await h.start();
  await delay(h.presenceGraceMs*2);
  assert.ok((await h.room(game.id)).judges.some(judge=>judge.id===game.helperId));
});

test('auxiliary departure starts only when the final room tab closes and broadcasts after persistence', async t => {
  const h = await harness(t);
  const game = await judgeFixture(h);
  const observer = await h.events(game.id, game.god);
  const first = await h.events(game.id, game.helper);
  const second = await h.events(game.id, game.helper);
  first.close();
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).judges.length, 2);
  second.close();
  const departed = await h.waitFor(game.id, room => room.judges.length === 1);
  const notification = await observer.next();
  assert.match(notification.text, /"lastJudgeChange":\{"type":"leave"/);
  assert.equal(JSON.parse(await readFile(h.dataFile, 'utf8')).rooms[game.id].judges.length, 1);
  assert.equal(departed.god.name, game.god.name);
});

test('a short auxiliary refresh cancels departure without changing membership identity', async t => {
  const h = await harness(t);
  const game = await judgeFixture(h);
  const first = await h.events(game.id, game.helper);
  first.close();
  await delay(20);
  const resumed = await h.events(game.id, game.helper);
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).judges.find(judge => judge.name === game.helper.name).id, game.helperId);
  resumed.close();
  await h.waitFor(game.id, room => room.judges.length === 1);
});

test('different judge sessions share the stable auxiliary seat until their last room stream closes', async t => {
  const h = await harness(t);
  const game = await judgeFixture(h);
  const first = await h.events(game.id, game.helper);
  const otherSession = await h.session(game.helper.name, 'judge');
  await h.action(game.id, otherSession, 'join_judge');
  const second = await h.events(game.id, otherSession);
  second.close();
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).judges.find(judge => judge.name === game.helper.name).id, game.helperId);
  first.close();
  await h.waitFor(game.id, room => room.judges.length === 1);
});

test('a judge observing before joining becomes present only after registration and can rejoin after departure', async t => {
  const h = await harness(t);
  const god = await h.session('观察房上帝', 'judge');
  const helper = await h.session('观察房辅助', 'judge');
  const { room } = await h.api('/api/rooms', { method: 'POST', token: god.token, body: { title: '先看再加入' }, status: 201 });
  const connection = await h.events(room.id, helper);
  assert.equal((await h.room(room.id)).judges.length, 1);
  await h.action(room.id, helper, 'join_judge');
  const oldId = (await h.room(room.id)).judges.find(judge => judge.name === helper.name).id;
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(room.id)).judges.length, 2);
  connection.close();
  await h.waitFor(room.id, current => current.judges.length === 1);
  await h.action(room.id, helper, 'join_judge');
  const resumed = await h.events(room.id, helper);
  const freshId = (await h.room(room.id)).judges.find(judge => judge.name === helper.name).id;
  assert.notEqual(freshId, oldId);
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(room.id)).judges.length, 2);
  resumed.close();
});

test('transferring God cancels the recipient departure and starts a grace period for the offline former God', async t => {
  const h = await harness(t);
  const game = await judgeFixture(h);
  const helper = await h.events(game.id, game.helper);
  helper.close();
  await delay(20);
  const before = await h.room(game.id);
  await h.action(game.id, game.god, 'transfer_god', { judgeName: game.helper.name });
  const departed = await h.waitFor(game.id, room => room.judges.length === 1);
  assert.equal(departed.god.name, game.helper.name);
  assert.equal(departed.god.id, before.god.id);
  assert.equal(departed.judges[0].name, game.helper.name);
  assert.deepEqual(departed.totals, before.totals);
  assert.deepEqual(departed.current, before.current);
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).judges.length, 1, 'the offline new God never expires');
  await h.api(`/api/rooms/${game.id}/actions`, { method: 'POST', token: game.god.token, body: { type: 'rename_room', title: '旧创建者不能自动授权', revision: departed.revision }, status: 403 });
  await h.stop();
  await h.start();
  assert.deepEqual((await h.room(game.id)).judges, departed.judges, 'server restoration never re-enrolls the former creator');
});

test('the former God retains an auxiliary seat while any of their room tabs remains connected', async t => {
  const h = await harness(t);
  const game = await judgeFixture(h);
  const godConnection = await h.events(game.id, game.god);
  const helperConnection = await h.events(game.id, game.helper);
  await h.action(game.id, game.god, 'transfer_god', { judgeName: game.helper.name });
  helperConnection.close();
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).judges.length, 2);
  godConnection.close();
  await h.waitFor(game.id, room => room.judges.length === 1 && room.judges[0].name === game.helper.name);
});

test('old observing streams cannot preserve a new same-name judge registration after membership was revoked', async t => {
  const h = await harness(t);
  const game = await judgeFixture(h);
  const oldStream = await h.events(game.id, game.helper);
  // Simulate a committed membership removal while an obsolete observing
  // connection is still alive, then drive the normal committed synchronization.
  h.server.tournamentEngine.expireAuxiliaryJudge(game.id, game.helperId);
  await h.action(game.id, game.god, 'rename_room', { title: '旧连接已撤销' });
  await h.action(game.id, game.helper, 'join_judge');
  const fresh = await h.events(game.id, game.helper);
  const freshId = (await h.room(game.id)).judges.find(judge => judge.name === game.helper.name).id;
  assert.notEqual(freshId, game.helperId);
  fresh.close();
  const departed = await h.waitFor(game.id, room => room.judges.length === 1);
  assert.equal(departed.lastJudgeChange.judgeId, freshId);
  oldStream.close();
});

test('restart expires stale auxiliary registrations, preserves God, and permits auxiliary reconnection', async t => {
  const h = await harness(t);
  const game = await judgeFixture(h);
  await h.events(game.id, game.helper);
  await h.stop();
  await h.start();
  const resumed = await h.events(game.id, game.helper);
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).judges.length, 2);
  assert.equal((await h.room(game.id)).judges.find(judge => judge.name === game.helper.name).id, game.helperId);
  await h.stop();
  await h.start();
  const departed = await h.waitFor(game.id, room => room.judges.length === 1);
  assert.equal(departed.god.name, game.god.name);
  assert.equal(departed.judges[0].name, game.god.name);
  resumed.close();
});

test('shutdown cancels auxiliary timers and preserves the registered roster without an artificial leave', async t => {
  const h = await harness(t);
  const game = await judgeFixture(h);
  const connected = await h.events(game.id, game.helper);
  const before = await h.room(game.id);
  await h.stop();
  connected.close();
  await delay(h.presenceGraceMs * 2);
  const state = JSON.parse(await readFile(h.dataFile, 'utf8')).rooms[game.id];
  assert.equal(state.revision, before.revision);
  assert.deepEqual(state.judges.map(({ id, name, joinedAt }) => ({ id, name, joinedAt })), before.judges);
  assert.equal(state.lastJudgeChange, undefined);
});

test('only the final player tab disconnect starts automatic departure, which persists and broadcasts', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  const judgeEvents = await h.events(game.id, game.judge);
  const first = await h.events(game.id, game.player);
  const second = await h.events(game.id, game.player);
  first.close();
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).players[0].id, game.playerId);
  second.close();
  const current = await h.waitFor(game.id, room => room.players.length === 0);
  assert.equal(current.lastMembershipChange.type, 'disconnect');
  assert.equal(current.lastMembershipChange.playerId, game.playerId);
  const notification = await judgeEvents.next();
  assert.match(notification.text, /"type":"disconnect"/);
  assert.equal(JSON.parse(await readFile(h.dataFile, 'utf8')).rooms[game.id].players.length, 0);
});

test('a player reconnect within the grace window cancels departure', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  const first = await h.events(game.id, game.player);
  first.close();
  await delay(20);
  const resumed = await h.events(game.id, game.player);
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).players[0].membership, 'active');
  resumed.close();
  await h.waitFor(game.id, room => room.players.length === 0);
});

test('a player returning after automatic lobby departure reclaims the same original seat through the recovery API', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  const connected = await h.events(game.id, game.player);
  connected.close();
  const departed = await h.waitFor(game.id, room => room.players.length === 0);
  assert.equal(departed.lastMembershipChange.type, 'disconnect');
  assert.equal(Object.hasOwn(departed, 'offlineDepartures'), false);
  const next = await h.session(game.player.name);
  const observing = await h.events(game.id, next);
  const { room } = await h.action(game.id, next, 'rejoin');
  assert.equal(room.players[0].id, game.playerId);
  assert.equal(room.players[0].seat, 1);
  assert.equal(JSON.stringify(room).includes('sessionToken'), false);
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).players[0].membership, 'active');
  observing.close();
});

test('saved automatic departure survives server restart and recovery never publishes its private record', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  await h.waitFor(game.id, room => room.players.length === 0);
  const saved = await h.waitPersisted(game.id, room => !!room.offlineDepartures?.[game.playerId]);
  assert.equal(saved.offlineDepartures[game.playerId].seat, 1);
  assert.equal(Object.hasOwn(saved.offlineDepartures[game.playerId].playerSnapshot, 'sessionToken'), false);
  await h.stop();
  await h.start();
  const next = await h.session(game.player.name);
  const stream = await h.events(game.id, next);
  assert.equal(stream.initial.includes('offlineDepartures'), false);
  const { room } = await h.action(game.id, next, 'rejoin');
  assert.equal(room.players[0].id, game.playerId);
  assert.equal(room.players[0].seat, 1);
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).players[0].id, game.playerId);
  const persisted = await h.waitPersisted(game.id, item => item.players[0]?.sessionToken === next.token);
  assert.equal(persisted.offlineDepartures[game.playerId], undefined);
  stream.close();
});

test('locked-roster recovery retains tournament records and binds a fresh room stream to the original player identity', async t => {
  const h = await harness(t);
  const game = await fixture(h, { manualSeats: 8 });
  const first = await h.events(game.id, game.player);
  await h.action(game.id, game.judge, 'begin_ban');
  const before = await h.room(game.id);
  first.close();
  const offline = await h.waitFor(game.id, room => room.players.find(item => item.id === game.playerId)?.connected === false);
  assert.equal(offline.players.find(item => item.id === game.playerId).membership, 'active');
  assert.equal(offline.players.find(item => item.id === game.playerId).seat, 1);
  const next = await h.session(game.player.name);
  const stream = await h.events(game.id, next);
  const { room } = await h.action(game.id, next, 'rejoin');
  const restored = room.players.find(item => item.id === game.playerId);
  assert.equal(restored.seat, 1);
  assert.equal(restored.membership, 'active');
  assert.deepEqual(room.current, before.current);
  assert.deepEqual(room.totals, before.totals);
  assert.deepEqual(room.rounds, before.rounds);
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).players.find(item => item.id === game.playerId).membership, 'active');
  stream.close();
});

for (const plannedRounds of [1, 3]) test(`all eight disconnected players remain registered through settlement ${plannedRounds === 1 ? 'at the end of the event' : 'into the next draft and reconnect'}`, async t => {
  const h = await harness(t, { engineOptions: { draftWorkflowVersion: 3 } });
  const game = await fixture(h, { manualSeats: 8, plannedRounds });
  await h.action(game.id, game.judge, 'begin_ban');
  const drawn = await h.room(game.id);
  assert.equal(drawn.phase, 'draw');
  const actors = [game.player];
  const connections = [await h.events(game.id, game.player)];
  for (let seat = 2; seat <= 8; seat++) {
    const actor = await h.session(`手动登记${seat}`);
    await h.action(game.id, actor, 'join', { seat });
    actors.push(actor);
    connections.push(await h.events(game.id, actor));
  }
  for (const connection of connections) connection.close();
  const offline = await h.waitFor(game.id, room => room.players.every(player => player.connected === false));
  assert.equal(offline.players.length, 8);
  assert.ok(offline.players.every(player => player.membership === 'active' && player.seat));
  assert.deepEqual(offline.current, drawn.current, 'losing browser connections cannot change the committed draw');
  const persisted = await h.waitPersisted(game.id, room => room.players.every(player => player.connected === false));
  assert.ok(persisted.players.every((player, index) => player.sessionToken === actors[index].token));
  await h.action(game.id, game.judge, 'advance');
  await h.action(game.id, game.judge, 'start_game');
  for (const [index, player] of offline.players.entries()) await h.action(game.id, game.judge, 'rank', { rank: index + 1, playerId: player.id });
  await h.action(game.id, game.judge, 'finish_game');
  await h.action(game.id, game.judge, 'prepare_settlement');
  await h.action(game.id, game.judge, 'confirm_settlement');
  const settled = await h.room(game.id);
  assert.equal(settled.phase, plannedRounds === 1 ? 'finished' : 'ban');
  assert.equal(settled.rounds[0].results.length, 8);
  assert.equal(settled.rounds[0].picks[game.playerId], drawn.current.picks[game.playerId]);
  if (plannedRounds > 1) {
    assert.equal(settled.roundNumber, 2);
    assert.ok(settled.players.every(player => player.membership === 'active' && player.seat && !player.connected));
    assert.deepEqual(new Set(settled.current.pickOrder), new Set(drawn.players.map(player => player.id)));
    assert.deepEqual(settled.current.banOrder, settled.current.pickOrder.slice(0, 3));
    const returningId = settled.current.banOrder[0];
    const returningActor = actors.find(actor => actor.name === settled.players.find(player => player.id === returningId).name);
    const next = await h.session(returningActor.name);
    const observing = await h.events(game.id, next);
    const { room: returned } = await h.action(game.id, next, 'rejoin');
    assert.equal(returned.players.find(player => player.id === returningId).seat, settled.players.find(player => player.id === returningId).seat);
    assert.equal(returned.players.find(player => player.id === returningId).connected, true);
    assert.deepEqual(returned.current, settled.current);
    assert.deepEqual(returned.rounds, settled.rounds);
    assert.deepEqual(returned.totals, settled.totals);
    const update = await observing.next();
    assert.match(update.text, /"connected":true/);
    const saved = await h.waitPersisted(game.id, room => room.players.find(player => player.id === returningId).sessionToken === next.token);
    assert.equal(saved.current.pickOrder.length, 8);
    await delay(h.presenceGraceMs * 2);
    assert.equal((await h.room(game.id)).players.find(player => player.id === returningId).connected, true);
    const { room: chosen } = await h.action(game.id, next, 'stage_draft', { roleId: 21, roles: [], confirmed: false });
    assert.equal(chosen.current.picks[returningId], 21, 'the returning eighth-place player immediately regains draft permission');
    const { room: confirmed } = await h.action(game.id, game.judge, 'stage_draft', { playerId: returningId, roleId: 21, roles: [1], confirmed: true });
    assert.equal(confirmed.current.banConfirmed[returningId], true, 'the judge can help the same returned participant');
    assert.equal(confirmed.current.draftTurnId, settled.current.banOrder[1]);
    observing.close();
  }
});

for (const restart of [false, true]) test(`legacy cross-round roster repair persists ${restart ? 'at startup' : 'through a live rejoin and SSE'}`, async t => {
  const h = await harness(t, { engineOptions: { draftWorkflowVersion: 3 } });
  const game = await fixture(h, { manualSeats: 8, plannedRounds: 3 });
  await h.action(game.id, game.judge, 'begin_ban');
  // Reproduce the former nextRound release: only seatHistory retained the
  // disconnection, so ordinary offlineDepartures recovery could not find it.
  const broken = h.server.tournamentEngine.getPrivateRoom(game.id);
  const player = broken.players.find(player => player.id === game.playerId);
  broken.roundNumber = 2; broken.phase = 'ban';
  Object.assign(broken.current, {
    picks: {}, bans: {}, skills: [], banConfirmed: {},
    pickOrder: broken.players.filter(item => item.id !== player.id).map(item => item.id),
  });
  broken.current.banOrder = broken.current.pickOrder.slice(0, 3);
  broken.seatHistory['1'] = { playerId: player.id, name: player.name, seat: 1, reason: 'disconnect', departedAt: '2026-10-16T12:00:00.000Z' };
  Object.assign(player, { membership: 'left', seat: null, lastSeat: 1, connected: false, sessionToken: null });
  delete broken.offlineDepartures;
  if (restart) {
    const state = h.server.tournamentEngine.serialize();
    await h.stop();
    await writeFile(h.dataFile, JSON.stringify(state));
    await h.start();
    const saved = JSON.parse(await readFile(h.dataFile, 'utf8')).rooms[game.id];
    assert.equal(saved.players.find(item => item.id === player.id).seat, 1);
    assert.equal(saved.current.pickOrder.length, 8);
  }
  const next = await h.session(game.player.name);
  const observing = await h.events(game.id, next);
  const { room } = await h.action(game.id, next, 'rejoin');
  assert.equal(room.players.find(item => item.id === player.id).seat, 1);
  assert.equal(room.players.find(item => item.id === player.id).connected, true);
  assert.equal(room.current.pickOrder.length, 8);
  assert.ok(room.current.pickOrder.includes(player.id));
  assert.deepEqual(room.current.banOrder, room.current.pickOrder.slice(0, 3));
  assert.match((await observing.next()).text, /"connected":true/);
  const saved = await h.waitPersisted(game.id, item => item.players.find(item => item.id === player.id).sessionToken === next.token);
  assert.equal(saved.current.pickOrder.length, 8);
  observing.close();
});

test('a same-token stream reconnect after the grace period restores online state without a rejoin action', async t => {
  const h = await harness(t, { engineOptions: { draftWorkflowVersion: 3 } });
  const game = await fixture(h, { manualSeats: 8 });
  const first = await h.events(game.id, game.player);
  await h.action(game.id, game.judge, 'begin_ban');
  const before = await h.room(game.id);
  first.close();
  const offline = await h.waitFor(game.id, room => room.players.find(player => player.id === game.playerId)?.connected === false);
  const resumed = await h.events(game.id, game.player);
  const online = await h.waitFor(game.id, room => room.players.find(player => player.id === game.playerId)?.connected === true);
  assert.equal(online.players.find(player => player.id === game.playerId).seat, 1);
  assert.equal(online.players.find(player => player.id === game.playerId).membership, 'active');
  assert.deepEqual(online.current, before.current);
  assert.equal(online.revision, offline.revision + 1);
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).players.find(player => player.id === game.playerId).connected, true);
  resumed.close();
});

test('server restart preserves an offline drawn roster and accepts a fresh same-name identity', async t => {
  const h = await harness(t, { engineOptions: { draftWorkflowVersion: 3 } });
  const game = await fixture(h, { manualSeats: 8 });
  await h.action(game.id, game.judge, 'begin_ban');
  const before = await h.room(game.id);
  await h.waitFor(game.id, room => room.players.find(player => player.id === game.playerId)?.connected === false);
  await h.stop();
  await h.start();
  const next = await h.session(game.player.name);
  const { room } = await h.action(game.id, next, 'rejoin');
  const connection = await h.events(game.id, next);
  assert.equal(room.players.find(player => player.id === game.playerId).seat, 1);
  assert.deepEqual(room.current, before.current);
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).players.find(player => player.id === game.playerId).connected, true);
  connection.close();
});

test('startup repairs and persists a legacy automatic departure without restoring an intentional leave', async t => {
  const h = await harness(t, { engineOptions: { draftWorkflowVersion: 3 } });
  const game = await fixture(h, { manualSeats: 8 });
  await h.action(game.id, game.judge, 'begin_ban');
  await h.stop();
  const state = JSON.parse(await readFile(h.dataFile, 'utf8'));
  const room = state.rooms[game.id];
  const player = room.players.find(player => player.id === game.playerId);
  const { sessionToken, ...snapshot } = structuredClone(player);
  room.offlineDepartures = { [player.id]: { playerId: player.id, name: player.name, seat: 1, playerSnapshot: snapshot, total: room.totals[player.id] } };
  Object.assign(player, { membership: 'left', seat: null, connected: false, sessionToken: null });
  const voluntary = room.players[1];
  Object.assign(voluntary, { membership: 'left', seat: null, connected: false, sessionToken: null });
  await writeFile(h.dataFile, JSON.stringify(state));
  await h.start();
  const repaired = await h.room(game.id);
  assert.equal(repaired.players.find(item => item.id === player.id).seat, 1);
  assert.equal(repaired.players.find(item => item.id === player.id).membership, 'active');
  assert.equal(repaired.players.find(item => item.id === voluntary.id).membership, 'left');
  const saved = JSON.parse(await readFile(h.dataFile, 'utf8')).rooms[game.id];
  assert.equal(saved.players.find(item => item.id === player.id).seat, 1);
  assert.equal(saved.offlineDepartures[player.id], undefined);
  assert.equal((await h.action(game.id, game.judge, 'advance')).room.phase, 'pregame');
});

test('automatic recovery does not reconnect an intentional departure, even if the client calls it an offline leave', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  const first = await h.events(game.id, game.player);
  await h.action(game.id, game.player, 'leave', { reason: 'offline', automatic: true });
  const before = await h.room(game.id);
  const { room } = await h.action(game.id, game.player, 'rejoin');
  assert.deepEqual(room, before);
  assert.equal(room.players.length, 0);
  const persisted = JSON.parse(await readFile(h.dataFile, 'utf8')).rooms[game.id];
  assert.equal(persisted.offlineDepartures?.[game.playerId], undefined);
  first.close();
});

test('a claimed seat without a room stream times out while unconnected pre-registration stays seated', async t => {
  const h = await harness(t);
  const game = await fixture(h, { manualSeats: 2 });
  const current = await h.waitFor(game.id, room => !room.players.some(p => p.id === game.playerId));
  assert.equal(current.players.length, 1);
  assert.equal(current.players[0].name, '手动登记2#1000');
  assert.equal(current.players[0].connected, false);
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).players.length, 1);
});

test('locked-roster disconnection preserves the seat, complete round history, identity, and earned scores', async t => {
  const h = await harness(t);
  const game = await fixture(h, { manualSeats: 8 });
  const connection = await h.events(game.id, game.player);
  await h.action(game.id, game.judge, 'begin_ban');
  let current = await h.room(game.id);
  // Manual offline seats are not skill-notice recipients in this presence
  // scenario, so draft a passive animal instead of the entry-notice pangolin.
  for (const [index, playerId] of current.current.banOrder.entries()) await h.action(game.id, game.judge, 'ban', { playerId, roles: [[1, 2, 3, 4, 5, 6, 7, 15][index]] });
  await h.action(game.id, game.judge, 'advance');
  await h.action(game.id, game.judge, 'draw');
  await h.action(game.id, game.judge, 'advance');
  await h.action(game.id, game.judge, 'start_game');
  current = await h.room(game.id);
  for (const [index, player] of current.players.entries()) await h.action(game.id, game.judge, 'rank', { rank: index + 1, playerId: player.id });
  await h.action(game.id, game.judge, 'finish_game');
  await h.action(game.id, game.judge, 'prepare_settlement');
  await h.action(game.id, game.judge, 'confirm_settlement');
  const before = await h.room(game.id);
  assert.equal(before.totals[game.playerId], 9);
  connection.close();
  const departed = await h.waitFor(game.id, room => room.players.find(p => p.id === game.playerId)?.connected === false);
  const player = departed.players.find(p => p.id === game.playerId);
  assert.equal(player.seat, 1);
  assert.equal(player.membership, 'active');
  assert.equal(player.connected, false);
  assert.equal(departed.players.length, 8);
  assert.deepEqual(departed.totals, before.totals);
  assert.deepEqual(departed.rounds, before.rounds);
  assert.deepEqual(departed.current, before.current);
  const persisted = await h.waitPersisted(game.id, room => room.players.find(p => p.id === game.playerId).connected === false);
  assert.equal(persisted.players.find(p => p.id === game.playerId).sessionToken, game.player.token);
});

test('an explicit leave followed by stream closure is idempotent', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  const connection = await h.events(game.id, game.player);
  await h.action(game.id, game.player, 'leave');
  const before = await h.room(game.id);
  connection.close();
  await delay(h.presenceGraceMs * 2);
  assert.deepEqual(await h.room(game.id), before);
});

test('closing an older claimed session does not remove a player whose current tab remains online', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  const original = await h.events(game.id, game.player);
  const replacement = await h.session(game.player.name);
  await h.action(game.id, replacement, 'join', { seat: 1 });
  const resumed = await h.events(game.id, replacement);
  original.close();
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).players[0].id, game.playerId);
  resumed.close();
  await h.waitFor(game.id, room => room.players.length === 0);
});

test('different session tokens for the same stable player remain online until their final tab closes', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  const original = await h.events(game.id, game.player);
  const secondSession = await h.session(game.player.name);
  assert.notEqual(secondSession.token, game.player.token);
  await h.action(game.id, secondSession, 'join', { seat: 1 });
  const second = await h.events(game.id, secondSession);
  second.close();
  await delay(h.presenceGraceMs * 2);
  const current = await h.room(game.id);
  assert.equal(current.players[0].id, game.playerId);
  assert.equal(current.players[0].membership, 'active');
  // Presence does not grant an older tab the latest session's action permissions.
  await h.api(`/api/rooms/${game.id}/actions`, { method: 'POST', token: game.player.token, body: { type: 'rename', name: '旧标签页改名', revision: current.revision }, status: 403 });
  original.close();
  const departed = await h.waitFor(game.id, room => room.players.length === 0);
  assert.equal(departed.lastMembershipChange.playerId, game.playerId);
});

test('a room observer stream opened before joining binds only when its token actually claims the seat', async t => {
  const h = await harness(t);
  const judge = await h.session('先看房间的裁判', 'judge');
  const player = await h.session('先看房间的选手');
  const { room } = await h.api('/api/rooms', { method: 'POST', token: judge.token, body: { title: '先看房间再入座' }, status: 201 });
  const observer = await h.events(room.id, player);
  assert.equal((await h.room(room.id)).players.length, 0);
  await h.action(room.id, player, 'join', { seat: 1 });
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(room.id)).players[0].name, player.name);
  observer.close();
  await h.waitFor(room.id, current => current.players.length === 0);
});

test('an unclaimed same-name observing session does not keep another session seated', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  const owned = await h.events(game.id, game.player);
  const observerSession = await h.session(game.player.name);
  const observer = await h.events(game.id, observerSession);
  owned.close();
  await h.waitFor(game.id, room => room.players.length === 0);
  // The observing connection is still open, but never belonged to this player's stable ID.
  observer.close();
});

test('renaming and moving the same player preserve older legitimately claimed tab presence', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  const original = await h.events(game.id, game.player);
  const latestSession = await h.session(game.player.name);
  await h.action(game.id, latestSession, 'join', { seat: 1 });
  const latest = await h.events(game.id, latestSession);
  await h.action(game.id, latestSession, 'rename', { name: '换名后的同一选手#1000' });
  await h.action(game.id, latestSession, 'move_seat', { seat: 2 });
  latest.close();
  await delay(h.presenceGraceMs * 2);
  const current = await h.room(game.id);
  assert.equal(current.players[0].id, game.playerId);
  assert.equal(current.players[0].name, '换名后的同一选手#1000');
  assert.equal(current.players[0].seat, 2);
  original.close();
  await h.waitFor(game.id, room => room.players.length === 0);
});

test('an explicitly departed lobby seat accepts the same name again without inheritance confirmation', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  const original = await h.events(game.id, game.player);
  await h.action(game.id, game.player, 'leave');
  const nextSession = await h.session(game.player.name);
  const history = (await h.room(game.id)).seatHistory['1'];
  assert.equal(history.name, game.player.name);
  await h.action(game.id, nextSession, 'join', { seat: 1 });
  const joined = (await h.room(game.id)).players[0];
  const newIdentity = joined.id;
  assert.notEqual(newIdentity, game.playerId);
  assert.deepEqual(joined.lineageIds, [newIdentity]);
  assert.equal(joined.inheritedFromPlayerId, undefined);
  const next = await h.events(game.id, nextSession);
  next.close();
  const departed = await h.waitFor(game.id, room => room.players.length === 0);
  assert.equal(departed.lastMembershipChange.playerId, newIdentity);
  original.close();
});

test('kick and restore revoke old streams even when the restored player reclaims with the same token', async t => {
  const h = await harness(t);
  const game = await fixture(h, { manualSeats: 8 });
  const original = await h.events(game.id, game.player);
  const latestSession = await h.session(game.player.name);
  await h.action(game.id, latestSession, 'join', { seat: 1 });
  const latest = await h.events(game.id, latestSession);
  await h.action(game.id, game.judge, 'begin_ban');
  await h.action(game.id, game.judge, 'kick', { playerId: game.playerId });
  await h.action(game.id, game.judge, 'restore_player', { playerId: game.playerId, seat: 1 });
  await delay(h.presenceGraceMs * 2);
  const restored = (await h.room(game.id)).players.find(player => player.id === game.playerId);
  assert.equal(restored.connected, false);
  assert.equal(restored.membership, 'active');
  await h.action(game.id, latestSession, 'join', { seat: 1 });
  const resumed = await h.events(game.id, latestSession);
  resumed.close();
  const departed = await h.waitFor(game.id, room => room.players.find(player => player.id === game.playerId)?.connected === false);
  assert.equal(departed.players.length, 8);
  assert.equal(departed.players.find(player => player.id === game.playerId).connected, false);
  assert.equal(departed.players.find(player => player.id === game.playerId).membership, 'active');
  original.close();
  latest.close();
});

test('server startup expires stale claimed sessions but leaves unconnected pre-registered players', async t => {
  const h = await harness(t);
  const game = await fixture(h, { manualSeats: 2 });
  await h.stop();
  await h.start();
  assert.equal((await h.room(game.id)).players.length, 2);
  const current = await h.waitFor(game.id, room => !room.players.some(p => p.id === game.playerId));
  assert.equal(current.players.length, 1);
  assert.equal(current.players[0].connected, false);
});

test('a room stream reconnect after restart cancels the stale-session timer', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  await h.stop();
  await h.start();
  const resumed = await h.events(game.id, game.player);
  await delay(h.presenceGraceMs * 2);
  assert.equal((await h.room(game.id)).players[0].id, game.playerId);
  resumed.close();
  await h.waitFor(game.id, room => room.players.length === 0);
});

test('room dissolution persists deletion, sends a terminal named SSE event, and clears pending departures', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  const judgeEvents = await h.events(game.id, game.judge);
  const playerEvents = await h.events(game.id, game.player);
  const { room: other } = await h.api('/api/rooms', { method: 'POST', token: game.judge.token, body: { title: '保留的另一房间' }, status: 201 });
  const otherEvents = await h.events(other.id, game.judge);
  const result = await h.action(game.id, game.judge, 'dissolve_room', { voidMatchConfirmed: true });
  assert.deepEqual(result, { deleted: true, roomId: game.id });
  for (const connection of [judgeEvents, playerEvents]) {
    const deleted = await connection.next();
    assert.match(deleted.text, /event: room_deleted/);
    assert.match(deleted.text, new RegExp(game.id));
    assert.equal((await connection.next()).done, true);
  }
  await h.api(`/api/rooms/${game.id}`, { status: 404 });
  await delay(h.presenceGraceMs * 2);
  const state = JSON.parse(await readFile(h.dataFile, 'utf8'));
  assert.equal(state.rooms[game.id], undefined);
  assert.ok(state.rooms[other.id]);
  assert.equal((await h.api('/api/rooms')).rooms.length, 1);
  assert.equal((await h.room(other.id)).title, '保留的另一房间');
  otherEvents.close();
});

test('shutting down closes streams and cancels departures without persisting a player leave', async t => {
  const h = await harness(t);
  const game = await fixture(h);
  const connection = await h.events(game.id, game.player);
  const revision = (await h.room(game.id)).revision;
  // Closing the HTTP server itself must also stop presence before ending live streams.
  await new Promise(resolve => h.server.close(resolve));
  assert.equal((await connection.next()).done, true);
  connection.close();
  await delay(h.presenceGraceMs * 2);
  const current = JSON.parse(await readFile(h.dataFile, 'utf8')).rooms[game.id];
  assert.equal(current.revision, revision);
  assert.equal(current.players[0].id, game.playerId);
  assert.equal(current.players[0].membership, 'active');
  assert.equal(current.players[0].connected, true);
  assert.equal(current.players[0].sessionToken, game.player.token);
});

test('invalid presence grace values are rejected before a service starts', async () => {
  for (const presenceGraceMs of [-1, 1.5, Number.NaN, Infinity]) await assert.rejects(createServer({ authEnabled: false, presenceGraceMs }), /离席缓冲时间/);
});
