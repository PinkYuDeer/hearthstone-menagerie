import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createIngestStore, StoreError } from '../../services/ingest/store.mjs';

const workRoot = process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work';
const options = { reducer: (state, event) => ({ total: state.total + event.payload.value }),
  initialState: () => ({ total: 0 }) };
const event = (seq, value = seq, gameRound = 1) => ({ seq, kind: 'test_value', gameRound, payload: { value } });
const frame = (...events) => ({ firstSeq: events[0].seq, lastSeq: events.at(-1).seq, events });
const isError = (code, status) => e => e instanceof StoreError && e.code === code && e.status === status;
async function fixture(t, extra = {}) {
  const directory = await mkdtemp(join(workRoot, 'store-test-'));
  const path = join(directory, 'test.sqlite');
  let store = createIngestStore({ path, ...options, ...extra });
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  return { path, get store() { return store; }, reopen(override = {}) {
    store.close(); store = createIngestStore({ path, ...options, ...extra, ...override }); return store;
  } };
}

test('durable ack survives restart, gap has no side effect and overlapping repartition is idempotent', async t => {
  const f = await fixture(t), s = f.store;
  s.createCapture({ captureId: 'capture' });
  assert.deepEqual(s.appendFrame('capture', frame(event(2))), { ack: 0, expectedSeq: 1, appended: 0, gap: true });
  assert.equal(s.getSourceState('capture').total, 0);
  assert.equal(s.appendFrame('capture', frame(event(1), event(2))).ack, 2);
  assert.equal(s.appendFrame('capture', frame(event(2), event(3))).appended, 1);
  assert.equal(s.appendFrame('capture', frame(event(1), event(2), event(3))).appended, 0);
  assert.equal(f.reopen().getCapture('capture').ack, 3);
  assert.deepEqual(f.store.getSourceState('capture'), { total: 6 });
  assert.equal(f.store.recovery[0].replayedThrough, 3);
});

test('archive manifests upload in bounded chunks, resume idempotently, and complete atomically', async t => {
  const f = await fixture(t), s = f.store;
  const payload = Buffer.from('compressed-archive');
  const manifest = { schema: 'ingest-archive-v1', deviceAccount: 'acct', compressedBytes: payload.length, rawBytes: 42 };
  const created = s.createArchive({ roomId: 'room', roomRound: 1, sourceId: 'source', archiveId: 'archive', manifest,
    rawBytes: 42, compressedBytes: payload.length });
  assert.equal(created.nextOffset, 0);
  assert.equal(s.appendArchiveChunk('archive', { offset: 0, bytes: payload.subarray(0, 5) }).nextOffset, 5);
  assert.deepEqual(s.appendArchiveChunk('archive', { offset: 0, bytes: payload.subarray(0, 5) }), { nextOffset: 5, duplicate: true });
  assert.equal(s.appendArchiveChunk('archive', { offset: 5, bytes: payload.subarray(5) }).nextOffset, payload.length);
  assert.equal(s.completeArchive('archive').state, 'complete');
  assert.equal(s.getArchive('archive').state, 'complete');
  assert.equal(s.listArchives('room', 1).length, 1);
});

test('same seq different canonical event isolates persistently, canonical object key order does not', async t => {
  const f = await fixture(t), s = f.store;
  s.createCapture({ captureId: 'capture' });
  s.appendFrame('capture', frame(event(1)));
  s.appendFrame('capture', frame({ payload: { value: 1 }, gameRound: 1, kind: 'test_value', seq: 1 }));
  assert.throws(() => s.appendFrame('capture', frame(event(1, 99))), isError('seq_content_conflict', 409));
  assert.equal(f.reopen().getCapture('capture').isolatedReason, 'seq_content_conflict');
  assert.throws(() => f.store.appendFrame('capture', frame(event(2))), isError('capture_isolated', 409));
});

test('reducer failure returns no ack and writes no frame or source state', async t => {
  const f = await fixture(t, { reducer: (state, e) => {
    if (e.payload.value === 99) throw new Error('reducer failed');
    return options.reducer(state, e);
  } });
  f.store.createCapture({ captureId: 'capture' });
  assert.throws(() => f.store.appendFrame('capture', frame(event(1), event(2, 99))), /reducer failed/);
  assert.equal(f.store.getCapture('capture').ack, 0);
  assert.deepEqual(f.store.getSourceState('capture'), { total: 0 });
  assert.equal(f.reopen().getCapture('capture').ack, 0);
});

