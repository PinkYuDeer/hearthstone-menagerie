import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { openSseViewer, bootstrapSseViewer, optionsFromEnvironment,
  bandwidthProjections, advanceRoomToPlaying,
  preflightAuthoritativeAccounts } from '../../tools/ingest/c8b-public-full-run.mjs';
import { createServer as createWebsiteServer } from '../../server.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

function splitBytes(value, sizes) {
  const bytes = new TextEncoder().encode(value), parts = [];
  let offset = 0;
  for (const size of sizes) { parts.push(bytes.slice(offset, offset + size)); offset += size; }
  if (offset < bytes.length) parts.push(bytes.slice(offset));
  return parts;
}

test('real SSE viewer separates exact initial, update, heartbeat, and total body bytes across fragmented chunks', async t => {
  const initial = 'id: 7\ndata: {"room":{"revision":7}}\n\n';
  const heartbeat = ': keep-alive\n\n';
  const updateA = 'id: 8\ndata: {"room":{"revision":8}}\n\n';
  const updateB = 'id: 9\r\ndata: {"room":{"revision":9}}\r\n\r\n';
  const payload = initial + heartbeat + updateA + updateB;
  let connections = 0, closed = 0;
  const server = createServer((request, response) => {
    assert.match(request.url, /^\/api\/rooms\/room-1\/events\?viewer=/);
    assert.equal(request.headers.accept, 'text/event-stream');
    assert.equal(request.headers['accept-encoding'], 'identity');
    assert.equal(request.headers.cookie, 'zoo_account=account; zoo_room=value');
    connections++;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunks = splitBytes(payload, [1, 2, 5, 7, 3, 19, 1, 11, 4, 23]);
    let index = 0;
    const timer = setInterval(() => {
      if (index < chunks.length) response.write(chunks[index++]);
      else clearInterval(timer);
    }, 2);
    response.on('close', () => { clearInterval(timer); closed++; });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(done => server.close(done)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const viewers = await Promise.all(Array.from({ length: 5 }, () => openSseViewer({
    origin: base, roomId: 'room-1', viewerId: 'selector', cookie: 'zoo_account=account; zoo_room=value',
  })));
  await Promise.all(viewers.map(viewer => viewer.ready));
  while (viewers.some(viewer => viewer.metrics.eventCount < 3)) await new Promise(done => setTimeout(done, 5));
  viewers.forEach(viewer => viewer.close());
  await Promise.all(viewers.map(viewer => viewer.completion));
  while (closed < 5) await new Promise(done => setTimeout(done, 5));
  assert.equal(connections, 5); assert.equal(closed, 5);
  for (const viewer of viewers) {
    assert.equal(viewer.metrics.initialSnapshotBytes, Buffer.byteLength(initial));
    assert.equal(viewer.metrics.ongoingUpdateBytes, Buffer.byteLength(updateA + updateB));
    assert.equal(viewer.metrics.heartbeatBytes, Buffer.byteLength(heartbeat));
    assert.equal(viewer.metrics.totalBytes, Buffer.byteLength(payload));
    assert.deepEqual(viewer.metrics.revisionIds, ['7', '8', '9']);
    assert.equal(viewer.metrics.eventCount, 3); assert.equal(viewer.metrics.failures, 0);
    assert.equal(viewer.metrics.disconnected, true);
  }
});

test('SSE bootstrap uses a scoped cookie selector without leaking the room token', async t => {
  const secret = 'room-token-must-not-be-returned';
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    assert.equal(url.searchParams.get('token'), secret);
    assert.equal(request.headers.cookie, 'zoo_account=account');
    response.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'zoo_room_hash=opaque; Path=/api/rooms/room-1/events; HttpOnly; SameSite=Lax' });
    response.end(JSON.stringify({ room: { id: 'room-1' }, streamId: 'opaque-selector' }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(done => server.close(done)); });
  const result = await bootstrapSseViewer({ publicOrigin: `http://127.0.0.1:${server.address().port}`,
    roomId: 'room-1', token: secret, accountCookie: 'zoo_account=account' });
  assert.deepEqual(result, { viewerId: 'opaque-selector', cookie: 'zoo_account=account; zoo_room_hash=opaque' });
  assert.equal(JSON.stringify(result).includes(secret), false);
});

test('public C8b configuration requires env-only secrets and 80 unique simultaneous identities', () => {
  const identities = Array.from({ length: 80 }, (_, index) => ({ accountId: `account-${index}`,
    name: `Player${index}#${1000 + index}`, accountCookie: `zoo_account=session-${index}` }));
  const options = optionsFromEnvironment({ ZOO_C8B_INTERNAL_TOKEN: 'x'.repeat(24), ZOO_C8B_FIXTURE_MANIFEST: 'fixture.json',
    ZOO_C8B_PLAYER_IDENTITIES: JSON.stringify(identities), ZOO_C8B_ACCOUNT_COOKIE: 'zoo_account=judge', ZOO_C8B_OUTPUT: 'report.json' });
  assert.equal(options.rooms, 10); assert.equal(options.sourcesPerRoom, 8); assert.equal(options.viewersPerRoom, 5);
  assert.equal(options.identities.length, 80);
  assert.equal(Object.hasOwn(options, 'tokenFile'), false);
  assert.throws(() => optionsFromEnvironment({ ZOO_C8B_INTERNAL_TOKEN: 'short', ZOO_C8B_FIXTURE_MANIFEST: 'fixture.json',
    ZOO_C8B_PLAYER_IDENTITIES: JSON.stringify(identities), ZOO_C8B_ACCOUNT_COOKIE: 'zoo_account=judge' }), /at least 24/);
});

test('bandwidth projections scale measured full-game upload and SSE body bytes by room count', () => {
  assert.deepEqual(bandwidthProjections({ measuredRooms: 10, durationMs: 1000,
    upstreamBytes: 100, downstreamBytes: 500 }), [
    { roomCount: 10, upstreamBitsPerSecond: 800, downstreamBitsPerSecond: 4000 },
    { roomCount: 100, upstreamBitsPerSecond: 8000, downstreamBitsPerSecond: 40000 },
    { roomCount: 1000, upstreamBitsPerSecond: 80000, downstreamBitsPerSecond: 400000 },
  ]);
});

test('public harness advances a real eight-player website room to playing before ingest replay', async t => {
  const directory = await mkdtemp(join(workPath('tests'), 'c8b-playing-room-'));
  const website = await createWebsiteServer({ authEnabled: false, mengConfig: null,
    dataFile: join(directory, 'rooms.json') });
  website.listen(0, '127.0.0.1'); await once(website, 'listening');
  t.after(async () => { website.closeAllConnections(); await new Promise(done => website.close(done));
    await rm(directory, { recursive: true, force: true }); });
  const publicOrigin = `http://127.0.0.1:${website.address().port}`;
  const judge = website.tournamentEngine.createSession({ name: 'C8bJudge#2026', role: 'judge' });
  let room = website.tournamentEngine.createRoom(judge.token, { title: 'C8b playing gate' });
  const playerSessionsByName = new Map();
  for (let seat = 1; seat <= 8; seat++) {
    const player = website.tournamentEngine.createSession({ name: `C8bPlayer${seat}#2026`, role: 'player' });
    room = website.tournamentEngine.action(room.id, player.token, { type: 'join', seat, revision: room.revision });
    playerSessionsByName.set(player.name, { token: player.token });
  }
  room = await advanceRoomToPlaying({ publicOrigin, room, judgeToken: judge.token, playerSessionsByName });
  assert.equal(room.phase, 'playing');
  assert.equal(Object.keys(room.current.picks).length, 8);
  assert.equal(room.current.god.borrowedRoleId, 12);
});

test('authoritative account preflight validates real account ids before room mutation', async t => {
  const directory = await mkdtemp(join(workPath('tests'), 'c8b-account-preflight-'));
  const website = await createWebsiteServer({ mengConfig: null, dataFile: join(directory, 'rooms.json') });
  website.listen(0, '127.0.0.1'); await once(website, 'listening');
  t.after(async () => { website.closeAllConnections(); await new Promise(done => website.close(done));
    await rm(directory, { recursive: true, force: true }); });
  const invite = website.accounts.pendingBootstrapInvite();
  const judge = await website.accounts.register({ name: 'PreflightJudge#2026', password: 'C8b-Preflight!2026', inviteCode: invite.code });
  website.accounts.grantTutorialAchievement(judge.account.id, 'judge');
  const playerInvite = website.accounts.createInvite(judge.account.id, { tier: 'ordinary' });
  const player = await website.accounts.register({ name: 'PreflightPlayer#2026', password: 'C8b-Preflight!2026', inviteCode: playerInvite.code });
  const publicOrigin = `http://127.0.0.1:${website.address().port}`;
  const result = await preflightAuthoritativeAccounts({ publicOrigin,
    accountCookie: `zoo_account=${judge.token}`, identities: [{ accountId: player.account.id,
      name: player.account.name, accountCookie: `zoo_account=${player.token}` }] });
  assert.deepEqual(result, { judgeAccountId: judge.account.id, playerCount: 1 });
  assert.equal(Object.keys(website.tournamentEngine.rooms).length, 0);
  await assert.rejects(preflightAuthoritativeAccounts({ publicOrigin,
    accountCookie: `zoo_account=${judge.token}`, identities: [{ accountId: 'wrong',
      name: player.account.name, accountCookie: `zoo_account=${player.token}` }] }), /did not authenticate/);
  assert.equal(Object.keys(website.tournamentEngine.rooms).length, 0);
});
