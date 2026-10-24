import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { createFormalCompanion } from '../../lib/formal-companion.mjs';
import { createPlatformBridge } from '../../lib/platform-bridge.mjs';
import { createPlatformApp } from '../../services/platform/app.ts';

test('PostgreSQL and formal authority restore the original capture then close it and isolate the next test attempt',
  { skip: !process.env.PLATFORM_TEST_DATABASE_URL }, async t => {
    const db = new DatabaseSync(':memory:'); t.after(() => db.close());
    const engine = new TournamentEngine({}, { betaTestRoomsEnabled: true, fullCompanionTestOnly: true,
      formalSettlementGuard() {}, godWorkflowVersion: 1 });
    const judge = engine.createSession({ name: 'AttemptJudge#1000', role: 'judge' });
    const players = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `AttemptPlayer${i + 1}#1000`, role: 'player' }));
    const roomId = engine.createRoom(judge.token, { title: 'Attempt recovery isolation', plannedRounds: 1 }).id;
    for (const [index, actor] of players.entries()) engine.action(roomId, actor.token,
      { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(roomId).revision });
    const room = () => engine.getPrivateRoom(roomId);
    room().phase = 'playing'; room().current.picks = Object.fromEntries(room().players.map(p => [p.id, 5]));
    const account = { id: 'attempt-account-' + randomUUID(), name: players[0].name };
    const secret = 'attempt-recovery-isolated-test-secret', proof = 'attempt-fixture-proof';
    const transaction = async (id, operation, committed, { persistExtra } = {}) => {
      const before = structuredClone(engine.rooms[id]); db.exec('BEGIN');
      try { const result = operation(); persistExtra?.(result); db.exec('COMMIT'); committed?.(result); return result; }
      catch (error) { db.exec('ROLLBACK'); engine.rooms[id] = before; throw error; }
    };
    const formal = createFormalCompanion({ engine, db, transaction });
    const bridge = createPlatformBridge({ engine, db, transaction, formalCompanion: formal, secret,
      accounts: { authenticate: token => token === proof ? account : null }, bodyJson: async r => r.body,
      json: (r, status, payload) => Object.assign(r, { status, payload }) });
    const resolve = async (action, body) => {
      const result = {};
      await bridge({ method: 'POST', headers: { 'x-platform-internal-token': secret }, body }, result,
        new URL('http://localhost/internal/platform/v1/' + action));
      assert.equal(result.status, 200); return result.payload;
    };
    const config = { connectionString: process.env.PLATFORM_TEST_DATABASE_URL, internalToken: secret, pairingSecret: secret, bridge: resolve };
    let app = await createPlatformApp(config); t.after(() => app.close());
    const session = await app.platformStore.newNativeSession({ accountId: account.id, accountName: account.name,
      accountProof: proof, expiresAt: new Date(Date.now() + 86400000).toISOString() }, 'Attempt fixture', 'native/fixture', '2026-10-16');
    const handshake = async (gameSessionId, extra = {}) => {
      const response = await app.inject({ method: 'POST', url: '/collector/v1/sessions/handshake',
        headers: { authorization: 'Bearer ' + session.sessionToken }, payload: { accountId: account.id,
          ...(gameSessionId ? { gameSessionId } : {}), ...extra } });
      assert.equal(response.statusCode, 200, response.body); return response.json();
    };
    const first = await handshake('original-game', { gameConnectionKey: 'a'.repeat(64) }); assert.equal(first.status, 'ready');
    const noBridge = await handshake('native-without-uuid', { gameConnectionKey: 'a'.repeat(64), restoredGameSnapshot: true });
    assert.deepEqual(noBridge.binding, first.binding, 'native-only recovery needs no UUID in either original or resumed pin');
    assert.equal(db.prepare('SELECT game_uuid FROM formal_companion_sessions WHERE session_id=?').get('original-game').game_uuid, null);
    const facts = [{ factId: 'game-start', kind: 'game_started', status: 'observed', payload: {
      eventId: 'game-start', sequence: 1, sessionId: 'original-game', kind: 'game_started', gameRound: 0,
      phase: 'hero_selection', historical: false, observedAt: new Date().toISOString(), data: { gameUuid: 'original-uuid' } } }];
    const delivery = { deliveryId: 'original-delivery', roomId, playerId: room().players[0].id, accountId: account.id,
      captureId: first.binding.captureId, runId: 'original-run', gameSessionId: 'original-game', facts };
    assert.equal((await formal.ingest(delivery)).applied, true);
    const restored = await handshake('restored-alias', { gameUuid: 'original-uuid', joinedInProgress: true });
    assert.deepEqual(restored.binding, first.binding);
    assert.deepEqual((await handshake('restored-alias')).binding, first.binding, 'lost reply retry keeps one receiver');
    const nativeRestored = await handshake('native-log-alias', { gameConnectionKey: 'a'.repeat(64), restoredGameSnapshot: true });
    assert.deepEqual(nativeRestored.binding, first.binding, 'native log resume keeps the original capture even without a game UUID in the request');
    assert.deepEqual((await handshake('native-log-alias')).binding, first.binding);
    assert.equal((await handshake('foreign-native-key', { gameConnectionKey: 'b'.repeat(64), restoredGameSnapshot: true })).reason,
      'another_game_in_round');
    await app.close(); app = await createPlatformApp(config);
    assert.deepEqual((await handshake('restored-alias')).binding, first.binding, 'service restart retains the receiver');
    assert.deepEqual((await handshake('native-log-alias')).binding, first.binding, 'native log aliases also survive platform restarts');
    const originalState = db.prepare('SELECT state FROM formal_companion_states').get().state;
    let persistence;
    await transaction(roomId, () => {
      engine.action(roomId, judge.token, { type: 'restart_beta_game', revision: room().revision });
      persistence = formal.reconcile(roomId)?.persistExtra; return engine.getRoom(roomId);
    }, undefined, { persistExtra: () => persistence?.() });
    assert.equal(db.prepare('SELECT state FROM formal_companion_attempt_states').get().state, originalState);
    const closed = await handshake('restored-alias');
    assert.equal(closed.gameClosed, true); assert.deepEqual(closed.binding, first.binding);
    assert.equal((await app.platformStore.device(first.binding.deviceToken)).roomId, roomId);
    assert.equal((await formal.ingest({ ...delivery, deliveryId: 'late-original-delivery' })).ignored, true);
    assert.equal((await handshake()).status, 'ready', 'fresh discovery is available after the original queue drains');
    const next = await handshake('next-game', { gameUuid: 'next-uuid' });
    assert.equal(next.status, 'ready'); assert.equal(next.gameClosed, undefined);
    assert.notEqual(next.binding.captureId, first.binding.captureId);
    assert.deepEqual((await handshake('next-game')).binding, next.binding);
  });
