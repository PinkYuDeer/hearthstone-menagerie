import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { REFRESH_COIN_TOPIC } from '../../lib/migrations/refresh-coin-topic.mjs';
import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';
import { ANIMAL_REFRESH_REVEAL_MS } from '../../lib/tournament.mjs';

const PASSWORD = 'Refresh-Coins-Http!2026';
const WALLET = '/api/account/refresh-coins';

async function fixture(t, { enabled = true } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-refresh-coins-http-'));
  const dataFile = join(directory, 'rooms.json');
  let server, developer, time = Date.parse('2026-10-17T15:59:59.999Z'), randomCalls = 0;
  const start = async () => {
    server = await createServer({ dataFile, mengConfig: null,
      ...(enabled ? { refreshCoinsEnabled: true } : {}),
      refreshCoinOptions: { now: () => time },
      engineOptions: { randomInt: max => { randomCalls++; return max - 1; } },
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  };
  const stop = async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  };
  const request = async (path, { method = 'GET', account = developer, actor, body, headers = {} } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: {
        ...(account ? { Cookie: `zoo_account=${account.token}` } : {}),
        ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers,
      }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), redirect: 'manual',
    });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const register = async (name, inviteCode) => {
    const response = await request('/api/auth/register', { method: 'POST', account: null,
      body: { name, password: PASSWORD, inviteCode } });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const token = /^zoo_account=([^;]+)/.exec(response.headers.get('set-cookie'))?.[1];
    assert.ok(token, 'registration establishes the account cookie');
    return { account: response.body.account, token: decodeURIComponent(token) };
  };
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  developer = await register('刷新开发者#1000', invite.code);
  return {
    get server() { return server; }, get db() { return server.accounts.db; }, developer, request,
    get randomCalls() { return randomCalls; }, get time() { return time; }, setTime: value => { time = Date.parse(value); },
    restart: async (nextEnabled = enabled) => { await stop(); enabled = nextEnabled; await start(); },
    register: name => register(name, server.accounts.createInvite(developer.account.id, { tier: 'ordinary' }).code),
    wallet: async account => {
      const result = await request(WALLET, { account });
      assert.equal(result.status, 200, JSON.stringify(result.body));
      return result.body.wallet;
    },
  };
}

// Set up a committed first draw without waiting for eight browser clients.
// The action under test always goes through the actual HTTP transaction.
function drawnRoom(f, account = f.developer, { revealComplete = true } = {}) {
  const engine = f.server.tournamentEngine;
  f.server.accounts.grantTutorialAchievement(f.developer.account.id, 'judge');
  const judge = engine.createSession({ name: f.developer.account.name, role: 'judge' });
  const actor = engine.createSession({ name: account.account.name, role: 'player' });
  const actors = [actor, ...Array.from({ length: 7 }, (_, index) => engine.createSession({ name: `刷新陪练${index}#2000`, role: 'player' }))];
  const id = engine.createRoom(judge.token, { title: '刷新币事务测试', plannedRounds: 1 }).id;
  const room = () => f.server.tournamentEngine.getPrivateRoom(id);
  for (const [index, player] of actors.entries()) engine.action(id, player.token, { type: 'join', seat: index + 1, revision: room().revision });
  engine.action(id, judge.token, { type: 'draw', revision: room().revision });
  if (revealComplete) {
    room().current.drawStartedAt = '2026-01-01T00:00:00.000Z';
    room().current.animalRefreshOpensAt = '2026-01-01T00:00:07.200Z';
  }
  f.db.prepare('INSERT INTO rooms(id,state) VALUES(?,?)').run(id, JSON.stringify(room()));
  for (const session of Object.values(engine.sessions)) {
    f.db.prepare('INSERT INTO sessions(token,state) VALUES(?,?) ON CONFLICT(token) DO UPDATE SET state=excluded.state').run(session.token, JSON.stringify(session));
  }
  const playerId = room().players[0].id;
  return { id, actor, actors, judge, playerId, room,
    stored: () => JSON.parse(f.db.prepare('SELECT state FROM rooms WHERE id=?').get(id).state),
    refresh: (extra = {}, requestOptions = {}) => f.request(`/api/rooms/${id}/actions`, {
      method: 'POST', account, actor, body: { type: 'refresh_animal', operationId: 'http-refresh-operation-0001',
        expectedRoleId: room().current.picks[playerId], revision: room().revision, ...extra }, ...requestOptions,
    }),
  };
}

test('HTTP registration credits three once; check-in replays and resets at Shanghai midnight', async t => {
  const f = await fixture(t);
  const initial = await f.wallet(f.developer);
  assert.equal(initial.balance, 3);
  assert.deepEqual(initial.ledger.map(entry => [entry.kind, entry.amount]), [['registration', 3]]);
  assert.equal(f.developer.account.refreshCoinsEnabled, true);
  assert.equal(initial.daily.day, '2026-10-17');
  assert.equal(initial.daily.timeZone, 'Asia/Shanghai');
  assert.equal(initial.daily.nextResetAt, '2026-10-17T16:00:00.000Z');
  const first = await f.request(`${WALLET}/check-in`, { method: 'POST', body: {} });
  assert.equal(first.status, 200); assert.equal(first.body.replayed, false); assert.equal(first.body.wallet.balance, 4);
  const replay = await f.request(`${WALLET}/check-in`, { method: 'POST', body: {} });
  assert.equal(replay.status, 200); assert.equal(replay.body.replayed, true); assert.equal(replay.body.entryId, first.body.entryId);
  await f.restart();
  assert.equal((await f.request(`${WALLET}/check-in`, { method: 'POST', body: {} })).body.replayed, true);
  f.setTime('2026-10-17T16:00:00.000Z');
  const next = await f.request(`${WALLET}/check-in`, { method: 'POST', body: {} });
  assert.equal(next.status, 200); assert.equal(next.body.replayed, false); assert.equal(next.body.wallet.balance, 5);
  assert.equal(next.body.wallet.daily.day, '2026-10-18');
  assert.equal(next.body.wallet.daily.nextResetAt, '2026-10-18T16:00:00.000Z');
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM account_refresh_coin_ledger WHERE kind='registration'").get().n, 1);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM account_refresh_coin_ledger WHERE kind='check_in'").get().n, 2);
});

