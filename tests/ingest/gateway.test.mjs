import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync, brotliCompressSync, createBrotliCompress, constants } from 'node:zlib';
import { createIngestStore } from '../../services/ingest/store.mjs';
import { createIngestGateway } from '../../services/ingest/gateway.mjs';
import { loadIngestConfig } from '../../services/ingest/config.mjs';

const config = { ...loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: 'test-internal-authorization-unique-value' }), port: 0 };
const root = process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work';
const event = (seq, value = seq) => ({ seq, kind: 'player_snapshot', gameRound: 1, phase: 'recruit',
  observedAt: '2026-10-26T00:00:00Z', visibility: 'public', subjectPlayerId: 1,
  payload: { value }, evidence: { eventId: `capture-a:${seq}`, source: 'test-anonymous', line: seq } });
const frame = events => ({ schema: 2, captureId: 'capture-a', firstSeq: events[0].seq, lastSeq: events.at(-1).seq, events });
const deltaEvent = (seq, value = seq) => ({ ...event(seq, value), payload: { boundary: 'round_start',
  stateDelta: { key: 'players', full: false, players: [{ playerId: 1, set: { value }, unset: [] }] } } });
const deltaFrame = (events, players) => ({ ...frame(events), stateEncoding: 'state-delta-v1',
  ...(players === undefined ? {} : { stateBaselines: { players } }) });
async function setup(t, { sourceBindings = false } = {}) {
  const work = join(root, 'tests/ingest-gateway'); await mkdir(work, { recursive: true });
  const directory = await mkdtemp(join(work, 'case-'));
  let time = Date.now(), active = true, unavailable = false, resolverHook = async () => {};
  const store = createIngestStore({ path: join(directory, 'store.sqlite'), now: () => time });
  const server = createIngestGateway({ store, config, now: () => time, resolveCapture: async capture => {
    const additional = await resolverHook(capture);
    if (unavailable) throw Object.assign(new Error('offline'), { status: 503 });
    return { webState: { state: active ? 'in_room' : 'paired_idle', revision: 1, roomId: active ? 'room-a' : null },
      ...(active ? { context: { roomId: 'room-a', revision: 1, roomRound: 1,
        ...(sourceBindings ? { bindings: capture.captureId ? { [capture.captureId]: { 1: 'player-a' } } : {} } : {}) } } : {}), classification: 'unknown', ...additional };
  } });
  t.after(async () => { if (server.listening) await new Promise(resolve => server.close(resolve)); store.close(); });
  let base;
  for (let attempt = 0; attempt < 10; attempt++) {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    try { await fetch(base + '/__port_probe__'); break; }
    catch (error) {
      // Windows can allocate a fetch-forbidden port to listen(0). Rebind
      // before the scenario starts; application/network failures still fail.
      if (error.cause?.message !== 'bad port' || attempt === 9) throw error;
      await new Promise(resolve => server.close(resolve));
    }
  }
  async function request(path, body, { token, headers = {}, method = 'POST' } = {}) {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      ...(method === 'GET' ? {} : { body: Buffer.isBuffer(body) ? body : JSON.stringify(body ?? {}) }) });
    return { status: response.status, body: await response.json() };
  }
  async function login(accountId = 'account-a') {
    const pair = await request('/ingest/v2/pairings', {});
    assert.equal(pair.status, 201);
    assert.equal((await request('/internal/v2/pairings/confirm', { code: pair.body.code, accountId },
      { token: config.internalToken })).status, 200);
    const session = await request('/ingest/v2/sessions', { deviceToken: pair.body.deviceToken });
    assert.equal(session.status, 201);
    return { ...session.body, pairing: pair.body };
  }
  async function capture(token) {
    return request('/ingest/v2/captures', { captureId: 'capture-a', gameUuid: 'game-a', context: { gameType: 'friendly', localRole: 'player' } }, { token });
  }
  return { store, request, login, capture, setActive: value => { active = value; }, setUnavailable: value => { unavailable = value; },
    setResolverHook: value => { resolverHook = value; }, advance: ms => { time += ms; } };
}
test('pairing is confirmed only by the internal authority and consumed once; sessions revoke and expire', async t => {
  const x = await setup(t), pair = await x.request('/ingest/v2/pairings');
  const body = { code: pair.body.code, accountId: 'account-a' };
  assert.equal((await x.request('/internal/v2/pairings/confirm', body)).status, 403);
  assert.equal((await x.request('/ingest/v2/sessions', { deviceToken: pair.body.deviceToken })).status, 401);
  assert.equal((await x.request('/internal/v2/pairings/confirm', body, { token: config.internalToken })).status, 200);
  assert.ok((await x.request('/internal/v2/pairings/confirm', body, { token: config.internalToken })).status >= 400);
  const session = await x.request('/ingest/v2/sessions', { deviceToken: pair.body.deviceToken });
  assert.equal((await x.request('/ingest/v2/status', {}, { token: session.body.sessionToken })).status, 200);
  x.advance(config.sessionTtlMs + 1);
  assert.equal((await x.request('/ingest/v2/status', {}, { token: session.body.sessionToken })).status, 401);
  x.store.revokeDevice(pair.body.deviceId);
  assert.equal((await x.request('/ingest/v2/sessions', { deviceToken: pair.body.deviceToken })).status, 401);
});
test('pairing connection HTTP is internal-only and proves an approved owner device responded without a room', async t => {
  const x = await setup(t), pair = (await x.request('/ingest/v2/pairings')).body;
  x.setActive(false);
  const path = `/internal/v2/pairings/${pair.pairingId}/status`;
  const lookup = accountId => x.request(path, { accountId }, { token: config.internalToken });
  assert.equal((await x.request(path, { accountId: 'owner' })).status, 403);
  assert.equal((await lookup('owner')).status, 404);
  const approved = await x.request('/internal/v2/pairings/confirm', { code: pair.code, accountId: 'owner' }, { token: config.internalToken });
  assert.deepEqual(approved.body, { paired: true, deviceId: pair.deviceId, pairingId: pair.pairingId });
  assert.deepEqual(await lookup('owner'), { status: 200, body: { pairingId: pair.pairingId, connected: false } });
  assert.equal((await lookup('foreign')).status, 404);
  assert.equal((await lookup(null)).status, 422);
  await x.request('/ingest/v2/sessions', { deviceToken: pair.deviceToken });
  const connected = await lookup('owner');
  assert.deepEqual(connected, { status: 200, body: { pairingId: pair.pairingId, connected: true } });
  assert.equal(x.store.listCaptures().length, 0);
  assert.equal((await x.request(`/ingest/v2/pairings/${pair.pairingId}/status`, {}, { method: 'GET' })).status, 401);
  x.store.revokeDevice(pair.deviceId);
  assert.equal((await lookup('owner')).status, 404);
  const another = await x.login('owner');
  x.advance(config.pairingTtlMs + 1);
  assert.equal((await x.request(`/internal/v2/pairings/${another.pairing.pairingId}/status`, { accountId: 'owner' }, { token: config.internalToken })).status, 404);
});

