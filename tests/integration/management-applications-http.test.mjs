import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const path = '/api/account/management-applications';
const password = 'Management-Intention!2026';
const payload = overrides => ({ requestId: randomUUID(), idea: '想协助安排比赛、提醒选手与整理规则。', availability: '周末晚间', ...overrides });

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-management-http-'));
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
    return { status: response.status, data: await response.json(), cacheControl: response.headers.get('Cache-Control'), allow: response.headers.get('Allow'),
      cookie: response.headers.getSetCookie().find(value => value.startsWith('zoo_account='))?.split(';')[0] };
  }
  async function register(name, inviteCode) {
    const result = await request('/api/auth/register', { body: { name, password, inviteCode } });
    assert.equal(result.status, 201);
    return { ...result.data.account, cookie: result.cookie };
  }
  const dev = await register('开发者#2200', invite.code);
  return { request, dev, get server() { return server; },
    async user(name, tier = 'ordinary') {
      const invitation = server.accounts.createInvite(dev.id, { tier });
      return { ...await register(name, invitation.code), invitationId: invitation.id };
    },
    async restart() { await stop(); server = await createServer({ dataFile, mengConfig: null }); await start(); },
  };
}

test('management application endpoints bind to the authenticated cookie, isolate applications and notify all managers', async t => {
  const h = await fixture(t), applicant = await h.user('管理意愿#2201'), other = await h.user('其他选手#2202');
  const managers = [await h.user('管理甲#2203', 'management'), await h.user('管理乙#2204', 'management')];
  assert.equal((await h.request(path)).status, 401);
  assert.equal((await h.request(path, { body: payload(), headers: { Authorization: `Bearer ${applicant.id}` } })).status, 401);
  const empty = await h.request(`${path}?accountId=${h.dev.id}`, { user: applicant });
  assert.equal(empty.status, 200);
  assert.equal(empty.cacheControl, 'private, no-store');
  assert.deepEqual(empty.data, { application: null });
  const body = payload();
  const created = await h.request(path, { user: applicant, body: { ...body, name: h.dev.name, accountId: h.dev.id, recipientNames: [other.name], inviteTier: 'management' } });
  assert.equal(created.status, 201);
  assert.equal(created.data.replayed, false);
  assert.equal(created.data.application.type, 'management');
  assert.equal(created.data.application.isApplicant, true);
  assert.equal(created.data.application.canReply, false);
  assert.deepEqual(created.data.application.replies, []);
  assert.deepEqual((await h.request(path, { user: applicant })).data.application, created.data.application);
  assert.deepEqual((await h.request(`${path}?accountId=${applicant.id}`, { user: other })).data, { application: null });
  for (const user of [h.dev, ...managers]) {
    const notices = (await h.request('/api/account/notifications', { user })).data.items.filter(item => item.kind === 'management_application');
    assert.equal(notices.length, 1);
    assert.equal(notices[0].title, '新的小酒馆管理申请');
    assert.ok(notices[0].body.includes(`申请人战网 ID：${applicant.name}`));
    assert.ok(notices[0].body.includes(body.idea));
    assert.ok(notices[0].body.includes(body.availability));
    assert.equal(notices[0].url, `/profile?application=${created.data.application.id}&applicationType=management#achievements`);
  }
  assert.equal((await h.request('/api/account/notifications', { user: other })).data.items.filter(item => item.kind === 'management_application').length, 0);
  const identity = (await h.request('/api/auth/me', { user: applicant })).data.account;
  assert.equal(identity.inviteTier, 'ordinary');
  assert.ok(!identity.achievements.some(achievement => achievement.id === 'management'));
  const unsupported = await h.request(path, { user: applicant, method: 'PATCH', body });
  assert.equal(unsupported.status, 405);
  assert.equal(unsupported.allow, 'GET, POST');
  h.server.accounts.db.prepare('UPDATE accounts SET redeemed_invite_id = NULL WHERE id = ?').run(applicant.id);
  assert.equal((await h.request(path, { user: applicant })).status, 401);
});

