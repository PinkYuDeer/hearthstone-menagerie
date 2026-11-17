import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createIngestRuntime } from '#server/http/ingest-runtime.mjs';
import { createRoomTransactions, persistFullState } from '#server/http/room-store.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { encodeRuleSnapshotManifest } from '#server/ingest/service/rule-snapshot-storage.mjs';
import { lobby } from '#test/server/support/room.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

const at = '2026-11-11T12:00:00.000Z';
const service = { async get() { return null; } };
const registry = () => ({ prepare: async () => {}, capture: () => () => null });

function fixture(t) {
  const scenario = lobby();
  scenario.act('draw');
  scenario.act('advance');
  scenario.act('choose_god_role', { animalKey: 'bear' });
  scenario.start();
  const engine = scenario.engine, roomId = scenario.room.id;
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE rooms(id TEXT PRIMARY KEY,state TEXT NOT NULL); CREATE TABLE sessions(token TEXT PRIMARY KEY,state TEXT NOT NULL)');
  const store = { db };
  persistFullState(store, engine.serialize());
  t.after(() => db.close());
  const unit = createRoomTransactions({ engine, store });
  const published = [], trace = [], refreshes = [], publishedRoomEvents = [];
  const runtimeOptions = { engine, store, ...unit, cardCatalogRegistry: registry(), cardCatalogService: service,
    isStopping: () => true, pollMs: 0,
    publish(room) {
      assert.ok(db.prepare('SELECT cursor FROM ingest_room_event_consumers').get()?.cursor > 0);
      assert.equal(stored(JSON.parse(db.prepare('SELECT state FROM rooms WHERE id=?').get(room.id).state)).revision,
        stored(engine.storedRoom(room.id)).revision);
      publishedRoomEvents.push(stored(engine.storedRoom(room.id)).observations.watermarks?.roomEvent);
      published.push(room);
    },
    queueMutation(operation, key) {
      trace.push(['queue', key]);
      return unit.queueMutation(operation, key);
    },
    transaction(id, operation, committed) {
      refreshes.push(id);
      return unit.transaction(id, operation, committed);
    } };
  return { scenario, engine, roomId, db, store, unit, runtimeOptions, published, publishedRoomEvents, trace, refreshes };
}

function sealed(f, { build = null } = {}) {
  const room = stored(f.engine.storedRoom(f.roomId)), sourceId = 'runtime-source';
  const reducer = createSourceReducer({ captureId: sourceId, verify: true,
    sourceContext: { gameUuid: 'runtime-game', gameType: 'friendly', localRole: 'player',
      localPlayerId: 1, perspectiveOwner: 1, intervalId: 'runtime-interval' } });
  reducer.applyBatch([{ seq: 1, kind: 'player_snapshot', gameRound: 1, phase: 'recruit', visibility: 'public',
    observedAt: at, evidence: { eventId: 'runtime-board-event' },
    payload: { boundary: 'round_start', quality: 'observed_partial', players: room.players.map((_player, index) =>
      ({ playerId: index + 1, placement: index + 1, health: 30, armor: index })) } }]);
  if (build) reducer.applyBatch([{ seq: 2, kind: 'game_build_observed', gameRound: 1, phase: 'recruit',
    visibility: 'public', observedAt: at, evidence: { eventId: 'runtime-build-event' }, payload: { build } }]);
  const snapshot = createRuleSnapshot({ context: { roomId: room.id, roomRound: room.game,
    gameUuid: 'runtime-game', revision: room.revision, attemptId: room.observations.attempt?.id ?? null,
    players: room.players.map((player, index) => ({ ...player, accountId: `runtime-account-${index}` })),
    bindings: { [sourceId]: Object.fromEntries(room.players.map((player, index) => [index + 1, player.id])) } },
  sources: [{ sourceId, accountId: 'runtime-account-0', summary: structuredClone(reducer.getSummary()) }] });
  const snapshotId = `rules-${snapshot.digest}`;
  const event = { cursor: 1, roomId: room.id, roomRev: 1, eventId: 'runtime-sealed-event', sealId: 'runtime-seal',
    contextRevision: room.revision, key: [room.id, room.game, snapshot.gameUuid, 'game', 'rule.snapshot', 'game']
      .map(encodeURIComponent).join('/'), value: { snapshotId, digest: snapshot.digest }, evidence: [] };
  const encoded = encodeRuleSnapshotManifest(snapshot), chunks = new Map(encoded.chunks.map(row => [row.digest, row.json]));
  const requests = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    requests.push({ path: url.pathname, cursor: url.searchParams.get('cursor'), limit: url.searchParams.get('limit') });
    assert.equal(init.headers.authorization, 'Bearer runtime-private-token');
    if (url.pathname === '/internal/v2/events') {
      const cursor = Number(url.searchParams.get('cursor'));
      return Response.json(cursor < 1 ? [event] : []);
    }
    if (url.pathname === `/internal/v2/rule-snapshots/${snapshotId}/manifest`)
      return Response.json({ snapshotId, digest: snapshot.digest, manifest: JSON.parse(encoded.json) });
    const chunk = chunks.get(url.pathname.split('/').at(-1));
    assert.ok(chunk, 'only the actual immutable snapshot chunks are requested');
    return Response.json({ digest: url.pathname.split('/').at(-1), json: chunk });
  };
  return { snapshot, event, requests, fetchImpl };
}

