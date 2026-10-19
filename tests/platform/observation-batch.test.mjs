import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPlatformApp } from '../../services/platform/app.ts';
import { DEFAULT_LIMITS, fail, validateObservationBatch } from '../../services/platform/contracts.ts';

const secret = 'batch-fixture-internal-token-at-least-32-bytes';
const observedAt = '2026-10-15T08:00:00Z';
const eventObservation = (seq, extra = {}) => ({ observationId: `observation-${seq}`, controlSeq: String(seq),
  kind: 'game_event', schemaVersion: 1, providerVersion: 'semantic-test/1', observedAt, relatedSourceWatermarks: [],
  payload: { schemaVersion: 1, event: { eventId: `event-${seq}`, kind: 'recruitment_trace', sourceId: 'test-source',
    offset: String(seq), sequence: seq, sessionId: 'test-session', gameRound: 1, phase: 'recruit', observedAt,
    historical: false, data: { playerId: 8, action: 'reroll' } } }, ...extra });

test('observation batch limits include the envelope, UTF-8 bytes and the invalid item index', () => {
  assert.equal(DEFAULT_LIMITS.maxObservationBatchCount, 64);
  assert.equal(DEFAULT_LIMITS.maxObservationBatchBytes, 512 * 1024);
  const body = { observations: [eventObservation(1)], padding: '中文' };
  const bytes = Buffer.byteLength(JSON.stringify(body));
  assert.equal(validateObservationBatch(body, { ...DEFAULT_LIMITS, maxObservationBatchBytes: bytes }).length, 1);
  assert.throws(() => validateObservationBatch(body, { ...DEFAULT_LIMITS, maxObservationBatchBytes: bytes - 1 }), { code: 'observation_batch_bytes_limit' });
  for (const observations of [undefined, [], Array.from({ length: 65 }, (_, i) => eventObservation(i + 1))])
    assert.throws(() => validateObservationBatch({ observations }), { code: 'observation_batch_count_limit' });
  assert.throws(() => validateObservationBatch({ observations: [eventObservation(1), eventObservation(2, { controlSeq: 2 })] }),
    { code: 'invalid_controlSeq', observationIndex: 1 });
});

