import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer as createNetServer } from 'node:net';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { feederAccount, ownsIngestSeat, resolveIngestCapture } from '../../lib/ingest-authority.mjs';
import { formatClock, indexLog, renderLines } from '../../tools/log-feeder/log-source.mjs';
import { createServer } from '../../server.mjs';
import { startIngest } from '../../services/ingest/main.mjs';
import { loadIngestConfig } from '../../services/ingest/config.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';
import { startJudgeTestBots } from '../../lib/test-bot-room.mjs';

const testRoom = (id = 'room-1') => ({ id, phase: 'playing', roundNumber: 1, revision: 3,
  betaTest: { enabled: true, started: true, fullCompanionTest: true },
  players: [{ id: 'p1', seat: 1, name: 'Human#1001', accountId: 'account-1', membership: 'active' },
    { id: 'p2', seat: 2, name: 'Named#2002', testBot: true, membership: 'active' },
    { id: 'p3', seat: 3, name: '人机2', testBot: true, membership: 'active' }] });

test('log lines keep order and content while their clocks move to the write time', () => {
  const log = indexLog(Buffer.from('D 23:59:59.9000000 first\ncontinued without stamp\nI 00:00:00.5 second\r\nW 00:00:01.0000000 中文\n'));
  assert.deepEqual(log.times.map(time => Math.round(time)), [86_399_900, 86_399_900, 86_400_500, 86_401_000]);
  assert.deepEqual(log.stamps, [16, 0, 10, 16]);
  const at = new Date(2026, 9, 28, 7, 8, 9).getTime() + 12.5;
  assert.equal(formatClock(at), '07:08:09.0125000');
  const text = renderLines(log, 0, 4, time => at + (time - log.times[0])).toString('utf8');
  assert.equal(text, 'D 07:08:09.0125000 first\ncontinued without stamp\nI 07:08:09.6125000 second\r\nW 07:08:10.1125000 中文\n');
});

test('feeder accounts exist only for full companion test rooms and report the seat named by their log', () => {
  const room = testRoom(), other = { ...testRoom('room-2'), betaTest: { enabled: true, started: true } };
  const rooms = { [room.id]: room, [other.id]: other };
  assert.equal(feederAccount('feeder:room-2:Named#2002', rooms), null);
  assert.equal(feederAccount('feeder:room-1:no-tag', rooms), null);
  assert.equal(feederAccount('account-1', rooms), null);
  assert.equal(feederAccount('feeder:room-1:Human#1001', { 'room-1': { ...room, phase: 'finished' } }), null);
  const human = feederAccount('feeder:room-1:Human#1001', rooms), bot = feederAccount('feeder:room-1:Named#2002', rooms);
  assert.deepEqual(human.feeder, { roomId: 'room-1', battleTag: 'Human#1001' });
  // A seat's own account still owns it; the feeder replays it by name only.
  assert.equal(ownsIngestSeat(room.players[0], { id: 'account-1', name: 'Renamed#1' }), true);
  assert.equal(ownsIngestSeat(room.players[0], human), true);
  assert.equal(ownsIngestSeat(room.players[0], { id: 'feeder:room-1:Human#1001', name: 'Human#1001' }), false);
  assert.equal(resolveIngestCapture({ rooms, account: human }).webState.playerId, 'p1');
  assert.equal(resolveIngestCapture({ rooms, account: bot }).webState.playerId, 'p2');
  // The same BattleTag seated in another room is never reached by this feeder.
  other.players[1].name = 'Human#1001'; other.betaTest.fullCompanionTest = true;
  assert.equal(resolveIngestCapture({ rooms, account: human }).webState.roomId, 'room-1');
  const unnamed = feederAccount('feeder:room-1:Later#3003', rooms);
  assert.equal(resolveIngestCapture({ rooms, account: unnamed }).webState.state, 'paired_idle');
  room.players[2].name = 'Later#3003';
  assert.equal(resolveIngestCapture({ rooms, account: unnamed }).webState.playerId, 'p3');
});

