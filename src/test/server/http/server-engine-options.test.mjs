import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { once } from 'node:events';
import { createServer } from '#server/server.mjs';
import { temporaryRoot } from '#server/paths.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

const PASSWORD = 'Guard-Options-2026-Strong!';
const FEEDER_TOKEN = 'feeder-guard-token-0123456789abcdef0123';

/** A disposable server in its own temporary directory; every handle closes after the test. */
async function serverFixture(t, options) {
  const root = join(temporaryRoot, 'tmp', 'beta-guard-server-options');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null, presenceGraceMs: 0, ...options });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {
    server.closeEventStreams(); server.closeAllConnections(); await new Promise(done => server.close(done));
    if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(directory, { recursive: true, force: true });
  });
  return { server, directory, origin: `http://127.0.0.1:${server.address().port}` };
}

test('真实房间事件流：候场关页后重新入座，锁定后断线保留席位和选手身份', { timeout: 7000 }, async t => {
  const { origin } = await serverFixture(t, { authEnabled: false, testRooms: true, presenceGraceMs: 350 });
  async function request(path, { token, body, status = 200 } = {}) {
    const response = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: {
      ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }),
    }, body: body && JSON.stringify(body) });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  const { token: judge } = await request('/api/session', { body: { name: 'PresenceJudge#1', role: 'judge' }, status: 201 });
  const { token: player } = await request('/api/session', { body: { name: 'PresencePlayer#2', role: 'player' }, status: 201 });
  const { room } = await request('/api/rooms', { token: judge, body: { title: 'Presence', plannedRounds: 1 }, status: 201 });
  const path = `/api/rooms/${room.display.roomId}`;
  const act = async (token, type, payload = {}) => {
    const { room: current } = await request(path, { token });
    return (await request(`${path}/actions`, { token, body: { type, revision: current.display.revision, ...payload } })).room;
  };
  async function openStream(token) {
    const controller = new AbortController();
    const close = () => controller.abort();
    const response = await fetch(`${origin}${path}/events`, { headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]) });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/event-stream\b/);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    async function nextRoom() {
      for (;;) {
        const boundary = buffer.indexOf('\n\n');
        if (boundary >= 0) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const data = frame.split('\n').find(line => line.startsWith('data: '));
          if (data) return JSON.parse(data.slice(6)).room;
          continue;
        }
        const { value, done } = await reader.read();
        assert.equal(done, false, '事件流在收到房间快照前关闭');
        buffer += value;
      }
    }
    return { close, nextRoom };
  }

  const judgeStream = await openStream(judge);
  await judgeStream.nextRoom();
  const firstVisit = await openStream(player);
  assert.equal((await firstVisit.nextRoom()).display.viewingAs.role, 'observer');
  const personId = (await act(player, 'join', { seat: 3 })).display.viewingAs.playerId;
  assert.equal((await judgeStream.nextRoom()).display.lobby.seats[2].playerId, personId);
  firstVisit.close();
  assert.equal((await judgeStream.nextRoom()).display.lobby.seats[2].playerId, null);

  const secondVisit = await openStream(player);
  const unseated = await secondVisit.nextRoom();
  assert.equal(unseated.display.viewingAs.role, 'observer');
  assert.equal(unseated.registrations.some(row => row.command?.type === 'rejoin'), false);
  assert.ok(unseated.registrations.some(row => row.command?.type === 'join' && row.command.payload.seat === 3));
  assert.equal((await act(player, 'join', { seat: 3 })).display.viewingAs.playerId, personId);
  assert.equal((await judgeStream.nextRoom()).display.lobby.seats[2].playerId, personId);

  await act(judge, 'start_beta_test');
  await judgeStream.nextRoom();
  await act(judge, 'draw');
  assert.equal((await judgeStream.nextRoom()).display.stage, 'draw');
  secondVisit.close();
  const offline = (await judgeStream.nextRoom()).display.participants.find(person => person.id === personId);
  assert.equal(offline.connected, false);
  assert.equal(offline.seat, 3);
  const thirdVisit = await openStream(player);
  assert.equal((await thirdVisit.nextRoom()).display.viewingAs.playerId, personId);
  const online = (await judgeStream.nextRoom()).display.participants.find(person => person.id === personId);
  assert.equal(online.connected, true);
  assert.equal(online.seat, 3);
  thirdVisit.close();
  judgeStream.close();
});