test('batch HTTP authenticates once and bounds raw JSON before ingestion', async t => {
  let calls = 0, deviceCalls = 0, bridgeCalls = 0, rejectAuthority = false, temporaryFailure = false;
  const principal = { accountId: 'account', roomId: 'room', playerId: 'player', deviceId: 'device', captureId: 'capture' };
  const store = { epoch: 'epoch', limits: { ...DEFAULT_LIMITS },
    async device(token) { deviceCalls++; if (token !== 'zdev_valid') fail(401, 'device_token_invalid'); return principal; },
    async acceptObservations(captureId, p, observations) {
      calls++; assert.deepEqual(p.captureId, 'capture');
      if (temporaryFailure) throw new Error('database unavailable');
      return { status: 'accepted', captureId, serverRecoveryEpoch: this.epoch,
        receipts: observations.map(o => ({ status: 'accepted', receiptId: o.observationId, observationId: o.observationId, controlSeq: o.controlSeq, serverRecoveryEpoch: this.epoch })) };
    }
  };
  const app = await createPlatformApp({ store, internalToken: secret, pairingSecret: secret, role: 'ingest',
    bridge: async () => { bridgeCalls++; if (rejectAuthority) fail(403, 'account_authorization_revoked'); return { valid: true }; } });
  t.after(() => app.close());
  const send = (body, headers = { authorization: 'Bearer zdev_valid' }, capture = 'capture') =>
    app.inject({ method: 'POST', url: `/collector/v1/captures/${capture}/observations/batch`, payload: body,
      headers: { 'content-type': 'application/json', ...headers } });
  const body = { observations: [eventObservation(1), eventObservation(2)] };
  const response = await send(body);
  assert.equal(response.statusCode, 201); assert.equal(response.json().receipts.length, 2);
  assert.equal(calls, 1); assert.equal(deviceCalls, 1); assert.equal(bridgeCalls, 1);
  assert.equal((await send(body, {})).statusCode, 401);
  assert.equal((await send(body, { authorization: 'Bearer website-token' })).statusCode, 401);
  assert.equal((await send(body, { authorization: 'Bearer zdev_invalid' })).statusCode, 401);
  assert.equal((await send(body, undefined, 'other-capture')).statusCode, 403);
  assert.equal((await send(body, { authorization: 'Bearer zdev_valid', 'x-server-recovery-epoch': 'old-epoch' })).statusCode, 409);
  rejectAuthority = true; assert.equal((await send(body)).statusCode, 403); rejectAuthority = false;
  assert.equal((await send({ observations: [] })).statusCode, 400);
  const invalid = await send({ observations: [eventObservation(1), eventObservation(2, { schemaVersion: 2 })] });
  assert.equal(invalid.statusCode, 400); assert.equal(invalid.json().observationIndex, 1); assert.equal(calls, 1);
  const envelope = { observations: [eventObservation(1)], padding: '' };
  envelope.padding = 'x'.repeat(DEFAULT_LIMITS.maxObservationBatchBytes - Buffer.byteLength(JSON.stringify(envelope)));
  assert.equal(Buffer.byteLength(JSON.stringify(envelope)), DEFAULT_LIMITS.maxObservationBatchBytes);
  assert.equal((await send(envelope)).statusCode, 201);
  assert.equal((await send(JSON.stringify(envelope) + ' ')).statusCode, 413);
  assert.equal((await send({ observations: Array.from({ length: 65 }, (_, i) => eventObservation(i + 1)) })).statusCode, 400);
  temporaryFailure = true;
  const unavailable = await send(body); assert.equal(unavailable.statusCode, 503); assert.equal(unavailable.json().status, 'retryable');
  assert.equal(unavailable.json().serverRecoveryEpoch, 'epoch');
});

