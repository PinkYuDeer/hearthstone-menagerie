import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { createServer } from '../../server.mjs';

const JOIN_CODE = /^[A-Z0-9]{6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sequenceRandom(values) {
  const pending = [...values];
  return () => {
    assert.ok(pending.length, 'room code generation consumed the supplied collision sequence');
    return pending.shift();
  };
}

function legacyState() {
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: '旧房间裁判', role: 'judge' });
  const first = engine.createRoom(judge.token, { title: '需要补短码的赛事' });
  const second = engine.createRoom(judge.token, { title: '已有短码的赛事' });
  const third = engine.createRoom(judge.token, { title: '另一场旧赛事' });
  const state = engine.serialize();
  delete state.rooms[first.id].joinCode;
  state.rooms[second.id].joinCode = 'ABC123';
  delete state.rooms[third.id].joinCode;
  return { state, judge, ids: [first.id, second.id, third.id], existingId: second.id };
}

test('new rooms receive unique six-character codes without changing UUID identities or draft randomness', () => {
  let draftRandomCalls = 0;
  const engine = new TournamentEngine({}, {
    randomInt: () => { draftRandomCalls += 1; return 0; },
    joinCodeRandomInt: sequenceRandom([...Array(12).fill(0), ...Array(6).fill(1)]),
  });
  const judge = engine.createSession({ name: '短码裁判', role: 'judge' });
  const first = engine.createRoom(judge.token, { title: '首次创建' });
  const second = engine.createRoom(judge.token, { title: '碰撞后创建' });
  assert.equal(first.joinCode, 'AAAAAA');
  assert.equal(second.joinCode, 'BBBBBB');
  assert.match(first.id, UUID);
  assert.match(second.id, UUID);
  assert.notEqual(first.id, second.id);
  assert.equal(draftRandomCalls, 0, 'sharing codes do not consume the draft draw random source');
  assert.equal(engine.resolveRoomId(first.id), first.id);
  assert.equal(engine.resolveRoomId(first.joinCode.toLowerCase()), first.id);
  assert.equal(engine.resolveRoomId(second.joinCode), second.id);
  assert.deepEqual(new Set(engine.listRooms().map(room => room.joinCode)), new Set(['AAAAAA', 'BBBBBB']));
});

test('existing saved codes remain reserved when another room is created', () => {
  const fixture = legacyState();
  fixture.state.rooms[fixture.ids[0]].joinCode = 'CCCCCC';
  fixture.state.rooms[fixture.existingId].joinCode = 'AAAAAA';
  fixture.state.rooms[fixture.ids[2]].joinCode = 'DDDDDD';
  const engine = new TournamentEngine(fixture.state, {
    joinCodeRandomInt: sequenceRandom([...Array(6).fill(0), ...Array(6).fill(1)]),
  });
  const room = engine.createRoom(fixture.judge.token, { title: '避开保存的短码' });
  assert.equal(room.joinCode, 'BBBBBB');
  assert.equal(engine.resolveRoomId('aaaaaa'), fixture.existingId);
  assert.equal(engine.getRoom(fixture.existingId).joinCode, 'AAAAAA');
});

test('constructing and restoring old rooms fills missing codes, preserves saved codes and keeps codes stable', () => {
  const fixture = legacyState();
  const engine = new TournamentEngine(fixture.state);
  const rooms = fixture.ids.map(id => engine.getRoom(id));
  for (const room of rooms) {
    assert.match(room.joinCode, JOIN_CODE);
    assert.equal(engine.resolveRoomId(room.joinCode.toLowerCase()), room.id);
  }
  assert.equal(new Set(rooms.map(room => room.joinCode)).size, rooms.length);
  assert.equal(engine.getRoom(fixture.existingId).joinCode, 'ABC123');
  const saved = engine.serialize();
  const restarted = new TournamentEngine(saved);
  assert.deepEqual(restarted.listRooms().map(({ id, joinCode }) => ({ id, joinCode })), engine.listRooms().map(({ id, joinCode }) => ({ id, joinCode })));
  const restored = new TournamentEngine();
  restored.restore(fixture.state);
  assert.equal(restored.getRoom(fixture.existingId).joinCode, 'ABC123');
  for (const room of restored.listRooms()) assert.match(room.joinCode, JOIN_CODE);
  assert.equal(new Set(restored.listRooms().map(room => room.joinCode)).size, fixture.ids.length);
  const restoredSaved = restored.serialize();
  restored.restore(restoredSaved);
  assert.deepEqual(restored.serialize(), restoredSaved, 'restoring persisted short codes does not change them');
});

test('unknown codes fail to resolve and dissolving a room removes its short-code alias', () => {
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: '删除短码裁判', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: '随后解散' });
  assert.throws(() => engine.resolveRoomId('UNKNOWN'), error => error.status === 404);
  engine.action(room.id, judge.token, { type: 'dissolve_room', revision: room.revision, voidMatchConfirmed: true });
  assert.throws(() => engine.resolveRoomId(room.joinCode), error => error.status === 404);
  assert.throws(() => engine.resolveRoomId(room.id), error => error.status === 404);
});