test('wallet and grant HTTP routes enforce authentication, current developer authority and mutation protections', async t => {
  const f = await fixture(t), player = await f.register('刷新普通账户#1001');
  assert.equal((await f.request(WALLET, { account: null })).status, 401);
  const read = await f.request(WALLET);
  assert.equal(read.status, 200); assert.equal(read.headers.get('cache-control'), 'private, no-store');
  assert.equal((await f.request(`${WALLET}/grants`, { account: player })).status, 403);
  const grant = { amount: 2, reason: 'HTTP 发放权限测试', idempotencyKey: 'http-authorization-grant' };
  assert.equal((await f.request(`${WALLET}/grants`, { method: 'POST', account: player, body: grant })).status, 403);
  const wrongMethod = await f.request(`${WALLET}/check-in`);
  assert.equal(wrongMethod.status, 405); assert.equal(wrongMethod.headers.get('allow'), 'POST');
  assert.equal((await f.request(`${WALLET}/check-in`, { method: 'POST', body: {}, headers: { Origin: 'https://other.example' } })).status, 403);
  assert.equal((await f.request(`${WALLET}/check-in`, { method: 'POST', body: {}, headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await f.request(`${WALLET}/grants`, { method: 'POST', body: grant, headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  const inviteId = f.db.prepare('SELECT redeemed_invite_id FROM accounts WHERE id=?').get(f.developer.account.id).redeemed_invite_id;
  f.db.prepare('UPDATE account_invites SET revoked_at=? WHERE id=?').run('2026-10-17T00:00:00Z', inviteId);
  assert.equal((await f.request(`${WALLET}/grants`, { method: 'POST', body: grant })).status, 403);
  assert.equal((await f.wallet(player)).balance, 3);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM account_refresh_coin_grants').get().n, 0);
});

test('ledger HTTP pagination filters the signed-in account across all pages and rejects invalid requests', async t => {
  const f = await fixture(t), player = await f.register('分页使用记录#1200');
  for (let index = 0; index < 24; index++) {
    f.server.refreshCoins.grantAll(f.developer.account, { amount: 1, reason: `分页收益 ${index}`, idempotencyKey: `http-ledger-grant-${index}` });
    f.server.refreshCoins.consume(player.account.id, { reason: `本人刷新 ${index}`, idempotencyKey: `http-ledger-consume-${index}` });
  }
  assert.equal((await f.request(`${WALLET}/ledger`, { account: null })).status, 401);
  const wrongMethod = await f.request(`${WALLET}/ledger`, { method: 'POST', account: player, body: {} });
  assert.equal(wrongMethod.status, 405); assert.equal(wrongMethod.headers.get('allow'), 'GET');
  for (const query of ['page=0', 'page=1.5', 'page=01', 'page=9007199254740992', 'filter=consume', 'filter=']) {
    assert.equal((await f.request(`${WALLET}/ledger?${query}`, { account: player })).status, 400, query);
  }
  const rows = [];
  for (let page = 1; page <= 3; page++) {
    const result = await f.request(`${WALLET}/ledger?page=${page}&filter=all`, { account: player });
    assert.equal(result.status, 200); assert.equal(result.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual([result.body.total, result.body.pageCount, result.body.pageSize, result.body.page], [49, 3, 20, page]);
    rows.push(...result.body.ledger);
  }
  const expected = f.db.prepare('SELECT id FROM account_refresh_coin_ledger WHERE account_id=? ORDER BY created_at DESC,rowid DESC').all(player.account.id).map(row => row.id);
  assert.deepEqual(rows.map(row => row.id), expected);
  assert.equal(new Set(rows.map(row => row.id)).size, 49);
  for (const [filter, total, sign] of [['income', 25, 1], ['expense', 24, -1]]) {
    const pages = await Promise.all([1, 2].map(page => f.request(`${WALLET}/ledger?page=${page}&filter=${filter}`, { account: player })));
    assert.equal(pages[0].body.total, total);
    assert.equal(pages[1].body.pageCount, 2);
    const entries = pages.flatMap(page => page.body.ledger);
    assert.equal(entries.length, total); assert.ok(entries.every(entry => Math.sign(entry.amount) === sign));
  }
  const isolated = await f.request(`${WALLET}/ledger?filter=expense&accountId=${player.account.id}`);
  assert.equal(isolated.body.total, 0); assert.deepEqual(isolated.body.ledger, [], 'an account query cannot access another player’s expenses');
  assert.equal((await f.request(`${WALLET}/ledger?filter=income&page=999`, { account: player })).body.page, 2);
  assert.equal((await f.wallet(player)).ledger.length, 20);
  await f.restart();
  assert.equal((await f.request(`${WALLET}/ledger?filter=expense&page=2`, { account: player })).body.ledger.length, 4);
});

test('developer grant credits registered accounts only and replays its original recipient snapshot', async t => {
  const f = await fixture(t), player = await f.register('刷新接收者#1002');
  const unregistered = await f.server.accounts.bindLegacy('未注册赛事名字#1003', ['legacy-refresh-session']);
  const payload = { amount: 5, reason: '新版本补给\r\n感谢参与', idempotencyKey: 'http-festival-grant' };
  const first = await f.request(`${WALLET}/grants`, { method: 'POST', body: payload });
  assert.equal(first.status, 201); assert.equal(first.body.grant.recipientCount, 2);
  assert.equal((await f.wallet(f.developer)).balance, 8); assert.equal((await f.wallet(player)).balance, 8);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM account_refresh_coin_wallets WHERE account_id=?').get(unregistered.id).n, 0);
  assert.equal((await f.wallet(player)).ledger[0].reason, '新版本补给\n感谢参与');
  const notices = await f.request('/api/account/notifications', { account: player });
  assert.equal(notices.status, 200);
  const notice = notices.body.items.find(item => item.kind === 'refresh_coin_grant');
  assert.ok(notice);
  assert.equal(notice.title, '刷新币到账 · +5');
  assert.equal(notice.body, '已收到 5 枚刷新币。\n发放理由：新版本补给\n感谢参与');
  assert.equal(notice.url, '/refresh-coins#coin-ledger-panel');
  const late = await f.register('刷新稍后注册#1004');
  await f.restart();
  const replay = await f.request(`${WALLET}/grants`, { method: 'POST', body: { ...payload, reason: '新版本补给\n感谢参与' } });
  assert.equal(replay.status, 200); assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.grant.id, first.body.grant.id); assert.equal(replay.body.grant.recipientCount, 2);
  assert.equal((await f.wallet(player)).balance, 8); assert.equal((await f.wallet(late)).balance, 3);
  const conflict = await f.request(`${WALLET}/grants`, { method: 'POST', body: { ...payload, amount: 6 } });
  assert.equal(conflict.status, 409);
  const list = await f.request(`${WALLET}/grants`);
  assert.equal(list.status, 200); assert.equal(list.body.grants.length, 1); assert.equal(list.body.eligibleAccountCount, 3);
  const persisted = await f.request('/api/account/notifications', { account: player });
  assert.deepEqual(persisted.body.items.filter(item => item.kind === 'refresh_coin_grant'), [notice]);
  for (const account of [f.developer, late]) {
    const result = await f.request('/api/account/notifications', { account });
    assert.equal(result.body.items.filter(item => item.kind === 'refresh_coin_grant').length, account === late ? 0 : 1);
  }
  assert.equal(f.server.notificationStore.list(unregistered.id).items.length, 0);
});

test('coin code HTTP routes enforce authentication, current developer authority and mutation protections', async t => {
  const f = await fixture(t), player = await f.register('兑换权限账户#1101');
  const payload = { amount: 5, reason: '兑换权限测试', expiresAt: '2026-10-18T16:00:00.000Z', idempotencyKey: 'http-code-authorization' };
  for (const path of [`${WALLET}/codes`, `${WALLET}/redeem`]) {
    assert.equal((await f.request(path, { account: null })).status, 401);
    assert.equal((await f.request(path, { method: 'POST', account: null, body: payload })).status, 401);
    assert.equal((await f.request(path, { method: 'POST', body: payload, headers: { Origin: 'https://other.example' } })).status, 403);
    assert.equal((await f.request(path, { method: 'POST', body: payload, headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await f.request(path, { method: 'POST', body: payload, headers: { 'Content-Type': 'text/plain' } })).status, 415);
  }
  assert.equal((await f.request(`${WALLET}/codes`, { account: player })).status, 403);
  assert.equal((await f.request(`${WALLET}/codes`, { method: 'POST', account: player, body: payload })).status, 403);
  const wrongCodeMethod = await f.request(`${WALLET}/codes`, { method: 'PUT', body: payload });
  assert.equal(wrongCodeMethod.status, 405); assert.equal(wrongCodeMethod.headers.get('allow'), 'GET, POST');
  const wrongRedeemMethod = await f.request(`${WALLET}/redeem`, { account: player });
  assert.equal(wrongRedeemMethod.status, 405); assert.equal(wrongRedeemMethod.headers.get('allow'), 'POST');
  const inviteId = f.db.prepare('SELECT redeemed_invite_id FROM accounts WHERE id=?').get(f.developer.account.id).redeemed_invite_id;
  f.db.prepare('UPDATE account_invites SET revoked_at=? WHERE id=?').run('2026-10-17T00:00:00Z', inviteId);
  assert.equal((await f.request(`${WALLET}/codes`)).status, 403);
  assert.equal((await f.request(`${WALLET}/codes`, { method: 'POST', body: payload })).status, 403);
  assert.equal((await f.wallet(player)).balance, 3);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM account_refresh_coin_codes').get().n, 0);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM account_refresh_coin_redemptions').get().n, 0);
});

test('developer creates and lists a reusable code; creation retries persist and conflicting payloads return 409', async t => {
  const f = await fixture(t), player = await f.register('兑换创建账户#1102');
  const payload = { amount: 5, reason: '节日兑换\r\n感谢参与', expiresAt: '2026-10-19T00:00:00+08:00', idempotencyKey: 'http-reusable-code' };
  const first = await f.request(`${WALLET}/codes`, { method: 'POST', body: payload });
  assert.equal(first.status, 201, JSON.stringify(first.body)); assert.equal(first.body.replayed, false);
  const code = first.body.code;
  assert.ok(code.id); assert.ok(code.code); assert.equal(code.amount, 5);
  assert.equal(code.reason, '节日兑换\n感谢参与'); assert.equal(code.expiresAt, '2026-10-18T16:00:00.000Z');
  assert.equal(code.redemptionCount, 0);
  assert.equal((await f.wallet(f.developer)).balance, 3); assert.equal((await f.wallet(player)).balance, 3);
  await f.restart();
  const replay = await f.request(`${WALLET}/codes`, { method: 'POST', body: { ...payload, reason: code.reason, expiresAt: code.expiresAt } });
  assert.equal(replay.status, 200, JSON.stringify(replay.body)); assert.equal(replay.body.replayed, true);
  assert.deepEqual(replay.body.code, code);
  for (const changed of [{ amount: 6 }, { reason: '另一项活动' }, { expiresAt: '2026-10-19T16:00:00.000Z' }]) {
    const conflict = await f.request(`${WALLET}/codes`, { method: 'POST', body: { ...payload, ...changed } });
    assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
  }
  const list = await f.request(`${WALLET}/codes`);
  assert.equal(list.status, 200); assert.equal(list.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(list.body.codes, [code]);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM account_refresh_coin_ledger WHERE kind='code_redemption'").get().n, 0);
});

test('code creation validates amount, reason, request key and a strictly future ISO expiry without creating a code', async t => {
  const f = await fixture(t);
  const payload = { amount: 5, reason: '有效兑换原因', expiresAt: '2026-10-18T16:00:00.000Z', idempotencyKey: 'http-invalid-code' };
  for (const changed of [
    { amount: 0 }, { amount: 1.5 }, { amount: '5' }, { reason: '' }, { idempotencyKey: '' },
    { expiresAt: '明天' }, { expiresAt: '2026-02-30T16:00:00.000Z' },
    { expiresAt: new Date(f.time).toISOString() }, { expiresAt: '2026-10-16T16:00:00.000Z' },
  ]) {
    const response = await f.request(`${WALLET}/codes`, { method: 'POST', body: { ...payload, ...changed } });
    assert.equal(response.status, 400, JSON.stringify({ changed, response: response.body }));
  }
  assert.deepEqual((await f.request(`${WALLET}/codes`)).body.codes, []);
  assert.equal((await f.wallet(f.developer)).balance, 3);
});

test('one code credits each registered recipient once, including simultaneous retries and accounts registered later', async t => {
  const f = await fixture(t), firstPlayer = await f.register('兑换接收账户#1103'), secondPlayer = await f.register('兑换另一账户#1104');
  const created = await f.request(`${WALLET}/codes`, { method: 'POST', body: {
    amount: 5, reason: '多人共享活动兑换', expiresAt: '2026-10-18T16:00:00.000Z', idempotencyKey: 'http-multiple-recipient-code',
  } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const code = created.body.code.code;
  const attempts = await Promise.all(Array.from({ length: 2 }, () => f.request(`${WALLET}/redeem`, {
    method: 'POST', account: firstPlayer, body: { code },
  })));
  assert.deepEqual(attempts.map(result => result.status), [200, 200]);
  assert.deepEqual(attempts.map(result => result.body.replayed).sort(), [false, true]);
  assert.equal(attempts[0].body.entryId, attempts[1].body.entryId);
  for (const result of attempts) {
    assert.equal(result.body.amount, 5); assert.equal(result.body.balanceBefore, 3); assert.equal(result.body.balance, 8);
    assert.equal(result.body.wallet.balance, 8);
  }
  const second = await f.request(`${WALLET}/redeem`, { method: 'POST', account: secondPlayer, body: { code } });
  assert.equal(second.status, 200); assert.equal(second.body.replayed, false); assert.equal(second.body.balance, 8);
  assert.notEqual(second.body.entryId, attempts[0].body.entryId);
  const late = await f.register('兑换稍后注册#1105');
  const lateClaim = await f.request(`${WALLET}/redeem`, { method: 'POST', account: late, body: { code } });
  assert.equal(lateClaim.status, 200); assert.equal(lateClaim.body.balance, 8);
  assert.equal((await f.wallet(f.developer)).balance, 3);
  for (const account of [firstPlayer, secondPlayer, late]) {
    const wallet = await f.wallet(account);
    assert.equal(wallet.balance, 8);
    assert.deepEqual(wallet.ledger.filter(entry => entry.kind === 'code_redemption').map(entry => [entry.amount, entry.reason]), [[5, '多人共享活动兑换']]);
  }
  assert.equal((await f.request(`${WALLET}/codes`)).body.codes[0].redemptionCount, 3);
  await f.restart();
  const replay = await f.request(`${WALLET}/redeem`, { method: 'POST', account: firstPlayer, body: { code } });
  assert.equal(replay.status, 200); assert.equal(replay.body.replayed, true); assert.equal(replay.body.wallet.balance, 8);
  assert.equal(replay.body.entryId, attempts[0].body.entryId);
  assert.equal((await f.request(`${WALLET}/codes`)).body.codes[0].redemptionCount, 3);
});

test('a stale profile cannot redeem using a different account cookie', async t => {
  const f = await fixture(t), other = await f.register('兑换切换账户#1987');
  const created = await f.request(`${WALLET}/codes`, { method: 'POST', body: {
    amount: 7, reason: '账户一致性', expiresAt: '2026-11-01T00:00:00Z', idempotencyKey: 'account-bound-code',
  } });
  const code = created.body.code.code;
  const stale = await f.request(`${WALLET}/redeem`, { method: 'POST', account: other,
    body: { code, expectedAccountId: f.developer.account.id } });
  assert.equal(stale.status, 409);
  assert.equal((await f.wallet(other)).balance, 3);
  assert.equal((await f.request(`${WALLET}/codes`)).body.codes[0].redemptionCount, 0);
  const fresh = await f.request(`${WALLET}/redeem`, { method: 'POST', account: other,
    body: { code, expectedAccountId: other.account.id } });
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.balance, 10);
});

test('code expires at its exact deadline while successful redemption retries remain safe after expiry and restart', async t => {
  const f = await fixture(t), claimant = await f.register('兑换截止前领取#1106'), unclaimed = await f.register('兑换截止后领取#1107');
  const expiresAt = '2026-10-17T16:00:00.000Z';
  const created = await f.request(`${WALLET}/codes`, { method: 'POST', body: {
    amount: 2, reason: '限时活动兑换', expiresAt, idempotencyKey: 'http-expiring-code',
  } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const code = created.body.code.code;
  const first = await f.request(`${WALLET}/redeem`, { method: 'POST', account: claimant, body: { code } });
  assert.equal(first.status, 200); assert.equal(first.body.replayed, false); assert.equal(first.body.balance, 5);
  f.setTime(expiresAt);
  const expired = await f.request(`${WALLET}/redeem`, { method: 'POST', account: unclaimed, body: { code } });
  assert.equal(expired.status, 410); assert.match(expired.body.error, /过期/);
  const unknown = await f.request(`${WALLET}/redeem`, { method: 'POST', account: unclaimed, body: { code: 'ZRC-000000000000000000000000' } });
  assert.equal(unknown.status, 404); assert.match(unknown.body.error, /不存在/);
  await f.restart();
  const replay = await f.request(`${WALLET}/redeem`, { method: 'POST', account: claimant, body: { code } });
  assert.equal(replay.status, 200, JSON.stringify(replay.body)); assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.entryId, first.body.entryId); assert.equal(replay.body.balanceBefore, 3);
  assert.equal(replay.body.wallet.balance, 5); assert.equal((await f.wallet(unclaimed)).balance, 3);
  assert.equal((await f.request(`${WALLET}/redeem`, { method: 'POST', account: unclaimed, body: { code } })).status, 410);
  const createReplay = await f.request(`${WALLET}/codes`, { method: 'POST', body: {
    amount: 2, reason: '限时活动兑换', expiresAt, idempotencyKey: 'http-expiring-code',
  } });
  assert.equal(createReplay.status, 200); assert.equal(createReplay.body.replayed, true);
  assert.equal(createReplay.body.code.redemptionCount, 1);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM account_refresh_coin_ledger WHERE kind='code_redemption'").get().n, 1);
});

test('disabled coin code routes remain unavailable and create no wallet schema', async t => {
  const f = await fixture(t, { enabled: false });
  assert.equal((await f.request(`${WALLET}/ledger?page=1&filter=all`)).status, 404);
  assert.equal((await f.request(`${WALLET}/codes`)).status, 404);
  assert.equal((await f.request(`${WALLET}/codes`, { method: 'POST', body: {
    amount: 2, reason: '未开放时不能创建', expiresAt: '2026-10-18T16:00:00.000Z', idempotencyKey: 'http-disabled-code',
  } })).status, 404);
  assert.equal((await f.request(`${WALLET}/redeem`, { method: 'POST', body: { code: 'ZRC-000000000000000000000000' } })).status, 404);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'account_refresh_coin_%'").get().n, 0);
});

test('default-disabled startup leaves accepted proposal and historical balances untouched; explicit preview applies once', async t => {
  const f = await fixture(t, { enabled: false });
  assert.equal(f.server.refreshCoins, null);
  assert.equal(f.developer.account.refreshCoinsEnabled, false);
  assert.equal((await f.request(WALLET)).status, 404);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'account_refresh_coin_%'").get().n, 0);
  const stamp = '2026-10-12T00:00:00Z';
  f.db.prepare(`INSERT INTO discussion_topics(id,kind,request_type,title,animal_name,body,status,author_token,author_name,author_role,created_at,updated_at)
    VALUES(?,'website','new','刷新币','刷新币','保留原始提案','accepted','private-author',?,'player',?,?)`).run(REFRESH_COIN_TOPIC, f.developer.account.name, stamp, stamp);
  const topic = () => f.db.prepare('SELECT status,revision,body,author_token,applied_at FROM discussion_topics WHERE id=?').get(REFRESH_COIN_TOPIC);
  const before = topic();
  await f.restart();
  assert.deepEqual(topic(), before);
  assert.equal(f.server.refreshCoins, null);
  await f.restart(true);
  assert.equal((await f.wallet(f.developer)).balance, 0, 'enabling later does not backfill registration credits');
  assert.deepEqual((await f.wallet(f.developer)).ledger, []);
  const applied = topic();
  assert.equal(applied.status, 'applied'); assert.equal(applied.revision, before.revision + 1);
  assert.equal(applied.body, before.body); assert.equal(applied.author_token, before.author_token); assert.ok(applied.applied_at);
  assert.equal((await f.wallet(await f.register('预览中新注册#1005'))).balance, 3);
  await f.restart();
  assert.deepEqual(topic(), applied);
});

test('HTTP manual readiness can be canceled repeatedly, persists through restart and permits a fresh paid refresh', async t => {
  const f = await fixture(t), g = drawnRoom(f);
  const confirm = (extra = {}, options = {}) => f.request(`/api/rooms/${g.id}/actions`, {
    method: 'POST', actor: g.actor, body: { type: 'confirm_draw_animal',
      expectedRoleId: g.room().current.picks[g.playerId], revision: g.room().revision, ...extra }, ...options,
  });
  const picks = structuredClone(g.room().current.picks), calls = f.randomCalls;
  for (let index = 0; index < 2; index++) {
    const ready = await confirm();assert.equal(ready.status, 200, JSON.stringify(ready.body));
    assert.equal(ready.body.room.animalRefresh.confirmed, true);
    const canceled = await confirm({ ready: false });assert.equal(canceled.status, 200, JSON.stringify(canceled.body));
    assert.equal(canceled.body.room.animalRefresh.confirmed, false);assert.equal(canceled.body.room.animalRefresh.available, true);
    assert.equal(g.stored().current.animalDrawConfirmed[g.playerId], undefined);
    assert.deepEqual(g.stored(), g.room());
  }
  assert.deepEqual(g.room().current.picks, picks);assert.equal(f.randomCalls, calls);
  assert.equal((await f.wallet(f.developer)).balance, 3);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM account_refresh_coin_ledger WHERE kind='consume'").get().n, 0);
  const canceled = structuredClone(g.room());await f.restart();
  assert.deepEqual(g.room(), canceled);assert.deepEqual(g.stored(), canceled);
  const read = await f.request(`/api/rooms/${g.id}`, { actor: g.actor });
  assert.equal(read.body.room.animalRefresh.confirmed, false);assert.equal(read.body.room.animalRefresh.available, true);
  const advance = () => f.request(`/api/rooms/${g.id}/actions`, { method: 'POST', actor: g.judge,
    body: { type: 'advance', revision: g.room().revision } });
  const blocked = await advance();assert.equal(blocked.status, 409);assert.match(blocked.body.error, /准备就绪/);
  const refreshed = await g.refresh();assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body));
  assert.equal(refreshed.body.refreshCoinWallet.balance, 2);assert.equal(refreshed.body.room.animalRefresh.remaining, 4);
  t.mock.method(Date, 'now', () => Date.parse(g.room().current.animalRefreshes[0].createdAt) + ANIMAL_REFRESH_REVEAL_MS);
  assert.equal((await confirm()).status, 200);
  assert.equal((await advance()).body.room.phase, 'pregame');
  const before = structuredClone(g.room()), late = await confirm({ ready: false });
  assert.equal(late.status, 409);assert.deepEqual(g.room(), before);assert.deepEqual(g.stored(), before);
  assert.equal((await f.wallet(f.developer)).balance, 2);
});

test('HTTP cancel readiness rejects stale animals, stale revisions, other players and another account without mutation', async t => {
  const f = await fixture(t), g = drawnRoom(f), outsider = await f.register('取消准备旁观账户#1099');
  const confirm = (extra = {}, options = {}) => f.request(`/api/rooms/${g.id}/actions`, {
    method: 'POST', actor: g.actor, body: { type: 'confirm_draw_animal',
      expectedRoleId: g.room().current.picks[g.playerId], revision: g.room().revision, ...extra }, ...options,
  });
  assert.equal((await confirm()).status, 200);
  const before = structuredClone(g.room()), stored = g.stored();
  for (const [extra, options, status] of [
    [{ ready: false, expectedRoleId: 999 }, {}, 409],
    [{ ready: false, revision: before.revision - 1 }, {}, 409],
    [{ ready: false, playerId: before.players[1].id }, {}, 403],
    [{ ready: false }, { actor: g.judge }, 403],
    [{ ready: false }, { account: outsider }, 403],
  ]) {
    const rejected = await confirm(extra, options);assert.equal(rejected.status, status, JSON.stringify(rejected.body));
    assert.deepEqual(g.room(), before);assert.deepEqual(g.stored(), stored);
  }
  assert.equal((await f.wallet(f.developer)).balance, 3);
});

test('HTTP refresh persists one new animal and one debit, retries after restart, and enforces own seat, stale role and five-refresh limit', async t => {
  const f = await fixture(t);
  const grant = await f.request(`${WALLET}/grants`, { method: 'POST', body: {
    amount: 3, reason: '验证五次刷新上限', idempotencyKey: 'five-refresh-limit-funding',
  } });
  assert.equal(grant.status, 201, JSON.stringify(grant.body));
  const g = drawnRoom(f);
  const originalRole = g.room().current.picks[g.playerId], originalRevision = g.room().revision;
  const rejectWithoutMutation = async (extra, options, status) => {
    const room = structuredClone(g.room()), stored = g.stored(), balance = (await f.wallet(f.developer)).balance;
    const response = await g.refresh(extra, options);
    assert.equal(response.status, status, JSON.stringify(response.body));
    assert.deepEqual(g.room(), room); assert.deepEqual(g.stored(), stored);
    assert.equal((await f.wallet(f.developer)).balance, balance);
  };
  await rejectWithoutMutation({ playerId: g.room().players[1].id }, {}, 403);
  await rejectWithoutMutation({}, { actor: g.judge }, 403);
  await rejectWithoutMutation({}, { actor: g.actors[1] }, 403);
  const unrelated = f.server.tournamentEngine.createSession({ name: f.developer.account.name, role: 'player' });
  await rejectWithoutMutation({}, { actor: unrelated }, 403);
  await rejectWithoutMutation({ expectedRoleId: 999 }, {}, 409);
  const calls = f.randomCalls;
  const first = await g.refresh();
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.refreshCoinWallet.balance, 5);
  assert.notEqual(g.room().current.picks[g.playerId], originalRole);
  assert.equal(g.room().phase, 'draw'); assert.equal(g.room().current.animalRefreshes.length, 1);
  assert.equal(f.randomCalls, calls + 1); assert.deepEqual(g.stored(), g.room());
  assert.equal(first.body.room.animalRefresh.remaining, 4);
  assert.equal(new Set(Object.values(g.room().current.picks)).size, 8);
  const committed = structuredClone(g.room());
  await f.restart();
  const replay = await g.refresh({ expectedRoleId: originalRole, revision: originalRevision });
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.refreshCoinWallet.balance, 5); assert.equal(f.randomCalls, calls + 1);
  assert.deepEqual(g.room(), committed); assert.deepEqual(g.stored(), committed);
  f.setTime(new Date(Date.parse(committed.current.animalRefreshes[0].createdAt) + ANIMAL_REFRESH_REVEAL_MS).toISOString());
  t.mock.method(Date, 'now', () => f.time);
  await rejectWithoutMutation({ expectedRoleId: originalRole, operationId: 'http-refresh-stale-role-0002' }, {}, 409);
  const second = await g.refresh({ operationId: 'http-refresh-operation-0002' });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.refreshCoinWallet.balance, 4); assert.equal(second.body.room.animalRefresh.remaining, 3);
  assert.equal(second.body.room.animalRefresh.confirmed, false);
  for (let used = 3; used <= 5; used++) {
    f.setTime(new Date(Date.parse(g.room().current.animalRefreshes.at(-1).createdAt) + ANIMAL_REFRESH_REVEAL_MS).toISOString());
    const response = await g.refresh({ operationId: `http-refresh-operation-000${used}` });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.refreshCoinWallet.balance, 6 - used);
    assert.equal(response.body.room.animalRefresh.remaining, 5 - used);
    assert.equal(response.body.room.animalRefresh.confirmed, used === 5);
    assert.deepEqual(g.stored(), g.room());
  }
  assert.equal(g.stored().current.animalDrawConfirmed[g.playerId].automaticReason, 'refresh_limit');
  assert.equal(g.room().current.animalRefreshes.length, 5);
  await rejectWithoutMutation({ operationId: 'http-refresh-operation-0006' }, {}, 409);
  f.setTime(new Date(Date.parse(g.room().current.animalRefreshes.at(-1).createdAt) + ANIMAL_REFRESH_REVEAL_MS).toISOString());
  const exhausted = structuredClone(g.room());
  const cancelExhausted = await f.request(`/api/rooms/${g.id}/actions`, { method: 'POST', actor: g.actor,
    body: { type: 'confirm_draw_animal', ready: false, expectedRoleId: g.room().current.picks[g.playerId], revision: g.room().revision } });
  assert.equal(cancelExhausted.status, 409);assert.match(cancelExhausted.body.error, /自动准备就绪/);
  assert.deepEqual(g.room(), exhausted);assert.deepEqual(g.stored(), exhausted);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM account_refresh_coin_ledger WHERE kind='consume'").get().n, 5);
});

test('historical accounts with no wallet are ready in every room view and cannot skip the initial reveal', async t => {
  const f = await fixture(t, { enabled: false });
  await f.restart(true);
  const g = drawnRoom(f, f.developer, { revealComplete: false });
  assert.equal((await f.wallet(f.developer)).balance, 0);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM account_refresh_coin_wallets').get().n, 0, 'readiness does not create wallets');
  assert.equal(Object.keys(g.stored().current.animalDrawConfirmed).length, 8);
  const before = structuredClone(g.room()), stored = g.stored();
  for (const actor of [g.actor, g.judge]) {
    const read = await f.request(`/api/rooms/${g.id}`, { actor });
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.deepEqual(read.body.room.current.animalDrawConfirmed, before.current.animalDrawConfirmed);
  }
  assert.deepEqual(g.room(), before);assert.deepEqual(g.stored(), stored);
  const advance = () => f.request(`/api/rooms/${g.id}/actions`, { method: 'POST', actor: g.judge,
    body: { type: 'advance', revision: g.room().revision } });
  const tooEarly = await advance();
  assert.equal(tooEarly.status, 409);assert.match(tooEarly.body.error, /动画/);
  assert.deepEqual(g.room(), before);assert.deepEqual(g.stored(), stored);
  t.mock.method(Date, 'now', () => Date.parse(g.room().current.animalRefreshOpensAt));
  const started = await advance();
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.room.phase, 'pregame');
  assert.deepEqual(g.stored(), g.room());
});

test('the last coin atomically saves automatic readiness with its debit and later credit leaves it final', async t => {
  const f = await fixture(t);
  f.server.refreshCoins.consume(f.developer.account.id, { amount: 3, idempotencyKey: 'trigger-daily-protection', reason: '测试领取今日保护，仅剩一枚' });
  const g = drawnRoom(f);
  assert.equal(g.room().current.animalDrawConfirmed[g.playerId], undefined);
  const refreshed = await g.refresh();
  assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body));
  assert.equal(refreshed.body.refreshCoinWallet.balance, 0);
  assert.equal(refreshed.body.room.animalRefresh.remaining, 4);
  assert.equal(refreshed.body.room.animalRefresh.confirmed, true);
  assert.equal(g.stored().current.animalDrawConfirmed[g.playerId].automaticReason, 'no_coins');
  const saved = structuredClone(g.room()), receipt = saved.current.animalRefreshes[0];
  const advance = () => f.request(`/api/rooms/${g.id}/actions`, { method: 'POST', actor: g.judge,
    body: { type: 'advance', revision: g.room().revision } });
  const tooEarly = await advance();
  assert.equal(tooEarly.status, 409);assert.match(tooEarly.body.error, /动画/);
  assert.deepEqual(g.stored(), saved);assert.deepEqual(g.room(), saved);
  const credit = await f.request(`${WALLET}/grants`, { method: 'POST', body: {
    amount: 2, reason: '测试就绪后补给', idempotencyKey: 'credit-after-final-readiness',
  } });
  assert.equal(credit.status, 201, JSON.stringify(credit.body));
  await f.restart();
  assert.deepEqual(g.room(), saved);assert.deepEqual(g.stored(), saved);
  t.mock.method(Date, 'now', () => Date.parse(receipt.createdAt) + ANIMAL_REFRESH_REVEAL_MS);
  const blockedRefresh = await g.refresh({ operationId: 'credited-but-already-ready' });
  assert.equal(blockedRefresh.status, 409);assert.match(blockedRefresh.body.error, /准备就绪/);
  const blockedCancel = await f.request(`/api/rooms/${g.id}/actions`, { method: 'POST', actor: g.actor,
    body: { type: 'confirm_draw_animal', ready: false, expectedRoleId: g.room().current.picks[g.playerId], revision: g.room().revision } });
  assert.equal(blockedCancel.status, 409);assert.match(blockedCancel.body.error, /自动准备就绪/);
  assert.deepEqual(g.room(), saved);assert.deepEqual(g.stored(), saved);
  const started = await advance();
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.room.phase, 'pregame');
  assert.equal((await f.wallet(f.developer)).balance, 2);
});

