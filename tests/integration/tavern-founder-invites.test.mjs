import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const PASSWORD = 'Tavern-Founder-Test!2026';
const TITLE = '萌友小酒馆创始人';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-tavern-founder-http-'));
  const dataFile = join(directory, 'rooms.json');
  let server = await createServer({ dataFile, mengConfig: null });
  const start = async () => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); };
  const stop = async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); };
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  async function request(path, { cookie, body } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: body === undefined ? 'GET' : 'POST', redirect: 'manual',
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json(),
      cookie: response.headers.getSetCookie().find(value => value.startsWith('zoo_account='))?.split(';')[0] };
  }
  async function register(name, inviteCode) {
    const result = await request('/api/auth/register', { body: { name, password: PASSWORD, inviteCode } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    assert.ok(result.cookie);
    return result;
  }
  const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const dev = await register('测试开发者#7700', bootstrap.code);
  async function invite(tier = 'ordinary', cookie = dev.cookie) {
    const result = await request('/api/account/invites', { cookie, body: { tier, expiresAt: null } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data.invite;
  }
  return { request, register, invite, dev,
    async restart() { await stop(); server = await createServer({ dataFile, mengConfig: null }); await start(); } };
}

function assertFounder(account, remaining = 99) {
  assert.equal(account.inviteTier, 'tavern_founder');
  assert.equal(account.inviteLabel, TITLE);
  assert.equal(account.inviteLimit, 99);
  assert.equal(account.remaining, remaining);
  assert.equal(account.canJudge, false);
  assert.equal(account.achievements.filter(item => item.id === 'tavern_founder').length, 1);
  assert.equal(account.achievements.find(item => item.id === 'tavern_founder').title, TITLE);
  assert.deepEqual(account.quotaSources.find(item => item.id === 'tavern_founder'), { id: 'tavern_founder', label: TITLE, amount: 99 });
}

async function assertAchievementNotice(h, cookie) {
  const response = await h.request('/api/account/notifications', { cookie });
  assert.equal(response.status, 200);
  const notices = response.data.items.filter(item => item.title === `获得成就 · ${TITLE}`);
  assert.equal(notices.length, 1);
  assert.match(notices[0].body, /萌友小酒馆创始人/);
  assert.equal(notices[0].url, '/profile#achievements');
  return notices[0];
}

test('developer distributes tavern founder invitations and new registration earns the identity, 99 quota and achievement notification', async t => {
  const h = await fixture(t);
  const invitation = await h.invite('tavern_founder');
  assert.equal(invitation.tier, 'tavern_founder');
  assert.equal(invitation.label, TITLE);
  assert.equal(invitation.expiresAt, null);
  const founder = await h.register('小酒馆创始人#7701', `${TITLE}专属邀请码：${invitation.code}`);
  assert.match(founder.data.welcome, /萌友小酒馆创始人/);
  assertFounder(founder.data.account);
  const me = await h.request('/api/auth/me', { cookie: founder.cookie });
  assert.equal(me.status, 200);
  assertFounder(me.data.account);
  await assertAchievementNotice(h, founder.cookie);
  const publicProfile = await h.request(`/api/profile?name=${encodeURIComponent(founder.data.account.name)}`, { cookie: h.dev.cookie });
  assert.equal(publicProfile.status, 200);
  assert.equal(publicProfile.data.account.achievements.find(item => item.id === 'tavern_founder').title, TITLE);
  const ordinary = await h.invite('ordinary', founder.cookie);
  assert.equal(ordinary.tier, 'ordinary');
  assert.ok(ordinary.expiresAt);
  const child = await h.register('受邀普通玩家#7702', ordinary.code);
  assert.equal(child.data.account.inviteTier, 'ordinary');
  assert.equal(child.data.account.inviteLimit, 0);
  assert.equal(child.data.account.achievements.some(item => item.id === 'tavern_founder'), false);
  const all = await h.request('/api/account/invites?scope=all', { cookie: h.dev.cookie });
  assert.equal(all.status, 200);
  assert.equal(all.data.invites.find(item => item.id === invitation.id).redeemedBy, founder.data.account.name);
  assert.equal(all.data.invites.find(item => item.id === ordinary.id).issuerName, founder.data.account.name);
});

test('existing ordinary account redeems tavern founder through its original cookie and survives restart without duplicate achievement notifications', async t => {
  const h = await fixture(t);
  const player = await h.register('已有玩家#7703', (await h.invite()).code);
  const invitation = await h.invite('tavern_founder');
  const redeemed = await h.request('/api/account/redeem', { cookie: player.cookie, body: { inviteCode: invitation.code } });
  assert.equal(redeemed.status, 200);
  assertFounder(redeemed.data.account);
  assert.equal(redeemed.data.account.id, player.data.account.id);
  assert.equal(redeemed.cookie, undefined, 'identity redemption preserves the current login cookie');
  const notice = await assertAchievementNotice(h, player.cookie);
  const duplicate = await h.invite('tavern_founder');
  const rejected = await h.request('/api/account/redeem', { cookie: player.cookie, body: { inviteCode: duplicate.code } });
  assert.equal(rejected.status, 409);
  assert.match(rejected.data.error, /已拥有该身份/);
  for (let index = 0; index < 99; index++) await h.invite('ordinary', player.cookie);
  const exhausted = await h.request('/api/account/invites', { cookie: player.cookie, body: {} });
  assert.equal(exhausted.status, 403);
  assert.match(exhausted.data.error, /名额已用完/);
  await h.restart();
  const me = await h.request('/api/auth/me', { cookie: player.cookie });
  assert.equal(me.status, 200);
  assertFounder(me.data.account, 0);
  assert.equal(me.data.account.id, player.data.account.id);
  assert.equal((await assertAchievementNotice(h, player.cookie)).id, notice.id);
  const active = await h.request('/api/account/invites', { cookie: h.dev.cookie });
  assert.equal(active.status, 200);
  assert.equal(active.data.invites.find(item => item.id === duplicate.id).status, 'active');
});

test('tavern founders and other nondevelopers cannot distribute privileged identities or read global distribution records', async t => {
  const h = await fixture(t);
  const founder = await h.register('无开发权限创始人#7704', (await h.invite('tavern_founder')).code);
  for (const tier of ['tavern_founder', 'founder', 'developer', 'management', 'sponsor', 'beta']) {
    const forged = await h.request('/api/account/invites', { cookie: founder.cookie,
      body: { tier, inviteTier: 'developer', inviteLimit: null } });
    assert.equal(forged.status, 403, tier);
    assert.match(forged.data.error, /仅网站开发者/, tier);
  }
  const all = await h.request('/api/account/invites?scope=all', { cookie: founder.cookie });
  assert.equal(all.status, 403);
  assert.match(all.data.error, /仅网站开发者/);
  assert.equal((await h.request('/api/account/invites?scope=mine', { cookie: founder.cookie })).status, 200);
  const judge = await h.request('/api/session', { cookie: founder.cookie, body: { role: 'judge' } });
  assert.equal(judge.status, 403);
  assert.equal(judge.data.code, 'JUDGE_TUTORIAL_REQUIRED');
  const notices = await h.request('/api/account/notifications/summary', { cookie: founder.cookie });
  assert.equal(notices.status, 200);
  assert.equal(notices.data.canPublish, false);
  const fakeNotice = await h.request('/api/account/notifications/system', { cookie: founder.cookie,
    body: { title: '无权通知', body: '不能通过新身份取得系统发布权限', inviteTier: 'developer' } });
  assert.equal(fakeNotice.status, 403);
  for (const [index, tier] of ['ordinary', 'management', 'founder'].entries()) {
    const other = await h.register(`其他身份#${7710 + index}`, (await h.invite(tier)).code);
    const forbidden = await h.request('/api/account/invites', { cookie: other.cookie, body: { tier: 'tavern_founder' } });
    assert.equal(forbidden.status, 403);
    assert.match(forbidden.data.error, /仅网站开发者/);
  }
  assert.equal((await h.request('/api/account/invites', { body: { tier: 'tavern_founder' } })).status, 401);
  assert.equal((await h.request('/api/account/invites?scope=all')).status, 401);
});
