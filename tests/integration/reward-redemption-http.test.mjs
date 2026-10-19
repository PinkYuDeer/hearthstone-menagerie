import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const REDEEM = '/api/account/rewards/redeem';
const PASSWORD = 'Unified-Rewards-Test!2026';

async function fixture(t, { enabled = true } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-reward-redemption-http-'));
  let time = Date.parse('2026-10-19T10:00:00Z');
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null,
    refreshCoinsEnabled: enabled, refreshCoinOptions: { now: () => time } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  let developer;
  async function request(path, { account = developer, method = 'GET', body, headers = {} } = {}) {
    const response = await fetch(origin + path, { method, redirect: 'manual', headers: {
      ...(account ? { Cookie: account.cookie } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers,
    }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, headers: response.headers, body: await response.json() };
  }
  async function register(name, inviteCode) {
    const response = await request('/api/auth/register', { account: null, method: 'POST',
      body: { name, password: PASSWORD, inviteCode } });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const cookie = response.headers.getSetCookie().find(item => item.startsWith('zoo_account=')).split(';')[0];
    return { account: response.body.account, cookie };
  }
  const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  developer = await register('奖励开发者#1000', bootstrap.code);
  const invite = tier => server.accounts.createInvite(developer.account.id, { tier });
  return { server, db: server.accounts.db, developer, request, origin, invite,
    register: name => register(name, invite('ordinary').code),
    setTime: value => { time = Date.parse(value); },
    createCode: key => server.refreshCoins.createCode(developer.account, {
      amount: 5, reason: '统一兑换活动奖励', expiresAt: '2026-11-01T00:00:00Z', idempotencyKey: key,
    }).code.code,
  };
}

test('unified reward redemption upgrades invitation identity from a repeated prefixed multiline message', async t => {
  const f = await fixture(t), player = await f.register('奖励邀请选手#1001');
  const invite = f.invite('management');
  const result = await f.request(REDEEM, { account: player, method: 'POST', body: {
    expectedAccountId: player.account.id,
    code: `小酒馆管理专属邀请码：${invite.code.toLowerCase()}\n点击链接直达：\nhttps://web.pinkyudeer.asia/auth?redeem=1#invite=${invite.code}\nweb.pinkyudeer.asia/i?=${invite.code}`,
  } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.headers.get('cache-control'), 'private, no-store');
  assert.equal(result.body.kind, 'invite');
  assert.equal(result.body.account.id, player.account.id);
  assert.equal(result.body.account.inviteTier, 'management');
  assert.ok(result.body.account.achievements.some(item => item.id === 'management'));
  assert.equal(f.db.prepare('SELECT redeemed_by FROM account_invites WHERE id=?').get(invite.id).redeemed_by, player.account.id);
  const used = await f.request(REDEEM, { account: player, method: 'POST', body: { code: invite.code } });
  assert.equal(used.status, 400);
  assert.match(used.body.error, /邀请码无效、已使用或已过期/);
  const sponsor = f.invite('sponsor');
  const legacy = await f.request('/api/account/redeem', { account: player, method: 'POST', body: { inviteCode: sponsor.code } });
  assert.equal(legacy.status, 200, JSON.stringify(legacy.body));
  assert.ok(legacy.body.account.achievements.some(item => item.id === 'sponsor'));
  assert.equal(Object.hasOwn(legacy.body, 'kind'), false, 'legacy invitation response remains compatible');
});

test('unified coin redemption retains its receipt and credits once across repeated pasted codes and legacy retries', async t => {
  const f = await fixture(t), player = await f.register('奖励刷新选手#1002');
  const code = f.createCode('unified-receipt');
  const pasted = `刷新币兑换码：\n${code.toLowerCase()}\n活动奖励 5 枚刷新币\n兑换码：${code}`;
  const results = await Promise.all(Array.from({ length: 2 }, () => f.request(REDEEM, {
    account: player, method: 'POST', body: { code: pasted, expectedAccountId: player.account.id },
  })));
  assert.deepEqual(results.map(result => result.status), [200, 200]);
  assert.deepEqual(results.map(result => result.body.replayed).sort(), [false, true]);
  for (const { body } of results) {
    assert.equal(body.kind, 'refresh_coins');
    assert.equal(body.amount, 5);
    assert.equal(body.balanceBefore, 3);
    assert.equal(body.balance, 8);
    assert.equal(body.wallet.balance, 8);
    assert.equal(body.entryId, results[0].body.entryId);
  }
  const legacy = await f.request('/api/account/refresh-coins/redeem', { account: player, method: 'POST', body: { code } });
  assert.equal(legacy.status, 200, JSON.stringify(legacy.body));
  assert.equal(legacy.body.entryId, results[0].body.entryId);
  assert.equal(legacy.body.replayed, true);
  assert.equal(Object.hasOwn(legacy.body, 'kind'), false, 'legacy coin receipt remains compatible');
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM account_refresh_coin_ledger WHERE kind='code_redemption'").get().n, 1);
  f.setTime('2026-11-01T00:00:00Z');
  const replay = await f.request(REDEEM, { account: player, method: 'POST', body: { code } });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.replayed, true, 'a prior claim can replay after expiry');
  const expired = await f.request(REDEEM, { method: 'POST', body: { code } });
  assert.equal(expired.status, 410);
  assert.match(expired.body.error, /刷新币兑换码已过期/);
  const unknown = await f.request(REDEEM, { method: 'POST', body: { code: 'ZRC-000000000000000000000000' } });
  assert.equal(unknown.status, 404);
  assert.match(unknown.body.error, /刷新币兑换码不存在/);
});

test('distinct invitation and coin codes are rejected without selecting or consuming any reward', async t => {
  const f = await fixture(t), player = await f.register('奖励多码选手#1003');
  const first = f.invite('management'), second = f.invite('sponsor');
  const coin = f.createCode('ambiguous-first'), otherCoin = f.createCode('ambiguous-second');
  for (const code of [
    `管理邀请码：${first.code}\n赞助邀请码：${second.code}`,
    `兑换码：${coin}\n兑换码：${otherCoin}`,
    `邀请码：${first.code}\n刷新币兑换码：${coin}`,
    `邀请码：${first.code}\nhttps://web.pinkyudeer.asia/auth#invite=${second.code}`,
  ]) {
    const response = await f.request(REDEEM, { account: player, method: 'POST', body: { code } });
    assert.equal(response.status, 400, JSON.stringify(response.body));
    assert.match(response.body.error, /多个不同的兑换码或邀请码/);
  }
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM account_invites WHERE id IN (?,?) AND redeemed_by IS NOT NULL').get(first.id, second.id).n, 0);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM account_refresh_coin_redemptions').get().n, 0);
  assert.equal(f.server.refreshCoins.wallet(player.account.id).balance, 3);
  assert.equal(f.server.accounts.profile(player.account.id).inviteTier, 'ordinary');
});