test('HTTP refresh animation blocks retaining and another refresh for 2800ms without charging retries', async t => {
  const f = await fixture(t), g = drawnRoom(f);
  const originalRole = g.room().current.picks[g.playerId], originalRevision = g.room().revision;
  const first = await g.refresh();
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const receipt = g.room().current.animalRefreshes[0];
  const startedAt = Date.parse(receipt.createdAt);
  f.setTime(receipt.createdAt);
  t.mock.method(Date, 'now', () => f.time);
  const retain = (extra = {}) => f.request(`/api/rooms/${g.id}/actions`, {
    method: 'POST', actor: g.actor, body: { type: 'confirm_draw_animal',
      expectedRoleId: g.room().current.picks[g.playerId], revision: g.room().revision, ...extra },
  });
  const rejectWithoutMutation = async request => {
    const before = structuredClone(g.room()), stored = g.stored(), randomCalls = f.randomCalls;
    const response = await request();
    assert.equal(response.status, 409, JSON.stringify(response.body));
    assert.match(response.body.error, /动画/);
    assert.deepEqual(g.room(), before); assert.deepEqual(g.stored(), stored);
    assert.equal(f.randomCalls, randomCalls);
    assert.equal((await f.wallet(f.developer)).balance, 2);
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM account_refresh_coin_ledger WHERE kind='consume'").get().n, 1);
  };
  const nextRefresh = () => g.refresh({ operationId: 'http-refresh-cooldown-operation-0002' });
  await rejectWithoutMutation(retain);
  await rejectWithoutMutation(() => retain({ ready: false }));
  await rejectWithoutMutation(nextRefresh);
  const replay = await g.refresh({ expectedRoleId: originalRole, revision: originalRevision });
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.refreshCoinWallet.balance, 2);
  assert.equal(g.room().current.animalRefreshes.length, 1);
  f.setTime(new Date(startedAt + ANIMAL_REFRESH_REVEAL_MS - 1).toISOString());
  await rejectWithoutMutation(retain);
  await rejectWithoutMutation(nextRefresh);
  f.setTime(new Date(startedAt + ANIMAL_REFRESH_REVEAL_MS).toISOString());
  const second = await nextRefresh();
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.refreshCoinWallet.balance, 1);
  const secondReceipt = g.room().current.animalRefreshes[1];
  f.setTime(new Date(Date.parse(secondReceipt.createdAt) + ANIMAL_REFRESH_REVEAL_MS).toISOString());
  const confirmed = await retain();
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  assert.equal(confirmed.body.room.animalRefresh.confirmed, true);
  assert.equal((await f.wallet(f.developer)).balance, 1);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM account_refresh_coin_ledger WHERE kind='consume'").get().n, 2);
});

