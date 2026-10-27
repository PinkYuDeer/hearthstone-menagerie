import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createWebsiteResolver, startIngest } from '../../services/ingest/main.mjs';
import { loadIngestConfig } from '../../services/ingest/config.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';

test('website resolver forwards authenticated capture context and rejects unavailable authority', async t => {
  const requests = [];
  const website = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ url: req.url, auth: req.headers.authorization,
      body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
    if (requests.length > 1) { res.writeHead(503); res.end(); return; }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ state: 'in_room', roomId: 'test-room', contextRevision: 2 }));
  });
  website.listen(0, '127.0.0.1');
  await once(website, 'listening');
  t.after(() => new Promise(done => { website.close(done); website.closeAllConnections(); }));
  const resolver = createWebsiteResolver({ websiteUrl: `http://127.0.0.1:${website.address().port}`,
    internalToken: 'isolated-test-token' });
  const input = { captureId: 'test-capture', deviceAccount: 'test-account', context: { gameType: 'friendly' } };
  assert.deepEqual(await resolver(input), { state: 'in_room', roomId: 'test-room', contextRevision: 2 });
  assert.deepEqual(requests[0], { url: '/internal/ingest/v2/resolve-capture',
    auth: 'Bearer isolated-test-token', body: input });
  await assert.rejects(resolver(input), error => error.status === 503);
});

test('standalone entry persists source summaries and recovers before accepting requests', async t => {
  const root = resolve(process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work');
  const directory = await mkdtemp(join(root, 'ingest-entry-test-'));
  let app;
  t.after(async () => {
    await app?.close();
    const child = relative(root, resolve(directory));
    assert(child && !child.startsWith('..') && !child.includes(':'));
    await rm(directory, { recursive: true, force: true });
  });
  const config = { ...loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: 'isolated-entry-test-internal-token',
    ZOO_INGEST_DATABASE: join(directory, 'ingest.sqlite') }), port: 0 };
  const options = { config, resolveCapture: async () => ({ webState: { state: 'in_room', roomId: 'room' } }) };
  app = await startIngest(options);
  let base = `http://127.0.0.1:${app.server.address().port}`;
  const post = async (path, body, token) => {
    const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    assert(response.ok, `HTTP ${response.status}`); return response.json();
  };
  const pairing = await post('/ingest/v2/pairings', {});
  await post('/internal/v2/pairings/confirm', { code: pairing.code, accountId: 'test-account' }, config.internalToken);
  const session = await post('/ingest/v2/sessions', { deviceToken: pairing.deviceToken });
  await post('/ingest/v2/captures', { captureId: 'entry-capture', gameUuid: 'entry-game', context: {} }, session.sessionToken);
  const events = [{ seq: 1, kind: 'player_snapshot', gameRound: 1, phase: 'recruit',
    visibility: 'public', observedAt: '2026-10-26T00:00:00Z', subjectPlayerId: 1,
    payload: { players: [{ playerId: 1, health: 30 }] }, evidence: { eventId: 'entry-capture:1' } }];
  assert.equal((await post('/ingest/v2/captures/entry-capture/frames', {
    schema: 2, captureId: 'entry-capture', firstSeq: 1, lastSeq: 1, events }, session.sessionToken)).ack, 1);
  const expected = app.store.getSourceSummary('entry-capture').rounds;
  await app.close();
  app = await startIngest(options);
  base = `http://127.0.0.1:${app.server.address().port}`;
  assert.equal((await fetch(base + '/ingest/v2/health')).status, 200);
  assert.equal(app.store.getCapture('entry-capture').ack, 1);
  assert.deepEqual(app.store.getSourceSummary('entry-capture').rounds, expected);
});

test('standalone entry projects accepted source facts into room_events', async t => {
  const root = resolve(process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work');
  const directory = await mkdtemp(join(root, 'ingest-room-consumer-test-'));
  const room = 'consumer-room';
  const players = Array.from({ length: 8 }, (_, index) => ({ playerId: `seat-${index + 1}`, gamePlayerId: index + 1,
    accountId: `consumer-account-${index + 1}`, fullBattleTag: `Anonymous${index + 1}#0000` }));
  let app;
  t.after(async () => { await app?.close(); await rm(directory, { recursive: true, force: true }); });
  const config = { ...loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: 'consumer-test-internal-token-24',
    ZOO_INGEST_DATABASE: join(directory, 'ingest.sqlite') }), port: 0 };
  const options = { config, resolveCapture: async ({ context }) => ({
    webState: { state: 'in_room', roomId: room },
    context: { roomId: room, roomRound: 1, gameUuid: 'consumer-game', revision: 1, active: true, players },
    classification: context?.role === 'spectator' ? 'spectator_corroboration' : 'player_primary',
  }) };
  app = await startIngest(options);
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = async (path, body, token) => {
    const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    assert(response.ok, `HTTP ${response.status}`); return response.json();
  };
  const pairing = await post('/ingest/v2/pairings', {});
  await post('/internal/v2/pairings/confirm', { code: pairing.code, accountId: 'consumer-account-1' }, config.internalToken);
  const session = await post('/ingest/v2/sessions', { deviceToken: pairing.deviceToken });
  await post('/ingest/v2/captures', { captureId: 'consumer-capture', gameUuid: 'consumer-game', context: {
    roomId: room, gameUuid: 'consumer-game', gameType: 'GT_BATTLEGROUNDS_FRIENDLY', role: 'player', perspectiveOwner: 1,
  } }, session.sessionToken);
  const events = [{ seq: 1, kind: 'session_context', gameRound: 1, phase: 'recruit', visibility: 'public',
    payload: { gameUuid: 'consumer-game', gameType: 'GT_BATTLEGROUNDS_FRIENDLY', role: 'player', perspectiveOwner: 1 }, evidence: { eventId: 'consumer-capture:1' } },
  { seq: 2, kind: 'player_snapshot', gameRound: 1, phase: 'recruit', visibility: 'public',
    payload: { players: [{ playerId: 1, health: 27 }] }, evidence: { eventId: 'consumer-capture:2' } }];
  await post('/ingest/v2/captures/consumer-capture/frames', { schema: 2, captureId: 'consumer-capture',
    firstSeq: 1, lastSeq: 2, events }, session.sessionToken);
  const status = await (await fetch(`${base}/internal/v2/rooms/${room}/status`, { headers: { authorization: `Bearer ${config.internalToken}` } })).json();
  assert(status.lastRev > 0);
  assert(app.store.readRoomEvents({ cursor: 0 }).some(event => event.roomId === room && event.key.includes('player.health_observed')));
});
