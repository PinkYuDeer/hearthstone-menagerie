import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import vm from 'node:vm';
import { DemoRooms } from '../../lib/demo-rooms.mjs';
import { createServer } from '../../server.mjs';

async function start(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-demo-rooms-'));
  const dataFile = join(directory, 'rooms.json');
  const server = await createServer({ authEnabled: false, dataFile, mengConfig: null, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeEventStreams?.();
    server.closeAllConnections?.();
    if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (path, { token, body, method = body === undefined ? 'GET' : 'POST', status = 200 } = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await response.json();
    assert.equal(response.status, status, `${path}: ${JSON.stringify(data)}`);
    return data;
  };
  return { server, dataFile, api, base };
}

function controlledRooms(options = {}) {
  let clock = 0;
  const delays = options.delays ?? [0];
  let delayIndex = 0;
  const rooms = new DemoRooms({ ...options, now: () => clock, random: () => delays[delayIndex++ % delays.length] });
  return { rooms, advance: milliseconds => { clock += milliseconds; }, setTime: milliseconds => { clock = milliseconds; } };
}

test('test screenshots follow the observed identity and survive reply undo without entering live storage', async t => {
  const { api, base } = await start(t);
  const created = await api('/api/demo/rooms', { body: {}, status: 201 });
  const token = created.session.token, path = `/api/demo/rooms/${created.room.id}`;
  let room = created.room;
  const action = async payload => {
    const result = await api(`${path}/actions`, { token, body: { revision: room.revision, ...payload } });
    return room = result.room;
  };
  await action({ type: 'demo_mode', mode: 'test' });
  await action({ type: 'demo_observer_page', direction: 1 });
  const source = room.players[0], target = room.players.find(player => player.id !== source.id);
  await action({ type: 'demo_observer_pick', playerId: source.id, roleId: 4 });
  await action({ type: 'demo_observer_page', direction: 1 });
  await action({ type: 'demo_observer_view', playerId: source.id });
  const eligible = room.players.find(player => player.id !== source.id && room.current.picks[player.id] !== 11);
  await action({ type: 'request_skill', payload: { targetId: eligible.id } });
  const request = room.current.skills.find(item => item.playerId === source.id);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  const upload = async (status, data = png, type = 'image/png') => {
    const response = await fetch(`${base}${path}/attachments`, { method: 'POST', headers: {
      authorization: `Bearer ${token}`, 'content-type': type, 'x-file-name': 'evidence.png', 'x-skill-request': request.id,
    }, body: data });
    assert.equal(response.status, status);
    return response.json();
  };
  await upload(415, Buffer.from('not an image'));
  const { attachment } = await upload(201);
  assert.equal(attachment.uploadedBy.playerId, source.id);
  assert.equal(new URL(attachment.url, base).searchParams.get('token'), token);
  await action({ type: 'reply_skill', requestId: request.id, attachments: [attachment.id] });
  assert.equal(room.current.skills.find(item => item.id === request.id).replies[0].attachments[0].url, attachment.url);
  const image = await fetch(`${base}${attachment.url}`);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
  for (const method of ['GET', 'HEAD']) for (const source of [{ 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'https://attacker.example' }]) {
    const denied = await fetch(`${base}${attachment.url}`, { method, headers: { ...source, Range: 'bytes=0-10', 'If-None-Match': '*' } });
    assert.equal(denied.status, 403, method + ' cross-site demo attachment'); assert.equal(denied.headers.get('etag'), null);
    assert.doesNotMatch(denied.headers.get('content-type') ?? '', /image/); await denied.body?.cancel();
  }
  const sameOrigin = await fetch(`${base}${attachment.url}`, { method: 'HEAD', headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(sameOrigin.status, 200);
  await action({ type: 'demo_observer_step', direction: -1 });
  assert.equal(room.current.skills.find(item => item.id === request.id).replies?.length ?? 0, 0);
  await action({ type: 'demo_observer_step', direction: 1 });
  assert.equal(room.current.skills.find(item => item.id === request.id).replies[0].attachments[0].id, attachment.id);
  await action({ type: 'demo_observer_view', playerId: target.id });
  await upload(403);
  assert.equal((await fetch(`${base}${attachment.url}`)).status, 403);
  await action({ type: 'demo_observer_view', playerId: 'judge' });
  assert.equal((await fetch(`${base}${attachment.url}`, { method: 'HEAD' })).status, 200);
  assert.equal((await fetch(`${base}${path}/attachments/${attachment.id}`)).status, 403);
  await action({ type: 'demo_close' });
  assert.equal((await fetch(`${base}${attachment.url}`)).status, 404);
  const automatic = await api('/api/demo/rooms', { body: {}, status: 201 });
  await api(`/api/demo/rooms/${automatic.room.id}/actions`, { token: automatic.session.token, body: { type: 'demo_mode', mode: 'auto' } });
  const denied = await fetch(`${base}/api/demo/rooms/${automatic.room.id}/attachments`, { method: 'POST', headers: { authorization: `Bearer ${automatic.session.token}` }, body: png });
  assert.equal(denied.status, 403);
});

function fill(harness, demo) {
  if (!harness.rooms.read(demo.room.id, demo.session.token).room.demo.mode) harness.rooms.action(demo.room.id, demo.session.token, { type: 'demo_mode', mode: 'judge' });
  const initial = harness.rooms.read(demo.room.id, demo.session.token).room;
  if (initial.demo.mode === 'judge' && initial.demo.guide?.step === 'start') {
    harness.rooms.action(demo.room.id, demo.session.token, { type: 'demo_next', guideKey: initial.demo.guide.key });
  }
  harness.rooms.action(demo.room.id, demo.session.token, { type: 'demo_fill' });
  let room;
  for (let seat = 0; seat < 8; seat++) {
    harness.setTime(harness.rooms.rooms.get(demo.room.id).nextAt);
    room = harness.rooms.read(demo.room.id, demo.session.token).room;
  }
  return room;
}

function nextGuide(harness, demo, room = harness.rooms.read(demo.room.id, demo.session.token).room) {
  assert.ok(room.demo.guide, 'the manual guide step is present');
  return harness.rooms.action(demo.room.id, demo.session.token, { type: 'demo_next', guideKey: room.demo.guide.key }).room;
}

function chooseGod(harness, demo, room) {
  assert.equal(room.demo.guide.kind, 'god');
  room = nextGuide(harness, demo, room);
  assert.equal(room.demo.guide.step, 'operate');
  assert.equal(room.demo.guide.waiting, true);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'choose_god_role',
    roleId: room.demo.guide.payload.roleId, revision: room.revision }).room;
  assert.equal(room.demo.guide.kind, 'progress');
  assert.ok(room.current.god.borrowedRoleId);
  room = nextGuide(harness, demo, room);
  assert.equal(room.demo.guide.kind, 'orientation');
  assert.equal(room.demo.guide.step, 'identities');
  room = nextGuide(harness, demo, room);
  assert.equal(room.demo.guide.step, 'identities-confirm');
  return room;
}

function finishDrawReveal(harness, demo, room) {
  assert.throws(() => harness.rooms.action(room.id, demo.session.token,
    { type: 'advance', revision: room.revision }), error => error.status === 409 && error.message.includes('动物揭晓动画'));
  const revision = room.revision;
  harness.advance(7200);
  room = harness.rooms.read(room.id, demo.session.token).room;
  assert.equal(room.phase, 'draw', 'readiness polling does not advance the referee tutorial');
  assert.equal(room.revision, revision + 8, 'each simulated player confirms readiness through a formal action');
  assert.deepEqual(new Set(Object.keys(room.current.animalDrawConfirmed)), new Set(room.players.map(player => player.id)));
  assert.ok(Object.values(room.current.animalDrawConfirmed).every(receipt => receipt.confirmedBy === 'player'));
  return room;
}

function pregame(harness, demo) {
  let room = fill(harness, demo);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'draw', revision: room.revision }).room;
  room = chooseGod(harness, demo, room);
  room = finishDrawReveal(harness, demo, room);
  return harness.rooms.action(room.id, demo.session.token, { type: 'advance', revision: room.revision }).room;
}