test('insufficient balance rolls the HTTP refresh back in memory and SQLite', async t => {
  const f = await fixture(t), g = drawnRoom(f);
  f.server.refreshCoins.consume(f.developer.account.id, { amount: 3, idempotencyKey: 'empty-test-wallet', reason: '测试余额耗尽' });
  f.server.refreshCoins.consume(f.developer.account.id, { amount: 1, idempotencyKey: 'spend-daily-protection', reason: '测试耗尽今日保护' });
  const before = structuredClone(g.room()), stored = g.stored();
  const response = await g.refresh();
  assert.equal(response.status, 409, JSON.stringify(response.body)); assert.match(response.body.error, /刷新币不足/);
  assert.deepEqual(g.room(), before); assert.deepEqual(g.stored(), stored);
  assert.equal((await f.wallet(f.developer)).balance, 0);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM account_refresh_coin_ledger WHERE kind='consume'").get().n, 2);
  await f.restart();
  assert.equal(g.room().current.animalDrawConfirmed[g.playerId].automaticReason, 'no_coins', 'startup reconciles a saved zero-coin draw');
  assert.equal(g.room().revision, before.revision + 1);
  assert.deepEqual(g.room().current.picks, before.current.picks);
  assert.deepEqual(g.room().current.animalRefreshes, []);
  assert.deepEqual(g.stored(), g.room());
});