test('cross-site, non-JSON and malformed management requests fail before persistence or notification delivery', async t => {
  const h = await fixture(t), applicant = await h.user('跨站测试#2301');
  for (const headers of [{ Origin: 'https://elsewhere.invalid' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Content-Type': 'text/plain' }]) {
    const response = await h.request(path, { user: applicant, body: payload(), headers });
    assert.equal(response.status, headers['Content-Type'] ? 415 : 403);
  }
  for (const body of [null, [], payload({ idea: '' }), payload({ idea: '字'.repeat(1501) }), payload({ requestId: 'bad-id' }), payload({ availability: '两\n行' })]) {
    assert.equal((await h.request(path, { user: applicant, body })).status, 400);
  }
  assert.deepEqual((await h.request(path, { user: applicant })).data, { application: null });
  assert.equal(h.server.accounts.db.prepare('SELECT COUNT(*) AS count FROM account_management_applications').get().count, 0);
  assert.equal(h.server.accounts.db.prepare("SELECT COUNT(*) AS count FROM account_notifications WHERE kind = 'management_application'").get().count, 0);
});

test('management application retries preserve original text, survive restarts and send only one notification per manager', async t => {
  const h = await fixture(t), applicant = await h.user('你的帮助#2401'), manager = await h.user('接收管理#2402', 'management');
  const body = payload({ idea: '保留你的想法与原始战网 ID。\n愿意帮忙。', availability: undefined });
  const first = await h.request(path, { user: applicant, body });
  assert.equal(first.status, 201);
  assert.equal(first.data.application.availability, '');
  const replay = await h.request(path, { user: applicant, body: { ...body, requestId: body.requestId.toUpperCase() } });
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.data, { ...first.data, replayed: true, created: false });
  assert.equal((await h.request(path, { user: applicant, body: { ...body, idea: '改了' } })).status, 409);
  await h.restart();
  assert.deepEqual((await h.request(path, { user: applicant })).data.application, first.data.application);
  assert.equal((await h.request(path, { user: applicant, body })).status, 200);
  for (const user of [h.dev, manager]) {
    const notices = (await h.request('/api/account/notifications', { user })).data.items.filter(item => item.kind === 'management_application');
    assert.equal(notices.length, 1);
    assert.ok(notices[0].body.includes(applicant.name));
    assert.ok(notices[0].body.includes(body.idea));
  }
});

test('revoked recipients are skipped and no remaining management produces a recoverable 503 without saving', async t => {
  const h = await fixture(t), applicant = await h.user('管理等待#2501'), manager = await h.user('撤销管理#2502', 'management');
  h.server.accounts.revokeInvite(h.dev.id, manager.invitationId);
  const createdBody = payload(), created = await h.request(path, { user: applicant, body: createdBody });
  assert.equal(created.status, 201);
  assert.equal((await h.request('/api/account/notifications', { user: manager })).data.items.filter(item => item.kind === 'management_application').length, 0);
  const db = h.server.accounts.db;
  db.prepare("UPDATE accounts SET invite_tier = 'ordinary' WHERE id = ?").run(h.dev.id);
  db.prepare("DELETE FROM account_achievements WHERE account_id = ? AND tier IN ('developer','management')").run(h.dev.id);
  const failed = await h.request(path, { user: applicant, body: payload({idea:'没人能处理的新修改'}) });
  assert.equal(failed.status, 503);
  assert.equal(failed.data.code, 'APPLICATION_NO_MANAGERS');
  assert.match(failed.data.error, /可接收申请的管理/);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM account_management_applications').get().count, 1);
  assert.equal((await h.request(path, { user: applicant, body: createdBody })).status, 200);
});

test('failure in one management notification atomically rolls back the application and all deliveries', async t => {
  const h = await fixture(t), applicant = await h.user('事务验证#2601'), manager = await h.user('失败管理#2602', 'management');
  const db = h.server.accounts.db, body = payload();
  db.exec(`CREATE TRIGGER fail_management_application_notice BEFORE INSERT ON account_notifications
    WHEN NEW.kind = 'management_application' AND NEW.account_id = '${manager.id}'
    BEGIN SELECT RAISE(ABORT, 'HTTP management notification failure'); END`);
  assert.equal((await h.request(path, { user: applicant, body })).status, 500);
  assert.deepEqual((await h.request(path, { user: applicant })).data, { application: null });
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM account_notifications WHERE kind = 'management_application'").get().count, 0);
  db.exec('DROP TRIGGER fail_management_application_notice');
  assert.equal((await h.request(path, { user: applicant, body })).status, 201);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM account_management_applications').get().count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM account_notifications WHERE kind = 'management_application'").get().count, 2);
});

for (const type of ['sponsorship', 'management']) {
  test(`${type} HTTP: editable application, atomic management competition and private two-way replies`, async t => {
    const h = await fixture(t), applicant = await h.user('你的申请#2701'), other = await h.user('旁观选手#2702');
    const managers = [await h.user('处理甲#2703', 'management'), await h.user('处理乙#2704', 'management')];
    const endpoint = type === 'sponsorship' ? '/api/account/sponsorships' : path;
    const firstBody = type === 'sponsorship' ? { requestId: randomUUID(), kind: 'other', idea: '首次赞助想法', budget: '100 元' } : payload();
    const first = await h.request(endpoint, { user: applicant, body: firstBody });
    assert.equal(first.status, 201);
    const id = first.data.application.id, target = `/api/account/applications/${type}/${id}`;
    const originalNotice = (await h.request('/api/account/notifications', { user: managers[0] })).data.items.find(item => item.application?.id === id);
    assert.equal(originalNotice.application.canClaim, true);
    const edited = await h.request(endpoint, { user: applicant, body: { ...firstBody, requestId: randomUUID(), idea: '修改后的完整申请' } });
    assert.equal(edited.status, 200); assert.equal(edited.data.application.id, id); assert.equal(edited.data.application.revision, 2);
    const afterEdit = (await h.request('/api/account/notifications', { user: managers[0] })).data.items.filter(item => item.application?.id === id);
    assert.equal(afterEdit.length, 1); assert.equal(afterEdit[0].id, originalNotice.id);
    assert.equal((await h.request(target, { user: other })).status, 403);
    assert.equal((await h.request(`${target}/claim`, { user: applicant, body: {} })).status, 403);
    const competing = await Promise.all(managers.map(user => h.request(`${target}/claim`, { user, body: {} })));
    assert.deepEqual(competing.map(result => result.status).sort(), [200, 409]);
    const winnerIndex = competing.findIndex(result => result.status === 200), handler = managers[winnerIndex], loser = managers[1 - winnerIndex];
    assert.equal((await h.request('/api/account/notifications', { user: loser })).data.items.filter(item => item.application?.id === id).length, 0);
    assert.equal((await h.request('/api/account/notifications', { user: h.dev })).data.items.filter(item => item.application?.id === id).length, 0);
    const managerReply = { requestId: randomUUID(), body: '欢迎参与，您的想法已收到。\n继续聊聊具体安排。' };
    const replied = await h.request(`${target}/replies`, { user: handler, body: managerReply });
    assert.equal(replied.status, 200); assert.equal(replied.data.application.replies.length, 1);
    assert.equal((await h.request(`${target}/replies`, { user: loser, body: { requestId: randomUUID(), body: '不应插入会话' } })).status, 403);
    const latest = (await h.request(endpoint, { user: applicant })).data.application;
    assert.equal(latest.applicantName, applicant.name); assert.equal(latest.canReply, true);
    assert.equal(latest.replies[0].authorName, handler.name); assert.equal(latest.replies[0].body, managerReply.body);
    const applicantReply = { requestId: randomUUID(), body: '周末有时间，愿意继续参与。' };
    assert.equal((await h.request(`${target}/replies`, { user: applicant, body: applicantReply })).status, 200);
    const replay = await h.request(`${target}/replies`, { user: applicant, body: applicantReply });
    assert.equal(replay.status, 200); assert.equal(replay.data.replayed, true); assert.equal(replay.data.application.replies.length, 2);
    assert.equal((await h.request('/api/auth/me', { user: applicant })).data.account.inviteTier, 'ordinary');
    await h.restart();
    const restored = (await h.request(target, { user: handler })).data.application;
    assert.deepEqual(restored.claimedBy, { name: handler.name }); assert.equal(restored.replies.length, 2); assert.equal(restored.canReply, true);
    const editAgain = await h.request(endpoint, { user: applicant, body: { ...firstBody, requestId: randomUUID(), idea: '沟通后修改原申请' } });
    assert.equal(editAgain.data.application.replies.length, 2); assert.equal(editAgain.data.application.id, id);
    const handlerNotices = (await h.request('/api/account/notifications', { user: handler })).data.items.filter(item => item.application?.id === id && !item.readAt);
    assert.equal(handlerNotices.length, 1); assert.equal(handlerNotices[0].application.canClaim, false);
    assert.equal((await h.request('/api/account/notifications', { user: loser })).data.items.filter(item => item.application?.id === id).length, 0);
  });

  test(`${type} HTTP: claims and replies enforce method, origin, account ownership and current management authority`, async t => {
    const h = await fixture(t), applicant = await h.user('权限申请#2801'), manager = await h.user('可撤销处理#2802', 'management');
    const endpoint = type === 'sponsorship' ? '/api/account/sponsorships' : path;
    const body = type === 'sponsorship' ? { requestId: randomUUID(), kind: 'other', idea: '权限测试的申请', budget: '' } : payload();
    const created = await h.request(endpoint, { user: applicant, body });
    const target = `/api/account/applications/${type}/${created.data.application.id}`;
    assert.equal((await h.request(target)).status, 401);
    assert.equal((await h.request(`${target}/claim`, { user: manager })).status, 405);
    for (const suffix of ['claim', 'replies']) {
      assert.equal((await h.request(`${target}/${suffix}`, { user: manager, body: { requestId: randomUUID(), body: '跨站操作' }, headers: { Origin: 'https://elsewhere.invalid' } })).status, 403);
      assert.equal((await h.request(`${target}/${suffix}`, { user: manager, body: {}, headers: { 'Content-Type': 'text/plain' } })).status, 415);
    }
    assert.equal((await h.request(`${target}/claim`, { user: manager, body: {} })).status, 200);
    h.server.accounts.revokeInvite(h.dev.id, manager.invitationId);
    assert.equal((await h.request(target, { user: manager })).status, 403);
    assert.equal((await h.request(`${target}/replies`, { user: manager, body: { requestId: randomUUID(), body: '权限撤销后不可回复' } })).status, 403);
    assert.equal((await h.request(target, { user: h.dev })).data.application.canClaim, true);
    assert.equal((await h.request(`${target}/claim`, { user: h.dev, body: {} })).status, 200);
    assert.equal((await h.request(`${target}/replies`, { user: applicant, body: { requestId: randomUUID(), body: '继续沟通' } })).status, 200);
    const wrongType = type === 'management' ? 'sponsorship' : 'management';
    assert.equal((await h.request(target.replace(type, wrongType), { user: applicant })).status, 404);
  });
}
