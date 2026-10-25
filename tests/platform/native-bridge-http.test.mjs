import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../../server.mjs';

test('ordinary native HTTP handshake, validation and command retain server authority without formal services', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-native-bridge-http-'));
  const secret = 'native-http-bridge-secret-at-least-32-bytes';
  const proof = 'native-http-test-proof';
  const account = { id: 'native-http-account', name: 'HttpAlice#1001' };
  let engine, server;
  t.after(async () => {
    server?.closeEventStreams?.();
    server?.closeAllConnections?.();
    if (server?.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(directory, { recursive: true, force: true });
  });
  server = await createServer({
    dataFile: join(directory, 'rooms.json'), mengConfig: null, managementLoginFile: null,
    oracleGate: { enabled: false }, companionUpdatesDirectory: join(directory, 'updates'),
    platformInternalToken: secret, platformApiOrigin: 'http://127.0.0.1:1',
    platformNativeAccountAuthority: { authenticate: async token => token === proof ? account : null },
    extension: context => { engine = context.engine; },
  });
  const judge = engine.createSession({ name: 'HttpJudge#1000', role: 'judge' });
  const actor = engine.createSession({ name: account.name, role: 'player' });
  const otherActor = engine.createSession({ name: 'HttpBob#1002', role: 'player' });
  let room = engine.createRoom(judge.token, { title: 'Ordinary native HTTP room' });
  room = engine.action(room.id, actor.token, { type: 'join', seat: 1, revision: room.revision });
  room = engine.action(room.id, otherActor.token, { type: 'join', seat: 2, revision: room.revision });
  const player = room.players.find(item => item.name === actor.name);
  const other = room.players.find(item => item.name === otherActor.name);
  const current = engine.getPrivateRoom(room.id);
  current.phase = 'playing';
  current.current.skills = [{ id: 'native-http-acknowledgement', status: 'approved', playerId: other.id,
    roleId: 4, payload: {}, targetIds: [player.id], collaboration: { mode: 'acknowledgement',
      playerIds: [player.id], acknowledgedPlayerIds: [], completedPlayerIds: [] } }];
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const identity = { nativeAccount: true, accountId: account.id, accountProof: proof, gameSessionId: 'native-http-game' };
  const post = async (action, body, status = 200, token = secret) => {
    const response = await fetch(`${origin}/internal/platform/v1/${action}`, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-platform-internal-token': token }, body: JSON.stringify(body) });
    const payload = await response.json();
    assert.equal(response.status, status, `${action}: ${JSON.stringify(payload)}`);
    return payload;
  };

  await post('native-handshake', identity, 401, 'wrong-secret');
  await post('native-handshake', { ...identity, accountProof: 'revoked-proof' }, 403);
  const binding = await post('native-handshake', { ...identity, roomId: 'forged-room', playerId: 'forged-player' });
  assert.equal(binding.status, 'ready');
  assert.equal(binding.roomId, room.id);
  assert.equal(binding.playerId, player.id);
  // beta rejects the retired log-replay field at the field allowlist, before any status choice.
  const retiredSimulation = await post('native-handshake', { ...identity, simulation: { runId: 'forged-workspace' } }, 400);
  assert.equal(retiredSimulation.error, 'native_handshake_field_not_allowed');

  const scope = { ...identity, roomId: binding.roomId, playerId: binding.playerId };
  const validation = await post('validate', scope);
  assert.equal(validation.valid, true);
  assert.equal(validation.companionContext.accountId, account.id);
  const task = validation.tasks.find(item => item.actionKey === 'legacy.acknowledge-skill');
  assert.ok(task, 'native validation exposes the real pending recipient acknowledgement');
  await post('validate', { ...scope, playerId: other.id }, 403);

  const command = { ...scope, commandId: 'native-http-command', taskId: task.taskId, payload: task.submitPayload };
  const receipt = await post('command', command);
  assert.equal(receipt.effective, true);
  assert.deepEqual(engine.getPrivateRoom(room.id).current.skills[0].collaboration.acknowledgedPlayerIds, [player.id]);
  const revision = engine.getPrivateRoom(room.id).revision;
  assert.deepEqual(await post('command', command), receipt);
  assert.equal(engine.getPrivateRoom(room.id).revision, revision, 'retries reuse the committed receipt');
  assert.equal((await post('validate', scope)).tasks.length, 0);
});
