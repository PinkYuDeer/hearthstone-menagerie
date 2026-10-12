import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const PASSWORD = 'Achievement-Test!2026';
const REASON = '这个成就能鼓励大家贡献自己的想法并参与共同策划';
const payload = overrides => ({
  kind: 'achievement', requestType: 'new', title: '共同策划荣誉',
  animalName: '记录对赛事玩法的贡献', body: '参与策划且意见被采纳后，授予对应的共同策划成就。', ...overrides,
});

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-achievement-discussions-'));
  let server;
  async function start() {
    server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  }
  async function stop() {
    server.closeEventStreams();
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  async function api(path, { user, body, method = body === undefined ? 'GET' : 'POST', expected = 200 } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: {
        ...(user?.cookie ? { Cookie: user.cookie } : {}),
        ...(user?.token ? { Authorization: `Bearer ${user.token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await response.json();
    assert.equal(response.status, expected, `${path}: ${JSON.stringify(data)}`);
    return { data, cookie: response.headers.getSetCookie().find(item => item.startsWith('zoo_account='))?.split(';')[0] };
  }
  async function register(name, inviteCode) {
    const result = await api('/api/auth/register', { body: { name, password: PASSWORD, inviteCode }, expected: 201 });
    const user = { ...result.data.account, cookie: result.cookie };
    user.token = (await api('/api/session', { user, body: { role: 'player' }, expected: 201 })).data.token;
    return user;
  }
  const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const dev = await register('成就开发#1234', bootstrap.code);
  return {
    api, dev, get server() { return server; },
    user(name) { return register(name, server.accounts.createInvite(dev.id).code); },
    async restart() { await stop(); await start(); },
  };
}

test('authenticated achievement proposals support both subtypes, public participation and fixed adoption rewards across restart', async t => {
  const h = await fixture(t);
  const owner = await h.user('成就提议#1501');
  const supporter = await h.user('成就协作#1502');
  const late = await h.user('成就后来#1503');
  const topic = (await h.api('/api/discussions', { user: owner, body: payload({ skillName: '动物表单旧值' }), expected: 201 })).data.discussion;
  assert.equal(topic.kind, 'achievement');
  assert.equal(topic.requestType, 'new');
  assert.equal(topic.animalId, null);
  assert.equal(topic.skillName, null);
  const adjustment = (await h.api('/api/discussions', { user: owner, body: payload({ requestType: 'change', title: '调整协作荣誉' }), expected: 201 })).data.discussion;
  const path = `/api/discussions/${topic.id}`;
  const edited = (await h.api(path, { user: owner, method: 'PATCH', body: payload({ title: '共创荣誉展示', revision: topic.revision }) })).data.discussion;
  assert.equal(edited.revision, topic.revision + 1);
  const list = (await h.api('/api/discussions?kind=achievement', { user: owner })).data;
  assert.equal(list.total, 2);
  assert.equal(list.animalCount, 0);
  assert.deepEqual(list.animalFilters, []);
  for (const [requestType, expectedId] of [['new', topic.id], ['change', adjustment.id]]) {
    assert.deepEqual((await h.api(`/api/discussions?kind=achievement&requestType=${requestType}`, { user: owner })).data.items.map(item => item.id), [expectedId]);
  }
  assert.deepEqual((await h.api('/api/discussions?kind=achievement&q=' + encodeURIComponent('共创荣誉'), { user: owner })).data.items.map(item => item.id), [topic.id]);
  assert.equal((await h.api('/api/discussions?requestType=new', { user: owner })).data.total, 0, 'unqualified request subtype still filters website proposals');
  const comment = (await h.api(`${path}/comments`, { user: supporter, body: { body: '建议明确成就获奖条件并展示在个人资料。' }, expected: 201 })).data.discussion.comments[0];
  const reply = (await h.api(`${path}/comments`, { user: owner, body: { body: '可以补充个人资料的展示说明。', parentId: comment.id }, expected: 201 })).data.discussion.comments.find(item => item.parentId);
  assert.equal(reply.parentId, comment.id);
  await h.api(`${path}/comments/${comment.id}/adopt`, { user: owner, body: { revision: comment.revision } });
  const supported = (await h.api(`${path}/vote`, { user: supporter, body: { voted: true, reason: REASON } })).data.discussion;
  assert.equal(supported.voteCount, 1);
  assert.equal(supported.boosts.length, 1);
  const accepted = (await h.api(`${path}/adopt`, { user: h.dev, body: { revision: edited.revision } })).data.discussion;
  assert.equal(accepted.status, 'accepted');
  assert.equal(h.server.accounts.profile(owner.id).discussionRewardQuota, 1);
  const stats = h.server.accounts.profile(supporter.id).collaborationStats;
  assert.equal(stats.topicAdoptionCount, 0);
  assert.equal(stats.supportAdoptionCount, 1);
  assert.equal(stats.commentAdoptionCount, 1);
  const snapshot = h.server.accounts.db.prepare('SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE kind=? AND source_id=?').get('topic', topic.id).recipients_json;
  await h.api(`${path}/vote`, { user: late, body: { voted: true, reason: REASON } });
  await h.api(`${path}/comments`, { user: late, body: { body: '采纳以后继续补充建议。' }, expected: 201 });
  assert.equal(h.server.accounts.profile(late.id).collaborationStats.supportAdoptionCount, 0);
  await h.restart();
  const restored = (await h.api(path, { user: owner })).data.discussion;
  assert.equal(restored.kind, 'achievement');
  assert.equal(restored.requestType, 'new');
  assert.equal(restored.status, 'accepted');
  assert.equal(restored.voteCount, 2);
  assert.equal(restored.comments.length, 3);
  assert.equal(h.server.accounts.profile(owner.id).discussionRewardQuota, 1);
  assert.equal(h.server.accounts.profile(late.id).collaborationStats.supportAdoptionCount, 0);
  assert.equal(h.server.accounts.db.prepare('SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE kind=? AND source_id=?').get('topic', topic.id).recipients_json, snapshot);
});

test('achievement API rejects invalid subtype associations and archives expired proposals using the shared lifecycle', async t => {
  const h = await fixture(t);
  const owner = await h.user('成就校验#1601');
  for (const overrides of [
    { requestType: undefined }, { requestType: '' }, { requestType: 'invalid' },
    { animalId: 1 }, { animalName: '' }, { body: '' }, { title: '成'.repeat(81) },
  ]) await h.api('/api/discussions', { user: owner, body: payload(overrides), expected: 400 });
  const topic = (await h.api('/api/discussions', { user: owner, body: payload({ requestType: 'change' }), expected: 201 })).data.discussion;
  const path = `/api/discussions/${topic.id}`;
  h.server.accounts.db.prepare('UPDATE discussion_topics SET expires_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), topic.id);
  const expired = (await h.api(path, { user: owner })).data.discussion;
  assert.equal(expired.status, 'expired');
  assert.equal((await h.api('/api/discussions?kind=achievement', { user: owner })).data.total, 0);
  assert.equal((await h.api('/api/discussions?kind=achievement&status=expired', { user: owner })).data.total, 1);
  await h.api(`${path}/vote`, { user: owner, body: { voted: true, reason: REASON }, expected: 409 });
  await h.api(`${path}/comments`, { user: owner, body: { body: '过期以后不能直接留言。' }, expected: 409 });
  const republished = (await h.api(path, { user: owner, method: 'PATCH', body: payload({ requestType: 'change', body: '补充成就的判断条件后再次发布。', revision: expired.revision }) })).data.discussion;
  assert.equal(republished.status, 'pending');
  assert.ok(republished.expiresAt > topic.expiresAt);
});

test('mechanism API accepts new and change subtypes, defaults legacy requests and filters persisted edits', async t => {
  const h = await fixture(t);
  const owner = await h.user('机制分类#1701');
  const mechanism = overrides => ({ kind: 'mechanism', title: '轮次玩法', animalName: '丰富赛事流程', body: '提出一个具体赛事机制建议。', ...overrides });
  const legacy = (await h.api('/api/discussions', { user: owner, body: mechanism(), expected: 201 })).data.discussion;
  assert.equal(legacy.requestType, 'change');
  const addition = (await h.api('/api/discussions', { user: owner, body: mechanism({ requestType: 'new', title: '加赛玩法' }), expected: 201 })).data.discussion;
  const adjustment = (await h.api('/api/discussions', { user: owner, body: mechanism({ requestType: 'change', title: '轮次调整' }), expected: 201 })).data.discussion;
  assert.equal(addition.requestType, 'new');
  assert.equal(adjustment.requestType, 'change');
  const filtered = requestType => h.api(`/api/discussions?kind=mechanism&requestType=${requestType}`, { user: owner });
  assert.deepEqual((await filtered('new')).data.items.map(item => item.id), [addition.id]);
  assert.deepEqual(new Set((await filtered('change')).data.items.map(item => item.id)), new Set([legacy.id, adjustment.id]));
  const edited = (await h.api(`/api/discussions/${legacy.id}`, { user: owner, method: 'PATCH', body: mechanism({ requestType: 'new', title: '新的玩法', body: '明确新增玩法的效果和操作方式。', revision: legacy.revision }) })).data.discussion;
  assert.equal(edited.requestType, 'new');
  assert.equal(edited.body, '明确新增玩法的效果和操作方式。');
  for (const requestType of ['', 'invalid', 1]) {
    await h.api('/api/discussions', { user: owner, body: mechanism({ requestType }), expected: 400 });
    await h.api(`/api/discussions/${edited.id}`, { user: owner, method: 'PATCH', body: mechanism({ requestType, revision: edited.revision }), expected: 400 });
  }
  await h.api('/api/discussions?kind=mechanism&requestType=invalid', { user: owner, expected: 400 });
  await h.restart();
  const restored = (await h.api(`/api/discussions/${edited.id}`, { user: owner })).data.discussion;
  assert.equal(restored.requestType, 'new');
  assert.equal(restored.body, edited.body);
  assert.deepEqual(new Set((await filtered('new')).data.items.map(item => item.id)), new Set([addition.id, legacy.id]));
  assert.deepEqual((await filtered('change')).data.items.map(item => item.id), [adjustment.id]);
  assert.equal((await h.api('/api/discussions?requestType=new', { user: owner })).data.total, 0);
});
