import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { createPlatformApp } from '../../services/platform/app.ts';
import { PROFILE_DIGEST, sha } from '../../services/platform/contracts.ts';

const connectionString = process.env.PLATFORM_TEST_DATABASE_URL;
const secret = 'platform-test-internal-token-at-least-32-bytes';
test('PostgreSQL platform: durable pairing, ingestion, concurrency, worker fencing, replay and boundaries', { skip: !connectionString }, async t => {
  let alice = true, legacyTasks = [], legacyCalls = 0;
  const authority = { accountId: 'account-test', accountProof: 'trusted-account-proof', roomId: 'room-test', playerId: 'player-test' };
  const bridge = async (action, body) => {
    if (!alice) throw Object.assign(new Error('account revoked'), { statusCode: 403, code: 'account_authorization_revoked' });
    if (action === 'principal') { if (body.roomId && body.roomId !== authority.roomId) throw Object.assign(new Error('forbidden'), { statusCode: 403 }); return { ...authority, accountName: 'Alice', memberships: [{ roomId: authority.roomId, playerId: authority.playerId, seat: 1 }] }; }
    if (action === 'command') { legacyCalls++; return { effective: true, roomRevision: 42 }; }
    return { valid: true, tasks: legacyTasks };
  };
  const config = { connectionString, internalToken: secret, pairingSecret: secret, bridge };
  let app = await createPlatformApp(config), store = app.platformStore;
  await store.pool.query('TRUNCATE platform_outbox,platform_parser_commits,platform_facts,platform_inputs,platform_observations,platform_frames,platform_sources,platform_parser_runs,platform_commands,platform_tasks,platform_captures,platform_pairings,platform_devices,platform_rooms CASCADE');
  const json = async (method, url, payload, headers = {}) => { const response = await app.inject({ method, url, payload, headers }); return { status: response.statusCode, body: response.body ? response.json() : null }; };
  const internal = { authorization: 'Bearer ' + secret };
  const pairing = (await json('POST', '/collector/v1/pairings', { deviceName: 'My Windows', clientVersion: '0.1.0' })).body;
  let result = await json('POST', `/collector/v1/pairings/${pairing.pairingId}/token`, { pollToken: pairing.pollToken });
  assert.equal(result.status, 202);
  assert.equal((await json('POST', '/api/v1/collector/pairings/approve', { userCode: pairing.userCode, roomId: 'another-room' })).status, 403);
  assert.equal((await json('POST', '/api/v1/collector/pairings/approve', { userCode: pairing.userCode, roomId: 'room-test', userId: 'other-user' })).status, 400);
  assert.equal((await json('POST', '/api/v1/collector/pairings/approve', { userCode: pairing.userCode, roomId: 'room-test' })).status, 200);
  assert.equal((await json('POST', `/collector/v1/pairings/${pairing.pairingId}/token`, { pollToken: 'incorrect' })).status, 404);
  const approved = (await json('POST', `/collector/v1/pairings/${pairing.pairingId}/token`, { pollToken: pairing.pollToken })).body;
  const captureId = approved.captureId, device = { authorization: 'Bearer ' + approved.deviceToken };
  const sourceEpoch = 'test-source';
  const observation = (controlSeq, kind, payload, extra = {}) => ({ observationId: randomUUID(), controlSeq: String(controlSeq), kind, schemaVersion: 1, providerVersion: '0.1.0', observedAt: '2026-10-15T08:00:00Z', relatedSourceWatermarks: [], payload, ...extra });
  const postObservation = (o, cap = captureId) => json('POST', `/collector/v1/captures/${cap}/observations`, o, device);
  const opened = observation(1, 'source_opened', { sourceEpoch, sourceKind: 'power-log', initialOffset: '100', firstFrameSeq: '1', initialCoverage: 'partial' });
  assert.equal((await postObservation(opened)).status, 201);
  assert.equal((await postObservation(opened)).body.status, 'duplicate');
  assert.equal((await postObservation({ ...opened, payload: { ...opened.payload, initialOffset: '0' } })).status, 409);
  assert.equal((await postObservation(observation(2, 'source_opened', { sourceEpoch: 'forbidden', sourceKind: 'power-log', initialOffset: '0', firstFrameSeq: '1', initialCoverage: 'complete' }), 'other-capture')).status, 403);
  function multipart(metadata, payload) { const boundary = 'zoo-boundary-' + randomUUID(); return { headers: { ...device, 'content-type': 'multipart/form-data; boundary=' + boundary }, payload: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Disposition: form-data; name="payload"; filename="frame.gz"\r\nContent-Type: application/gzip\r\n\r\n`), payload, Buffer.from(`\r\n--${boundary}--\r\n`)]) }; }
  const frame = (seq, start, raw) => { const bytes = Buffer.from(raw); return { metadata: { protocolMajor: 1, protocolMinor: 0, captureId, sourceEpoch, sourceKind: 'power-log', frameSeq: String(seq), offsetStart: String(start), offsetEnd: String(BigInt(start) + BigInt(bytes.length)), rawByteCount: bytes.length, rawSha256: sha(bytes), compression: 'gzip', captureProfileDigest: PROFILE_DIGEST, clientVersion: '0.1.0', observedAt: '2026-10-15T08:00:00Z' }, compressed: gzipSync(bytes) }; };
  const postFrame = async (f, headers) => { const request = multipart(f.metadata, f.compressed); const response = await app.inject({ method: 'POST', url: `/collector/v1/captures/${captureId}/frames`, ...request, headers: { ...request.headers, ...headers } }); return { status: response.statusCode, body: response.json() }; };
  const f1 = frame(1, 100, 'abc'), f2 = frame(2, 103, 'def');
  result = await postFrame(f2); assert.equal(result.status, 201, JSON.stringify(result.body)); assert.deepEqual(result.body.rawAcceptedThrough, { frameSeq: '0', offset: '100' });
  result = await postFrame(f1); assert.equal(result.status, 201); assert.deepEqual(result.body.rawAcceptedThrough, { frameSeq: '2', offset: '106' });
  assert.equal((await postFrame(f1)).body.status, 'duplicate');
  assert.equal((await postFrame(frame(1, 100, 'xyz'))).status, 409);
  assert.equal((await postFrame(frame(3, 102, 'xyz'))).status, 409);
  const corrupted = { ...frame(3, 106, 'ghi'), compressed: gzipSync(Buffer.from('xxx')) }; assert.equal((await postFrame(corrupted)).status, 400);
  const bomb = { ...frame(3, 106, 'ghi'), compressed: gzipSync(Buffer.alloc(500000, 65)) }; assert.equal((await postFrame(bomb)).status, 400);
  assert.equal((await postFrame(f1, { 'x-server-recovery-epoch': 'old-backup-epoch' })).status, 409);
  store.limits.maxCaptureRawBytes = 6; assert.equal((await postFrame(frame(3, 106, 'ghi'))).status, 429); store.limits.maxCaptureRawBytes = 536870912;
  await t.test('a process restart keeps the recovery epoch and deduplication receipts', async () => { const epoch = store.epoch; await app.close(); app = await createPlatformApp(config); store = app.platformStore; assert.equal(store.epoch, epoch); assert.equal((await postFrame(f1)).body.status, 'duplicate'); });
  await t.test('personal tasks execute once, command ids bind content, other scopes cannot read', async () => {
    const tasks = (await json('GET', '/api/v1/me/tasks', undefined, device)).body.tasks;
    assert.equal(tasks.some(task => task.actionKey === 'collector.confirm-ready'), false, 'collector readiness is automatic');
    // Keep the legacy command protocol regression independent of task creation.
    const task = { taskId: randomUUID(), actionKey: 'collector.confirm-ready', title: 'Historical command fixture',
      fields: [{ key: 'confirmed', widget: 'confirmation', required: true }], deadline: null };
    await store.addTask(store.pool, { ...task, ...authority });
    const command = { commandId: randomUUID(), taskId: task.taskId, actionRevision: 1, payload: { confirmed: true } };
    const [a,b] = await Promise.all([json('POST', '/api/v1/rooms/room-test/commands', command, device), json('POST', '/api/v1/rooms/room-test/commands', { ...command, commandId: randomUUID() }, device)]);
    assert.deepEqual([a.body.status,b.body.status].sort(), ['effective','rejected']);
    const replay = await json('POST', '/api/v1/rooms/room-test/commands', command, device); assert.deepEqual(replay.body, a.body);
    assert.equal((await json('GET', '/api/v1/me/tasks', undefined, device)).body.tasks.some(task => task.actionKey === 'collector.confirm-ready'), false);
    assert.equal((await json('POST', '/api/v1/rooms/room-test/commands', { ...command, payload: { confirmed: false } }, device)).status, 409);
    assert.equal((await json('POST', '/api/v1/rooms/other-room/commands', command, device)).status, 403);
    assert.equal((await json('GET', '/api/v1/commands/not-mine', undefined, device)).status, 404);
    legacyTasks = [{ taskId: 'legacy-task-1', actionKey: 'legacy.acknowledge-skill', title: '真实领域动作', fields: [{ key: 'confirmed', widget: 'confirmation', required: true }], deadline: null }];
    await json('GET', '/api/v1/me/tasks', undefined, device);
    const l = await json('POST', '/api/v1/rooms/room-test/commands', { commandId: randomUUID(), taskId: 'legacy-task-1', actionRevision: 1, payload: { confirmed: true } }, device); assert.equal(l.body.result.roomRevision, 42); assert.equal(legacyCalls, 1); legacyTasks = [];
    assert.equal((await json('GET', '/api/v1/rulesets/current', undefined, device)).body.animals[0].animalKey, 'lion');
  });
  await t.test('worker lease claims are exclusive, replay starts at zero, atomic facts use fencing', async () => {
    assert.equal((await json('POST', '/internal/v1/parser/claim', { workerId: 'x', parserBuildDigest: 'development-core-v01', cardDataDigest: 'development-card-data', leaseSeconds: 30 })).status, 401);
    const body = { workerId: 'worker-1', parserBuildDigest: 'development-core-v01', cardDataDigest: 'development-card-data', leaseSeconds: 30 };
    const [a,b] = await Promise.all([json('POST', '/internal/v1/parser/claim', body, internal), json('POST', '/internal/v1/parser/claim', { ...body, workerId: 'worker-2' }, internal)]);
    assert.deepEqual([a.status,b.status].sort(), [200,204]);
    const lease = a.status === 200 ? a.body : b.body, workerId = a.status === 200 ? 'worker-1' : 'worker-2';
    const headers = { ...internal, 'x-worker-id': workerId, 'x-fencing-token': lease.fencingToken };
    const inputs = (await json('GET', `/internal/v1/parser/runs/${lease.runId}/inputs?after=0&limit=128`, undefined, headers)).body.inputs;
    assert.deepEqual(inputs.map(i=>i.kind), ['observation','frame','frame']); assert.equal(Buffer.from(inputs[1].rawBase64,'base64').toString(), 'abc');
    const commit = { workerId, fencingToken: lease.fencingToken, expectedInputSeq: '0', throughInputSeq: '3', checkpointState: { replayFrom: '0' }, facts: [{ factId: 'fact-1', kind: 'sample', payload: { observed: true } }] };
    assert.equal((await json('POST', `/internal/v1/parser/runs/${lease.runId}/commit`, commit, internal)).status, 200);
    assert.equal((await json('POST', `/internal/v1/parser/runs/${lease.runId}/commit`, commit, internal)).body.duplicate, true);
    assert.equal((await json('POST', `/internal/v1/parser/runs/${lease.runId}/commit`, { ...commit, facts: [{ factId: 'fact-1', kind: 'changed' }] }, internal)).status, 409);
    assert.equal((await store.pool.query('SELECT count(*)::int AS n FROM platform_facts')).rows[0].n, 1);
    assert.equal((await json('POST', `/internal/v1/parser/runs/${lease.runId}/release`, { workerId, fencingToken: lease.fencingToken }, internal)).status, 200);
    assert.equal((await json('POST', `/internal/v1/parser/runs/${lease.runId}/commit`, commit, internal)).status, 409);
    await postFrame(frame(3,106,'ghi'));
    const next = (await json('POST', '/internal/v1/parser/claim', body, internal)).body; assert.equal(BigInt(next.fencingToken), BigInt(lease.fencingToken)+1n); assert.equal(next.checkpoint.inputSeq,'3');
    const replay = (await json('GET', `/internal/v1/parser/runs/${next.runId}/inputs?after=0`, undefined, { ...internal,'x-worker-id':'worker-1','x-fencing-token':next.fencingToken })).body;
    assert.equal(replay.inputs[0].inputSeq,'1');
    await store.pool.query("UPDATE platform_parser_runs SET lease_until=now()-interval '1 second' WHERE id=$1",[next.runId]);
    assert.equal((await json('POST', `/internal/v1/parser/runs/${next.runId}/renew`, {workerId:'worker-1',fencingToken:next.fencingToken,leaseSeconds:30},internal)).status,409);
  });
  await t.test('close controls may arrive before raw; raw past the sealed boundary is refused', async () => {
    assert.equal((await postObservation(observation(2,'source_gap',{sourceEpoch,offsetStart:'109',offsetEnd:'112',nextFrameSeq:'5',reason:'source_range_missing'}))).status,201);
    assert.equal((await postFrame(frame(4,109,'bad'))).status,409);
    assert.equal((await postObservation(observation(3,'source_closed',{sourceEpoch,finalOffset:'115',finalFrameSeq:'5'}))).status,201);
    assert.equal((await postObservation(observation(4,'capture_closed',{sources:[{sourceEpoch,initialOffset:'100',finalOffset:'115',finalFrameSeq:'5'}]}))).status,201);
    assert.equal((await postFrame(frame(6,115,'zzz'))).status,409);
    const afterGap=await postFrame(frame(5,112,'jkl'));assert.equal(afterGap.status,201);assert.deepEqual(afterGap.body.rawAcceptedThrough,{frameSeq:'3',offset:'109'});assert.deepEqual(afterGap.body.deliverySettledThrough,{frameSeq:'5',offset:'115'});
    assert.equal((await postFrame(frame(6,115,'zzz'))).status,410);
    assert.equal((await postFrame(f1)).body.status,'duplicate');
  });
  await t.test('account revocation and device revocation stop uploads and task reads', async () => {
    alice=false; assert.equal((await json('GET','/api/v1/me/tasks',undefined,device)).status,403); alice=true;
    assert.equal((await json('POST',`/api/v1/collector/devices/${approved.deviceId}/revoke`,{})).status,200);
    assert.equal((await postFrame(f1)).status,403); assert.equal((await json('GET','/api/v1/me/tasks',undefined,device)).status,403);
  });
  await app.close();
  await t.test('API and ingest concurrently initialize the same PostgreSQL schema',async()=>{const [api,ingest]=await Promise.all([createPlatformApp({...config,role:'api'}),createPlatformApp({...config,role:'ingest'})]);try{assert.equal(api.platformStore.epoch,ingest.platformStore.epoch);assert.equal((await api.inject({method:'POST',url:'/collector/v1/pairings',payload:{deviceName:'x',clientVersion:'0.1.0'}})).statusCode,404);assert.equal((await ingest.inject({method:'GET',url:'/api/v1/me/tasks'})).statusCode,404);}finally{await Promise.all([api.close(),ingest.close()]);}});
});