test('unified reward route enforces authentication, POST, origin, JSON and current-account protection for both kinds', async t => {
  const f = await fixture(t), player = await f.register('奖励账户保护#1004');
  const invitation = f.invite('management'), coin = f.createCode('unified-protections');
  for (const code of [invitation.code, coin]) {
    const body = { code };
    assert.equal((await f.request(REDEEM, { account: null, method: 'POST', body })).status, 401);
    for (const headers of [{ Origin: 'https://other.example' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
      assert.equal((await f.request(REDEEM, { account: player, method: 'POST', body, headers })).status, 403);
    }
    assert.equal((await f.request(REDEEM, { account: player, method: 'POST', body, headers: { 'Content-Type': 'text/plain' } })).status, 415);
    const stale = await f.request(REDEEM, { account: player, method: 'POST', body: { code, expectedAccountId: f.developer.account.id } });
    assert.equal(stale.status, 409);
    assert.match(stale.body.error, /登录账户已变更/);
  }
  for (const method of ['GET', 'PUT']) {
    const wrongMethod = await f.request(REDEEM, { method });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get('allow'), 'POST');
  }
  assert.equal(f.db.prepare('SELECT redeemed_by FROM account_invites WHERE id=?').get(invitation.id).redeemed_by, null);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM account_refresh_coin_redemptions').get().n, 0);
  const accepted = await f.request(REDEEM, { account: player, method: 'POST', headers: { Origin: f.origin },
    body: { code: coin, expectedAccountId: player.account.id } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
});

test('invalid inputs do not treat arbitrary words, partial codes or embedded long tokens as invitations', async t => {
  const f = await fixture(t);
  for (const body of [null, {}, { code: [] }, { code: '' }, { code: '兑换码：not-a-real-code' },
    { code: 'A'.repeat(29) }, { code: 'A'.repeat(31) }, { code: 'ZOO-' + 'A'.repeat(30) },
    { code: 'ZRC-' + 'A'.repeat(25) }, { code: 'prefix_' + 'A'.repeat(30) },
  ]) {
    const response = await f.request(REDEEM, { method: 'POST', body });
    assert.equal(response.status, 400, JSON.stringify({ body, response: response.body }));
    assert.match(response.body.error, /请求须为有效 JSON 对象|请填写兑换码或邀请码|未识别到兑换码或邀请码/);
  }
});

test('coin feature being disabled still permits invitation rewards and creates no coin schema', async t => {
  const f = await fixture(t, { enabled: false }), player = await f.register('奖励未开放选手#1005');
  const invitation = f.invite('management');
  const result = await f.request(REDEEM, { account: player, method: 'POST', body: {
    code: `专属邀请码：\n${invitation.code}`, expectedAccountId: player.account.id,
  } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.kind, 'invite');
  assert.equal(result.body.account.inviteTier, 'management');
  const unavailable = await f.request(REDEEM, { account: player, method: 'POST', body: { code: '刷新币兑换码：\nZRC-000000000000000000000000' } });
  assert.equal(unavailable.status, 404);
  assert.match(unavailable.body.error, /刷新币功能尚未开放/);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'account_refresh_coin_%'").get().n, 0);
});