const enabled = (f, evidence, extra = {}) => createIngestRuntime({ ...f.runtimeOptions,
  ingestOrigin: 'http://127.0.0.1:1', internalToken: 'runtime-private-token', fetchImpl: evidence.fetchImpl, ...extra });

test('disabled runtime retains empty drain, prepares catalog views, and close leaves its caller SQLite open', async t => {
  const f = fixture(t);
  let reads = 0;
  const runtime = createIngestRuntime({ ...f.runtimeOptions, engine: { options: f.engine.options, storedRoom() { reads++; throw new Error('disabled read'); } } });
  assert.deepEqual(await runtime.drain(), { cursor: 0, processed: 0 });
  assert.equal(runtime.loadRuleEvidence(f.roomId), undefined);
  assert.equal(reads, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE name LIKE 'ingest_%'").get().count, 0);
  assert.equal((await runtime.prepareCardCatalogs([]))('123'), null);
  runtime.close();
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM rooms').get().count, 1);
  assert.deepEqual(await runtime.drain(), { cursor: 0, processed: 0 });
});

test('catalog preparation is awaited before capturing an immutable view, and no-capture registries pin each build once', async t => {
  const f = fixture(t), gate = Promise.withResolvers(), entered = Promise.withResolvers();
  let revision = 1;
  const runtime = createIngestRuntime({ ...f.runtimeOptions, cardCatalogRegistry: {
    async prepare(builds) { assert.deepEqual(builds, ['123']); entered.resolve(); await gate.promise; },
    capture() { const pinned = revision; return () => pinned; },
  } });
  const snapshot = { sources: [{ rounds: [{ sections: { buildObservations: [{ value: { build: '123' } }] } }] }] };
  const pending = runtime.prepareCardCatalogs([snapshot, snapshot]);
  await entered.promise;
  revision = 2;
  gate.resolve();
  const view = await pending;
  revision = 3;
  assert.equal(view('123'), 2);
  const fallback = createIngestRuntime({ ...f.runtimeOptions, cardCatalogRegistry: { getVerifiedCardCatalog: () => revision } });
  const pinned = await fallback.prepareCardCatalogs([]);
  assert.equal(pinned('123'), 3);
  revision = 4;
  assert.equal(pinned('123'), 3);
  assert.equal(pinned('456'), 4);
});

test('sealed batch commits evidence, cursor and room atomically after asynchronous preparation; unchanged catalog skips repeat refresh', async t => {
  const f = fixture(t), evidence = sealed(f), entered = Promise.withResolvers(), gate = Promise.withResolvers();
  let firstPrepare = true;
  const runtime = enabled(f, evidence, { cardCatalogRegistry: {
    async prepare() {
      f.trace.push(['prepare']);
      if (firstPrepare) { firstPrepare = false; entered.resolve(); await gate.promise; }
    },
    capture() { f.trace.push(['capture']); return () => null; },
  } });
  t.after(() => runtime.close());
  const pending = runtime.drain();
  await entered.promise;
  assert.equal(f.trace.some(row => row[0] === 'queue'), false);
  assert.equal(stored(f.engine.storedRoom(f.roomId)).observations.admissions.length, 0);
  gate.resolve();
  assert.deepEqual(await pending, { cursor: 1, processed: 1 });
  assert.equal(f.trace.findIndex(row => row[0] === 'capture') < f.trace.findIndex(row => row[0] === 'queue'), true);
  assert.deepEqual(f.trace.filter(row => row[0] === 'queue').map(row => row[1]), ['ingest-room-events']);
  assert.equal(f.db.prepare('SELECT cursor FROM ingest_room_event_consumers').get().cursor, 1);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM ingest_room_event_applications').get().count, 1);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM ingest_rule_evidence').get().count, 1);
  assert.equal(f.db.prepare('SELECT event_cursor FROM ingest_rule_evidence_heads').get().event_cursor, 1);
  assert.equal(runtime.loadRuleEvidence(f.roomId).digest, evidence.snapshot.digest);
  assert.equal(f.publishedRoomEvents[0].eventId, evidence.event.eventId);
  assert.ok(f.published.length > 0);
  const revision = stored(f.engine.storedRoom(f.roomId)).revision, refreshes = f.refreshes.length;
  assert.deepEqual(await runtime.drain(), { cursor: 1, processed: 0 });
  assert.equal(stored(f.engine.storedRoom(f.roomId)).revision, revision);
  assert.equal(f.refreshes.length, refreshes);
});