test('PostgreSQL batch ingestion preserves atomicity, receipts, order, storage accounting and one transaction/lock/plan',
  { skip: !process.env.PLATFORM_TEST_DATABASE_URL }, async t => {
  const identity = { accountId: randomUUID(), roomId: randomUUID(), playerId: randomUUID() };
  const app = await createPlatformApp({ connectionString: process.env.PLATFORM_TEST_DATABASE_URL, internalToken: secret,
    pairingSecret: secret, bridge: async action => action === 'principal' ? identity : { valid: true } });
  t.after(() => app.close());
  const store = app.platformStore;
  const send = async (path, body, headers = {}) => { const response = await app.inject({ method: 'POST', url: path, payload: body, headers });
    return { status: response.statusCode, body: response.json() }; };
  async function pairedCapture() {
    const pairing = (await send('/collector/v1/pairings', { deviceName: 'Batch test', clientVersion: 'test/1' })).body;
    await send('/api/v1/collector/pairings/approve', { userCode: pairing.userCode, roomId: identity.roomId });
    return (await send(`/collector/v1/pairings/${pairing.pairingId}/token`, { pollToken: pairing.pollToken })).body;
  }
  const approved = await pairedCapture(), captureId = approved.captureId;
  const headers = { authorization: `Bearer ${approved.deviceToken}`, 'x-server-recovery-epoch': approved.serverRecoveryEpoch };
  const post = observations => send(`/collector/v1/captures/${captureId}/observations/batch`, { observations }, headers);
  const counters = { tx: 0, capture: 0, plan: 0 };
  for (const key of Object.keys(counters)) {
    const original = store[key].bind(store);
    store[key] = (...args) => { counters[key]++; return original(...args); };
  }
  const initial = Array.from({ length: 64 }, (_, i) => eventObservation(i + 1));
  const result = await post(initial); assert.equal(result.status, 201, JSON.stringify(result.body));
  assert.deepEqual(counters, { tx: 1, capture: 1, plan: 1 });
  assert.equal(result.body.captureId, captureId); assert.equal(result.body.serverRecoveryEpoch, approved.serverRecoveryEpoch);
  assert.deepEqual(result.body.receipts.map(r => [r.status, r.observationId, r.controlSeq]), initial.map(o => ['accepted', o.observationId, o.controlSeq]));
  assert.ok(result.body.receipts.every(r => r.receiptId && r.serverRecoveryEpoch === approved.serverRecoveryEpoch));
  const snapshot = async (targetCapture = captureId) => ({
    capture: (await store.pool.query('SELECT sealed,event_bytes,input_seq,planned_control_seq FROM platform_captures WHERE id=$1', [targetCapture])).rows[0],
    observations: (await store.pool.query('SELECT id,control_seq,receipt FROM platform_observations WHERE capture_id=$1 ORDER BY control_seq', [targetCapture])).rows,
    events: (await store.pool.query('SELECT event_id,transport_bytes FROM platform_game_events WHERE capture_id=$1 ORDER BY event_num', [targetCapture])).rows,
    state: (await store.pool.query('SELECT body FROM platform_game_event_states WHERE capture_id=$1', [targetCapture])).rows[0]?.body,
    inputs: (await store.pool.query('SELECT observation_id FROM platform_inputs WHERE capture_id=$1 ORDER BY input_seq', [targetCapture])).rows
  });
  const first = await snapshot();
  assert.deepEqual(first.inputs.map(i => i.observation_id), initial.map(o => o.observationId));
  assert.equal(first.state.eventCount, 64); assert.equal(first.state.counters[8].observedRefreshes, 64);
  assert.deepEqual(first.state.actions.map(a => a.eventId), initial.map(o => o.payload.event.eventId));
  assert.equal(BigInt(first.capture.event_bytes), first.events.reduce((sum, e) => sum + BigInt(e.transport_bytes), 0n));
  assert.equal(first.capture.planned_control_seq, '64');
  const retry = await post(initial); assert.equal(retry.status, 201);
  assert.deepEqual(retry.body.receipts, result.body.receipts.map(r => ({ ...r, status: 'duplicate' })));
  assert.deepEqual(await snapshot(), first);

  const repeated = eventObservation(65);
  const repeat = await post([repeated, repeated]);
  assert.deepEqual(repeat.body.receipts.map(r => r.status), ['accepted', 'duplicate']);
  assert.equal(repeat.body.receipts[0].receiptId, repeat.body.receipts[1].receiptId);
  const beforeAlias = await snapshot();
  const alias = { ...repeated, observationId: 'alias-65', controlSeq: '66' };
  assert.equal((await post([alias])).status, 201);
  const afterAlias = await snapshot();
  assert.equal(afterAlias.capture.event_bytes, beforeAlias.capture.event_bytes);
  assert.deepEqual(afterAlias.state, beforeAlias.state); assert.equal(afterAlias.events.length, 65);

  await t.test('a late semantic key conflict rolls back the valid prefix and state changes', async () => {
    const conflicting = eventObservation(68, { payload: { ...repeated.payload, event: { ...repeated.payload.event, data: { playerId: 8, action: 'buy' } } } });
    const before = await snapshot(), rejected = await post([eventObservation(67), conflicting]);
    assert.equal(rejected.status, 409); assert.equal(rejected.body.code, 'semantic_event_key_conflict'); assert.equal(rejected.body.observationIndex, 1);
    assert.deepEqual(await snapshot(), before);
    const controlConflict = await post([eventObservation(67), eventObservation(68, { controlSeq: '67' })]);
    assert.equal(controlConflict.status, 409); assert.equal(controlConflict.body.observationIndex, 1); assert.deepEqual(await snapshot(), before);
  });
  await t.test('capture count and event byte limits account for every new item and permit semantic duplicates', async () => {
    const before = await snapshot(); store.limits.maxObservations = before.observations.length + 1;
    const limited = await post([eventObservation(67), eventObservation(68)]);
    assert.equal(limited.status, 429); assert.equal(limited.body.code, 'capture_observation_limit'); assert.equal(limited.body.observationIndex, 1);
    assert.deepEqual(await snapshot(), before); store.limits.maxObservations = DEFAULT_LIMITS.maxObservations;
    const next = [eventObservation(67), eventObservation(68)], bytes = next.reduce((sum, o) => sum + Buffer.byteLength(JSON.stringify(o)), 0);
    const ceiling = 64 * 1048576;
    await store.pool.query('UPDATE platform_captures SET event_bytes=$2 WHERE id=$1', [captureId, ceiling - bytes + 1]);
    const beforeBytes = await snapshot(), over = await post(next);
    assert.equal(over.status, 429); assert.equal(over.body.code, 'capture_event_storage_limit'); assert.equal(over.body.observationIndex, 1);
    assert.deepEqual(await snapshot(), beforeBytes);
    await store.pool.query('UPDATE platform_captures SET event_bytes=$2 WHERE id=$1', [captureId, ceiling - bytes]);
    assert.equal((await post(next)).status, 201); assert.equal((await snapshot()).capture.event_bytes, String(ceiling));
    assert.equal((await post([{ ...next[1], observationId: 'alias-68', controlSeq: '69' }])).status, 201);
    assert.equal((await snapshot()).capture.event_bytes, String(ceiling));
    await store.pool.query('UPDATE platform_captures SET event_bytes=(SELECT COALESCE(sum(transport_bytes),0) FROM platform_game_events WHERE capture_id=$1) WHERE id=$1', [captureId]);
  });
  await t.test('concurrent retries serialize and reduce each event exactly once', async () => {
    const batch = [eventObservation(70), eventObservation(71)];
    const results = await Promise.all([post(batch), post(batch)]);
    assert.deepEqual(results.map(r => r.body.receipts[0].status).sort(), ['accepted', 'duplicate']);
    assert.deepEqual(results[0].body.receipts.map(r => r.receiptId), results[1].body.receipts.map(r => r.receiptId));
    const current = await snapshot(); assert.equal(current.events.length, 69); assert.equal(current.state.eventCount, 69);
    assert.equal(current.capture.planned_control_seq, '71');
  });
  await t.test('source controls in the same batch plan in order and a closed capture still accepts exact retries', async () => {
    const other = await pairedCapture(), otherHeaders = { authorization: `Bearer ${other.deviceToken}` };
    const control = (seq, kind, payload) => eventObservation(seq, { kind, payload });
    const source = { sourceEpoch: 'raw', initialOffset: '0', finalOffset: '10', finalFrameSeq: '0' };
    const batch = [control(1, 'source_opened', { sourceEpoch: 'raw', sourceKind: 'power-log', initialOffset: '0', firstFrameSeq: '1', initialCoverage: 'partial' }),
      control(2, 'source_gap', { sourceEpoch: 'raw', offsetStart: '0', offsetEnd: '10', nextFrameSeq: '1', reason: 'test-gap' }),
      control(3, 'source_closed', { sourceEpoch: 'raw', finalOffset: '10', finalFrameSeq: '0' }), control(4, 'capture_closed', { sources: [source] })];
    const path = `/collector/v1/captures/${other.captureId}/observations/batch`;
    const accepted = await send(path, { observations: batch }, otherHeaders); assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
    const row = (await store.pool.query('SELECT sealed,input_seq,planned_control_seq FROM platform_captures WHERE id=$1', [other.captureId])).rows[0];
    assert.deepEqual(row, { sealed: true, input_seq: '4', planned_control_seq: '4' });
    assert.ok((await send(path, { observations: batch }, otherHeaders)).body.receipts.every(r => r.status === 'duplicate'));
    const closed = await send(path, { observations: [eventObservation(5)] }, otherHeaders);
    assert.equal(closed.status, 410); assert.equal(closed.body.observationIndex, 0);
  });
  await t.test('a second close cannot conceal new events after the first close and rejection rolls back the whole batch', async () => {
    const other = await pairedCapture(), otherHeaders = { authorization: `Bearer ${other.deviceToken}` };
    const path = `/collector/v1/captures/${other.captureId}/observations/batch`;
    const close = seq => eventObservation(seq, { kind: 'capture_closed', payload: { sources: [] } });
    const before = await snapshot(other.captureId);
    const concealed = await send(path, { observations: [close(1), eventObservation(2), close(3)] }, otherHeaders);
    assert.equal(concealed.status, 410); assert.equal(concealed.body.code, 'capture_closed'); assert.equal(concealed.body.observationIndex, 1);
    assert.deepEqual(await snapshot(other.captureId), before);
    const secondClose = await send(path, { observations: [close(1), close(2)] }, otherHeaders);
    assert.equal(secondClose.status, 410); assert.equal(secondClose.body.observationIndex, 1);
    assert.deepEqual(await snapshot(other.captureId), before);
    const repeated = [close(1), close(1)];
    const accepted = await send(path, { observations: repeated }, otherHeaders);
    assert.equal(accepted.status, 201); assert.deepEqual(accepted.body.receipts.map(r => r.status), ['accepted', 'duplicate']);
    const sealed = await snapshot(other.captureId);
    assert.deepEqual(sealed.capture, { sealed: true, event_bytes: '0', input_seq: '1', planned_control_seq: '1' });
    assert.ok((await send(path, { observations: repeated }, otherHeaders)).body.receipts.every(r => r.status === 'duplicate'));
    assert.deepEqual(await snapshot(other.captureId), sealed);
  });
  await t.test('a pending close seals when its last out-of-order prerequisite arrives and allows only earlier arrivals', async () => {
    const close = eventObservation(3, { kind: 'capture_closed', payload: { sources: [] } });
    const identity = eventObservation(2, { kind: 'identity_observation', payload: { provider: 'fixture' } });
    for (const eventAfterPrerequisites of [false, true]) {
      const other = await pairedCapture(), otherHeaders = { authorization: `Bearer ${other.deviceToken}` };
      const path = `/collector/v1/captures/${other.captureId}/observations/batch`;
      assert.equal((await send(path, { observations: [close] }, otherHeaders)).status, 201);
      const pending = await snapshot(other.captureId);
      assert.deepEqual(pending.capture, { sealed: false, event_bytes: '0', input_seq: '0', planned_control_seq: '0' });
      const prerequisites = [identity, eventObservation(1)];
      const observations = eventAfterPrerequisites ? [...prerequisites, eventObservation(4)] : [eventObservation(4), ...prerequisites];
      const result = await send(path, { observations }, otherHeaders);
      if (eventAfterPrerequisites) {
        assert.equal(result.status, 410); assert.equal(result.body.code, 'capture_closed'); assert.equal(result.body.observationIndex, 2);
        assert.deepEqual(await snapshot(other.captureId), pending);
        assert.equal((await send(path, { observations: prerequisites }, otherHeaders)).status, 201);
      } else {
        assert.equal(result.status, 201, JSON.stringify(result.body));
      }
      const sealed = await snapshot(other.captureId);
      const expectedCount = eventAfterPrerequisites ? 3 : 4;
      assert.equal(sealed.capture.sealed, true); assert.equal(sealed.capture.input_seq, String(expectedCount));
      assert.equal(sealed.capture.planned_control_seq, String(expectedCount));
      assert.equal(sealed.state.eventCount, eventAfterPrerequisites ? 1 : 2);
      assert.deepEqual(sealed.inputs.map(i => i.observation_id),
        eventAfterPrerequisites ? ['observation-1', 'observation-2', 'observation-3'] : ['observation-1', 'observation-4', 'observation-2', 'observation-3']);
      const exactRetry = eventAfterPrerequisites ? prerequisites : observations;
      assert.ok((await send(path, { observations: exactRetry }, otherHeaders)).body.receipts.every(r => r.status === 'duplicate'));
      const afterClose = await send(path, { observations: [eventObservation(5)] }, otherHeaders);
      assert.equal(afterClose.status, 410); assert.equal(afterClose.body.observationIndex, 0);
      assert.deepEqual(await snapshot(other.captureId), sealed);
    }
  });
});