async function freePort() {
  const probe = createNetServer().listen(0, '127.0.0.1'); await once(probe, 'listening');
  const { port } = probe.address(); probe.close(); await once(probe, 'close');
  return port;
}

async function stack(t, { feederToken = 'f'.repeat(48) } = {}) {
  const parent = workPath('tests'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'log-feeder-'));
  const token = 'isolated-log-feeder-internal-token', port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const ingest = await startIngest({ config: { ...loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: token,
    ZOO_INGEST_DATABASE: join(directory, 'ingest.sqlite'), ZOO_INGEST_WEBSITE_URL: origin }), host: '127.0.0.1', port: 0 } });
  const ingestOrigin = `http://127.0.0.1:${ingest.server.address().port}`;
  const site = await createServer({ authEnabled: false, mengConfig: null, betaTestRooms: true, feederToken,
    dataFile: join(directory, 'rooms.json'), sqliteFile: join(directory, 'website.sqlite'),
    ingestOrigin, platformInternalToken: token, ingestRoomEventPollMs: 0, ssePublishIntervalMs: 0, ingestCompanionPollMs: 0 });
  site.listen(port, '127.0.0.1'); await once(site, 'listening');
  t.after(async () => { site.closeAllConnections(); await new Promise(done => site.close(done)); await ingest.close();
    await rm(directory, { recursive: true, force: true }); });
  return { origin, ingestOrigin, feederToken, engine: site.tournamentEngine };
}