test('catalog fingerprint changes trigger one shared refresh while the same seal and catalog remain a no-op', async t => {
  const f = fixture(t), evidence = sealed(f, { build: '123' });
  let catalog = Object.freeze({ revision: 1, payloadSha256: 'a'.repeat(64) });
  const runtime = enabled(f, evidence, { cardCatalogRegistry: {
    async prepare() {}, capture() { const pinned = catalog; return () => pinned; },
  } });
  t.after(() => runtime.close());
  await runtime.drain();
  const firstRevision = stored(f.engine.storedRoom(f.roomId)).revision;
  const refreshes = f.refreshes.length;
  assert.equal(refreshes, 1);
  await runtime.drain();
  assert.equal(f.refreshes.length, refreshes);
  assert.equal(stored(f.engine.storedRoom(f.roomId)).revision, firstRevision);
  catalog = Object.freeze({ revision: 2, payloadSha256: 'b'.repeat(64) });
  assert.deepEqual(await runtime.drain(), { cursor: 1, processed: 0 });
  assert.equal(f.refreshes.length, refreshes + 1);
  assert.ok(stored(f.engine.storedRoom(f.roomId)).revision > firstRevision);
  const nextRevision = stored(f.engine.storedRoom(f.roomId)).revision;
  await runtime.drain();
  assert.equal(f.refreshes.length, refreshes + 1);
  assert.equal(stored(f.engine.storedRoom(f.roomId)).revision, nextRevision);
});

test('failed evidence-head commit rolls back room, applications, cursor and cache; the shared queue retries the same batch', async t => {
  const f = fixture(t), evidence = sealed(f), before = f.engine.serialize();
  const runtime = enabled(f, evidence);
  t.after(() => runtime.close());
  f.db.exec(`CREATE TRIGGER reject_ingest_head BEFORE INSERT ON ingest_rule_evidence_heads
    BEGIN SELECT RAISE(ABORT, 'runtime evidence commit failed'); END`);
  await assert.rejects(runtime.drain(), /runtime evidence commit failed/);
  assert.deepEqual(f.engine.serialize(), before);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM ingest_room_event_applications').get().count, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM ingest_room_event_consumers').get().count, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM ingest_rule_evidence').get().count, 0);
  assert.equal(runtime.loadRuleEvidence(f.roomId), null);
  assert.equal(f.published.length, 0);
  f.db.exec('DROP TRIGGER reject_ingest_head');
  assert.deepEqual(await runtime.drain(), { cursor: 1, processed: 1 });
  assert.equal(evidence.requests.filter(row => row.path === '/internal/v2/events' && row.cursor === '0').length, 2);
  assert.equal(f.db.prepare('SELECT cursor FROM ingest_room_event_consumers').get().cursor, 1);
  assert.equal(runtime.loadRuleEvidence(f.roomId).digest, evidence.snapshot.digest);
});

test('null options retain original defaults and close clears only the timer, leaving explicit drain and SQLite usable', async t => {
  const f = fixture(t), evidence = sealed(f), intervals = [], cleared = [];
  t.mock.method(globalThis, 'setInterval', (callback, milliseconds) => {
    const timer = { callback, milliseconds, unref() { this.unrefed = true; } };
    intervals.push(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearInterval', timer => { cleared.push(timer); });
  t.mock.method(globalThis, 'fetch', evidence.fetchImpl);
  const runtime = enabled(f, evidence, { pollMs: null, batchSize: null, fetchImpl: null });
  assert.equal(intervals.length, 1);
  assert.equal(intervals[0].milliseconds, 250);
  assert.equal(intervals[0].unrefed, true);
  assert.equal(evidence.requests.length, 0, 'construction never starts an initial drain');
  runtime.close();
  assert.deepEqual(cleared, intervals);
  assert.deepEqual(await runtime.drain(), { cursor: 1, processed: 1 });
  assert.equal(evidence.requests.find(row => row.path === '/internal/v2/events').limit, '100');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM rooms').get().count, 1);
});