test('refresh receipts keep God selection resets private and expose retry keys only to their owning player', async t => {
  const f = await fixture(t), g = drawnRoom(f);
  const observer = await f.register('刷新旁观账户#1006');
  const observerActor = f.server.tournamentEngine.createSession({ name: observer.account.name, role: 'player' });
  g.room().current.god.borrowedRoleId = ANIMAL_ROLE_COUNT;
  const result = await g.refresh();
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const receipt = g.room().current.animalRefreshes[0];
  assert.equal(receipt.godSelectionReset, true, 'deterministic refresh hits the hidden God selection');
  assert.equal(g.room().current.god.borrowedRoleId, null);
  assert.equal(result.body.room.current.animalRefreshes[0].operationId, receipt.operationId);
  assert.equal(Object.hasOwn(result.body.room.current.animalRefreshes[0], 'godSelectionReset'), false);
  const playerRead = await f.request(`/api/rooms/${g.id}`, { actor: g.actor });
  assert.equal(Object.hasOwn(playerRead.body.room.current.animalRefreshes[0], 'godSelectionReset'), false);
  const spectator = await f.request(`/api/rooms/${g.id}`, { account: observer, actor: observerActor });
  assert.equal(spectator.status, 200);
  assert.equal(Object.hasOwn(spectator.body.room.current.animalRefreshes[0], 'operationId'), false);
  assert.equal(Object.hasOwn(spectator.body.room.current.animalRefreshes[0], 'godSelectionReset'), false);
  const judge = await f.request(`/api/rooms/${g.id}`, { actor: g.judge });
  assert.equal(judge.status, 200);
  assert.equal(judge.body.room.current.animalRefreshes[0].godSelectionReset, true);
  assert.equal(g.stored().current.animalRefreshes[0].godSelectionReset, true, 'private audit survives persistence');
  // Disabling the preview hides the controls, but must retain receipt privacy
  // for rooms that were saved while the feature was enabled.
  f.db.prepare('INSERT INTO sessions(token,state) VALUES(?,?)').run(observerActor.token, JSON.stringify(observerActor));
  await f.restart(false);
  const disabledPlayer = await f.request(`/api/rooms/${g.id}`, { actor: g.actor });
  assert.equal(Object.hasOwn(disabledPlayer.body.room.current.animalRefreshes[0], 'godSelectionReset'), false);
  const disabledSpectator = await f.request(`/api/rooms/${g.id}`, { account: observer, actor: observerActor });
  assert.equal(disabledSpectator.status, 200);
  assert.equal(Object.hasOwn(disabledSpectator.body.room.current.animalRefreshes[0], 'operationId'), false);
  assert.equal(Object.hasOwn(disabledSpectator.body.room.current.animalRefreshes[0], 'godSelectionReset'), false);
});

