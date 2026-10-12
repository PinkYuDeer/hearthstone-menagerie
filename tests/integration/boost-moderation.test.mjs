import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const PASSWORD = 'Boost-Moderation!2026';
const REASON = '这个提议能补充玩家选择空间，让每局比赛更加有趣';
const DELETION_REASON = '支持理由没有说明自己的思考，移除灌水支持';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-boost-moderation-'));
  const server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeEventStreams();
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(directory, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function api(path, { user, body, method = body === undefined ? 'GET' : 'POST', headers = {}, expected = 200 } = {}) {
    const response = await fetch(origin + path, {
      method,
      headers: {
        ...(user?.cookie ? { Cookie: user.cookie } : {}),
        ...(user?.token ? { Authorization: `Bearer ${user.token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await response.json();
    assert.equal(response.status, expected, `${path}: ${JSON.stringify(data)}`);
    return { data, cookie: response.headers.getSetCookie().find(value => value.startsWith('zoo_account='))?.split(';')[0] };
  }
  async function register(name, inviteCode) {
    const result = await api('/api/auth/register', { body: { name, password: PASSWORD, inviteCode }, expected: 201 });
    const user = { ...result.data.account, cookie: result.cookie };
    const session = await api('/api/session', { user, body: { role: 'player' }, expected: 201 });
    user.token = session.data.token;
    return user;
  }
  const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const dev = await register('开发审核#1234', bootstrap.code);
  return {
    api, dev, server,
    user(name, tier = 'ordinary') { return register(name, server.accounts.createInvite(dev.id, { tier }).code); },
    async topic(owner, title = '支持理由') {
      return (await api('/api/discussions', { user: owner, body: {
        kind: 'mechanism', title, animalName: '支持前说说自己的思考', body: '验证议题的支持理由、权限和撤回保持一致。',
      }, expected: 201 })).data.discussion;
    },
  };
}

test('Boost moderation uses current account privileges, rejects forged roles and requires a reason', async t => {
  const h = await fixture(t);
  const owner = await h.user('议题作者#8101');
  const manager = await h.user('管理审核#8102', 'management');
  const supporter = await h.user('支持玩家#8103');
  const sponsor = await h.user('赞助玩家#8104', 'sponsor');
  const beta = await h.user('内测玩家#8105', 'beta');
  const topic = await h.topic(owner);
  const path = `/api/discussions/${topic.id}`;
  const supported = (await h.api(`${path}/vote`, { user: supporter, body: { voted: true, reason: REASON } })).data.discussion;
  const boost = supported.boosts[0];
  const boostPath = `${path}/boosts/${boost.id}`;
  assert.equal(supported.voteCount, 1);
  for (const user of [owner, supporter, sponsor, beta]) {
    assert.equal((await h.api(path, { user })).data.discussion.boosts[0].canModerate, false);
    await h.api(boostPath, { user, method: 'DELETE', body: {
      reason: DELETION_REASON, canModerateDiscussions: true, inviteTier: 'developer', role: 'developer',
    }, headers: { 'X-Invite-Tier': 'developer', 'X-Role': 'management' }, expected: 403 });
  }
  await h.api(path, { expected: 401 });
  for (const user of [h.dev, manager]) {
    assert.equal((await h.api(path, { user })).data.discussion.boosts[0].canModerate, true);
  }
  await h.api(boostPath, { method: 'DELETE', body: { reason: DELETION_REASON }, expected: 401 });
  await h.api(boostPath, { user: { ...supporter, token: h.dev.token }, method: 'DELETE', body: { reason: DELETION_REASON }, expected: 403 });
  h.server.accounts.grantTutorialAchievement(owner.id, 'judge');
  const judge = { ...owner, token: (await h.api('/api/session', { user: owner, body: { role: 'judge' }, expected: 201 })).data.token };
  await h.api(boostPath, { user: judge, method: 'DELETE', body: { reason: DELETION_REASON }, expected: 403 });
  for (const reason of [undefined, '', '   ', '字'.repeat(1001)]) {
    await h.api(boostPath, { user: manager, method: 'DELETE', body: { reason }, expected: 400 });
  }
  await h.api(boostPath, { user: manager, method: 'POST', body: { reason: DELETION_REASON }, expected: 405 });
  await h.api(`${path}/boosts/invalid`, { user: manager, method: 'DELETE', body: { reason: DELETION_REASON }, expected: 404 });
  assert.equal(h.server.accounts.db.prepare('SELECT COUNT(*) AS n FROM discussion_moderation_logs').get().n, 0);
  const removed = (await h.api(boostPath, { user: manager, method: 'DELETE', body: { reason: DELETION_REASON } })).data.discussion;
  assert.equal(removed.voteCount, 0);
  assert.deepEqual(removed.boosts, []);
  assert.equal((await h.api(path, { user: supporter })).data.discussion.votedByMe, false);
  const notice = (await h.api('/api/account/notifications', { user: supporter })).data.items.filter(item => item.kind === 'moderation');
  assert.equal(notice.length, 1);
  assert.match(notice[0].body, /自己的思考/);
  assert.equal(notice[0].url, `/discussions?topic=${topic.id}`);
  const audit = h.server.accounts.db.prepare('SELECT * FROM discussion_moderation_logs').get();
  assert.equal(audit.object_type, 'boost');
  assert.equal(audit.object_id, boost.id);
  assert.equal(audit.actor_name, manager.name);
  assert.equal(audit.original_author, supporter.name);
  assert.equal(audit.original_body, REASON);
  assert.equal(audit.reason, DELETION_REASON);
  await h.api(boostPath, { user: manager, method: 'DELETE', body: { reason: DELETION_REASON }, expected: 404 });
  assert.equal(h.server.accounts.db.prepare('SELECT COUNT(*) AS n FROM discussion_moderation_logs').get().n, 1);

  const resupported = (await h.api(`${path}/vote`, { user: supporter, body: { voted: true, reason: '重新支持是因为我想到了这个规则可以改进的实际场景' } })).data.discussion;
  assert.notEqual(resupported.boosts[0].id, boost.id);
  await h.api(boostPath, { user: manager, method: 'DELETE', body: { reason: DELETION_REASON }, expected: 404 });
  const otherTopic = await h.topic(owner, '另个议题');
  await h.api(`/api/discussions/${otherTopic.id}/boosts/${resupported.boosts[0].id}`, { user: h.dev, method: 'DELETE', body: { reason: DELETION_REASON }, expected: 404 });
  assert.equal((await h.api(path, { user: owner })).data.discussion.voteCount, 1);
  await h.api(`${path}/boosts/${resupported.boosts[0].id}`, { user: h.dev, method: 'DELETE', body: { reason: DELETION_REASON } });
  assert.equal((await h.api(path, { user: owner })).data.discussion.voteCount, 0);
});

test('moderating a frozen topic removes abusive support without changing adoption or earned rewards', async t => {
  const h = await fixture(t);
  const owner = await h.user('冻结作者#8201');
  const supporter = await h.user('冻结支持#8202');
  const manager = await h.user('冻结管理#8203', 'management');
  for (const status of ['accepted', 'applied']) {
    const topic = await h.topic(owner, status === 'accepted' ? '已采纳' : '已应用');
    const path = `/api/discussions/${topic.id}`;
    const supported = (await h.api(`${path}/vote`, { user: supporter, body: { voted: true, reason: REASON } })).data.discussion;
    const accepted = (await h.api(`${path}/adopt`, { user: h.dev, body: { revision: topic.revision } })).data.discussion;
    if (status === 'applied') h.server.accounts.db.prepare("UPDATE discussion_topics SET status='applied', applied_at=? WHERE id=?").run(new Date().toISOString(), topic.id);
    const rewardBefore = h.server.accounts.profile(supporter.id).collaborationStats.supportAdoptionCount;
    const snapshotBefore = h.server.accounts.db.prepare('SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE kind=? AND source_id=?').get('topic', topic.id).recipients_json;
    const moderated = (await h.api(`${path}/boosts/${supported.boosts[0].id}`, { user: manager, method: 'DELETE', body: { reason: DELETION_REASON } })).data.discussion;
    assert.equal(moderated.status, status);
    assert.equal(moderated.revision, accepted.revision);
    assert.equal(moderated.timeline.acceptedAt, accepted.timeline.acceptedAt);
    assert.equal(moderated.voteCount, 0);
    assert.deepEqual(moderated.boosts, []);
    assert.equal(h.server.accounts.profile(supporter.id).collaborationStats.supportAdoptionCount, rewardBefore);
    assert.equal(h.server.accounts.db.prepare('SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE kind=? AND source_id=?').get('topic', topic.id).recipients_json, snapshotBefore);
    assert.equal((await h.api(path, { user: supporter })).data.discussion.votedByMe, false);
  }
});

test('revoked moderator permissions are enforced immediately for previously created sessions', async t => {
  const h = await fixture(t);
  const owner = await h.user('权限作者#8301');
  const supporter = await h.user('权限支持#8302');
  const invite = h.server.accounts.createInvite(h.dev.id, { tier: 'management' });
  const result = await h.api('/api/auth/register', { body: { name: '退休管理#8303', password: PASSWORD, inviteCode: invite.code }, expected: 201 });
  const manager = { ...result.data.account, cookie: result.cookie };
  manager.token = (await h.api('/api/session', { user: manager, body: { role: 'player' }, expected: 201 })).data.token;
  const topic = await h.topic(owner);
  const path = `/api/discussions/${topic.id}`;
  const boost = (await h.api(`${path}/vote`, { user: supporter, body: { voted: true, reason: REASON } })).data.discussion.boosts[0];
  assert.equal((await h.api(path, { user: manager })).data.discussion.boosts[0].canModerate, true);
  h.server.accounts.revokeInvite(h.dev.id, invite.id);
  assert.equal((await h.api(path, { user: manager })).data.discussion.boosts[0].canModerate, false);
  await h.api(`${path}/boosts/${boost.id}`, { user: manager, method: 'DELETE', body: { reason: DELETION_REASON }, expected: 403 });
  assert.equal((await h.api(path, { user: owner })).data.discussion.voteCount, 1);
});

test('support reasons reject consecutive punctuation before creating either a vote or Boost', async t => {
  const h = await fixture(t);
  const owner = await h.user('格式作者#8401');
  const supporter = await h.user('格式支持#8402');
  const topic = await h.topic(owner);
  const path = `/api/discussions/${topic.id}`;
  for (const reason of [
    '这个提议会让比赛更加公平！！值得支持',
    '这个提议会让比赛更加公平?!值得支持',
    '这个提议会让比赛更加公平……值得支持',
    '这个提议会让比赛更加公平，，值得支持',
  ]) {
    await h.api(`${path}/vote`, { user: supporter, body: { voted: true, reason }, expected: 400 });
    const unchanged = (await h.api(path, { user: supporter })).data.discussion;
    assert.equal(unchanged.voteCount, 0);
    assert.equal(unchanged.votedByMe, false);
    assert.deepEqual(unchanged.boosts, []);
  }
  const valid = (await h.api(`${path}/vote`, { user: supporter, body: { voted: true, reason: '这个规则保留了自由选择，也减少争议。所以我支持加入。' } })).data.discussion;
  assert.equal(valid.voteCount, 1);
  assert.equal(valid.boosts.length, 1);
});

test('Boost moderation removes a five-supporter milestone only below five and re-support creates a fresh milestone', async t => {
  const h = await fixture(t);
  const owner = await h.user('节点作者#8501');
  const manager = await h.user('节点管理#8502', 'management');
  const supporters = [];
  for (let index = 0; index < 6; index++) supporters.push(await h.user(`节点支持${index}#850${index + 3}`));
  for (const status of ['pending', 'accepted', 'applied']) {
    const topic = await h.topic(owner, `${status === 'pending' ? '待应用' : status === 'accepted' ? '已采纳' : '已应用'}节点`);
    const path = `/api/discussions/${topic.id}`;
    for (const user of supporters) await h.api(`${path}/vote`, { user, body: { voted: true, reason: REASON } });
    if (status !== 'pending') await h.api(`${path}/adopt`, { user: h.dev, body: { revision: topic.revision } });
    if (status === 'applied') h.server.accounts.db.prepare("UPDATE discussion_topics SET status='applied', applied_at=? WHERE id=?").run(new Date().toISOString(), topic.id);
    const original = (await h.api(path, { user: manager })).data.discussion;
    const publishedExpiry = h.server.accounts.db.prepare('SELECT expires_at FROM discussion_topics WHERE id=?').get(topic.id).expires_at;
    assert.equal(original.voteCount, 6);
    assert.ok(original.timeline.supportReachedAt);
    const snapshot = status === 'pending' ? null : h.server.accounts.db.prepare('SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE kind=? AND source_id=?').get('topic', topic.id).recipients_json;
    const rewardCounts = supporters.map(user => h.server.accounts.profile(user.id).collaborationStats.supportAdoptionCount);
    const first = original.boosts.find(boost => boost.author.name === supporters[0].name);
    const five = (await h.api(`${path}/boosts/${first.id}`, { user: manager, method: 'DELETE', body: { reason: DELETION_REASON } })).data.discussion;
    assert.equal(five.voteCount, 5);
    assert.equal(five.timeline.supportReachedAt, original.timeline.supportReachedAt, 'six to five retains the original milestone');
    const second = five.boosts.find(boost => boost.author.name === supporters[1].name);
    const four = (await h.api(`${path}/boosts/${second.id}`, { user: manager, method: 'DELETE', body: { reason: DELETION_REASON } })).data.discussion;
    assert.equal(four.voteCount, 4);
    assert.equal(four.timeline.supportReachedAt, null, 'five to four removes the milestone');
    assert.equal(four.status, status);
    assert.equal(four.timeline.acceptedAt, original.timeline.acceptedAt);
    assert.equal(four.timeline.appliedAt, original.timeline.appliedAt);
    assert.equal(four.revision, original.revision);
    assert.deepEqual(supporters.map(user => h.server.accounts.profile(user.id).collaborationStats.supportAdoptionCount), rewardCounts);
    if (status === 'pending') {
      assert.equal((await h.api(path, { user: owner })).data.discussion.expiresAt, publishedExpiry, 'the original publication deadline resumes');
      const restored = (await h.api(`${path}/vote`, { user: supporters[1], body: { voted: true, reason: '重新支持是因为我补充了这个规则的实际作用和体验依据' } })).data.discussion;
      assert.equal(restored.voteCount, 5);
      assert.ok(restored.timeline.supportReachedAt > original.timeline.supportReachedAt, 'new support establishes a later milestone');
      assert.equal(restored.expiresAt, null);
    } else {
      assert.equal(h.server.accounts.db.prepare('SELECT recipients_json FROM discussion_adoption_reward_snapshots WHERE kind=? AND source_id=?').get('topic', topic.id).recipients_json, snapshot);
    }
  }

  const oldTopic = await h.topic(owner, '到期节点');
  const oldPath = `/api/discussions/${oldTopic.id}`;
  for (const user of supporters.slice(0, 5)) await h.api(`${oldPath}/vote`, { user, body: { voted: true, reason: REASON } });
  const oldSupported = (await h.api(oldPath, { user: manager })).data.discussion;
  const expiredAt = new Date(Date.now() - 1000).toISOString();
  h.server.accounts.db.prepare('UPDATE discussion_topics SET expires_at=? WHERE id=?').run(expiredAt, oldTopic.id);
  const expired = (await h.api(`${oldPath}/boosts/${oldSupported.boosts[0].id}`, { user: manager, method: 'DELETE', body: { reason: DELETION_REASON } })).data.discussion;
  assert.equal(expired.voteCount, 4);
  assert.equal(expired.timeline.supportReachedAt, null);
  assert.equal(expired.status, 'expired');
  assert.equal(expired.expiredAt, expiredAt);
});
