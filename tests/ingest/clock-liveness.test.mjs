import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createIngestStore } from '../../services/ingest/store.mjs';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomConsumer } from '../../services/ingest/room-consumer.mjs';
import { startIngest } from '../../services/ingest/main.mjs';
import { loadIngestConfig } from '../../services/ingest/config.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const context = { roomId: 'liveness-room', roomRound: 1, gameUuid: 'liveness-game', revision: 1, active: true,
  players: Array.from({ length: 8 }, (_, i) => ({ playerId: `seat-${i + 1}`, gamePlayerId: i + 1,
    accountId: `account-${i + 1}`, fullBattleTag: `Liveness${i + 1}#0000` })) };
const sourceContext = { gameUuid: context.gameUuid, gameType: 'friendly', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 };
const event = (seq, kind = 'round_changed', gameRound = 10, phase = 'combat', payload = {}) => ({ seq, kind, gameRound, phase,
  visibility: 'public', payload, evidence: { eventId: `liveness-capture:${seq}` } });
const frame = values => ({ schema: 2, captureId: 'liveness-capture', firstSeq: values[0].seq, lastSeq: values.at(-1).seq, events: values });
const clock = store => store.readRoomEvents({ cursor: 0, limit: 1000 }).filter(value => value.key.split('/')[4] === 'game.clock').at(-1)?.value;

async function fixture(t, name) {
  const parent = workPath('tmp', 'tests', 'clock-liveness'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, `${name}-`)), path = join(directory, 'ingest.sqlite');
  let at = 1000, store, consumer;
  const now = () => at;
  function open() {
    store = createIngestStore({ path, now, sourceFactory: createSourceReducer, reducerVersion: 'source-v2-8' });
    consumer = createRoomConsumer(store, { now, sourceTtlMs: 20_000 });
    store.setFrameHooks({ beforeAppend: (id, { receivedAt }) => consumer.heartbeat(id, receivedAt),
      afterAppend: id => consumer.accept(id), onRollback: ids => consumer.invalidate(ids) });
  }
  open();
  store.putRoomContext(context.roomId, context);
  store.createCapture({ captureId: 'liveness-capture', accountId: 'account-1', gameUuid: context.gameUuid, context, sourceContext });
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  return { path, now, setTime(value) { at = value; }, get store() { return store; }, get consumer() { return consumer; },
    append(values) { return store.appendFramesBatch([{ captureId: 'liveness-capture', frame: frame(values), receivedAt: at }]); },
    restart() { store.close(); open(); } };
}

test('trusted heartbeat keeps a quiet phase alive; an actual TTL lapse persists one deterministic unavailable control', async t => {
  const f = await fixture(t, 'expiry');
  assert.equal(f.append([event(1)])[0].result.ack, 1);
  assert.equal(clock(f.store).available, true);
  f.setTime(20_000); f.consumer.heartbeat('liveness-capture');
  assert.equal(f.consumer.expire().length, 0, 'no semantic content is needed while heartbeats remain live');
  f.setTime(39_999); assert.equal(f.consumer.expire().length, 0);
  f.setTime(40_000); assert.equal(f.consumer.expire().length, 1);
  assert.equal(clock(f.store).available, false);
  const records = f.store.readControlRecords(context.roomId).filter(record => record.payload.type === 'source_unavailable');
  assert.equal(records.length, 1);
  assert.equal(records[0].payload.lastSeenAt, 20_000);
  assert.equal(records[0].payload.expiredAt, 40_000);
  assert.equal(records[0].payload.throughSeq, 1);
  f.setTime(60_000); assert.equal(f.consumer.expire().length, 0);
  assert.equal(f.store.readControlRecords(context.roomId).filter(record => record.payload.type === 'source_unavailable').length, 1);
  assert.equal(f.store.getCapture('liveness-capture').ack, 1, 'expiry does not fabricate a source event or an ACK');
});

test('restart and heartbeat cannot revive an expired phase; only a later real boundary crosses its persistent watermark', async t => {
  const f = await fixture(t, 'resume');
  f.append([event(1)]); f.setTime(21_000); f.consumer.expire();
  const before = f.store.readRoomEvents({ cursor: 0, limit: 1000 });
  f.restart(); assert.equal(f.consumer.expire().length, 0);
  f.consumer.heartbeat('liveness-capture');
  assert.equal(f.store.getCapture('liveness-capture').status.clockAvailable, false);
  assert.deepEqual(f.store.readRoomEvents({ cursor: 0, limit: 1000 }), before);
  assert.equal(f.append([event(2, 'player_changed', 10, 'combat', { playerId: 1, after: { health: 20 } })])[0].result.ack, 2);
  assert.equal(clock(f.store).available, false);
  assert.equal(f.append([event(3, 'round_changed', 11, 'recruit')])[0].result.ack, 3);
  assert.equal(clock(f.store).available, true);
  assert.equal(clock(f.store).gameRound, 11);
  const control = f.store.readControlRecords(context.roomId).at(-1).payload;
  assert.deepEqual([control.sourceAvailable, control.resumedBoundarySeq, control.unavailableThroughSeq], [true, 3, 1]);
  f.restart(); assert.equal(f.consumer.status(context.roomId).sources[0].available, true);
});

test('the same heartbeat and control sequence has the same expiry result regardless of sweep receipt time', async t => {
  const runs = [];
  for (const at of [21_000, 90_000]) {
    const f = await fixture(t, `determinism-${at}`);
    f.append([event(1)]); f.setTime(at); f.consumer.expire();
    runs.push({ events: f.store.readRoomEvents({ cursor: 0, limit: 1000 }), controls: f.store.readControlRecords(context.roomId) });
  }
  assert.deepEqual(runs[0], runs[1]);
});