test('a visitor creates a private demonstration without a normal identity, room or SQLite session', async t => {
  const { server, dataFile, api } = await start(t);
  const demo = await api('/api/demo/rooms', { method: 'POST', status: 201 });
  assert.equal(demo.session.role, 'judge');
  assert.equal(demo.room.phase, 'lobby');
  assert.equal(demo.room.plannedRounds, 3);
  assert.ok(demo.room.demo);
  assert.deepEqual(server.tournamentEngine.serialize().rooms, {});
  assert.deepEqual(server.tournamentEngine.serialize().sessions, {});
  assert.deepEqual((await api('/api/rooms')).rooms, []);
  const db = new DatabaseSync(`${dataFile}.sqlite`);
  try {
    assert.equal(db.prepare('SELECT count(*) AS count FROM rooms').get().count, 0);
    assert.equal(db.prepare('SELECT count(*) AS count FROM sessions').get().count, 0);
  } finally { db.close(); }
  await api(`/api/rooms/${demo.room.id}`, { token: demo.session.token, status: 404 });
  await api('/api/session', { token: demo.session.token, status: 403 });
});

test('player tutorials join a chosen real seat with an isolated random identity before filling the other seven seats', async t => {
  let now = 0;
  const { api, server, dataFile } = await start(t, { demoOptions: { now: () => now, random: () => 0 } });
  const demo = await api('/api/demo/rooms', { method: 'POST', status: 201 });
  const path = `/api/demo/rooms/${demo.room.id}`, token = demo.session.token;
  const act = async (body, status = 200) => (await api(`${path}/actions`, { token, body, status })).room;
  let room = await act({ type: 'demo_mode', mode: 'player' });
  await act({ type: 'demo_fill' }, 409);
  room = await act({ type: 'demo_next', guideKey: room.demo.guide.key });
  assert.equal(room.demo.guide.step, 'seats');
  assert.equal(room.demo.guide.actionType, 'join');
  await act({ type: 'demo_fill' }, 409);
  await act({ type: 'join', seat: 0, revision: room.revision }, 400);
  room = await act({ type: 'join', seat: 6, name: '真实游客#9999', revision: room.revision });
  const me = room.players[0], fill = structuredClone(room.demo.guide);
  assert.equal(me.seat, 6);
  assert.match(me.name, /^[^#]+#[1-9]\d{3}$/u);
  assert.notEqual(me.name, '真实游客#9999');
  assert.equal(room.demo.viewerPlayerId, me.id);
  assert.equal(fill.step, 'fill');
  assert.equal(fill.actionType, 'demo_fill');
  assert.equal(fill.waiting, true);
  assert.equal(room.demo.filling, false);
  room = await act({ type: 'move_seat', seat: 2, revision: room.revision });
  assert.equal(room.players.length, 1, 'moving seats keeps the same temporary player');
  assert.equal(room.players[0].id, me.id);
  assert.equal(room.players[0].name, me.name);
  assert.equal(room.players[0].seat, 2);
  assert.equal(room.demo.viewerPlayerId, me.id);
  assert.deepEqual(room.demo.guide, fill, 'a seat change does not restart the tutorial');
  const revision = room.revision;
  await Promise.all([6, 2].map(seat => act({ type: 'join', seat, revision }, 409)));
  for (const type of ['draw', 'advance', 'choose_god_role']) await act({ type, roleId: 1, revision }, 409);
  now = 10000;
  const restored = await Promise.all(Array.from({ length: 8 }, () => api(path, { token })));
  for (const { room: current } of restored) {
    assert.equal(current.players.length, 1);
    assert.equal(current.demo.viewerPlayerId, me.id);
    assert.equal(current.players[0].seat, 2, 'refresh preserves the changed seat');
    assert.deepEqual(current.demo.guide, fill);
    assert.equal(current.revision, revision);
  }
  room = await act({ type: 'demo_fill' });
  let previousDelay = Infinity;
  for (let count = 2; count <= 8; count++) {
    const delay = room.demo.nextInMs;
    assert.ok(delay < previousDelay, 'the remaining arrivals speed up');
    previousDelay = delay;
    now += delay;
    room = (await api(path, { token })).room;
    assert.equal(room.players.length, count);
    assert.equal(room.demo.viewerPlayerId, me.id);
    assert.equal(room.players.find(player => player.id === me.id).name, me.name);
    if (count < 8) assert.deepEqual(room.demo.guide, fill);
  }
  assert.equal(room.demo.guide.step, 'room-setup');
  assert.equal(room.demo.filling, false);
  assert.deepEqual(room.players.map(player => player.seat).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(room.players.every(player => /^[^#]+#[1-9]\d{3}$/u.test(player.name)));
  assert.ok(room.players.every(player => !Object.hasOwn(player, 'sessionToken')));
  room = await act({ type: 'demo_next', guideKey: room.demo.guide.key });
  assert.equal(room.phase, 'draw');
  assert.equal(room.demo.viewerPlayerId, me.id);
  assert.equal(room.players.find(player => player.id === me.id).number, 1);
  assert.equal(room.current.picks[me.id], 2, 'the visitor receives the animal they will actually refresh');
  assert.equal(Object.values(room.current.picks).includes(4), false, 'the deer remains available for the refresh lesson');
  room = await act({ type: 'demo_next', guideKey: room.demo.guide.key });
  assert.equal(room.demo.guide.kind, 'refresh');
  const operationId = 'chosen-seat-native-refresh';
  await act({ type: 'refresh_animal', operationId, expectedRoleId: 2, revision: room.revision }, 409);
  now += 7200;
  room = (await api(path, { token })).room;
  assert.equal(Object.keys(room.current.animalDrawConfirmed).length, 7);
  assert.equal(room.current.animalDrawConfirmed[me.id], undefined, 'polls leave the visitor preparation manual');
  room = await act({ type: 'refresh_animal', operationId, expectedRoleId: 2, revision: room.revision });
  assert.equal(room.current.picks[me.id], 4);
  assert.equal(room.current.animalRefreshes.length, 1);
  assert.deepEqual({ ...room.current.animalRefreshes[0], createdAt: null }, {
    operationId, playerId: me.id, fromRoleId: 2, toRoleId: 4, cost: 1, godSelectionReset: false, createdAt: null,
  });
  assert.equal(room.demo.refreshCoins.balance, 1);
  await act({ type: 'confirm_draw_animal', ready: true, expectedRoleId: 4, revision: room.revision }, 409);
  now += 2800;
  room = (await api(path, { token })).room;
  assert.equal(room.current.animalDrawConfirmed[me.id], undefined);
  room = await act({ type: 'confirm_draw_animal', ready: true, expectedRoleId: 4, revision: room.revision });
  assert.equal(room.current.animalDrawConfirmed[me.id].confirmedBy, 'player');
  assert.equal(room.demo.viewerPlayerId, me.id);
  assert.equal(room.players.find(player => player.id === me.id).seat, 2);
  assert.equal(room.players.find(player => player.id === me.id).name, me.name);
  assert.deepEqual(server.tournamentEngine.serialize().sessions, {});
  assert.deepEqual(server.tournamentEngine.serialize().rooms, {});
  const db = new DatabaseSync(`${dataFile}.sqlite`);
  try {
    assert.equal(db.prepare('SELECT count(*) AS count FROM rooms').get().count, 0);
    assert.equal(db.prepare('SELECT count(*) AS count FROM sessions').get().count, 0);
  } finally { db.close(); }
});

test('judge tutorial HTTP entrance retains its welcome and fill gates without creating a player seat', async t => {
  let now = 0;
  const { api } = await start(t, { demoOptions: { now: () => now, random: () => 0 } });
  const demo = await api('/api/demo/rooms', { method: 'POST', status: 201 });
  const path = `/api/demo/rooms/${demo.room.id}`, token = demo.session.token;
  const act = async (body, status = 200) => (await api(`${path}/actions`, { token, body, status })).room;
  let room = await act({ type: 'demo_mode', mode: 'judge' });
  const welcome = structuredClone(room.demo.guide);
  assert.equal(welcome.step, 'start');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.players.length, 0);
  await act({ type: 'demo_fill' }, 409);
  await act({ type: 'demo_auto', automationKey: room.demo.automation.key }, 409);
  for (const type of ['draw', 'advance']) await act({ type, revision: room.revision }, 409);
  now += 10000;
  const restored = await Promise.all(Array.from({ length: 5 }, () => api(path, { token })));
  assert.ok(restored.every(snapshot => snapshot.room.players.length === 0 && snapshot.room.demo.guide.key === welcome.key));
  room = await act({ type: 'demo_next', guideKey: welcome.key });
  const fill = structuredClone(room.demo.guide);
  assert.equal(fill.step, 'fill');
  assert.equal(fill.actionType, 'demo_fill');
  assert.equal(fill.waiting, true);
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.players.length, 0);
  await act({ type: 'demo_next', guideKey: fill.key }, 409);
  await act({ type: 'join', seat: 1, revision: room.revision }, 403);
  room = await act({ type: 'demo_fill' });
  for (let seated = 1; seated <= 8; seated++) {
    now += room.demo.nextInMs;
    room = (await api(path, { token })).room;
    assert.equal(room.players.length, seated);
    assert.equal(room.demo.viewerPlayerId, null);
    if (seated < 8) assert.deepEqual(room.demo.guide, fill);
  }
  assert.equal(room.demo.filling, false);
  assert.equal(room.demo.guide.step, 'room-setup');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.demo.guide.waiting, true);
  await act({ type: 'demo_next', guideKey: room.demo.guide.key }, 409);
  room = await act({ type: 'draw', revision: room.revision });
  assert.equal(room.phase, 'draw');
  assert.equal(room.demo.guide.kind, 'god');
  assert.equal(room.demo.guide.step, 'intro');
  assert.equal(room.demo.guide.payload.roleId, 12);
  await act({ type: 'choose_god_role', roleId: 12, revision: room.revision }, 409);
  room = await act({ type: 'demo_next', guideKey: room.demo.guide.key });
  const confirmation = structuredClone(room.demo.guide);
  assert.equal(confirmation.step, 'operate');
  assert.equal(confirmation.waiting, true);
  assert.equal(room.current.god.borrowedRoleId, null);
  now += 10000;
  assert.deepEqual((await api(path, { token })).room.demo.guide, confirmation);
  await act({ type: 'demo_next', guideKey: confirmation.key }, 409);
  room = await act({ type: 'choose_god_role', roleId: 12, revision: room.revision });
  assert.equal(room.demo.guide.kind, 'progress');
  assert.equal(room.current.god.borrowedRoleId, 12);
  room = await act({ type: 'demo_next', guideKey: room.demo.guide.key });
  assert.equal(room.demo.guide.step, 'identities');
  assert.equal(room.demo.guide.waiting, false);
  await act({ type: 'advance', revision: room.revision }, 409);
  room = await act({ type: 'demo_next', guideKey: room.demo.guide.key });
  assert.equal(room.demo.guide.step, 'identities-confirm');
  assert.equal(room.demo.guide.waiting, true);
  await act({ type: 'demo_next', guideKey: room.demo.guide.key }, 409);
  room = await act({ type: 'advance', revision: room.revision });
  assert.equal(room.phase, 'pregame');
});

test('demo tokens, real-room tokens and other visitors cannot cross their room boundaries', async t => {
  const { server, api } = await start(t);
  const judge = await api('/api/session', { body: { name: '真实裁判#1001', role: 'judge' }, status: 201 });
  const real = (await api('/api/rooms', { token: judge.token, body: { title: '真实赛事' }, status: 201 })).room;
  const first = await api('/api/demo/rooms', { method: 'POST', status: 201 });
  const second = await api('/api/demo/rooms', { method: 'POST', status: 201 });
  await api(`/api/demo/rooms/${first.room.id}`, { status: 403 });
  await api(`/api/demo/rooms/${first.room.id}`, { token: judge.token, status: 403 });
  await api(`/api/demo/rooms/${first.room.id}/actions`, { token: second.session.token, body: { type: 'demo_close' }, status: 403 });
  await api(`/api/demo/rooms/${real.id}`, { token: first.session.token, status: 404 });
  await api(`/api/rooms/${real.id}/actions`, { token: first.session.token, body: { type: 'demo_fill', revision: real.revision }, status: 403 });
  await api(`/api/rooms/${real.id}/actions`, { token: judge.token, body: { type: 'demo_fill', revision: real.revision }, status: 400 });
  assert.deepEqual((await api('/api/rooms')).rooms.map(room => room.id), [real.id]);
  assert.equal(server.tournamentEngine.getRoom(real.id).players.length, 0);
  assert.equal((await api(`/api/demo/rooms/${first.room.id}`, { token: first.session.token })).room.phase, 'lobby');
});

test('one-click filling seats players separately at random intervals and concurrent polls never add a second player', () => {
  const harness = controlledRooms();
  const demo = harness.rooms.create();
  harness.rooms.action(demo.room.id, demo.session.token, { type: 'demo_mode', mode: 'judge' });
  nextGuide(harness, demo);
  harness.rooms.action(demo.room.id, demo.session.token, { type: 'demo_fill' });
  const entry = harness.rooms.rooms.get(demo.room.id);
  let room, previousAt = 0, previousDelay = Infinity;
  for (let count = 0; count < 8; count++) {
    const deadline = entry.nextAt;
    assert.ok(deadline > previousAt);
    const delay = deadline - previousAt;
    assert.ok(delay < previousDelay, `seat ${count + 1} follows the previous seat sooner`);
    harness.setTime(deadline - 1);
    assert.equal(harness.rooms.read(demo.room.id, demo.session.token).room.players.length, count);
    harness.setTime(deadline);
    room = harness.rooms.read(demo.room.id, demo.session.token).room;
    assert.equal(room.players.length, count + 1);
    for (let poll = 0; poll < 20; poll++) assert.equal(harness.rooms.read(demo.room.id, demo.session.token).room.players.length, count + 1);
    previousAt = deadline;
    previousDelay = delay;
  }
  assert.equal(new Set(room.players.map(player => player.name)).size, 8);
  assert.ok(room.players.every(player => /^[^#]+#[1-9]\d{3}$/u.test(player.name)));
  assert.deepEqual(room.players.map(player => player.seat).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(room.players.every(player => !Object.hasOwn(player, 'sessionToken')));
  assert.equal(room.demo.filling, false);
  harness.advance(2000);
  assert.equal(harness.rooms.read(demo.room.id, demo.session.token).room.phase, 'lobby');
});

test('simultaneous HTTP polls share one filling operation and preserve the real engine and database', async t => {
  let now = 0;
  const { api, server, dataFile } = await start(t, { demoOptions: { now: () => now, random: () => 0 } });
  const demo = await api('/api/demo/rooms', { method: 'POST', status: 201 });
  const started = await api(`/api/demo/rooms/${demo.room.id}/actions`, { token: demo.session.token, body: { type: 'demo_mode', mode: 'judge' } });
  await api(`/api/demo/rooms/${demo.room.id}/actions`, { token: demo.session.token, body: { type: 'demo_next', guideKey: started.room.demo.guide.key } });
  await api(`/api/demo/rooms/${demo.room.id}/actions`, { token: demo.session.token, body: { type: 'demo_fill' } });
  now = 1000;
  const snapshots = await Promise.all(Array.from({ length: 12 }, () => api(`/api/demo/rooms/${demo.room.id}`, { token: demo.session.token })));
  assert.ok(snapshots.every(snapshot => snapshot.room.players.length === 1));
  now = 2000;
  const updated = await api(`/api/demo/rooms/${demo.room.id}`, { token: demo.session.token });
  assert.equal(updated.room.players.length, 2);
  assert.deepEqual(server.tournamentEngine.serialize().sessions, {});
  assert.deepEqual(server.tournamentEngine.serialize().rooms, {});
  const db = new DatabaseSync(`${dataFile}.sqlite`);
  try {
    assert.equal(db.prepare('SELECT count(*) AS count FROM rooms').get().count, 0);
    assert.equal(db.prepare('SELECT count(*) AS count FROM sessions').get().count, 0);
  } finally { db.close(); }
});

test('draw and detailed guidance wait for manual next while the eighth automatic notice still needs referee approval', () => {
  const harness = controlledRooms();
  const demo = harness.rooms.create();
  const entry = harness.rooms.rooms.get(demo.room.id);
  entry.engine.randomInt = max => max - 1;
  entry.controller.random = () => 0;
  let room = fill(harness, demo);
  assert.equal(room.phase, 'lobby');
  room = harness.rooms.action(room.id, demo.session.token, { type: 'draw', revision: room.revision }).room;
  assert.equal(room.phase, 'draw');
  for (let poll = 0; poll < 12; poll++) {
    harness.advance(2000);
    room = harness.rooms.read(room.id, demo.session.token).room;
    assert.equal(room.phase, 'draw');
  }
  assert.equal(room.current.god.borrowedRoleId, null, 'polling does not submit the borrowing preview');
  const previewRole = room.demo.guide.payload?.roleId ?? room.demo.guide.roleId;
  assert.ok(previewRole, 'God has a concrete preview before confirmation');
  room = chooseGod(harness, demo, room);
  assert.equal(room.current.god.borrowedRoleId, previewRole);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'advance', revision: room.revision }).room;
  assert.equal(room.phase, 'pregame');
  for (let poll = 0; poll < 20; poll++) {
    harness.advance(2000);
    room = harness.rooms.read(room.id, demo.session.token).room;
    assert.equal(room.phase, 'pregame');
    assert.equal(room.demo.error, '');
  }
  assert.equal(room.demo.guide.step, 'pregame-progress');
  assert.equal(room.demo.guide.detailed, true);
  assert.equal(room.current.skills.some(request => request.roleId === 4), false);
  room = nextGuide(harness, demo, room);
  assert.equal(room.demo.guide.step, 'pregame-players');
  assert.equal(room.current.skills.some(request => request.roleId === 4), false);
  room = nextGuide(harness, demo, room);
  assert.equal(room.demo.guide.kind, 'review');
  assert.equal(room.demo.guide.waiting, false);
  const deer = room.current.skills.find(request => request.roleId === 4);
  assert.equal(deer.status, 'approved');
  assert.equal(deer.automaticReason, 'score_only');
  for (let step = 0; step < 60 && !(room.demo.guide.kind === 'review' && room.demo.guide.number === 8); step++) {
    if (room.demo.guide.waiting) {
      if (room.demo.automation?.kind === 'judge') room = harness.rooms.action(room.id, demo.session.token,
        { ...room.demo.automation.payload, revision: room.revision }).room;
      else { harness.advance(2000); room = harness.rooms.read(room.id, demo.session.token).room; }
    } else room = nextGuide(harness, demo, room);
  }
  assert.equal(room.demo.guide.number, 8);
  assert.equal(room.demo.guide.roleId, 15);
  assert.equal(room.demo.guide.step, 'intro');
  room = nextGuide(harness, demo, room);
  assert.equal(room.demo.guide.step, 'operate');
  assert.equal(room.demo.guide.waiting, true);
  const notice = room.current.skills.find(request => request.id === room.demo.guide.requestId);
  assert.ok(notice);
  assert.equal(notice.status, 'pending');
  assert.equal(notice.automaticReason, 'entry_execution');
  assert.equal(notice.collaboration?.completedAt, undefined);
  for (let poll = 0; poll < 10; poll++) {
    harness.advance(2000);
    room = harness.rooms.read(room.id, demo.session.token).room;
  }
  assert.equal(room.current.skills.find(request => request.id === notice.id).status, 'pending');
  assert.throws(() => nextGuide(harness, demo, room), { status: 409 });
  assert.throws(() => harness.rooms.action(room.id, demo.session.token, { type: 'start_game', revision: room.revision }), { status: 409 });
  assert.equal(room.rounds.length, 0);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'acknowledge_skill', requestId: notice.id, revision: room.revision }).room;
  assert.equal(room.demo.guide.kind, 'review');
  assert.equal(room.demo.guide.waiting, true);
  for (let poll = 0; poll < 10 && room.demo.guide.kind === 'review'; poll++) {
    harness.advance(2000);
    room = harness.rooms.read(room.id, demo.session.token).room;
  }
  const confirmed = room.current.skills.find(request => request.id === notice.id);
  assert.equal(confirmed.status, 'approved');
  assert.ok(confirmed.acknowledgedAt);
  assert.deepEqual(confirmed.collaboration.acknowledgedPlayerIds, confirmed.collaboration.playerIds);
  assert.ok(confirmed.collaboration.completedAt, 'all field-wide opening-rule receipts complete the notification');
  assert.equal(confirmed.executionConfirmed, true);
  assert.equal(room.demo.guide.kind, 'progress');
});

test('pause and resume stop and resume filling without losing a room or its owning token', () => {
  const harness = controlledRooms();
  const demo = harness.rooms.create();
  harness.rooms.action(demo.room.id, demo.session.token, { type: 'demo_mode', mode: 'judge' });
  nextGuide(harness, demo);
  harness.rooms.action(demo.room.id, demo.session.token, { type: 'demo_fill' });
  harness.rooms.action(demo.room.id, demo.session.token, { type: 'demo_pause' });
  harness.advance(2000);
  let room = harness.rooms.read(demo.room.id, demo.session.token).room;
  assert.equal(room.demo.paused, true);
  assert.equal(room.players.length, 0);
  harness.rooms.action(demo.room.id, demo.session.token, { type: 'demo_resume' });
  room = harness.rooms.read(demo.room.id, demo.session.token).room;
  assert.equal(room.players.length, 1);
  assert.equal(room.demo.paused, false);
});

test('idle rooms expire, active access extends their lifetime, capacity is bounded and close clears memory', () => {
  const harness = controlledRooms({ idleMs: 1000, maxRooms: 2 });
  const first = harness.rooms.create();
  const second = harness.rooms.create();
  assert.throws(() => harness.rooms.create(), { status: 429 });
  harness.advance(600);
  harness.rooms.read(first.room.id, first.session.token);
  harness.advance(401);
  assert.throws(() => harness.rooms.read(second.room.id, second.session.token), { status: 404 });
  assert.equal(harness.rooms.read(first.room.id, first.session.token).room.id, first.room.id);
  const replacement = harness.rooms.create();
  assert.notEqual(replacement.room.id, second.room.id);
  assert.deepEqual(harness.rooms.action(first.room.id, first.session.token, { type: 'demo_close' }), { deleted: true, roomId: first.room.id });
  assert.throws(() => harness.rooms.read(first.room.id, first.session.token), { status: 404 });
  harness.rooms.close();
  assert.equal(harness.rooms.rooms.size, 0);
  assert.throws(() => harness.rooms.read(replacement.room.id, replacement.session.token), { status: 404 });
});

test('malformed demo actions fail safely, and closing a demonstration only removes that demonstration', async t => {
  const { api } = await start(t);
  const first = await api('/api/demo/rooms', { method: 'POST', status: 201 });
  const second = await api('/api/demo/rooms', { method: 'POST', status: 201 });
  for (const body of [null, [], 'demo_fill']) await api(`/api/demo/rooms/${first.room.id}/actions`, { token: first.session.token, body, status: 400 });
  await api(`/api/demo/rooms/not-a-room`, { token: first.session.token, status: 404 });
  await api('/api/demo/rooms', { status: 405 });
  const result = await api(`/api/demo/rooms/${first.room.id}/actions`, { token: first.session.token, body: { type: 'demo_close' } });
  assert.equal(result.deleted, true);
  await api(`/api/demo/rooms/${first.room.id}`, { token: first.session.token, status: 404 });
  assert.equal((await api(`/api/demo/rooms/${second.room.id}`, { token: second.session.token })).room.id, second.room.id);
});

test('manual demo actions tolerate bot changes but still reject invalid versions and wrong phases', () => {
  const harness = controlledRooms();
  const demo = harness.rooms.create();
  let room = fill(harness, demo);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'draw', revision: room.revision }).room;
  const displayedRevision = room.revision;
  room = chooseGod(harness, demo, room);
  assert.ok(room.revision > displayedRevision, 'the confirmed demo step chooses God after the displayed draw');
  assert.throws(() => harness.rooms.action(room.id, demo.session.token, { type: 'advance', revision: room.revision + 1 }), { status: 409 });
  assert.throws(() => harness.rooms.action(room.id, demo.session.token, { type: 'advance' }), { status: 409 });
  room = finishDrawReveal(harness, demo, room);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'advance', revision: displayedRevision }).room;
  assert.equal(room.phase, 'pregame');
  assert.throws(() => harness.rooms.action(room.id, demo.session.token, { type: 'advance', revision: displayedRevision }), { status: 409 });
  assert.throws(() => harness.rooms.action(room.id, demo.session.token, { type: 'demo_fill' }), { status: 409 });
});