async function request(base, path, { method = 'POST', body, auth } = {}) {
  const response = await fetch(base + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}),
    ...(auth ? { authorization: `Bearer ${auth}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

test('without a feeder token the internal feeder routes and feeder accounts do not exist', async t => {
  const { origin } = await stack(t, { feederToken: null });
  assert.equal((await request(origin, '/internal/feeder/rooms', { method: 'GET', auth: 'f'.repeat(48) })).status, 404);
});

test('the feeder pairs replay devices into a test room seat and restarts the test game', async t => {
  const { origin, ingestOrigin, feederToken, engine } = await stack(t);
  const judge = engine.createSession({ name: 'FeederJudge#1000', role: 'judge' });
  const human = engine.createSession({ name: 'Human#1001', role: 'player' });
  const room = engine.createRoom(judge.token, { title: 'Feeder' });
  const plain = engine.createRoom(judge.token, { title: 'Ordinary' });
  engine.action(room.id, human.token, { type: 'join', seat: 1, revision: engine.getPrivateRoom(room.id).revision });
  engine.getPrivateRoom(room.id).betaTest = { enabled: true, started: true, fullCompanionTest: true, requiredCompanions: 8 };
  startJudgeTestBots(engine, room.id, judge);
  const live = engine.getPrivateRoom(room.id), ids = live.players.map(player => player.id);
  live.phase = 'playing';
  Object.assign(live.current, { picks: Object.fromEntries(ids.map((id, index) => [id, [27, 5, 11, 20, 21, 24, 26, 2][index]])),
    lockedPickIds: [...ids], pickReady: Object.fromEntries(ids.map(id => [id, true])) });
  const attempt = live.current.companionAttemptId;

  assert.equal((await request(origin, '/internal/feeder/rooms', { method: 'GET', auth: 'x'.repeat(48) })).status, 401);
  const listed = await request(origin, '/internal/feeder/rooms', { method: 'GET', auth: feederToken });
  assert.deepEqual(listed.body.rooms.map(item => item.id), [room.id]);
  assert.deepEqual(listed.body.rooms[0].players[0], { seat: 1, name: 'Human#1001', testBot: false });
  assert.equal(listed.body.rooms[0].players.filter(player => player.testBot).length, 7);

  const pair = (await request(ingestOrigin, '/ingest/v2/pairings', { body: {} })).body;
  assert.equal((await request(origin, '/internal/feeder/pairings', { auth: feederToken,
    body: { roomId: plain.id, battleTag: 'Human#1001', code: pair.code } })).status, 404);
  assert.equal((await request(origin, '/internal/feeder/pairings', { auth: feederToken,
    body: { roomId: room.id, battleTag: 'not a tag', code: pair.code } })).status, 422);
  assert.equal((await request(origin, '/internal/feeder/pairings', { auth: feederToken,
    body: { roomId: room.id, battleTag: 'Human#1001', code: pair.code } })).status, 200);
  const session = (await request(ingestOrigin, '/ingest/v2/sessions', { body: { deviceToken: pair.deviceToken } })).body;
  assert.equal(session.accountId, `feeder:${room.id}:Human#1001`);
  const status = (await request(ingestOrigin, '/ingest/v2/status', { body: {}, auth: session.sessionToken })).body;
  assert.equal(status.webState.state, 'in_room'); assert.equal(status.webState.roomId, room.id);

  // Use the actual gateway -> website resolver, rather than a mocked authority:
  // full late-game choice reports used to pass the gateway but hit its 128 KiB limit.
  const card = { cardId: 'BG_TEST_CARD', text: '说明'.repeat(400),
    tags: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`TAG_${i}`, String(i)])) };
  const selections = { schema: 1, revision: 'late-game-full-choices', events: Array.from({ length: 16 }, (_, i) => ({
    kind: 'selection_snapshot', eventId: `late-choice-${i}`, sequence: i + 1, sessionId: 'game-a',
    gameRound: 10, phase: 'recruit', observedAt: new Date().toISOString(),
    data: { category: 'discover', playerId: 1, candidates: [card, card, card], selected: [] },
  })) };
  assert.ok(Buffer.byteLength(JSON.stringify({ selections })) > 128 * 1024);
  assert.equal((await request(origin, '/internal/ingest/v2/resolve-capture', { body: { selections } })).status, 401);
  const captureId = 'late-game-capture';
  assert.equal((await request(ingestOrigin, '/ingest/v2/captures', { auth: session.sessionToken,
    body: { captureId, gameUuid: 'game-a', context: { gameType: 'friendly', localPlayerId: 1 } } })).status, 201);
  const lateStatus = await request(ingestOrigin, '/ingest/v2/status', { auth: session.sessionToken, body: { captureId, selections } });
  assert.equal(lateStatus.status, 200);
  assert.equal(lateStatus.body.selectionsRevision, selections.revision, 'website received and validated the full report');
  const uploaded = await request(ingestOrigin, `/ingest/v2/captures/${captureId}/frames`, { auth: session.sessionToken,
    body: { schema: 2, captureId, firstSeq: 1, lastSeq: 1, events: [{ seq: 1, kind: 'player_snapshot',
      gameRound: 10, phase: 'recruit', observedAt: new Date().toISOString(), visibility: 'public', subjectPlayerId: 1,
      payload: { playerId: 1 }, evidence: { eventId: `${captureId}:1`, source: 'test-anonymous', line: 1 } }] } });
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
  assert.equal(uploaded.body.ack, 1, 'uploads continue after the large status heartbeat');

  assert.equal((await request(origin, `/internal/feeder/rooms/${plain.id}/restart`, { auth: feederToken })).status, 404);
  const sessions = Object.keys(engine.sessions).length;
  const restart = await request(origin, `/internal/feeder/rooms/${room.id}/restart`, { auth: feederToken });
  assert.equal(restart.status, 200); assert.equal(restart.body.restarted, true);
  const after = engine.getPrivateRoom(room.id);
  assert.notEqual(after.current.companionAttemptId, attempt);
  // Re-entering the game needs the god's borrowed ability; the judge's step
  // stays theirs and the reason is returned to the feeder.
  assert.equal(after.phase, 'pregame'); assert.match(restart.body.blocked, /上帝/);
  assert.equal(Object.keys(engine.sessions).length, sessions);
});