test('upload acknowledges durable contiguous events, tolerates recut/recompressed retries, gaps and isolates conflicts', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login();
  assert.equal((await x.capture(token)).status, 201);
  assert.deepEqual(x.store.getRoomContext('room-a'), { roomId: 'room-a', revision: 1, roomRound: 1 });
  assert.equal(x.store.getRoomStatus('room-a').webState.state, 'in_room');
  const upload = (body, encoding) => x.request('/ingest/v2/captures/capture-a/frames', body, { token, headers: encoding ? { 'content-encoding': encoding } : {} });
  assert.equal((await upload(frame([event(2)]))).body.ack, 0);
  assert.equal((await upload(gzipSync(JSON.stringify(frame([event(1), event(2)]))), 'gzip')).body.ack, 2);
  const overlap = await upload(brotliCompressSync(JSON.stringify(frame([event(2), event(3)]))), 'br');
  assert.equal(overlap.status, 200); assert.equal(overlap.body.ack, 3); assert.equal(overlap.body.webState.state, 'in_room');
  assert.equal(x.store.getCapture('capture-a').ack, 3);
  assert.equal((await upload(frame([event(3, 999)]))).status, 409);
  assert.equal((await upload(frame([event(4)]))).status, 409);
});
test('archive HTTP protocol resumes chunks, verifies hashes and exposes completed uploads', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login();
  const bytes = Buffer.from('archive-http-payload'), { createHash } = await import('node:crypto');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const created = await x.request('/ingest/v2/archives', { roomId: 'room-a', roomRound: 1, sourceId: 'source-a', archiveId: 'archive-http',
    rawBytes: 20, compressedBytes: bytes.length, manifest: { schema: 'ingest-archive-v1', gameUuid: 'game-a', sourceId: 'source-a', compressedBytes: bytes.length, compressedSha256: digest } }, { token });
  assert.equal(created.status, 201); assert.equal(created.body.nextOffset, 0);
  const chunk = await x.request('/ingest/v2/archives/archive-http/chunks?offset=0', bytes.subarray(0, 7), { token, method: 'PUT', headers: { 'content-type': 'application/octet-stream', 'x-archive-sha256': createHash('sha256').update(bytes.subarray(0, 7)).digest('hex') } });
  assert.equal(chunk.body.nextOffset, 7);
  const rest = await x.request('/ingest/v2/archives/archive-http/chunks?offset=7', bytes.subarray(7), { token, method: 'PUT', headers: { 'content-type': 'application/octet-stream' } });
  assert.equal(rest.body.nextOffset, bytes.length);
  assert.equal((await x.request('/ingest/v2/archives/archive-http/complete', { sha256: digest }, { token })).body.state, 'complete');
  assert.equal(x.store.listArchives('room-a', 1)[0].state, 'complete');
});
test('capture ownership, pairing TTL, context versioning and invalid schemas fail closed', async t => {
  const x = await setup(t), a = await x.login(), b = await x.login('account-b');
  await x.capture(a.sessionToken);
  assert.equal((await x.request('/ingest/v2/captures/capture-a/frames', frame([event(1)]), { token: b.sessionToken })).status, 404);
  const invalid = frame([event(1)]); invalid.events[0].kind = 'not_a_known_kind';
  assert.equal((await x.request('/ingest/v2/captures/capture-a/frames', invalid, { token: a.sessionToken })).status, 422);
  assert.equal(x.store.getCapture('capture-a').ack, 0);
  const pair = await x.request('/ingest/v2/pairings'); x.advance(config.pairingTtlMs + 1);
  assert.ok((await x.request('/internal/v2/pairings/confirm', { code: pair.body.code, accountId: 'account-c' }, { token: config.internalToken })).status >= 400);
  const headers = { token: config.internalToken, method: 'PUT' };
  assert.equal((await x.request('/internal/v2/rooms/room-a/context', { revision: 2, roster: [] }, headers)).status, 200);
  assert.equal((await x.request('/internal/v2/rooms/room-a/context', { revision: 2, roster: ['different'] }, headers)).status, 409);
});
test('device status before capture does not pin empty bindings at the website revision', async t => {
  const x = await setup(t, { sourceBindings: true }), { sessionToken: token } = await x.login();
  const status = await x.request('/ingest/v2/status', {}, { token });
  assert.equal(status.status, 200);
  assert.equal(status.body.webState.state, 'in_room');
  assert.deepEqual(status.body.context.bindings, {});
  assert.equal((await x.capture(token)).status, 201);
  const uploaded = await x.request('/ingest/v2/captures/capture-a/frames', frame([event(1)]), { token });
  assert.equal(uploaded.status, 200);
  assert.equal(uploaded.body.ack, 1);
});
test('two captures at one website revision retain both authenticated bindings and continue uploading', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login();
  const context = captureId => ({ roomId: 'room-a', roomRound: 1, gameUuid: 'game-a', revision: 7,
    players: [{ id: 'player-a', name: 'Owner#1001', accountId: 'account-a' }],
    bindings: captureId ? { [captureId]: { 1: 'player-a' } } : {} });
  x.setResolverHook(async request => ({ context: context(request.captureId) }));
  assert.equal((await x.capture(token)).status, 201);
  const second = await x.request('/ingest/v2/captures', { captureId: 'capture-b', gameUuid: 'game-a',
    context: { gameType: 'friendly', localRole: 'player' } }, { token });
  assert.equal(second.status, 201, 'a resumed source can use a new capture without changing the website roster');
  for (const captureId of ['capture-a', 'capture-b']) {
    assert.equal((await x.request('/ingest/v2/status', { captureId }, { token })).status, 200);
    const value = { ...event(1), evidence: { eventId: `${captureId}:1` } };
    const uploaded = await x.request(`/ingest/v2/captures/${captureId}/frames`,
      { ...frame([value]), captureId }, { token });
    assert.equal(uploaded.status, 200); assert.equal(uploaded.body.ack, 1);
  }
  assert.deepEqual(x.store.getRoomContext('room-a').bindings,
    { 'capture-a': { 1: 'player-a' }, 'capture-b': { 1: 'player-a' } });
  x.setResolverHook(async () => ({ context: { ...context('capture-b'),
    players: [{ id: 'player-a', name: 'Different#1002', accountId: 'account-a' }] } }));
  const conflict = await x.request('/ingest/v2/status', { captureId: 'capture-b' }, { token });
  assert.equal(conflict.status, 409); assert.equal(conflict.body.error, 'context_revision_conflict');
  assert.equal(x.store.getCapture('capture-a').ack, 1); assert.equal(x.store.getCapture('capture-b').ack, 1);
  assert.equal(x.store.getRoomContext('room-a').players[0].name, 'Owner#1001');
  x.setResolverHook(async () => ({ context: { ...context('capture-b'), revision: 8, gameUuid: 'different-real-game' } }));
  assert.equal((await x.request('/ingest/v2/status', { captureId: 'capture-b' }, { token })).status, 409,
    'a higher display revision cannot authorize a different real game inside the same attempt');
});
test('same-revision companion resolutions combine their owner accounts without clearing another device', async t => {
  const x = await setup(t), first = await x.login(), second = await x.login('account-b');
  x.setResolverHook(async request => ({ context: { roomId: 'room-a', roomRound: 1, gameUuid: 'game-a', revision: 7,
    players: [{ id: 'player-a', name: 'Owner#1001', accountId: request.deviceAccount === 'account-a' ? 'account-a' : null },
      { id: 'player-b', name: 'Other#1002', accountId: request.deviceAccount === 'account-b' ? 'account-b' : null }],
    bindings: { [request.captureId]: { [request.deviceAccount === 'account-a' ? 1 : 2]:
      request.deviceAccount === 'account-a' ? 'player-a' : 'player-b' } } } }));
  assert.equal((await x.capture(first.sessionToken)).status, 201);
  assert.equal((await x.request('/ingest/v2/captures', { captureId: 'capture-b', gameUuid: 'game-a',
    context: { gameType: 'friendly', localRole: 'player' } }, { token: second.sessionToken })).status, 201);
  assert.equal((await x.request('/ingest/v2/status', { captureId: 'capture-a' }, { token: first.sessionToken })).status, 200);
  assert.deepEqual(x.store.getRoomContext('room-a').players.map(player => player.accountId), ['account-a', 'account-b']);
});
test('agent capture transport ids share a room context without treating an incomplete lobby as a shared game', async t => {
  const x = await setup(t), first = await x.login(), second = await x.login('account-b');
  x.setResolverHook(async request => ({ context: { roomId: 'room-a', roomRound: 1, gameUuid: `agent-${request.captureId}`,
    revision: 7, attemptId: 'attempt-a', bindings: {}, players: [
      { id: 'player-a', name: 'Owner#1001', accountId: request.deviceAccount === 'account-a' ? 'account-a' : null },
      { id: 'player-b', name: 'Other#1002', accountId: request.deviceAccount === 'account-b' ? 'account-b' : null }] } }));
  const create = (captureId, token) => x.request('/ingest/v2/captures', { captureId, gameUuid: `agent-${captureId}`,
    context: { gameUuid: `agent-${captureId}`, gameType: 'friendly', localRole: 'unknown' } }, { token });
  assert.equal((await create('capture-a', first.sessionToken)).status, 201);
  assert.equal((await create('capture-b', second.sessionToken)).status, 201);
  for (const [captureId, token] of [['capture-a', first.sessionToken], ['capture-b', second.sessionToken]])
    assert.equal((await x.request('/ingest/v2/status', { captureId }, { token })).status, 200);
  const current = x.store.getRoomContext('room-a');
  assert.equal(current.gameUuid, 'agent-capture-a');
  assert.deepEqual(current.sourceGameUuids, { 'capture-a': 'agent-capture-a', 'capture-b': 'agent-capture-b' });
  assert.deepEqual(current.players.map(player => player.accountId), ['account-a', 'account-b']);
  // A real test restart's context is separate from the preceding attempt.
  const next = { ...current, revision: 8, attemptId: 'attempt-b', gameUuid: 'agent-capture-b' };
  delete next.sourceGameUuids;
  x.setResolverHook(async () => ({ context: next }));
  assert.equal((await x.request('/ingest/v2/status', { captureId: 'capture-b' }, { token: second.sessionToken })).status, 200);
  assert.deepEqual(x.store.getRoomContext('room-a').sourceGameUuids, { 'capture-b': 'agent-capture-b' });
});
test('a delayed older resolution cannot roll the room or capture binding back after a newer response', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login();
  const context = revision => ({ roomId: 'room-a', roomRound: 1, gameUuid: 'game-a', revision,
    players: [{ id: 'player-a', name: 'Owner#1001', accountId: 'account-a' }], bindings: { 'capture-a': { 1: 'player-a' } } });
  x.setResolverHook(async () => ({ context: context(7) }));
  await x.capture(token);
  let release, started;
  const blocked = new Promise(resolve => { started = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  let calls = 0;
  x.setResolverHook(async () => {
    if (++calls === 1) { started(); await hold; return { context: context(7) }; }
    return { context: context(8) };
  });
  const delayed = x.request('/ingest/v2/status', { captureId: 'capture-a' }, { token });
  await blocked;
  assert.equal((await x.request('/ingest/v2/status', { captureId: 'capture-a' }, { token })).status, 200);
  release(); assert.equal((await delayed).status, 200, 'an older response is safely superseded, without a retry loop');
  assert.equal(x.store.getRoomContext('room-a').revision, 8);
  assert.equal(x.store.getCapture('capture-a').context.revision, 8);
});
test('status resolves idle transitions and website errors never produce fabricated state or ack', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login(); await x.capture(token);
  x.setActive(false);
  assert.equal((await x.request('/ingest/v2/status', { captureId: 'capture-a' }, { token })).body.webState.state, 'paired_idle');
  assert.equal((await x.request('/ingest/v2/captures/capture-a/frames', frame([event(1)]), { token })).status, 409);
  x.setActive(true); x.setUnavailable(true);
  assert.equal((await x.request('/ingest/v2/captures/capture-a/frames', frame([event(1)]), { token })).status, 503);
  assert.equal(x.store.getCapture('capture-a').ack, 0);
});
test('v2 status returns the authoritative room archive toggle for an active capture', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login(); await x.capture(token);
  assert.equal((await x.request('/ingest/v2/status', { captureId: 'capture-a' }, { token })).body.archive.enabled, false);
  assert.equal((await x.request('/internal/v2/rooms/room-a/archive', { enabled: true }, { token: config.internalToken })).status, 200);
  const status = await x.request('/ingest/v2/status', { captureId: 'capture-a' }, { token });
  assert.equal(status.body.archive.enabled, true);
  assert.ok(status.body.archive.updatedAt);
});
test('br-stream-v1 accepts real flush chunks and resets at ack+1 after uncertain retry', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login(); await x.capture(token);
  async function compressor() {
    const stream = createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 6 } });
    let output = []; stream.on('data', chunk => output.push(chunk));
    t.after(() => stream.destroy());
    return async value => { output = []; await new Promise((resolve, reject) => {
      stream.write(JSON.stringify(value)); stream.flush(constants.BROTLI_OPERATION_FLUSH, error => error ? reject(error) : resolve());
    }); return Buffer.concat(output); };
  }
  const encode = await compressor();
  const upload = (body, epoch, chunk, reset) => x.request('/ingest/v2/captures/capture-a/frames', body, { token,
    headers: { 'x-ingest-codec': 'br-stream-v1', 'x-ingest-epoch': epoch, 'x-ingest-chunk': String(chunk), ...(reset ? { 'x-ingest-reset': '1' } : {}) } });
  const chunk0 = await encode(deltaFrame([deltaEvent(1)], [{ playerId: 1, value: 0 }]));
  assert.equal((await upload(chunk0, 'epoch-a', 0, true)).body.ack, 1);
  assert.equal((await upload(await encode(deltaFrame([deltaEvent(2)])), 'epoch-a', 1, false)).body.ack, 2);
  const reconciled = await x.capture(token);
  assert.equal(reconciled.status, 200); assert.equal(reconciled.body.ack, 2);
  const stale = await upload(await encode(deltaFrame([deltaEvent(3)])), 'epoch-a', 2, false);
  assert.equal(stale.status, 409); assert.equal(stale.body.resetRequired, true);
  const fresh = await compressor();
  assert.equal((await upload(await fresh(deltaFrame([deltaEvent(3)], [{ playerId: 1, value: 2 }])), 'epoch-b', 0, true)).body.ack, 3);
});
test('state-delta-v1 restores complete player snapshots before validation, hashing and persistence', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login(); await x.capture(token);
  const stream = createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 6 } });
  let output = []; stream.on('data', chunk => output.push(chunk)); t.after(() => stream.destroy());
  const encode = async value => {
    output = [];
    await new Promise((resolve, reject) => {
      stream.write(JSON.stringify(value));
      stream.flush(constants.BROTLI_OPERATION_FLUSH, error => error ? reject(error) : resolve());
    });
    return Buffer.concat(output);
  };
  const upload = (body, chunk, reset = false) => x.request('/ingest/v2/captures/capture-a/frames', body, { token,
    headers: { 'x-ingest-codec': 'br-stream-v1', 'x-ingest-epoch': 'state-a', 'x-ingest-chunk': String(chunk),
      ...(reset ? { 'x-ingest-reset': '1' } : {}) } });
  const baseline = [{ playerId: 1, health: 40, armor: 5, name: 'one' }, { playerId: 2, health: 30, armor: 0 }];
  const first = deltaEvent(1, 1);
  first.payload.stateDelta.players[0] = { playerId: 1, set: { health: 39 }, unset: ['armor'] };
  assert.equal((await upload(await encode(deltaFrame([first], baseline)), 0, true)).body.ack, 1);
  const second = deltaEvent(2, 2);
  second.payload.boundary = 'intra_round_change';
  second.payload.stateDelta.players[0] = { playerId: 2, set: { health: 25, tavernTier: 3 }, unset: ['armor'] };
  assert.equal((await upload(await encode(deltaFrame([second])), 1)).body.ack, 2);
  const third = deltaEvent(3, 3);
  third.payload.boundary = 'player_joined'; third.payload.stateDelta.full = true;
  third.payload.stateDelta.players = [
    { playerId: 1, set: { health: 39, name: 'one' }, unset: [] },
    { playerId: 2, set: { health: 25, tavernTier: 3 }, unset: [] },
    { playerId: 3, set: { health: 40, armor: 2 }, unset: [] },
  ];
  assert.equal((await upload(await encode(deltaFrame([third])), 2)).body.ack, 3);
  const fourth = deltaEvent(4, 4), fifth = deltaEvent(5, 5);
  fourth.payload.boundary = 'same_frame_first';
  fourth.payload.stateDelta.players[0] = { playerId: 1, set: { health: 38 }, unset: [] };
  fifth.payload.boundary = 'same_frame_second';
  fifth.payload.stateDelta.players[0] = { playerId: 2, set: { health: 24 }, unset: [] };
  assert.equal((await upload(await encode(deltaFrame([fourth, fifth])), 3)).body.ack, 5);
  const stored = x.store.readRoundEvents('capture-a', 1);
  assert.deepEqual(stored[0].payload, { boundary: 'round_start', players: [
    { playerId: 1, health: 39, name: 'one' }, { playerId: 2, health: 30, armor: 0 },
  ] });
  assert.deepEqual(stored[1].payload, { boundary: 'intra_round_change', players: [
    { playerId: 1, health: 39, name: 'one' }, { playerId: 2, health: 25, tavernTier: 3 },
  ] });
  assert.deepEqual(stored[2].payload, { boundary: 'player_joined', players: [
    { playerId: 1, health: 39, name: 'one' }, { playerId: 2, health: 25, tavernTier: 3 },
    { playerId: 3, health: 40, armor: 2 },
  ] });
  assert.equal(stored[3].payload.players.find(player => player.playerId === 1).health, 38);
  assert.equal(stored[3].payload.players.find(player => player.playerId === 2).health, 25);
  assert.equal(stored[4].payload.players.find(player => player.playerId === 1).health, 38);
  assert.equal(stored[4].payload.players.find(player => player.playerId === 2).health, 24);
  assert.equal(JSON.stringify(stored).includes('stateDelta'), false);
  const unexpected = { ...deltaFrame([deltaEvent(6)]), stateBaselines: null };
  const rejected = await upload(await encode(unexpected), 4);
  assert.equal(rejected.status, 422); assert.equal(rejected.body.error, 'unexpected_state_baseline');
});
test('stream epochs require one full baseline and clear it on gaps and unknown epochs', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login(); await x.capture(token);
  const send = (body, epoch, chunk, reset = false) => x.request('/ingest/v2/captures/capture-a/frames',
    brotliCompressSync(JSON.stringify(body)), { token, headers: { 'x-ingest-codec': 'br-stream-v1',
      'x-ingest-epoch': epoch, 'x-ingest-chunk': String(chunk), ...(reset ? { 'x-ingest-reset': '1' } : {}) } });
  const missing = await send(deltaFrame([deltaEvent(1)]), 'missing', 0, true);
  assert.equal(missing.status, 409); assert.equal(missing.body.error, 'state_baseline_required');
  assert.equal(missing.body.resetRequired, true);
  const unsupported = await send({ ...deltaFrame([deltaEvent(1)], []), stateEncoding: 'state-delta-v2' }, 'unsupported', 0, true);
  assert.equal(unsupported.status, 415); assert.equal(unsupported.body.resetRequired, true);
  const invalidBaseline = await send(deltaFrame([deltaEvent(1)], [{ playerId: 1, label: 'x'.repeat(262145) }]), 'invalid', 0, true);
  assert.equal(invalidBaseline.status, 422); assert.equal(invalidBaseline.body.error, 'invalid_state_baseline');
  assert.equal(invalidBaseline.body.resetRequired, true);
  const firstFull = deltaEvent(1); firstFull.payload.stateDelta.full = true;
  firstFull.payload.stateDelta.players = [{ playerId: 1, set: { value: 1 }, unset: [] }];
  const accepted = await send(deltaFrame([firstFull], []), 'good', 0, true);
  assert.equal(accepted.body.ack, 1);
  const wrongEpoch = await send(deltaFrame([deltaEvent(2)]), 'unknown', 1);
  assert.equal(wrongEpoch.status, 409); assert.equal(wrongEpoch.body.error, 'reset_required');
  assert.equal(wrongEpoch.body.resetRequired, true);
  const gap = await send(deltaFrame([deltaEvent(3)], [{ playerId: 1, value: 1 }]), 'gap', 0, true);
  assert.equal(gap.status, 200); assert.equal(gap.body.ack, 1); assert.equal(gap.body.expectedSeq, 2);
  assert.equal(gap.body.resetRequired, true);
  const afterGap = await send(deltaFrame([deltaEvent(2)]), 'gap', 1);
  assert.equal(afterGap.status, 409); assert.equal(afterGap.body.resetRequired, true);
  const noBaselineAfterGap = await send(deltaFrame([deltaEvent(2)]), 'no-baseline', 0, true);
  assert.equal(noBaselineAfterGap.status, 409); assert.equal(noBaselineAfterGap.body.error, 'state_baseline_required');
  const resumed = await send(deltaFrame([deltaEvent(2)], [{ playerId: 1, value: 1 }]), 'resumed', 0, true);
  assert.equal(resumed.body.ack, 2);
});
test('a seq conflict clears both the compressed stream and its delta baseline', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login(); await x.capture(token);
  const send = (body, epoch, chunk, reset = false) => x.request('/ingest/v2/captures/capture-a/frames',
    brotliCompressSync(JSON.stringify(body)), { token, headers: { 'x-ingest-codec': 'br-stream-v1',
      'x-ingest-epoch': epoch, 'x-ingest-chunk': String(chunk), ...(reset ? { 'x-ingest-reset': '1' } : {}) } });
  assert.equal((await send(deltaFrame([deltaEvent(1)], [{ playerId: 1, value: 0 }]), 'accepted', 0, true)).body.ack, 1);
  const conflict = deltaEvent(1, 999);
  const rejected = await send(deltaFrame([conflict], [{ playerId: 1, value: 0 }]), 'conflict', 0, true);
  assert.equal(rejected.status, 409); assert.equal(rejected.body.error, 'seq_content_conflict');
  assert.equal(rejected.body.resetRequired, true);
  const stale = await send(deltaFrame([deltaEvent(2)]), 'conflict', 1);
  assert.equal(stale.status, 409); assert.equal(stale.body.error, 'reset_required');
});
test('a failing queued stream request cannot reset the next request epoch', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login(); await x.capture(token);
  let entered; const started = new Promise(resolve => { entered = resolve; });
  let release; const gate = new Promise(resolve => { release = resolve; }); let first = true;
  x.setResolverHook(async () => { if (first) { first = false; entered(); await gate; } });
  const bad = brotliCompressSync(JSON.stringify({ ...deltaFrame([deltaEvent(1)], [{ playerId: 1, value: 0 }]), schema: 99 }));
  const request = (bytes, epoch) => x.request('/ingest/v2/captures/capture-a/frames', bytes, { token,
    headers: { 'x-ingest-codec': 'br-stream-v1', 'x-ingest-epoch': epoch, 'x-ingest-chunk': '0', 'x-ingest-reset': '1' } });
  const failing = request(bad, 'bad'); await started;
  const valid = request(brotliCompressSync(JSON.stringify(deltaFrame([deltaEvent(1)], [{ playerId: 1, value: 0 }]))), 'good');
  release();
  assert.equal((await failing).status, 422);
  assert.equal((await valid).body.ack, 1);
  assert.equal(x.store.getCapture('capture-a').ack, 1);
});
test('independent captures share a 25ms commit group and status is durable', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login(); await x.capture(token);
  await x.request('/ingest/v2/captures', { captureId: 'capture-b', gameUuid: 'game-b', context: { gameType: 'friendly' } }, { token });
  const lengths = [], original = x.store.appendFramesBatch;
  x.store.appendFramesBatch = items => { lengths.push(items.length); return original(items); };
  const second = frame([event(1)]); second.captureId = 'capture-b'; second.events[0].evidence.eventId = 'capture-b:1';
  const results = await Promise.all([
    x.request('/ingest/v2/captures/capture-a/frames', frame([event(1)]), { token }),
    x.request('/ingest/v2/captures/capture-b/frames', second, { token }),
  ]);
  assert(results.every(result => result.status === 200 && result.body.ack === 1));
  assert(lengths.includes(2));
  await x.request('/ingest/v2/status', { captureId: 'capture-a', gameState: { stage: 'combat', round: 1 } }, { token });
  await x.request('/ingest/v2/status', { captureId: 'capture-a' }, { token });
  assert.equal(x.store.getCapture('capture-a').status.gameState.stage, 'combat');
});
test('frame uploads reuse an active website resolution briefly and a pushed context invalidates it', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login(); await x.capture(token);
  let calls = 0; x.setResolverHook(async () => { calls++; });
  const upload = seq => x.request('/ingest/v2/captures/capture-a/frames', frame([event(seq)]), { token });
  assert.equal((await upload(1)).body.ack, 1);
  assert.equal((await upload(2)).body.ack, 2);
  assert.equal(calls, 1);
  assert.equal((await x.request('/internal/v2/rooms/room-a/context', { roomId: 'room-a', revision: 1, roomRound: 1 },
    { token: config.internalToken, method: 'PUT' })).status, 200);
  x.setActive(false);
  assert.equal((await upload(3)).status, 409);
  x.setActive(true);
  assert.equal((await upload(3)).body.ack, 3);
  x.advance(config.resolveCacheMs + 1);
  assert.equal((await upload(4)).body.ack, 4);
  assert.equal(calls, 4);
});