test('the first-round examples and safe God preview survive an early reroll, while readiness locks the draw', () => {
  const harness = controlledRooms(), demo = harness.rooms.create();
  let room = fill(harness, demo);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'draw', revision: room.revision }).room;
  const examples = [...room.players].sort((a, b) => a.number - b.number).map(player => room.current.picks[player.id]);
  assert.deepEqual(examples, [4, 9, 20, 6, 13, 14, 17, 15]);
  assert.equal(new Set(Object.values(room.current.picks)).size, 8);
  const firstGuide = room.demo.guide;
  assert.equal(firstGuide.kind, 'god');
  room = nextGuide(harness, demo, room);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'choose_god_role',
    roleId: room.demo.guide.payload.roleId, revision: room.revision }).room;
  assert.equal(room.current.god.borrowedRoleId, firstGuide.roleId);
  room = nextGuide(harness, demo, room);
  assert.deepEqual(room.current.animalDrawConfirmed, {});
  room = harness.rooms.action(room.id, demo.session.token, { type: 'draw', revision: room.revision }).room;
  assert.notEqual(room.demo.guide.key, firstGuide.key);
  assert.equal(room.current.god.borrowedRoleId, null);
  assert.deepEqual([...room.players].sort((a, b) => a.number - b.number).map(player => room.current.picks[player.id]), examples);
  const guide = room.demo.guide, revision = room.revision;
  assert.equal(guide.kind, 'god');
  assert.ok(guide.payload.roleId);
  assert.equal(guide.roleId, guide.payload.roleId);
  assert.ok(!Object.values(room.current.picks).includes(guide.roleId));
  assert.equal(Object.hasOwn(guide, 'plan'), false);
  const entry = harness.rooms.rooms.get(room.id), encoded = JSON.stringify(guide);
  for (const token of entry.controller.state(room.id).bots.values()) assert.equal(encoded.includes(token), false);
  for (let poll = 0; poll < 5; poll++) {
    harness.advance(2000);
    room = harness.rooms.read(room.id, demo.session.token).room;
    assert.deepEqual(room.demo.guide, guide);
    assert.equal(room.revision, revision + (poll < 3 ? 0 : 8), 'readiness commits once after the reveal without changing the guide');
    assert.equal(Object.keys(room.current.animalDrawConfirmed).length, poll < 3 ? 0 : 8);
    assert.deepEqual(room.current.animalRefreshes, [], 'readiness polling never refreshes any drawn animal');
    assert.equal(room.current.god.borrowedRoleId, null);
  }
  room = nextGuide(harness, demo, room);
  assert.equal(room.current.god.borrowedRoleId, null);
  assert.equal(room.demo.guide.step, 'operate');
  room = harness.rooms.action(room.id, demo.session.token, { type: 'choose_god_role',
    roleId: room.demo.guide.payload.roleId, revision: room.revision }).room;
  assert.equal(room.current.god.borrowedRoleId, guide.roleId);
  const progressKey = room.demo.guide.key;
  assert.throws(() => harness.rooms.action(room.id, demo.session.token, { type: 'demo_next', guideKey: guide.key }), { status: 409 });
  assert.equal(harness.rooms.read(room.id, demo.session.token).room.demo.guide.key, progressKey);
  room = nextGuide(harness, demo, room);
  const confirmedDraw = structuredClone(room);
  assert.throws(() => harness.rooms.action(room.id, demo.session.token, { type: 'draw', revision: room.revision }),
    error => error.status === 409 && error.message.includes('不能重新抽签'));
  room = harness.rooms.read(room.id, demo.session.token).room;
  assert.equal(room.revision, confirmedDraw.revision);
  assert.deepEqual(room.current, confirmedDraw.current, 'a rejected reroll preserves every drawn animal, readiness receipt and God choice');
  assert.deepEqual(room.demo.guide, confirmedDraw.demo.guide);
});