test('an expiry commit failure changes no durable status or clock and retries after cache invalidation', async t => {
  const f = await fixture(t, 'expiry-failure');
  f.append([event(1)]); f.setTime(21_000);
  const beforeStatus = f.store.getCapture('liveness-capture').status;
  const beforeEvents = f.store.readRoomEvents({ cursor: 0, limit: 1000 });
  const db = new DatabaseSync(f.path);
  db.exec(`CREATE TRIGGER fail_clock_expiry BEFORE INSERT ON control_records WHEN NEW.type='source_unavailable'
    BEGIN SELECT RAISE(ABORT, 'forced_clock_expiry_failure'); END`);
  assert.throws(() => f.consumer.expire(), /forced_clock_expiry_failure/);
  assert.deepEqual(f.store.getCapture('liveness-capture').status, beforeStatus);
  assert.deepEqual(f.store.readRoomEvents({ cursor: 0, limit: 1000 }), beforeEvents);
  assert.equal(f.consumer.status(context.roomId).sources[0].available, true);
  db.exec('DROP TRIGGER fail_clock_expiry'); db.close();
  assert.equal(f.consumer.expire().length, 1);
  assert.equal(clock(f.store).available, false);
});

test('outer frame COMMIT failure rolls back ACK, heartbeat, unavailable control and clock together', async t => {
  const f = await fixture(t, 'frame-failure');
  f.append([event(1)]); f.setTime(21_000);
  const beforeStatus = f.store.getCapture('liveness-capture').status;
  const beforeEvents = f.store.readRoomEvents({ cursor: 0, limit: 1000 });
  const db = new DatabaseSync(f.path);
  db.exec(`CREATE TABLE clock_parent(id PRIMARY KEY);
    CREATE TABLE clock_child(id REFERENCES clock_parent(id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER fail_clock_frame AFTER INSERT ON frames BEGIN INSERT INTO clock_child VALUES('missing'); END;`);
  const values = [event(2, 'player_changed', 10, 'combat', { playerId: 1, after: { health: 15 } })];
  assert.throws(() => f.append(values), /FOREIGN KEY/);
  assert.equal(f.store.getCapture('liveness-capture').ack, 1);
  assert.deepEqual(f.store.getCapture('liveness-capture').status, beforeStatus);
  assert.deepEqual(f.store.readRoomEvents({ cursor: 0, limit: 1000 }), beforeEvents);
  db.exec('DROP TRIGGER fail_clock_frame'); db.close();
  assert.equal(f.append(values)[0].result.ack, 2);
  assert.equal(clock(f.store).available, false);
  assert.equal(f.store.getCapture('liveness-capture').status.lastSeenAt, 21_000);
});

test('production HTTP capture/status/frame activity uses server time and startup expiry preserves the revoked watermark', async t => {
  const parent = workPath('tmp', 'tests', 'clock-liveness'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'http-'));
  let at = 1000, app, base;
  const config = { ...loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: 'clock-http-internal-token-24',
    ZOO_INGEST_DATABASE: join(directory, 'ingest.sqlite') }), port: 0 };
  const options = { config, now: () => at, livenessSweepMs: 0, resolveCapture: async () => ({
    webState: { state: 'in_room', roomId: context.roomId }, context, classification: 'player_primary' }) };
  t.after(async () => { await app?.close(); await rm(directory, { recursive: true, force: true }); });
  const open = async () => { app = await startIngest(options); base = `http://127.0.0.1:${app.server.address().port}`; };
  const post = async (path, body, token) => {
    const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    assert.equal(response.ok, true, `${path} HTTP ${response.status}`); return response.json();
  };
  await open();
  const pairing = await post('/ingest/v2/pairings', {});
  await post('/internal/v2/pairings/confirm', { code: pairing.code, accountId: 'account-1' }, config.internalToken);
  const session = await post('/ingest/v2/sessions', { deviceToken: pairing.deviceToken }), token = session.sessionToken;
  await post('/ingest/v2/captures', { captureId: 'liveness-capture', gameUuid: context.gameUuid, context: sourceContext, lastSeenAt: 9999999999999 }, token);
  assert.equal(app.store.getCapture('liveness-capture').status.lastSeenAt, 1000);
  await post('/ingest/v2/captures/liveness-capture/frames', frame([event(1)]), token);
  assert.equal(clock(app.store).available, true);
  at = 10_000;
  await post('/ingest/v2/status', { captureId: 'liveness-capture', lastSeenAt: 9999999999999,
    gameState: { stage: 'combat', round: 99 } }, token);
  assert.equal(app.store.getCapture('liveness-capture').status.lastSeenAt, 10_000);
  assert.equal(clock(app.store).gameRound, 10, 'status gameState is display input, not a semantic boundary');
  at = 30_000; assert.equal(app.roomConsumer.expire().length, 1);
  await post('/ingest/v2/status', { captureId: 'liveness-capture' }, token);
  assert.equal(clock(app.store).available, false);
  await post('/ingest/v2/captures/liveness-capture/frames', frame([event(2, 'round_changed', 11, 'recruit')]), token);
  assert.equal(clock(app.store).available, true);
  await app.close(); at = 50_000; await open();
  assert.equal(clock(app.store).available, false, 'startup revokes the already expired source before serving requests');
  assert.equal(app.store.getCapture('liveness-capture').status.clockUnavailableThroughSeq, 2);
  await post('/ingest/v2/status', { captureId: 'liveness-capture' }, token);
  assert.equal(clock(app.store).available, false, 'a successful authenticated heartbeat does not revive its old phase');
});