test('checkpoint loads committed state, corrupt newest falls back, version mismatch replays frames', async t => {
  const f = await fixture(t, { checkpointEvery: 2 });
  f.store.createCapture({ captureId: 'capture' });
  f.store.appendFrame('capture', frame(event(1), event(2)));
  f.store.appendFrame('capture', frame(event(3), event(4)));
  f.store.appendFrame('capture', frame(event(5)));
  assert.equal(f.reopen().recovery[0].throughSeq, 4);
  f.store.close();
  const db = new DatabaseSync(f.path);
  db.exec("UPDATE checkpoints SET summary_json='{}' WHERE through_seq=4"); db.close();
  assert.deepEqual(f.reopen().getSourceState('capture'), { total: 15 });
  assert.equal(f.store.recovery[0].throughSeq, 2);
  assert.equal(f.store.recovery[0].issues[0].code, 'checkpoint_rejected');
  assert.deepEqual(f.reopen({ reducerVersion: '2' }).getSourceState('capture'), { total: 15 });
  assert.equal(f.store.recovery[0].throughSeq, 0);
});

test('damaged stored frame isolates only its capture rather than skipping into later frames', async t => {
  const f = await fixture(t);
  for (const id of ['bad', 'good']) { f.store.createCapture({ captureId: id }); f.store.appendFrame(id, frame(event(1))); }
  f.store.close(); const db = new DatabaseSync(f.path);
  db.exec("UPDATE frames SET canonical_hash='wrong' WHERE capture_id='bad'"); db.close();
  const s = f.reopen();
  assert.equal(s.getCapture('bad').isolatedReason, 'persisted_frame_corrupt');
  assert.equal(s.appendFrame('good', frame(event(2))).ack, 2);
});

test('pairing is single-use and persisted; expiry, revocation and generation invalidate authentication', async t => {
  let now = 100;
  const f = await fixture(t, { now: () => now });
  f.store.createPairing({ pairingId: 'p', codeHash: 'code', deviceId: 'd', tokenHash: 'device-token-hash', expiresAt: 500 });
  const s = f.reopen();
  assert.equal(s.confirmPairing({ codeHash: 'code', accountId: 'account' }).accountId, 'account');
  assert.throws(() => s.confirmPairing({ codeHash: 'code', accountId: 'other' }), isError('pairing_unavailable', 410));
  s.createSession({ sessionId: 's', deviceId: 'd', tokenHash: 'session-token-hash', expiresAt: 200 });
  assert.equal(s.getSessionByTokenHash('session-token-hash').accountId, 'account');
  now = 201; assert.equal(s.getSessionByTokenHash('session-token-hash'), null); now = 101;
  s.createPairing({ pairingId: 'expired', codeHash: 'expired-code', deviceId: 'other', tokenHash: 'other-hash', expiresAt: 100 });
  assert.throws(() => s.confirmPairing({ codeHash: 'expired-code', accountId: 'account' }), isError('pairing_unavailable', 410));
  s.revokeDevice('d'); assert.equal(s.getSessionByTokenHash('session-token-hash'), null);
  assert.throws(() => s.createSession({ sessionId: 's2', deviceId: 'd', tokenHash: 'new', expiresAt: 300 }), isError('device_unavailable', 401));
});

test('pairing connection status is owner-only, session-backed and expires without revealing capabilities', async t => {
  let now = 100;
  const f = await fixture(t, { now: () => now });
  f.store.createPairing({ pairingId: 'paired', codeHash: 'code', deviceId: 'device', tokenHash: 'device-secret-hash', expiresAt: 500 });
  const query = accountId => f.store.getPairingConnection({ pairingId: 'paired', accountId });
  assert.equal(query('owner'), null);
  assert.equal(f.store.confirmPairing({ codeHash: 'code', accountId: 'owner' }).pairingId, 'paired');
  assert.deepEqual(query('owner'), { pairingId: 'paired', connected: false });
  assert.equal(query('foreign'), null);
  assert.equal(f.store.getPairingConnection({ pairingId: 'missing', accountId: 'owner' }), null);
  f.reopen(); assert.deepEqual(query('owner'), { pairingId: 'paired', connected: false });
  f.store.createSession({ sessionId: 'one', deviceId: 'device', tokenHash: 'session-secret-hash', expiresAt: 200 });
  assert.deepEqual(query('owner'), { pairingId: 'paired', connected: true });
  now = 201; assert.deepEqual(query('owner'), { pairingId: 'paired', connected: false });
  f.store.createSession({ sessionId: 'two', deviceId: 'device', tokenHash: 'other-secret-hash', expiresAt: 1000 });
  assert.equal(query('owner').connected, true);
  now = 501; assert.equal(query('owner'), null);
  now = 201;
  f.store.close();
  const db = new DatabaseSync(f.path); db.exec('UPDATE devices SET generation=generation+1'); db.close();
  f.reopen(); assert.deepEqual(query('owner'), { pairingId: 'paired', connected: false });
  f.store.revokeDevice('device'); assert.equal(query('owner'), null);
});