test('guide pause and restored reads retain the exact manual step without borrowing or issuing a request', () => {
  const harness = controlledRooms(), demo = harness.rooms.create();
  let room = fill(harness, demo);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'draw', revision: room.revision }).room;
  const key = room.demo.guide.key;
  room = harness.rooms.action(room.id, demo.session.token, { type: 'demo_pause' }).room;
  assert.throws(() => nextGuide(harness, demo, room), { status: 409 });
  harness.advance(10000);
  room = harness.rooms.read(room.id, demo.session.token).room;
  assert.equal(room.demo.guide.key, key);
  assert.equal(room.current.god.borrowedRoleId, null);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'demo_resume' }).room;
  room = harness.rooms.read(room.id, demo.session.token).room;
  assert.equal(room.demo.guide.key, key);
  assert.equal(room.current.god.borrowedRoleId, null);
  room = chooseGod(harness, demo, room);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'advance', revision: room.revision }).room;
  room = nextGuide(harness, demo, room);
  assert.equal(room.demo.guide.step, 'pregame-players');
  const operation = structuredClone(room.demo.guide);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'demo_pause' }).room;
  harness.advance(10000);
  room = harness.rooms.read(room.id, demo.session.token).room;
  assert.deepEqual(room.demo.guide, operation);
  assert.equal(room.current.skills.some(request => request.roleId === 4), false);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'demo_resume' }).room;
  room = harness.rooms.read(room.id, demo.session.token).room;
  assert.deepEqual(room.demo.guide, operation);
});

