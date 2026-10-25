import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlatformApp } from '../../services/platform/app.ts';
import { DEFAULT_LIMITS, seal } from '../../services/platform/contracts.ts';
import { PlatformStore } from '../../services/platform/store.ts';

const secret = 'matchmaking-test-secret-with-at-least-32-bytes';
const event = { stage: 'matching', attemptId: 'attempt', sequence: 1, observedAt: '2026-10-23T00:00:00Z' };
test('native HTTP accepts bounded pre-session matchmaking and rejects malformed or removed log replay observations', async t => {
  const calls = [];
  const app = await createPlatformApp({ internalToken: secret, pairingSecret: secret,
    store: { limits: DEFAULT_LIMITS, async nativeHandshake(...args) { calls.push(args); return { status: 'ready' }; } },
    bridge: async () => assert.fail('stub store does not call bridge') });
  t.after(() => app.close());
  const post = payload => app.inject({ method: 'POST', url: '/collector/v1/sessions/handshake', payload,
    headers: { authorization: 'Bearer zsession_test' } });
  const body = { accountId: 'account', captureId: 'capture', matchmaking: event };
  assert.equal((await post(body)).statusCode, 200);
  assert.equal(calls[0][2], undefined); assert.deepEqual(calls[0][4], { captureId: 'capture', matchmaking: event });
  for (const matchmaking of [null, {}, { ...event, sequence: 0 }, { ...event, stage: 'unknown' },
    { ...event, observedAt: 'invalid' }, { ...event, attemptId: 'x'.repeat(129) }, { ...event, roomId: 'injected' }]) {
    assert.equal((await post({ ...body, matchmaking })).statusCode, 400);
  }
  const replay = await post({ ...body, simulation: {} });
  assert.equal(replay.statusCode, 400); assert.equal(replay.json().code, 'native_handshake_field_not_allowed');
  assert.equal(calls.length, 1);
});

test('native store forwards matchmaking only after resolving the authenticated current capture', async () => {
  for (const requestedCaptureId of ['current-capture', 'old-capture', undefined]) {
    const calls = [], db = { async query(sql) {
      if (sql.includes('platform_native_sessions WHERE token_hash')) return { rows: [{ id: 'session', account_id: 'account', account_name: 'Player#1001',
        account_proof_cipher: seal('proof', secret), expires_at: '2030-01-01T00:00:00Z' }] };
      if (sql.includes('SELECT b.token_cipher,d.*,c.id AS capture_id,c.sealed')) return { rows: [{ id: 'device', capture_id: 'current-capture',
        token_cipher: seal('zdev_fixture', secret), capture_created_at: new Date(), room_id: 'room', player_id: 'player' }] };
      return { rows: [] };
    } };
    const store = Object.create(PlatformStore.prototype);
    Object.assign(store, { secret, epoch: 'epoch', tx: operation => operation(db), autoCollectorReady: async () => {} });
    const resolve = async (action, body) => { calls.push({ action, body }); return { status: 'ready', accountId: 'account', accountName: 'Player#1001', roomId: 'room', playerId: 'player' }; };
    const result = await store.nativeHandshake('zsession_' + 's'.repeat(43), 'account', undefined, resolve,
      { captureId: requestedCaptureId, matchmaking: event, gameActive: false });
    assert.equal(result.binding.captureId, 'current-capture'); assert.equal(calls.length, 2);
    assert.equal(calls[0].body.matchmaking, undefined); assert.equal(calls[0].body.captureId, undefined);
    assert.equal(calls[0].body.bindingDiscovery, true);
    assert.equal(calls[1].body.captureId, 'current-capture');
    assert.deepEqual(calls[1].body.matchmaking, requestedCaptureId === 'current-capture' ? event : undefined);
  }
});

test('native store pinned game heartbeats never accept a foreign capture matchmaking packet', async () => {
  for (const captureId of ['pinned-capture', 'foreign-capture']) {
    const calls = [], db = { async query(sql) {
      if (sql.includes('platform_native_sessions WHERE token_hash')) return { rows: [{ id: 'session', account_id: 'account', account_name: 'Player#1001',
        account_proof_cipher: seal('proof', secret), expires_at: '2030-01-01T00:00:00Z' }] };
      if (sql.includes('FROM platform_native_game_bindings b')) return { rows: [{ id: 'device', capture_id: 'pinned-capture',
        token_cipher: seal('zdev_fixture', secret), room_id: 'room', player_id: 'player' }] };
      return { rows: [] };
    } };
    const store = Object.create(PlatformStore.prototype);
    Object.assign(store, { secret, epoch: 'epoch', tx: operation => operation(db), autoCollectorReady: async () => {} });
    const resolve = async (action, body) => {
      calls.push({ action, body });
      return action === 'validate' ? { valid: true } : { status: 'ready', accountId: 'account', accountName: 'Player#1001', roomId: 'room', playerId: 'player' };
    };
    await store.nativeHandshake('zsession_' + 's'.repeat(43), 'account', 'game', resolve, { captureId, matchmaking: event, gameActive: true });
    assert.deepEqual(calls[0].body.matchmaking, captureId === 'pinned-capture' ? event : undefined);
    assert.equal(calls[0].body.captureId, 'pinned-capture');
    assert.equal(calls[1].body.matchmaking, undefined, 'read-only validate never carries the display observation');
  }
});
