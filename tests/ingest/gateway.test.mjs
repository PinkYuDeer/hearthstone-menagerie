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
async function setup(t) {
  const work = join(root, 'tests/ingest-gateway'); await mkdir(work, { recursive: true });
  const directory = await mkdtemp(join(work, 'case-'));
  let time = Date.now(), active = true, unavailable = false, resolverHook = async () => {};
  const store = createIngestStore({ path: join(directory, 'store.sqlite'), now: () => time });
  const server = createIngestGateway({ store, config, now: () => time, resolveCapture: async () => {
    await resolverHook();
    if (unavailable) throw Object.assign(new Error('offline'), { status: 503 });
    return { webState: { state: active ? 'in_room' : 'paired_idle', revision: 1, roomId: active ? 'room-a' : null },
      ...(active ? { context: { roomId: 'room-a', revision: 1, roomRound: 1 } } : {}), classification: 'unknown' };
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); store.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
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
  const chunk0 = await encode(frame([event(1)]));
  assert.equal((await upload(chunk0, 'epoch-a', 0, true)).body.ack, 1);
  assert.equal((await upload(await encode(frame([event(2)])), 'epoch-a', 1, false)).body.ack, 2);
  assert.equal((await upload(chunk0, 'epoch-a', 0, false)).status, 409);
  const fresh = await compressor();
  assert.equal((await upload(await fresh(frame([event(3)])), 'epoch-b', 0, true)).body.ack, 3);
});
test('a failing queued stream request cannot reset the next request epoch', async t => {
  const x = await setup(t), { sessionToken: token } = await x.login(); await x.capture(token);
  let entered; const started = new Promise(resolve => { entered = resolve; });
  let release; const gate = new Promise(resolve => { release = resolve; }); let first = true;
  x.setResolverHook(async () => { if (first) { first = false; entered(); await gate; } });
  const bad = brotliCompressSync(JSON.stringify({ ...frame([event(1)]), schema: 99 }));
  const request = (bytes, epoch) => x.request('/ingest/v2/captures/capture-a/frames', bytes, { token,
    headers: { 'x-ingest-codec': 'br-stream-v1', 'x-ingest-epoch': epoch, 'x-ingest-chunk': '0', 'x-ingest-reset': '1' } });
  const failing = request(bad, 'bad'); await started;
  const valid = request(brotliCompressSync(JSON.stringify(frame([event(1)]))), 'good');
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