test('judge preparation uses progress and seat introductions then actual automatic and notification records', () => {
  const harness = controlledRooms(), demo = harness.rooms.create();
  const entry = harness.rooms.rooms.get(demo.room.id);
  entry.engine.randomInt = max => max - 1;
  entry.controller.random = () => 0;
  let room = pregame(harness, demo);
  assert.equal(room.demo.guide.step, 'pregame-progress');
  room = nextGuide(harness, demo, room);
  assert.equal(room.demo.guide.step, 'pregame-players');
  const introKey = room.demo.guide.key;
  room = harness.rooms.action(room.id, demo.session.token, { type: 'demo_next', guideKey: introKey,
    playerId: room.players.find(player => player.number === 2).id, actorToken: 'real-token', payload: { effectiveRound: 2 } }).room;
  assert.equal(room.demo.guide.number, 1, 'extra client actor fields cannot choose another bot');
  assert.equal(room.demo.guide.roleId, 4);
  const requestId = room.demo.guide.requestId;
  const request = room.current.skills.find(request => request.id === requestId);
  assert.equal(request.status, 'approved');
  assert.equal(request.automaticReason, 'score_only');
  assert.equal(room.demo.guide.kind, 'review');
  assert.equal(room.demo.guide.step, 'automatic');
  assert.equal(room.demo.guide.waiting, false);
  harness.advance(2000);
  room = harness.rooms.read(room.id, demo.session.token).room;
  assert.equal(room.demo.guide.kind, 'review', 'polling does not skip the automatic score explanation');
  room = nextGuide(harness, demo, room);
  assert.equal(room.demo.guide.kind, 'review');
  assert.equal(room.demo.guide.roleId, 15);
  assert.equal(room.demo.guide.step, 'intro');
  assert.equal(room.demo.guide.waiting, false);
  room = nextGuide(harness, demo, room);
  const notice = room.current.skills.find(item => item.id === room.demo.guide.requestId);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'acknowledge_skill', requestId: notice.id, revision: room.revision }).room;
  for (let poll = 0; poll < 12 && room.demo.guide.kind === 'review'; poll++) {
    harness.advance(2000);
    room = harness.rooms.read(room.id, demo.session.token).room;
  }
  assert.equal(room.demo.guide.kind, 'progress');
  room = nextGuide(harness, demo, room);
  for (const [number, roleId] of [[2, 9], [3, 20], [4, 6]]) {
    assert.equal(room.demo.guide.kind, 'player');
    assert.equal(room.demo.guide.number, number);
    assert.equal(room.demo.guide.roleId, roleId);
    assert.equal(room.demo.guide.detailed, true);
    assert.equal(room.demo.guide.actionType, null, 'inactive or passive examples have no action console in pregame');
    room = nextGuide(harness, demo, room);
    assert.equal(room.demo.guide.kind, 'progress');
    room = nextGuide(harness, demo, room);
  }
  assert.ok(room.current.skills.every(request => ![9, 6].includes(request.roleId)));
  assert.equal(room.phase, 'pregame');
});