test('a companion session obtains a short-lived download-only update capability for its own account', async t => {
  const { verifyCompanionUpdateAccess } = await import('../../lib/companion-update-access.mjs');
  const x = await setup(t);
  assert.equal((await x.request('/ingest/v2/update-access', {})).status, 401, 'requires a companion session');
  const session = await x.login('account-update');
  const issued = await x.request('/ingest/v2/update-access', {}, { token: session.sessionToken });
  assert.equal(issued.status, 200);
  assert.match(issued.body.token, /^zupdate_/);
  const verified = verifyCompanionUpdateAccess(issued.body.token, { secret: config.internalToken });
  assert.equal(verified.accountId, 'account-update');
  assert.ok(Date.parse(issued.body.expiresAt) - Date.now() <= 10 * 60 * 1000);
  assert.equal(verifyCompanionUpdateAccess(issued.body.token, { secret: 'another-secret-that-is-long-enough-123456' }), null);
});


test('status relays matchmaking presence, omission and explicit null with the website revision echo', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login();
  const seen = [];
  x.setResolverHook(async report => {
    seen.push(report);
    return { matchmakingRevision: report.matchmaking?.revision ?? null };
  });
  const matchmaking = { stage: 'matching', observedAt: '2026-10-28T12:00:00Z', attemptId: 'fixture-attempt', revision: 'fixture-revision' };
  const sent = await x.request('/ingest/v2/status', { matchmaking }, { token });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.matchmakingRevision, 'fixture-revision');
  assert.deepEqual(seen.at(-1).matchmaking, matchmaking);
  assert.ok(seen.at(-1).deviceId);
  const omitted = await x.request('/ingest/v2/status', {}, { token });
  assert.equal(omitted.status, 200);
  assert.equal(Object.hasOwn(seen.at(-1), 'matchmaking'), false);
  const cleared = await x.request('/ingest/v2/status', { matchmaking: null }, { token });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.matchmakingRevision, null);
  assert.equal(seen.at(-1).matchmaking, null);
});
test('a pufferfish stop preserves in-room status and accepts authorized queued evidence before a later attempt', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login();
  assert.equal((await x.capture(token)).status, 201);
  const upload = () => x.request('/ingest/v2/captures/capture-a/frames', frame([event(1)]), { token });
  x.setResolverHook(async () => ({ webState: { state: 'in_room', roomId: 'room-a', uploadRequired: false,
    uploadReason: 'pufferfish_finished', roomRound: 1, attemptId: 'old' } }));
  const stopped = await x.request('/ingest/v2/status', { captureId: 'capture-a' }, { token });
  assert.equal(stopped.body.webState.state, 'in_room');
  assert.equal(stopped.body.webState.uploadRequired, false);
  const late = await upload();
  assert.equal(late.status, 200);
  assert.equal(late.body.webState.uploadRequired, false);
  assert.equal(x.store.getCapture('capture-a').ack, 1);
  x.setResolverHook(async () => ({ webState: { state: 'in_room', roomId: 'room-a' },
    context: { roomId: 'room-a', revision: 2, roomRound: 1, attemptId: 'new' } }));
  assert.equal((await upload()).status, 200);
  assert.equal(x.store.getCapture('capture-a').ack, 1);
});

test('a late-game status relaying sixteen full choice snapshots is accepted, not rejected as too large', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login();
  const card = { cardId: 'BG_TEST_CARD', name: '测试', text: '说明'.repeat(400), tags: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`TAG_${i}`, String(i)])) };
  const selections = { schema: 1, revision: 'r', events: Array.from({ length: 16 }, (_, i) => ({ kind: 'selection_snapshot', eventId: `e${i}`, sequence: i + 1,
    data: { category: 'dark_gift_discover', candidates: [card, card, card] } })) };
  assert.ok(JSON.stringify({ selections }).length > 65536);
  assert.equal((await x.request('/ingest/v2/status', { selections }, { token })).status, 200);
});