test('room seal state, control and events commit atomically and retry without duplicate effects', async t => {
  const f = await fixture(t), s = f.store;
  s.putRoomContext('room', { revision: 1, roster: [] });
  s.putRoomContext('room', { roster: [], revision: 1 });
  assert.throws(() => s.putRoomContext('room', { revision: 1, roster: ['changed'] }), isError('context_revision_conflict', 409));
  const seal = { roomId: 'room', sealId: 'seal', control: { type: 'seal', seq: 1 }, state: { done: true },
    events: [{ eventId: 'e', key: 'health', value: 30 }] };
  assert.equal(s.commitRoomSeal(seal).lastRev, 1);
  assert.equal(s.commitRoomSeal(seal).duplicate, true);
  assert.throws(() => s.commitRoomSeal({ ...seal, sealId: 'failed', events: [{ eventId: 'next', key: 'x', value: 1 }, seal.events[0]] }));
  assert.equal(s.getRoomStatus('room').lastRev, 1);
  assert.equal(s.getRoomStatus('room').archive.enabled, false);
  assert.deepEqual(s.setRoomArchive('room', true), { roomId: 'room', enabled: true, updatedAt: s.getRoomStatus('room').archive.updatedAt });
  assert.equal(s.getRoomStatus('room').archive.enabled, true);
  assert.equal(s.readRoomEvents().length, 1);
  assert.equal(f.reopen().readRoomEvents()[0].eventId, 'e');
  assert.equal(f.store.commitRoomSeal(seal).duplicate, true);
  assert.deepEqual(f.store.getRoomState('room').state, { done: true });
  assert.equal(f.store.readControlRecords('room').length, 1);
  assert.equal(f.store.getRoomStatus('room').archive.enabled, true);
});

test('group commit isolates a conflicting capture but commits other captures and persists status', async t => {
  const f = await fixture(t), s = f.store;
  for (const id of ['a', 'b']) s.createCapture({ captureId: id });
  s.appendFrame('a', frame(event(1)));
  const result = s.appendFramesBatch([
    { captureId: 'a', frame: frame(event(1, 99)) },
    { captureId: 'b', frame: frame(event(1), event(2)) },
    { captureId: 'b', frame: frame(event(3)) },
  ]);
  assert.equal(result[0].error.code, 'seq_content_conflict');
  assert.equal(result[1].result.ack, 2); assert.equal(result[2].result.ack, 3);
  s.updateCaptureStatus('b', { gameState: { stage: 'combat', round: 4 }, lastSeenAt: 500 });
  const reopened = f.reopen();
  assert.equal(reopened.getCapture('a').isolatedReason, 'seq_content_conflict');
  assert.equal(reopened.getCapture('b').ack, 3);
  assert.deepEqual(reopened.getCapture('b').status, { gameState: { stage: 'combat', round: 4 }, lastSeenAt: 500 });
});

test('outer COMMIT failure returns no successful group ack and restores all source state', async t => {
  const f = await fixture(t), s = f.store;
  for (const id of ['a', 'b']) s.createCapture({ captureId: id });
  const db = new DatabaseSync(f.path);
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE test_parent(id TEXT PRIMARY KEY);
    CREATE TABLE test_deferred(id TEXT REFERENCES test_parent(id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER fail_commit AFTER INSERT ON frames BEGIN INSERT INTO test_deferred VALUES('missing'); END;`);
  db.close();
  assert.throws(() => s.appendFramesBatch([
    { captureId: 'a', frame: frame(event(1)) }, { captureId: 'b', frame: frame(event(1), event(2)) },
  ]), /FOREIGN KEY/);
  for (const id of ['a', 'b']) {
    assert.equal(s.getCapture(id).ack, 0); assert.deepEqual(s.getSourceState(id), { total: 0 });
  }
  const reopened = f.reopen();
  assert.equal(reopened.getCapture('a').ack, 0); assert.equal(reopened.getCapture('b').ack, 0);
});