test('an in-game field-wide notice automatically finishes after every simulated recipient knows about it', () => {
  const harness = controlledRooms(), demo = harness.rooms.create();
  const entry = harness.rooms.rooms.get(demo.room.id);
  entry.engine.randomInt = max => max - 1;
  entry.controller.random = () => 0;
  let room = pregame(harness, demo);
  for (let step = 0; step < 100 && room.demo.guide; step++) {
    const guide = room.demo.guide;
    if (guide.waiting) {
      const request = room.current.skills.find(item => item.id === guide.requestId);
      if (request.status === 'pending') room = harness.rooms.action(room.id, demo.session.token, { type: 'resolve_skill', requestId: request.id, approved: true, revision: room.revision }).room;
      else { harness.advance(2000); room = harness.rooms.read(room.id, demo.session.token).room; }
    } else room = nextGuide(harness, demo, room);
  }
  assert.equal(room.demo.guide, null);
  room = harness.rooms.action(room.id, demo.session.token, { type: 'start_game', revision: room.revision }).room;
  assert.equal(room.phase, 'playing');
  assert.equal(room.demo.guide.number, 2);
  assert.equal(room.demo.guide.roleId, 9);
  room = nextGuide(harness, demo, room);
  assert.equal(room.demo.guide.step, 'operate');
  room = nextGuide(harness, demo, room);
  const requestId = room.demo.guide.requestId;
  room = harness.rooms.action(room.id, demo.session.token, { type: 'resolve_skill', requestId, approved: true, revision: room.revision }).room;
  for (let poll = 0; poll < 10; poll++) { harness.advance(2000); room = harness.rooms.read(room.id, demo.session.token).room; }
  const request = room.current.skills.find(item => item.id === requestId);
  assert.deepEqual(new Set(request.collaboration.acknowledgedPlayerIds), new Set(request.collaboration.playerIds));
  assert.ok(request.collaboration.completedAt);
  assert.equal(request.executionConfirmed, true);
  assert.equal(request.collaboration.autoCompleteOnAcknowledgement, true);
  assert.equal(room.demo.guide.kind, 'progress');
  assert.ok(room.current.skills.every(item => item.roleId !== 6), 'postgame weasel is not triggered during play');
  assert.equal(room.phase, 'playing');
});

