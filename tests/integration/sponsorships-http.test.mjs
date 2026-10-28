import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { SPONSORSHIP_KINDS } from '../../lib/sponsorships.mjs';

const path = '/api/account/sponsorships';
const password = 'Sponsorships-Test!2026';
const payload = overrides => ({ kind: 'tournament_rewards', idea: '为下次自定义赛事的前三名发放奖金。', budget: '300 元左右，沟通调整。', requestId: randomUUID(), ...overrides });

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-sponsorship-http-'));
  const dataFile = join(directory, 'rooms.json');
  let server = await createServer({ dataFile, mengConfig: null });
  const start = async () => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); };
  const stop = async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); };
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  async function request(target, { user, method, body, headers = {} } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${target}`, {
      method: method || (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
      headers: { ...(user ? { Cookie: user.cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json(), cacheControl: response.headers.get('Cache-Control'),
      cookie: response.headers.getSetCookie().find(value => value.startsWith('zoo_account='))?.split(';')[0] };
  }
  async function register(name, inviteCode) {
    const result = await request('/api/auth/register', { body: { name, password, inviteCode } });
    assert.equal(result.status, 201);
    return { ...result.data.account, cookie: result.cookie };
  }
  const dev = await register('开发者#1200', invite.code);
  return { request, dev, get server() { return server; },
    async user(name, tier = 'ordinary') {
      const invitation = server.accounts.createInvite(dev.id, { tier });
      return { ...await register(name, invitation.code), invitationId: invitation.id };
    },
    async restart() { await stop(); server = await createServer({ dataFile, mengConfig: null }); await start(); },
  };
}

test('sponsorship endpoints use the account cookie, ignore client identity claims, and never expose another account application', async t => {
  const h = await fixture(t), applicant = await h.user('赞助意向#1201'), other = await h.user('其他玩家#1202');
  assert.equal((await h.request(path)).status, 401);
  assert.equal((await h.request(path, { body: payload(), headers: { Authorization: `Bearer ${applicant.id}` } })).status, 401);
  const empty = await h.request(`${path}?accountId=${h.dev.id}&name=${encodeURIComponent(h.dev.name)}`, { user: applicant });
  assert.equal(empty.status, 200);
  assert.equal(empty.cacheControl, 'private, no-store');
  assert.deepEqual(empty.data, { application: null });
  const body = payload();
  const created = await h.request(path, { user: applicant, body: { ...body, accountId: h.dev.id, name: h.dev.name, recipientNames: [other.name], inviteTier: 'sponsor' } });
  assert.equal(created.status, 201);
  assert.equal(created.data.replayed, false);
  assert.equal(created.data.application.type, 'sponsorship');
  assert.equal(created.data.application.isApplicant, true);
  assert.equal(created.data.application.canReply, false);
  assert.deepEqual(created.data.application.replies, []);
  assert.equal(created.data.application.idea, body.idea);
  const own = await h.request(path, { user: applicant });
  assert.deepEqual(own.data.application, created.data.application);
  const isolated = await h.request(`${path}?accountId=${applicant.id}&name=${encodeURIComponent(applicant.name)}`, { user: other });
  assert.deepEqual(isolated.data, { application: null });
  const notices = (await h.request('/api/account/notifications', { user: h.dev })).data.items.filter(item => item.kind === 'sponsorship');
  assert.equal(notices.length, 1);
  assert.ok(notices[0].body.includes(`申请人战网 ID：${applicant.name}`));
  assert.equal(notices[0].url, `/profile?application=${created.data.application.id}&applicationType=sponsorship#achievements`);
  assert.equal((await h.request('/api/auth/me', { user: applicant })).data.account.inviteTier, 'ordinary');
  const readOnly = await h.request(path, { user: applicant, method: 'PATCH', body });
  assert.equal(readOnly.status, 405);
  h.server.accounts.db.prepare('UPDATE accounts SET redeemed_invite_id = NULL WHERE id = ?').run(applicant.id);
  assert.equal((await h.request(path, { user: applicant })).status, 401, 'uninvited accounts no longer pass authentication');
});