test('刷新币开启时，余额为 0 的选手自动准备且不能取消准备，余额充足的选手照常确认和取消', async t => {
  let clock = Date.parse('2026-11-09T12:00:00.000Z');
  const { server, directory } = await serverFixture(t, { refreshCoinsEnabled: true,
    engineOptions: { randomInt: max => max - 1, now: () => new Date(clock).toISOString() } });
  const { accounts, refreshCoins, tournamentEngine: engine } = server;
  const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8')).code;
  const developer = await accounts.register({ name: 'CoinJudge#1001', password: PASSWORD, inviteCode: bootstrap });
  const register = async name => (await accounts.register({ name, password: PASSWORD,
    inviteCode: accounts.createInvite(developer.account.id).code })).account;
  const autoZero = await register('CoinAutoZero#1002'), manualZero = await register('CoinManualZero#1003');
  const rich = await register('CoinRich#1004');
  // Three registration coins plus today's bankruptcy coin leave a real zero balance.
  for (const account of [autoZero, manualZero]) {
    for (let index = 0; index < 4; index++) refreshCoins.consume(account.id, { idempotencyKey: `guard-${index}`, reason: 'guard spend' });
    assert.equal(refreshCoins.availableBalance(account.id), 0);
  }
  assert.equal(refreshCoins.availableBalance(rich.id), 3);

  const judge = engine.createSession({ name: developer.account.name, role: 'judge' });
  const id = engine.createRoom(judge.token, { title: 'refresh coin guard', plannedRounds: 1 }).id;
  const raw = () => stored(engine.getPrivateRoom(id));
  const act = (session, type, payload = {}) => engine.action(id, session.token, { type, revision: engine.roomRevision(id), ...payload });
  const names = [autoZero.name, manualZero.name, rich.name, ...Array.from({ length: 5 }, (_, index) => `CoinGuest${index}#200${index}`)];
  const sessions = names.map(name => engine.createSession({ name, role: 'player' }));
  sessions.forEach((session, index) => act(session, 'join', { seat: index + 1 }));
  act(judge, 'draw');
  clock += 10_000; // past the 7.2-second draw reveal
  const playerOf = session => raw().players.find(player => player.name === session.name);
  const confirm = (session, ready) => act(session, 'confirm_draw_animal', { expectedAnimalKey: raw().draft.picks[playerOf(session).id],
    ...(ready === false ? { ready: false } : {}) });

  confirm(sessions[1]);
  assert.throws(() => confirm(sessions[1], false), { message: '刷新币或刷新机会已用尽，不能取消准备就绪' });
  confirm(sessions[2]);
  confirm(sessions[2], false);
  assert.equal(raw().draft.drawConfirmations[playerOf(sessions[2]).id], undefined, 'a funded player may cancel readiness');

  assert.equal(engine.confirmUnavailableDrawAnimals({ id }), true);
  const confirmed = raw().draft.drawConfirmations;
  assert.deepEqual(confirmed[playerOf(sessions[0]).id], { confirmedAt: new Date(clock).toISOString(), confirmedBy: 'automatic', automaticReason: 'no_coins' });
  assert.equal(confirmed[playerOf(sessions[1]).id].confirmedBy, 'player');
  assert.equal(confirmed[playerOf(sessions[2]).id], undefined, 'a funded player is never auto-confirmed');
  assert.throws(() => confirm(sessions[0], false), { message: '本局已自动准备就绪，不能取消' });
  confirm(sessions[2]);
  assert.ok(raw().players.every(player => raw().draft.drawConfirmations[player.id]));
});

test('日志喂入接口：内测开启且令牌正确时可用，令牌错误 401，未开启内测 404', async t => {
  const enabled = await serverFixture(t, { authEnabled: false, testRooms: true, feederToken: FEEDER_TOKEN });
  const get = (origin, token) => fetch(`${origin}/internal/feeder/rooms`, { headers: { authorization: `Bearer ${token}` } });
  const ok = await get(enabled.origin, FEEDER_TOKEN);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { rooms: [] });
  const wrong = await get(enabled.origin, `${FEEDER_TOKEN}x`);
  assert.equal(wrong.status, 401);
  assert.deepEqual(await wrong.json(), { error: 'feeder_unauthorized' });
  const disabled = await serverFixture(t, { authEnabled: false, testRooms: false, feederToken: FEEDER_TOKEN });
  const closed = await get(disabled.origin, FEEDER_TOKEN);
  assert.equal(closed.status, 404);
  assert.deepEqual(await closed.json(), { error: 'not_found' });
});