const demoClientSource = await readFile(new URL('../../dist/js/demo-room.js', import.meta.url), 'utf8');
const settleClient = () => new Promise(resolve => setImmediate(resolve));

function clientHarness(fetchResponse) {
  const storage = new Map([['normal-identity', '原身份'], ['zoo_tab_identity', '{"name":"正常玩家","role":"player"}']]);
  const requests = [], accepted = [], errors = [], timers = new Map();
  const document = { hidden: false, cookie: 'zoo_identity_name=正常玩家' };
  let timerId = 0;
  const context = vm.createContext({
    window: {}, document, encodeURIComponent,
    sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) },
    async fetch(path, options = {}) { requests.push({ path, ...options }); return fetchResponse(path, options); },
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(demoClientSource, context);
  const client = new context.window.ZooDemoClient({ onRoom: room => accepted.push(room), onError: error => errors.push(error) });
  return { client, storage, requests, accepted, errors, timers, document, context };
}

const demoClientData = () => ({ session: { name: '演示裁判', role: 'judge', token: 'demo-token' }, room: { id: 'demo-room', revision: 0, demo: { filling: false, nextInMs: 650 } } });
const clientResponse = data => ({ ok: true, status: 200, json: async () => structuredClone(data) });

test('the demo client keeps the remembered identity, restores its tab and routes only its own room requests', async () => {
  const h = clientHarness(path => clientResponse(path === '/api/demo/rooms' ? demoClientData() : { room: demoClientData().room }));
  const normalSession = { name: '正常玩家', role: 'player', token: 'real-token' };
  await h.client.create(normalSession);
  assert.equal(h.client.route('/api/rooms/demo-room/actions'), '/api/demo/rooms/demo-room/actions');
  assert.equal(h.client.route('/api/rooms/real-room/actions'), '/api/rooms/real-room/actions');
  assert.equal(h.client.route('/api/rooms/demo-room-extra'), '/api/rooms/demo-room-extra');
  assert.equal(h.client.route('/api/session'), '/api/session');
  assert.equal(h.storage.get('normal-identity'), '原身份');
  assert.equal(h.storage.get('zoo_tab_identity'), '{"name":"正常玩家","role":"player"}');
  assert.equal(h.document.cookie, 'zoo_identity_name=正常玩家');
  const restored = new h.context.window.ZooDemoClient({ onRoom() {}, onError() {} });
  const result = await restored.restore('demo-room');
  assert.equal(result.session.token, 'demo-token');
  assert.equal(h.requests.filter(request => request.path === '/api/demo/rooms').length, 1, 'refresh restores the existing room');
  assert.equal(h.requests.at(-1).headers.Authorization, 'Bearer demo-token');
  assert.equal(h.client.leave(), normalSession);
  assert.equal(h.client.active, false);
  assert.equal(h.storage.has('zoo_demo_room'), false);
  assert.equal(h.storage.get('normal-identity'), '原身份');
  assert.equal(h.storage.get('zoo_tab_identity'), '{"name":"正常玩家","role":"player"}');
  assert.equal(h.document.cookie, 'zoo_identity_name=正常玩家');
  assert.equal(h.requests.at(-1).headers.Authorization, 'Bearer demo-token');
  assert.equal(JSON.parse(h.requests.at(-1).body).type, 'demo_close');
});