test('cross-site and non-JSON submissions are rejected before intentions or notifications are saved', async t => {
  const h = await fixture(t), applicant = await h.user('防跨站#1301');
  for (const headers of [{ Origin: 'https://elsewhere.invalid' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Content-Type': 'text/plain' }]) {
    const response = await h.request(path, { user: applicant, body: payload(), headers });
    assert.equal(response.status, headers['Content-Type'] ? 415 : 403);
  }
  for (const body of [null, [], payload({ kind: 'missing' }), payload({ idea: '' }), payload({ requestId: 'bad-id' }), payload({ budget: '元'.repeat(101) })]) {
    assert.equal((await h.request(path, { user: applicant, body })).status, 400);
  }
  assert.deepEqual((await h.request(path, { user: applicant })).data, { application: null });
  assert.equal(h.server.accounts.db.prepare('SELECT COUNT(*) AS count FROM account_sponsorships').get().count, 0);
  assert.equal(h.server.accounts.db.prepare("SELECT COUNT(*) AS count FROM account_notifications WHERE kind = 'sponsorship'").get().count, 0);
});

test('HTTP retries return the saved application without duplicate notifications before and after restarting', async t => {
  const h = await fixture(t), applicant = await h.user('你的赞助#1401'), manager = await h.user('接收管理#1402', 'management');
  const body = payload({ kind: 'other', idea: '这是你的想法，保持原文。', budget: undefined });
  const first = await h.request(path, { user: applicant, body });
  assert.equal(first.status, 201);
  assert.equal(first.data.application.budget, '');
  const replay = await h.request(path, { user: applicant, body: { ...body, requestId: body.requestId.toUpperCase() } });
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.data, { ...first.data, replayed: true, created:false });
  assert.equal((await h.request(path, { user: applicant, body: { ...body, idea: '换了想法' } })).status, 409);
  for (const user of [h.dev, manager]) {
    const notices = (await h.request('/api/account/notifications', { user })).data.items.filter(item => item.kind === 'sponsorship');
    assert.equal(notices.length, 1);
    assert.ok(notices[0].body.includes(applicant.name));
    assert.ok(notices[0].body.includes(body.idea));
  }
  await h.restart();
  assert.deepEqual((await h.request(path, { user: applicant })).data.application, first.data.application);
  const restartedReplay = await h.request(path, { user: applicant, body });
  assert.equal(restartedReplay.status, 200);
  assert.deepEqual(restartedReplay.data, { ...first.data, replayed: true, created:false });
  for (const user of [h.dev, manager]) {
    assert.equal((await h.request('/api/account/notifications', { user })).data.items.filter(item => item.kind === 'sponsorship').length, 1);
  }
});

test('revoked managers receive no new sponsorship notification and absent recipients return a real 503 without saving', async t => {
  const h = await fixture(t), applicant = await h.user('等待回复#1501'), manager = await h.user('撤销管理#1502', 'management');
  h.server.accounts.revokeInvite(h.dev.id, manager.invitationId);
  const created = await h.request(path, { user: applicant, body: payload() });
  assert.equal(created.status, 201);
  assert.equal((await h.request('/api/account/notifications', { user: manager })).data.items.filter(item => item.kind === 'sponsorship').length, 0);
  const db = h.server.accounts.db;
  db.prepare("UPDATE accounts SET invite_tier = 'ordinary' WHERE id = ?").run(h.dev.id);
  db.prepare("DELETE FROM account_achievements WHERE account_id = ? AND tier IN ('developer','management')").run(h.dev.id);
  const body = payload({idea:'没人能处理的新修改'}), failed = await h.request(path, { user: applicant, body });
  assert.equal(failed.status, 503);
  assert.equal(failed.data.code, 'APPLICATION_NO_MANAGERS');
  assert.match(failed.data.error, /可接收申请的管理/);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM account_sponsorships').get().count, 1);
  const retry = await h.request(path, { user: applicant, body: { ...created.data.application, requestId: db.prepare('SELECT request_id FROM account_sponsorships').get().request_id } });
  assert.equal(retry.status, 200, 'a prior confirmed submission is safe to retry after management authority changes');
});

test('failed management delivery rolls back a submission over HTTP and leaves the request ID reusable', async t => {
  const h = await fixture(t), applicant = await h.user('事务验证#1601'), manager = await h.user('失败管理#1602', 'management');
  const db = h.server.accounts.db, body = payload();
  db.exec(`CREATE TRIGGER fail_sponsorship_notice BEFORE INSERT ON account_notifications
    WHEN NEW.kind = 'sponsorship' AND NEW.account_id = '${manager.id}'
    BEGIN SELECT RAISE(ABORT, 'HTTP notification failure'); END`);
  const failed = await h.request(path, { user: applicant, body });
  assert.equal(failed.status, 500);
  assert.deepEqual((await h.request(path, { user: applicant })).data, { application: null });
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM account_notifications WHERE kind = 'sponsorship'").get().count, 0);
  db.exec('DROP TRIGGER fail_sponsorship_notice');
  assert.equal((await h.request(path, { user: applicant, body })).status, 201);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM account_sponsorships').get().count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM account_notifications WHERE kind = 'sponsorship'").get().count, 2);
});

test('expanded support kinds can edit existing applications, notify managers and remain saved after restart', async t => {
  const h = await fixture(t), saved = [];
  const kinds = ['event_prizes', 'community_giveaways', 'site_operations', 'broadcast_content'];
  for (const [index, kind] of kinds.entries()) {
    const applicant = await h.user(`赞助拓展#${1701 + index}`);
    const created = await h.request(path, { user: applicant, body: payload({ kind: 'other' }) });
    assert.equal(created.status, 201);
    const body = payload({ kind, idea: `我想参与${SPONSORSHIP_KINDS[kind]}。` });
    const edited = await h.request(path, { user: applicant, body });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.application.id, created.data.application.id);
    assert.equal(edited.data.application.revision, 2);
    assert.equal(edited.data.application.kind, kind);
    const notices = (await h.request('/api/account/notifications', { user: h.dev })).data.items
      .filter(item => item.kind === 'sponsorship' && item.application?.id === created.data.application.id);
    assert.equal(notices.length, 1);
    assert.ok(notices[0].body.includes(SPONSORSHIP_KINDS[kind]));
    saved.push({ applicant, body, application: edited.data.application });
  }
  await h.restart();
  for (const { applicant, body, application } of saved) {
    assert.deepEqual((await h.request(path, { user: applicant })).data.application, application);
    const retry = await h.request(path, { user: applicant, body });
    assert.equal(retry.status, 200);
    assert.equal(retry.data.replayed, true);
    assert.deepEqual(retry.data.application, application);
  }
  assert.equal((await h.request('/api/account/notifications', { user: h.dev })).data.items.filter(item => item.kind === 'sponsorship').length, 4);
});