test('last-coin ledger failure preserves protection eligibility and permits one protected HTTP retry', async t => {
  const f = await fixture(t);
  f.server.refreshCoins.consume(f.developer.account.id, { amount: 2, idempotencyKey: 'last-coin-rollback-setup', reason: '测试最后一枚付款回滚' });
  const g = drawnRoom(f);
  const before = structuredClone(g.room()), stored = g.stored();
  f.db.exec(`CREATE TRIGGER fail_refresh_payment BEFORE INSERT ON account_refresh_coin_ledger
    WHEN NEW.kind='consume' BEGIN SELECT RAISE(ABORT,'simulated refresh payment failure'); END`);
  const errors = [];
  t.mock.method(console, 'error', error => errors.push(error));
  const failed = await g.refresh();
  assert.equal(failed.status, 500); assert.equal(errors.length, 1);
  assert.deepEqual(g.room(), before); assert.deepEqual(g.stored(), stored);
  assert.equal(g.room().current.animalDrawConfirmed[g.playerId], undefined);
  assert.equal((await f.wallet(f.developer)).balance, 1);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM account_refresh_coin_ledger WHERE kind='consume'").get().n, 1);
  f.db.exec('DROP TRIGGER fail_refresh_payment');
  const retried = await g.refresh();
  assert.equal(retried.status, 200, JSON.stringify(retried.body)); assert.equal(retried.body.refreshCoinWallet.balance, 1);
  assert.equal(retried.body.room.animalRefresh.confirmed, false);
  assert.equal(g.room().current.animalDrawConfirmed[g.playerId], undefined);
  assert.equal(retried.body.refreshCoinWallet.bankruptcyProtection.weeklyUsed, 1);
  assert.equal(retried.body.refreshCoinWallet.bankruptcyProtection.usedToday, true);
  assert.deepEqual(g.stored(), g.room());
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM account_refresh_coin_ledger WHERE kind='consume'").get().n, 2);
});