test('a pending demo poll cannot restore the old room or its timer after the visitor exits', async () => {
  let finishPoll;
  const pendingPoll = new Promise(resolve => { finishPoll = resolve; });
  const h = clientHarness((path, options) => path === '/api/demo/rooms' ? clientResponse(demoClientData())
    : options.method === 'POST' ? clientResponse({ deleted: true }) : pendingPoll);
  await h.client.create(null);
  h.client.watch();
  h.client.leave();
  finishPoll(clientResponse({ room: { ...demoClientData().room, revision: 2 } }));
  await settleClient();
  assert.equal(h.client.active, false);
  assert.equal(h.accepted.length, 0);
  assert.equal(h.errors.length, 0);
  assert.equal(h.timers.size, 0);
});

test('pausing invalidates an in-flight autoplay poll before its action response arrives', async () => {
  let finishPoll;
  const pending = new Promise(resolve => { finishPoll = resolve; });
  const paused = { ...demoClientData().room, phase: 'pregame', revision: 10,
    demo: { mode: 'test', observer: {}, paused: true, nextInMs: 0 } };
  let poll = 0;
  const h = clientHarness(path => path === '/api/demo/rooms' ? clientResponse(demoClientData())
    : ++poll === 1 ? pending : clientResponse({ room: paused }));
  await h.client.create(null);
  h.client.watch();
  const first = h.client.beginAction(), second = h.client.beginAction();
  finishPoll(clientResponse({ room: { ...paused, phase: 'playing', revision: 11, demo: { ...paused.demo, paused: false } } }));
  await settleClient();
  assert.equal(h.accepted.length, 0, 'late autoplay cannot advance the visible page while pause is pending');
  assert.equal(h.timers.size, 0);
  h.client.endAction(first, paused);
  assert.equal(poll, 1, 'queued actions keep polling suspended until all have settled');
  h.client.endAction(second, paused);
  await settleClient();
  assert.equal(h.accepted.length, 0);
  assert.equal([...h.timers.values()][0].delay, 1800);
});

test('paused observer heartbeat cannot replace its page, but an explicit resume enables updates again', async () => {
  const paused = { ...demoClientData().room, revision: 4, phase: 'draw',
    demo: { mode: 'test', observer: {}, paused: true, nextInMs: 0 } };
  const running = { ...paused, revision: 5, phase: 'pregame', demo: { ...paused.demo, paused: false } };
  const h = clientHarness(path => clientResponse(path === '/api/demo/rooms' ? demoClientData() : { room: running }));
  await h.client.create(null);
  h.client.watch(paused);
  await settleClient();
  assert.equal(h.accepted.length, 0);
  const actionId = h.client.beginAction();
  h.client.endAction(actionId, { ...paused, demo: { ...paused.demo, paused: false } });
  await settleClient();
  assert.equal(h.accepted.length, 1);
  assert.equal(h.accepted[0].phase, 'pregame');
});

test('countdown-only polls preserve the rendered UI while seating polls use the next scheduled interval', async () => {
  const states = [
    { filling: true, nextInMs: 300 },
    { filling: true, nextInMs: 150 },
    { filling: false, nextInMs: 500 },
  ];
  const h = clientHarness(path => path === '/api/demo/rooms' ? clientResponse(demoClientData())
    : clientResponse({ room: { ...demoClientData().room, revision: 1, demo: states.shift() } }));
  await h.client.create(null);
  h.client.watch();
  await settleClient();
  assert.equal(h.accepted.length, 1);
  assert.equal([...h.timers.values()][0].delay, 300);
  let scheduled = [...h.timers.entries()][0];
  h.timers.delete(scheduled[0]); scheduled[1].callback();
  await settleClient();
  assert.equal(h.accepted.length, 1, 'a countdown change alone does not rerender card controls');
  assert.equal([...h.timers.values()][0].delay, 150);
  scheduled = [...h.timers.entries()][0];
  h.timers.delete(scheduled[0]); scheduled[1].callback();
  await settleClient();
  assert.equal(h.accepted.length, 2);
  assert.equal([...h.timers.values()][0].delay, 650);
});

test('a poll immediately following an accepted action does not redeliver the same demo snapshot', async () => {
  const accepted = { ...demoClientData().room, revision: 2 };
  let current = accepted;
  const h = clientHarness(path => clientResponse(path === '/api/demo/rooms' ? demoClientData() : { room: current }));
  await h.client.create(null);
  h.client.watch(accepted);
  await settleClient();
  assert.equal(h.accepted.length, 0);
  current = { ...accepted, revision: 3 };
  const [id, scheduled] = [...h.timers.entries()][0];
  h.timers.delete(id); scheduled.callback();
  await settleClient();
  assert.equal(h.accepted.length, 1);
  assert.equal(h.accepted[0].revision, 3);
});

test('random recipient confirmations poll at their scheduled intervals and return to normal polling afterward', async () => {
  const states = [
    { confirmingRecipients: true, nextInMs: 90 },
    { confirmingRecipients: true, nextInMs: 0 },
    { confirmingRecipients: true, nextInMs: 20, paused: true },
    { nextInMs: 200 },
  ];
  const h = clientHarness(path => path === '/api/demo/rooms' ? clientResponse(demoClientData())
    : clientResponse({ room: { ...demoClientData().room, revision: 1, demo: states.shift() } }));
  await h.client.create(null);
  h.client.watch();
  await settleClient();
  assert.equal([...h.timers.values()][0].delay, 90);
  for (const delay of [50, 1800, 650]) {
    const [id, timer] = [...h.timers.entries()][0];
    h.timers.delete(id);
    timer.callback();
    await settleClient();
    assert.equal([...h.timers.values()][0].delay, delay);
  }
});
