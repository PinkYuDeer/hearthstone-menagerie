import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { ANIMAL_KEYS } from '#server/engine/rules/bootstrap.mjs';
import { createRoomTransactions, persistFullState } from '#server/http/room-store.mjs';
import { createTestBotRuntime } from '#server/http/test-bot-runtime.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

function controlledTimer(t) {
  const timers = [], cleared = [];
  t.mock.method(globalThis, 'setInterval', (callback, milliseconds) => {
    const timer = { callback, milliseconds, unref() { this.unrefed = true; } };
    timers.push(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearInterval', timer => { cleared.push(timer); });
  return { timers, cleared };
}

function fixture(t, { playing = false } = {}) {
  const first = ['deer', 'weasel', 'mouse', 'cat', 'rabbit', 'fox', 'spider', 'mandarin-duck'];
  const engine = new RoomEngine({}, { betaTestRoomsEnabled: true, randomInt: n => n - 1,
    allowedAnimalKeys: [...first, ...ANIMAL_KEYS.filter(key => !first.includes(key))] });
  const judge = engine.createSession({ role: 'judge', name: 'BotRuntimeJudge#1001' });
  const human = engine.createSession({ role: 'player', name: 'BotRuntimePlayer#1001' });
  const room = engine.createRoom(judge.token, { title: 'Bot runtime orchestration' });
  engine.action(room.id, human.token, { type: 'join', seat: 1, revision: room.revision });
  const act = (type, fields = {}) => engine.action(room.id, judge.token,
    { type, ...fields, revision: engine.roomRevision(room.id) });
  act('start_beta_test');
  if (playing) {
    act('draw');
    act('advance');
    act('choose_god_role', { animalKey: 'bear' });
    act('start_game', { skipPregamePlayerIds: engine.getRoom(room.id, judge.token).current.preparation.waitingIds });
  }
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT NOT NULL); CREATE TABLE sessions(token TEXT PRIMARY KEY,state TEXT NOT NULL)');
  const store = { db };
  persistFullState(store, engine.serialize());
  t.after(() => db.close());
  const unit = createRoomTransactions({ engine, store });
  const calls = [], published = [];
  let stopping = false;
  const options = { enabled: true, engine, NO_MUTATION: unit.NO_MUTATION, isStopping: () => stopping,
    internalToken: () => 'runtime-token',
    transaction(id, operation, committed, settings) {
      calls.push({ id, settings });
      return unit.transaction(id, operation, committed, settings);
    },
    publish(updated) {
      assert.equal(stored(JSON.parse(db.prepare('SELECT state FROM rooms WHERE id=?').get(updated.id).state)).revision,
        stored(engine.storedRoom(updated.id)).revision);
      published.push(updated);
    } };
  return { engine, roomId: room.id, options, calls, published, db,
    stop(value) { stopping = value; }, stored() { return db.prepare('SELECT state FROM rooms WHERE id=?').get(room.id).state; } };
}

test('disabled runtime does not create a timer, transact, or publish', t => {
  const clock = controlledTimer(t), f = fixture(t);
  const runtime = createTestBotRuntime({ ...f.options, enabled: false });
  runtime.close();
  assert.equal(clock.timers.length, 0);
  assert.equal(clock.cleared.length, 0);
  assert.equal(f.calls.length, 0);
  assert.equal(f.published.length, 0);
});

test('progress uses the original tracked-session transaction and publishes only after commit; idle ticks never rewrite rooms', async t => {
  const clock = controlledTimer(t), f = fixture(t);
  const runtime = createTestBotRuntime(f.options);
  t.after(() => runtime.close());
  assert.equal(clock.timers[0].milliseconds, 1000);
  assert.equal(clock.timers[0].unrefed, true);
  await clock.timers[0].callback();
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0].settings, { trackSessions: true });
  assert.equal(f.published.length, 1);
  const before = f.stored();
  f.db.exec(`CREATE TRIGGER reject_idle_update BEFORE UPDATE ON rooms
    BEGIN SELECT RAISE(ABORT, 'idle tick attempted persistence'); END`);
  await clock.timers[0].callback();
  assert.equal(f.calls.length, 2);
  assert.equal(f.published.length, 1);
  assert.equal(f.stored(), before);
  await clock.timers[0].callback();
  assert.equal(f.calls.length, 2, 'unchanged idle key skips the transaction entirely');
});

test('a pending global fetch excludes overlapping ticks, binding is throttled, and each attempt rereads the token callback', async t => {
  const clock = controlledTimer(t), f = fixture(t, { playing: true });
  const entered = Promise.withResolvers(), gate = Promise.withResolvers(), requests = [];
  let now = 10_000, token = 'first-token';
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ path: new URL(url).pathname, authorization: init.headers.authorization,
      redirect: init.redirect, signal: init.signal });
    if (requests.length === 1) { entered.resolve(); await gate.promise; }
    return Response.json({ sources: [] });
  });
  const runtime = createTestBotRuntime({ ...f.options, ingestOrigin: 'http://127.0.0.1:1', internalToken: () => token });
  t.after(() => runtime.close());
  const first = clock.timers[0].callback();
  await entered.promise;
  await clock.timers[0].callback();
  assert.equal(requests.length, 1);
  assert.equal(f.calls.length, 0);
  gate.resolve();
  await first;
  assert.equal(f.calls.length, 1);
  token = 'second-token';
  now = 12_999;
  await clock.timers[0].callback();
  assert.equal(requests.length, 1);
  now = 13_000;
  await clock.timers[0].callback();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map(row => row.authorization), ['Bearer first-token', 'Bearer second-token']);
  assert.equal(requests[0].path, `/internal/v2/rooms/${encodeURIComponent(f.roomId)}/status`);
  assert.equal(requests[0].redirect, 'error');
  assert.ok(requests[0].signal instanceof AbortSignal);
});

test('the fresh transaction gate rechecks stopping and returns the shared NO_MUTATION without persisting or publishing', async t => {
  const clock = controlledTimer(t), f = fixture(t), before = f.stored();
  const runtime = createTestBotRuntime({ ...f.options, transaction(...args) {
    f.stop(true);
    return f.options.transaction(...args);
  } });
  t.after(() => runtime.close());
  await clock.timers[0].callback();
  assert.equal(f.calls.length, 1);
  assert.equal(f.stored(), before);
  assert.equal(f.published.length, 0);
  await clock.timers[0].callback();
  assert.equal(f.calls.length, 1, 'stopping skips the next whole tick');
});

test('close only clears the timer and does not create a second closed-state gate', async t => {
  const clock = controlledTimer(t), f = fixture(t);
  const runtime = createTestBotRuntime(f.options);
  runtime.close();
  assert.deepEqual(clock.cleared, clock.timers);
  await clock.timers[0].callback();
  assert.equal(f.calls.length, 1);
  assert.equal(f.published.length, 1);
});