test('simultaneous authenticated visits restore one daily coin and startup preserves notifications and quotas', async t => {
  const f = await fixture(t), id = f.developer.account.id;
  f.server.refreshCoins.consume(id, { amount: 3, idempotencyKey: 'exhaust-opening', reason: '耗尽新人币' });
  f.server.refreshCoins.consume(id, { idempotencyKey: 'exhaust-gift', reason: '耗尽赠币' });
  f.setTime('2026-10-17T16:00:00.000Z');
  const results = await Promise.all(Array.from({ length: 8 }, (_, index) => f.request(index % 2 ? WALLET : '/api/auth/me')));
  assert.ok(results.every(result => result.status === 200));
  assert.equal((await f.wallet(f.developer)).balance, 1);
  const gifts = () => f.db.prepare("SELECT COUNT(*) AS n FROM account_refresh_coin_ledger WHERE account_id=? AND kind='bankruptcy_protection'").get(id).n;
  assert.equal(gifts(), 2);
  assert.equal(f.server.notificationStore.list(id).items.filter(item => item.kind === 'refresh_coin_protection').length, 2);
  f.server.notificationStore.markRead(id, { all: true });
  await f.restart();
  assert.equal(gifts(), 2);
  assert.equal(f.server.notificationStore.summary(id).unreadCount, 0);
  f.server.refreshCoins.consume(id, { idempotencyKey: 'exhaust-sunday', reason: '用完周日赠币' });
  f.setTime('2026-10-18T16:00:00.000Z');
  await f.restart();
  assert.equal(gifts(), 3, 'startup restores an eligible exhausted wallet before its first request');
  const wallet = await f.wallet(f.developer);
  assert.equal(wallet.balance, 1);
  assert.equal(wallet.bankruptcyProtection.weeklyUsed, 1, 'Monday starts a new week');
  assert.equal(f.server.notificationStore.summary(id).unreadCount, 1);
});