async function harness(t, initialState) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-short-links-'));
  const dataFile = join(directory, 'rooms.json');
  if (initialState) await writeFile(dataFile, JSON.stringify(initialState), 'utf8');
  let server;
  let base;
  const controllers = new Set();
  async function start() {
    server = await createServer({ authEnabled: false, dataFile, persistenceMode: 'legacy', presenceGraceMs: 10000 });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() {
    if (!server?.listening) return;
    for (const controller of controllers) controller.abort();
    controllers.clear();
    server.closeEventStreams();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  await start();
  async function api(path, { method = 'GET', token, body, status = 200 } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const value = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(value)}`);
    return value;
  }
  async function events(reference, actor) {
    const controller = new AbortController();
    controllers.add(controller);
    const response = await fetch(`${base}/api/rooms/${reference}/events?token=${encodeURIComponent(actor.token)}`, { signal: controller.signal });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    return {
      async nextRoom() {
        const timeout = setTimeout(() => controller.abort(new Error('room event did not arrive')), 3000);
        try {
          while (true) {
            let separator = pending.indexOf('\n\n');
            while (separator >= 0) {
              const message = pending.slice(0, separator);
              pending = pending.slice(separator + 2);
              const data = message.split('\n').find(line => line.startsWith('data: '));
              if (data) return JSON.parse(data.slice(6)).room;
              separator = pending.indexOf('\n\n');
            }
            const part = await reader.read();
            assert.equal(part.done, false, 'the event stream stays open');
            pending += decoder.decode(part.value, { stream: true });
          }
        } finally { clearTimeout(timeout); }
      },
      close() { controller.abort(); controllers.delete(controller); },
    };
  }
  return { api, events, start, stop, dataFile, get base() { return base; } };
}

test('server startup persists migrated short codes before any mutation and keeps them after restart', async t => {
  const fixture = legacyState();
  const h = await harness(t, fixture.state);
  const initialSaved = JSON.parse(await readFile(h.dataFile, 'utf8'));
  for (const id of fixture.ids) assert.match(initialSaved.rooms[id].joinCode, JOIN_CODE);
  assert.equal(initialSaved.rooms[fixture.existingId].joinCode, 'ABC123');
  const { rooms } = await h.api('/api/rooms');
  for (const listed of rooms) {
    assert.equal(listed.joinCode, initialSaved.rooms[listed.id].joinCode);
    const { room } = await h.api(`/api/rooms/${listed.joinCode.toLowerCase()}`);
    assert.equal(room.id, listed.id);
    assert.equal(room.joinCode, listed.joinCode);
  }
  await h.stop();
  await h.start();
  const restartedSaved = JSON.parse(await readFile(h.dataFile, 'utf8'));
  for (const id of fixture.ids) {
    assert.equal(restartedSaved.rooms[id].joinCode, initialSaved.rooms[id].joinCode);
    assert.equal((await h.api(`/api/rooms/${initialSaved.rooms[id].joinCode}`)).room.id, id);
  }
});

test('short and legacy sharing URLs both serve the tournament, including HEAD requests', async t => {
  const h = await harness(t);
  for (const path of ['/?r=abc123', '/arena?r=ABC123', '/?room=legacy-room', '/arena?room=legacy-room']) {
    const response = await fetch(`${h.base}${path}`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /id="app"/);
    const head = await fetch(`${h.base}${path}`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  }
});

test('short-code APIs preserve action permissions and share one UUID event stream', async t => {
  const h = await harness(t);
  const judge = await h.api('/api/session', { method: 'POST', status: 201, body: { name: '链接裁判#1000', role: 'judge' } });
  const player = await h.api('/api/session', { method: 'POST', status: 201, body: { name: '链接选手#1000', role: 'player' } });
  const { room } = await h.api('/api/rooms', { method: 'POST', token: judge.token, status: 201, body: { title: '短码同步赛事' } });
  assert.match(room.joinCode, JOIN_CODE);
  const reference = room.joinCode.toLowerCase();
  assert.equal((await h.api(`/api/rooms/${reference}`)).room.id, room.id);
  await h.api(`/api/rooms/${reference}/actions`, {
    method: 'POST', token: player.token, status: 403,
    body: { type: 'rename_room', title: '选手不能改名', revision: room.revision },
  });
  await h.api(`/api/rooms/${reference}/actions`, {
    method: 'POST', status: 403,
    body: { type: 'rename_room', title: '访客不能改名', revision: room.revision },
  });
  const stream = await h.events(reference, judge);
  const initial = await stream.nextRoom();
  assert.equal(initial.id, room.id);
  const first = await h.api(`/api/rooms/${room.id}/actions`, {
    method: 'POST', token: judge.token,
    body: { type: 'rename_room', title: 'UUID操作已同步', revision: initial.revision },
  });
  const firstUpdate = await stream.nextRoom();
  assert.equal(firstUpdate.id, room.id);
  assert.equal(firstUpdate.title, 'UUID操作已同步');
  assert.equal(firstUpdate.revision, first.room.revision);
  const second = await h.api(`/api/rooms/${reference}/actions`, {
    method: 'POST', token: judge.token,
    body: { type: 'rename_room', title: '短码操作已同步', revision: first.room.revision },
  });
  const secondUpdate = await stream.nextRoom();
  assert.equal(secondUpdate.id, room.id);
  assert.equal(secondUpdate.title, '短码操作已同步');
  assert.equal(secondUpdate.revision, second.room.revision);
  assert.equal((await h.api(`/api/rooms/${room.id}`)).room.joinCode, room.joinCode);
  stream.close();
});
