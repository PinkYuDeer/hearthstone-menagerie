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
  const enabled = await serverFixture(t, { authEnabled: false, betaTestRooms: true, feederToken: FEEDER_TOKEN });
  const get = (origin, token) => fetch(`${origin}/internal/feeder/rooms`, { headers: { authorization: `Bearer ${token}` } });
  const ok = await get(enabled.origin, FEEDER_TOKEN);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { rooms: [] });
  const wrong = await get(enabled.origin, `${FEEDER_TOKEN}x`);
  assert.equal(wrong.status, 401);
  assert.deepEqual(await wrong.json(), { error: 'feeder_unauthorized' });
  const disabled = await serverFixture(t, { authEnabled: false, betaTestRooms: false, feederToken: FEEDER_TOKEN });
  const closed = await get(disabled.origin, FEEDER_TOKEN);
  assert.equal(closed.status, 404);
  assert.deepEqual(await closed.json(), { error: 'not_found' });
});
