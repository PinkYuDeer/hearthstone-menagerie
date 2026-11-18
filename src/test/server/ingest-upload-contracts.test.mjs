import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createIngestGateway } from '#server/ingest/service/gateway.mjs';
import { createIngestStore } from '#server/ingest/service/store.mjs';
import { createSourceReducer, SOURCE_REDUCER_VERSION } from '#server/ingest/service/source-reducer.mjs';
import { loadIngestConfig } from '#server/ingest/service/config.mjs';

// Stage05 upload contracts. All accounts, credentials and observations below
// are synthetic. The real HTTP auth/gateway/store/source reducer execute;
// the room resolver supplies only the website's declared membership boundary.
const clock = Date.parse('2026-11-08T12:00:00.000Z');
const accountId = 'synthetic-account', captureId = 'synthetic-capture', gameUuid = 'synthetic-game';
async function fixture(t) {
  const config = loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: 'synthetic-internal-token-not-a-secret' });
  const store = createIngestStore({ sourceFactory: createSourceReducer, reducerVersion: SOURCE_REDUCER_VERSION, now: () => clock });
  const server = createIngestGateway({ store, config, now: () => clock,
    resolveCapture: async () => ({ webState: { state: 'in_room', uploadRequired: true }, classification: 'player' }) });
  t.after(async () => { await new Promise(resolve => server.close(resolve)); store.close(); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  async function post(path, body, token = null) {
    const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  const pair = await post('/ingest/v2/pairings', {}); assert.equal(pair.status, 201);
  const paired = await post('/internal/v2/pairings/confirm', { code: pair.body.code, accountId }, config.internalToken);
  assert.deepEqual(paired.body, { deviceId: pair.body.deviceId, pairingId: pair.body.pairingId, paired: true });
  const login = await post('/ingest/v2/sessions', { deviceToken: pair.body.deviceToken });
  assert.equal(login.status, 201); assert.equal(login.body.accountId, accountId);
  const token = login.body.sessionToken;
  const created = await post('/ingest/v2/captures', { protocol: 1, captureId, gameUuid, context: {
    gameUuid, localRole: 'player', localPlayerId: 1, perspectiveOwner: 1, intervalId: 'synthetic-interval',
  } }, token);
  assert.equal(created.status, 201); assert.equal(created.body.ack, 0);
  const upload = (frame, supplied = token) => post(`/ingest/v2/captures/${captureId}/frames`, frame, supplied);
  const current = () => ({ capture: store.getCapture(captureId), source: store.getSourceSummary(captureId),
    raw: store.readRoundEvents(captureId, 4) });
  return { store, post, upload, current, token, deviceId: pair.body.deviceId };
}
function frame(seq, marker = `value-${seq}`) {
  return { protocol: 1, captureId, firstSeq: seq, lastSeq: seq, events: [{ seq, eventId: `event-${seq}`, sessionId: 'session',
    kind: 'game_build_observed', gameRound: 4, phase: 'recruit', observedAt: '2026-11-18T00:00:00.000Z',
    visibility: 'public', payload: { build: marker, source: 'synthetic' },
    evidence: { eventId: `${captureId}:${seq}` } }] };
}
const ack = result => ({ ack: result.body.ack, expectedSeq: result.body.expectedSeq, appended: result.body.appended });
function assertStored(f, expectedAck, expectedEvents) {
  const current = f.current();
  assert.equal(current.capture.ack, expectedAck); assert.equal(current.capture.isolatedReason, null);
  assert.equal(current.source.throughSeq, expectedAck);
  assert.deepEqual(current.raw, expectedEvents);
  assert.equal(current.source.buildState.build, expectedEvents.at(-1)?.payload.build);
  return current;
}

test('ingest-v2 upload authentication: invalid/revoked session → no acknowledgement, cursor or raw evidence is changed', async t => {
  const f = await fixture(t), before = f.current();
  const rejected = await f.upload(frame(1), 'synthetic-invalid-session-token');
  assert.equal(rejected.status, 401); assert.equal(rejected.body.error, 'invalid_session');
  assert.deepEqual(f.current(), before);
  const accepted = await f.upload(frame(1)); assert.equal(accepted.status, 200);
  assert.deepEqual(ack(accepted), { ack: 1, expectedSeq: 2, appended: 1 });
  const stored = assertStored(f, 1, frame(1).events);
  f.store.revokeDevice(f.deviceId);
  const revoked = await f.upload(frame(2));
  assert.equal(revoked.status, 401); assert.equal(revoked.body.error, 'invalid_session');
  assert.deepEqual(f.current().raw, stored.raw); assert.equal(f.current().source.throughSeq, 1);
});

test('ingest-v2 duplicate upload: exact retry → same acknowledgement and one persisted event, no reducer replay', async t => {
  const f = await fixture(t), original = frame(1, 'one-physical-observation');
  const first = await f.upload(original); assert.equal(first.status, 200);
  assert.deepEqual(ack(first), { ack: 1, expectedSeq: 2, appended: 1 });
  const before = assertStored(f, 1, original.events);
  const duplicate = await f.upload(structuredClone(original)); assert.equal(duplicate.status, 200);
  assert.deepEqual(ack(duplicate), { ack: 1, expectedSeq: 2, appended: 0 });
  const after = assertStored(f, 1, original.events);
  assert.deepEqual(after.source, before.source);
  assert.equal(after.raw[0].evidence.eventId, original.events[0].evidence.eventId);
});

test('ingest-v2 out-of-order arrival: gap is not acknowledged → contiguous resend advances latest cursor without losing raw order', async t => {
  const f = await fixture(t);
  const future = await f.upload(frame(2, 'second')); assert.equal(future.status, 200);
  assert.deepEqual(ack(future), { ack: 0, expectedSeq: 1, appended: 0 });
  assert.equal(future.body.gap, true); assert.equal(future.body.resetRequired, true);
  assertStored(f, 0, []);
  const first = await f.upload(frame(1, 'first')); assert.equal(first.status, 200);
  assert.deepEqual(ack(first), { ack: 1, expectedSeq: 2, appended: 1 });
  assertStored(f, 1, frame(1, 'first').events);
  const resend = await f.upload(frame(2, 'second')); assert.equal(resend.status, 200);
  assert.deepEqual(ack(resend), { ack: 2, expectedSeq: 3, appended: 1 });
  const after = assertStored(f, 2, [...frame(1, 'first').events, ...frame(2, 'second').events]);
  assert.deepEqual(after.raw.map(event => event.seq), [1, 2]); assert.equal(after.source.buildState.build, 'second');
});

test('ingest-v2 invalid payload: bad frame/event/prototype keys or an older protocol → rejected atomically; later valid observation still commits', async t => {
  const f = await fixture(t), before = f.current();
  const variants = [frame(1), frame(1), frame(1), frame(1)];
  variants[0].captureId = 'another-capture';
  variants[1].events[0].evidence.eventId = 'forged-evidence-id';
  variants[2].events[0].visibility = 'owner_private';
  variants[3].events[0].payload = JSON.parse('{"build":"unsafe","__proto__":{"polluted":true}}');
  for (const invalid of variants) {
    const result = await f.upload(invalid);
    assert.equal(result.status, 422); assert.ok(['invalid_frame', 'invalid_event'].includes(result.body.error));
    assert.equal(result.body.resetRequired, true); assert.deepEqual(f.current(), before);
  }
  const { protocol: _protocol, ...older } = frame(1);
  const refused = await f.upload({ schema: 2, ...older });
  assert.equal(refused.status, 426); assert.equal(refused.body.error, 'companion_update_required');
  assert.deepEqual(f.current(), before);
  const valid = await f.upload(frame(1, 'valid-after-rejections')); assert.equal(valid.status, 200);
  assert.deepEqual(ack(valid), { ack: 1, expectedSeq: 2, appended: 1 });
  assertStored(f, 1, frame(1, 'valid-after-rejections').events);
});