test('a protected last coin keeps the first refresh open and the next empty wallet readies before the five-refresh limit', async t => {
  const f = await fixture(t), id = f.developer.account.id;
  // Keep both refreshes on one Beijing day rather than crossing midnight during the reveal.
  f.setTime('2026-10-19T02:00:00.000Z');
  t.mock.method(Date, 'now', () => f.time);
  f.server.refreshCoins.consume(id, { amount: 2, idempotencyKey: 'one-before-draw', reason: '仅剩一枚' });
  const g = drawnRoom(f), role = g.room().current.picks[g.playerId], revision = g.room().revision;
  const first = await g.refresh();
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.refreshCoinWallet.balance, 1);
  assert.equal(first.body.room.animalRefresh.confirmed, false);
  assert.equal(g.stored().current.animalDrawConfirmed[g.playerId], undefined);
  const replay = await g.refresh({ expectedRoleId: role, revision });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.refreshCoinWallet.balance, 1);
  f.setTime(new Date(Date.parse(g.room().current.animalRefreshes[0].createdAt) + ANIMAL_REFRESH_REVEAL_MS).toISOString());
  const second = await g.refresh({ operationId: 'second-protected-draw-refresh' });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.refreshCoinWallet.balance, 0);
  assert.equal(second.body.room.animalRefresh.remaining, 3);
  assert.equal(second.body.room.animalRefresh.confirmed, true);
  assert.equal(g.stored().current.animalDrawConfirmed[g.playerId].automaticReason, 'no_coins');
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM account_refresh_coin_ledger WHERE account_id=? AND kind='bankruptcy_protection'").get(id).n, 1);
});

test('a judge drawing after Beijing midnight keeps an offline eligible player able to refresh', async t => {
  const f = await fixture(t), player = await f.register('跨日离线选手#1800'), id = player.account.id;
  f.server.refreshCoins.consume(id, { amount: 3, idempotencyKey: 'empty-before-draw', reason: '耗尽余额' });
  f.server.refreshCoins.consume(id, { idempotencyKey: 'spend-before-draw', reason: '耗尽当日保护' });
  f.setTime('2026-10-17T16:00:00.000Z');
  const g = drawnRoom(f, player);
  assert.equal(g.room().current.animalDrawConfirmed[g.playerId], undefined);
  assert.equal(f.db.prepare('SELECT balance FROM account_refresh_coin_wallets WHERE account_id=?').get(id).balance, 0,
    'draw-time balance prediction is read-only');
  const visit = await f.request(`/api/rooms/${g.id}`, { account: player, actor: g.actor });
  assert.equal(visit.status, 200);
  assert.equal((await f.wallet(player)).balance, 1);
  const refresh = await g.refresh();
  assert.equal(refresh.status, 200, JSON.stringify(refresh.body));
  assert.equal(refresh.body.refreshCoinWallet.balance, 0);
});

test('HTTP refresh uses one business date when prediction and debit straddle Beijing midnight', async t => {
  const f = await fixture(t), id = f.developer.account.id;
  f.server.refreshCoins.consume(id, { amount: 3, idempotencyKey: 'use-daily-before-midnight', reason: '用完今日额度' });
  const g = drawnRoom(f);
  const original = f.server.refreshCoins.balanceAfterConsumption.bind(f.server.refreshCoins);
  t.mock.method(f.server.refreshCoins, 'balanceAfterConsumption', (...args) => {
    const result = original(...args);
    f.setTime('2026-10-17T16:00:00.000Z');
    return result;
  });
  const refreshed = await g.refresh();
  assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body));
  assert.equal(refreshed.body.refreshCoinWallet.balance, 0);
  assert.equal(refreshed.body.refreshCoinWallet.bankruptcyProtection.day, '2026-10-17');
  assert.equal(refreshed.body.room.animalRefresh.confirmed, true);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM account_refresh_coin_ledger WHERE account_id=? AND kind='bankruptcy_protection'").get(id).n, 1);
});
