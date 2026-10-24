import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { createPlatformBridge } from '../../lib/platform-bridge.mjs';

const SECRET = 'formal-fact-body-limit-test-secret-2026';
const FACT_LIMIT = 8 * 1024 * 1024;

test('the large room-fact reader is selected only after internal token and method validation for the exact route', async t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  let ordinaryReads = 0, factReads = 0;
  const bridge = createPlatformBridge({ db, engine: { rooms: {} }, accounts: { authenticate: () => null }, secret: SECRET,
    bodyJson: async () => { ordinaryReads++; return {}; }, readRoomFactsBody: async () => { factReads++; return {}; },
    formalCompanion: { ingest: async () => ({ accepted: true }) }, json: (response, status, body) => Object.assign(response, { status, body }) });
  const call = async (path, token = SECRET, method = 'POST') => {
    const response = {}; await bridge({ method, headers: token ? { 'x-platform-internal-token': token } : {} }, response, new URL(path, 'http://temporary')); return response;
  };
  for (const token of [null, 'incorrect-token']) await assert.rejects(call('/internal/platform/v1/room-facts', token), { code: 'platform_bridge_unauthorized' });
  await assert.rejects(call('/internal/platform/v1/room-facts', SECRET, 'GET'), { code: 'method_not_allowed' });
  assert.equal(factReads, 0); assert.equal(ordinaryReads, 0);
  assert.equal((await call('/internal/platform/v1/room-facts')).status, 200); assert.equal(factReads, 1);
  for (const path of ['/internal/platform/v1/room-facts/extra', '/internal/platform/v1/room-facts-copy', '/internal/platform/v1/native-handshake'])
    await assert.rejects(call(path), { code: 'account_authorization_revoked' });
  assert.equal(factReads, 1); assert.equal(ordinaryReads, 3);
});

test('real HTTP accepts a 32-fact delivery above 64 KiB, preserves its receipt, and bounds the internal route at 8 MiB', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-formal-fact-limit-'));
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null, managementLoginFile: null,
    formalCompanion: true, presenceGraceMs: 3600000, platformInternalToken: SECRET,
    oracleGate: { enabled: true, capOrigin: 'http://unused-cap.invalid:3000', siteKey: 'fact-body-test', secret: 'isolated-cap-private-secret',
      hashingSecret: 'isolated-fact-body-oracle-hashing-secret-2026', fetchImpl: async () => { throw new Error('Internal facts cannot require Cap'); } } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(directory, { force: true, recursive: true }); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const send = async (path, body, secret = SECRET, method = 'POST') => {
    const response = await fetch(origin + path, { method, headers: { 'content-type': 'application/json', ...(secret ? { 'x-platform-internal-token': secret } : {}) },
      ...(method === 'GET' ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const account = await server.accounts.register({ name: '事实边界#2026', password: 'Fact-Limit!2026', inviteCode: invite.code });
  const engine = server.tournamentEngine;
  const judge = engine.createSession({ name: '事实边界裁判#2026', role: 'judge' });
  const player = engine.createSession({ name: account.account.name, role: 'player' });
  let room = engine.createRoom(judge.token, { title: 'Temporary formal body limit' });
  room = engine.action(room.id, player.token, { type: 'join', seat: 1, revision: room.revision });
  const current = engine.getPrivateRoom(room.id); current.phase = 'playing';
  const identity = { accountId: account.account.id, accountProof: account.token, nativeAccount: true };
  const hand = await send('/internal/platform/v1/native-handshake', { ...identity, gameSessionId: 'fact-limit-game', gameUuid: 'fact-limit-uuid' });
  assert.equal(hand.status, 200); assert.equal(hand.body.status, 'ready');
  const facts = Array.from({ length: 32 }, (_, index) => ({ factId: 'fact-limit-' + index, kind: 'round_changed', status: 'observed',
    payload: { kind: 'round_changed', sequence: index + 1, sessionId: 'fact-limit-game', gameRound: 1, phase: 'recruit', historical: false,
      data: { round: 1, turn: 1, phase: 'recruit', evidence: ['observed_semantic_marker:' + 'x'.repeat(2100)] } } }));
  const body = { deliveryId: 'fact-limit-delivery', roomId: room.id, accountId: account.account.id,
    playerId: hand.body.playerId, captureId: 'fact-limit-capture', runId: 'fact-limit-run', gameSessionId: 'fact-limit-game', facts };
  assert.ok(Buffer.byteLength(JSON.stringify(body)) > 65536);
  const first = await send('/internal/platform/v1/room-facts', body); assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.applied, true);
  const revision = current.revision;
  assert.deepEqual((await send('/internal/platform/v1/room-facts', body)).body, first.body);
  assert.equal(current.revision, revision, 'an immutable retry cannot reapply room effects');
  const boundary = { ...body, deliveryId: 'fact-limit-boundary', padding: '' };
  boundary.padding = 'x'.repeat(FACT_LIMIT - Buffer.byteLength(JSON.stringify(boundary)));
  const exactBytes = JSON.stringify(boundary); assert.equal(Buffer.byteLength(exactBytes), FACT_LIMIT);
  assert.equal((await send('/internal/platform/v1/room-facts', exactBytes)).status, 200);
  const beforeOversize = current.revision;
  const tooLarge = exactBytes.slice(0, -2) + 'x' + exactBytes.slice(-2);
  assert.equal(Buffer.byteLength(tooLarge), FACT_LIMIT + 1);
  assert.equal((await send('/internal/platform/v1/room-facts', tooLarge)).status, 413);
  assert.equal(current.revision, beforeOversize);
  assert.equal((await send('/internal/platform/v1/room-facts', tooLarge, 'incorrect-token')).status, 401);
  for (const path of ['/internal/platform/v1/native-handshake', '/internal/platform/v1/room-facts/extra'])
    assert.equal((await send(path, body)).status, 413, 'the larger allowance must not spread to adjacent internal routes');
  assert.equal((await send('/api/auth/login', { name: 'x'.repeat(65537), password: 'invalid' }, undefined)).status, 413,
    'public credentials keep their original 64 KiB cap');
  assert.equal(server.accounts.db.prepare('SELECT COUNT(*) AS n FROM oracle_gate_challenges').get().n, 0);
});
