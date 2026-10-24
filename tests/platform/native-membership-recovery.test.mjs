import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { createFormalCompanion } from '../../lib/formal-companion.mjs';
import { createPlatformBridge } from '../../lib/platform-bridge.mjs';
import { createPlatformApp } from '../../services/platform/app.ts';

test('PostgreSQL saved departed receiver waits without invalidating login and current membership recovers',
  { skip: !process.env.PLATFORM_TEST_DATABASE_URL }, async t => {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    const engine = new TournamentEngine();
    const judge = engine.createSession({ name: 'RecoveryJudge#1000', role: 'judge' });
    const actor = engine.createSession({ name: 'RecoveryPlayer#1001', role: 'player' });
    const account = { id: 'recovery-account-' + randomUUID(), name: actor.name };
    const secret = 'membership-recovery-isolated-test-secret';
    const proof = 'membership-recovery-fixture-proof';
    let authorized = true, validateCount = 0;
    const transaction = async (roomId, operation, committed, { persistExtra } = {}) => {
      const before = structuredClone(engine.rooms[roomId]);
      db.exec('BEGIN');
      try {
        const result = operation(); persistExtra?.(result); db.exec('COMMIT'); committed?.(result); return result;
      } catch (error) { db.exec('ROLLBACK'); engine.rooms[roomId] = before; throw error; }
    };
    const formalCompanion = createFormalCompanion({ engine, db, transaction });
    const bridge = createPlatformBridge({ engine, db, transaction, formalCompanion, secret,
      accounts: { authenticate: token => authorized && token === proof ? account : null },
      bodyJson: async request => request.body,
      json: (response, status, payload) => Object.assign(response, { status, payload }) });
    const resolve = async (action, body) => {
      if (action === 'validate') validateCount++;
      const response = {};
      await bridge({ method: 'POST', headers: { 'x-platform-internal-token': secret }, body }, response,
        new URL('http://localhost/internal/platform/v1/' + action));
      assert.equal(response.status, 200); return response.payload;
    };
    const app = await createPlatformApp({ connectionString: process.env.PLATFORM_TEST_DATABASE_URL,
      internalToken: secret, pairingSecret: secret, bridge: resolve });
    t.after(() => app.close());
    const session = await app.platformStore.newNativeSession({ accountId: account.id, accountName: account.name,
      accountProof: proof, expiresAt: new Date(Date.now() + 86400000).toISOString() },
    'Recovery fixture', 'native/fixture', '2026-10-16');
    const handshake = async gameSessionId => {
      const response = await app.inject({ method: 'POST', url: '/collector/v1/sessions/handshake',
        headers: { authorization: 'Bearer ' + session.sessionToken }, payload: {
          accountId: account.id, ...(gameSessionId ? { gameSessionId } : {}) } });
      return { status: response.statusCode, body: response.json() };
    };
    const tasks = binding => app.inject({ method: 'GET', url: '/api/v1/me/tasks',
      headers: { authorization: 'Bearer ' + binding.deviceToken } });
    const makeRoom = () => {
      const room = engine.createRoom(judge.token, { title: 'Isolated recovery room' });
      engine.action(room.id, actor.token, { type: 'join', seat: 1, revision: room.revision });
      return engine.getPrivateRoom(room.id);
    };

    const oldRoom = makeRoom();
    const first = await handshake('old-saved-game');
    assert.equal(first.status, 200); assert.equal(first.body.status, 'ready');
    const oldBinding = first.body.binding;
    assert.equal((await tasks(oldBinding)).statusCode, 200);
    engine.action(oldRoom.id, actor.token, { type: 'leave', revision: oldRoom.revision });
    const current = makeRoom();
    const before = structuredClone(engine.serialize());
    assert.equal((await tasks(oldBinding)).statusCode, 403, 'old device cannot read departed seat tasks');
    const validationBefore = validateCount;
    const waiting = await handshake('old-saved-game');
    assert.equal(waiting.status, 200);
    assert.equal(waiting.body.status, 'waiting_room');
    assert.equal(waiting.body.reason, 'saved_membership_unavailable');
    assert.equal(waiting.body.binding, undefined);
    assert.equal(validateCount, validationBefore, 'membership wait must not repeat a guaranteed 403 validation');
    assert.deepEqual(engine.serialize(), before, 'waiting cannot restore the departed seat or touch a new room');
    assert.equal((await app.platformStore.device(oldBinding.deviceToken)).roomId, oldRoom.id);

    const recovered = await handshake();
    assert.equal(recovered.status, 200); assert.equal(recovered.body.status, 'ready');
    assert.equal(recovered.body.binding.roomId, current.id);
    assert.notEqual(recovered.body.binding.captureId, oldBinding.captureId);
    assert.equal((await tasks(recovered.body.binding)).statusCode, 200);
    const oldUpload = await app.inject({ method: 'POST',
      url: `/collector/v1/captures/${oldBinding.captureId}/observations`, payload: {},
      headers: { authorization: 'Bearer ' + oldBinding.deviceToken } });
    assert.equal(oldUpload.statusCode, 403);
    assert.equal(oldUpload.json().code, 'active_player_membership_required');
    assert.equal((await app.platformStore.pool.query('SELECT count(*)::int AS n FROM platform_observations WHERE capture_id=$1', [oldBinding.captureId])).rows[0].n, 0);

    // A legitimate member can still finish settlement after a game closes.
    const game = await handshake('current-game');
    assert.equal(game.body.status, 'ready');
    current.roundNumber++;
    const nextRound = await handshake('current-game');
    assert.equal(nextRound.status, 200); assert.equal(nextRound.body.status, 'ready');
    assert.equal(nextRound.body.binding.captureId, game.body.binding.captureId);
    assert.equal(nextRound.body.gameClosed, true, 'closed scope is explicit while original queue and settlement binding remain usable');
    assert.equal((await tasks(nextRound.body.binding)).statusCode, 200);
    current.phase = 'finished';
    const closed = await handshake('current-game');
    assert.equal(closed.status, 200); assert.equal(closed.body.status, 'ready');
    assert.equal(closed.body.binding.captureId, game.body.binding.captureId);
    assert.equal(closed.body.gameClosed, true);
    assert.equal((await tasks(closed.body.binding)).statusCode, 200);
    assert.equal((await handshake()).body.status, 'waiting_room');

    authorized = false;
    const revoked = await handshake('current-game');
    assert.equal(revoked.status, 403);
    assert.equal(revoked.body.code, 'account_authorization_revoked');
    assert.equal((await app.platformStore.device(oldBinding.deviceToken)).roomId, oldRoom.id);
  });
