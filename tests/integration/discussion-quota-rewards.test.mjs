import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { DiscussionStore } from '../../lib/discussions.mjs';

const PASSWORD = 'Discussion-Test!2026';
const REASON = '支持这个提议，因为它能让比赛更加公平有趣';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-discussion-rewards-'));
  const dataFile = join(directory, 'rooms.json');
  let server, origin;
  async function stop() {
    if (!server) return;
    server.closeEventStreams();
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server = null;
  }
  async function start() {
    server = await createServer({ dataFile, mengConfig: null });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
  }
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  await start();
  async function api(path, { user, body, method = body === undefined ? 'GET' : 'POST', expected = 200 } = {}) {
    const response = await fetch(origin + path, {
      method, headers: { ...(user?.cookie ? { Cookie: user.cookie } : {}), ...(user?.token ? { Authorization: `Bearer ${user.token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await response.json();
    assert.equal(response.status, expected, `${path}: ${JSON.stringify(data)}`);
    return { data, cookie: response.headers.getSetCookie().find(item => item.startsWith('zoo_account='))?.split(';')[0] };
  }
  async function register(name, inviteCode) {
    const result = await api('/api/auth/register', { body: { name, password: PASSWORD, inviteCode }, expected: 201 });
    const user = { account: result.data.account, cookie: result.cookie };
    const session = await api('/api/session', { user, body: { role: 'player' }, expected: 201 });
    user.token = session.data.token;
    return user;
  }
  const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const dev = await register('开发测试#1234', bootstrap.code);
  return {
    api, dev, register, get server() { return server; },
    ordinary(name) { return register(name, server.accounts.createInvite(dev.account.id).code); },
    profile(user) { return server.accounts.profile(user.account.id); },
    async restart() { await stop(); await start(); },
  };
}

test('self-votes remain cancellable across sessions but do not count toward five supporters or adoption rewards', async t => {
  const h = await fixture(t);
  const owner = await h.ordinary('自投作者#9400');
  const topic = (await h.api('/api/discussions', { user: owner, body: { kind: 'mechanism', title: '其他支持', animalName: '支持人数只统计其他玩家', body: '用于验证自投与真正支持者的计数保持一致。' }, expected: 201 })).data.discussion;
  const path = `/api/discussions/${topic.id}`;
  const ownVote = (await h.api(`${path}/vote`, { user: owner, body: { voted: true, reason: REASON } })).data.discussion;
  assert.equal(ownVote.voteCount, 0);
  assert.equal(ownVote.votedByMe, true);
  assert.equal(ownVote.boosts.length, 1);
  assert.equal((await h.api('/api/discussions', { user: owner })).data.items[0].voteCount, 0);
  const rotated = { ...owner, token: (await h.api('/api/session', { user: owner, body: { role: 'player' }, expected: 201 })).data.token };
  assert.equal((await h.api(`${path}/vote`, { user: rotated, body: { voted: true } })).data.discussion.voteCount, 0);
  const supporters = [h.dev];
  for (let i = 1; i <= 3; i++) supporters.push(await h.ordinary(`真实支持#940${i}`));
  for (const user of supporters) await h.api(`${path}/vote`, { user, body: { voted: true, reason: REASON } });
  const four = (await h.api(path, { user: owner })).data.discussion;
  assert.equal(four.voteCount, 4);
  assert.equal(four.timeline.supportReachedAt, null);
  assert.ok(four.expiresAt);
  const fifth = await h.ordinary('真实支持#9404');
  await h.api(`${path}/vote`, { user: fifth, body: { voted: true, reason: REASON } });
  const reached = (await h.api(path, { user: owner })).data.discussion;
  assert.equal(reached.voteCount, 5);
  assert.ok(reached.timeline.supportReachedAt);
  assert.equal(reached.expiresAt, null);
  const cancelled = (await h.api(`${path}/vote`, { user: rotated, body: { voted: false } })).data.discussion;
  assert.equal(cancelled.voteCount, 5);
  assert.equal(cancelled.votedByMe, false);
  await h.api(`${path}/vote`, { user: owner, body: { voted: true, reason: REASON } });
  await h.api(`${path}/adopt`, { user: h.dev, body: { revision: topic.revision } });
  assert.equal(h.profile(owner).collaborationStats.topicAdoptionCount, 1);
  assert.equal(h.profile(owner).collaborationStats.supportAdoptionCount, 0);
  assert.equal(h.profile(owner).discussionRewardQuota, 3);
  assert.equal(h.profile(fifth).collaborationStats.supportAdoptionCount, 1);
});

test('only developers can adopt a topic with zero supporters, retaining revision checks and author rewards', async t => {
  const h = await fixture(t);
  const owner = await h.ordinary('零票议题作者#1201');
  const manager = await h.register('管理账户#1202', h.server.accounts.createInvite(h.dev.account.id, { tier: 'management' }).code);
  const topic = (await h.api('/api/discussions', { user: owner, body: { kind: 'mechanism', title: '提前采纳', animalName: '不等待票数也可采纳', body: '用于验证开发者能直接采纳尚无支持者的议题。' }, expected: 201 })).data.discussion;
  const path = `/api/discussions/${topic.id}`;
  assert.equal(topic.voteCount, 0);
  for (const user of [owner, manager]) await h.api(`${path}/adopt`, { user, body: { revision: topic.revision, canAdoptTopics: true }, expected: 403 });
  await h.api(`${path}/adopt`, { user: h.dev, body: { revision: topic.revision + 1 }, expected: 409 });
  const accepted = (await h.api(`${path}/adopt`, { user: h.dev, body: { revision: topic.revision } })).data.discussion;
  assert.equal(accepted.status, 'accepted');
  assert.equal(accepted.voteCount, 0);
  assert.equal(accepted.timeline.supportReachedAt, null);
  assert.ok(accepted.timeline.acceptedAt);
  assert.equal(h.profile(owner).discussionRewardQuota, 3);
  assert.equal(h.profile(owner).collaborationStats.supportAdoptionCount, 0);
  await h.api(`${path}/adopt`, { user: h.dev, body: { revision: accepted.revision } });
  assert.equal(h.profile(owner).discussionRewardQuota, 3);
});

test('topic support and own adopted comments combine every three times, with author-only comment adoption and durable quota', async t => {
  const h = await fixture(t);
  const owner = await h.ordinary('议题作者#1001');
  const collaborator = await h.ordinary('协作者#1002');
  const third = await h.ordinary('第三位#1003');
  const fourth = await h.ordinary('第四位#1004');
  const fifth = await h.ordinary('第五位#1005');
  const manager = await h.register('管理员#1006', h.server.accounts.createInvite(h.dev.account.id, { tier: 'management' }).code);
  const topic = (await h.api('/api/discussions', { user: owner, body: { kind: 'mechanism', title: '积分规则', animalName: '让赛制更加公平', body: '建议补充额外的积分规则。' }, expected: 201 })).data.discussion;
  const topicPath = `/api/discussions/${topic.id}`;
  const parent = (await h.api(`${topicPath}/comments`, { user: collaborator, body: { body: '第一条完善意见' }, expected: 201 })).data.discussion.comments[0];
  const reply = (await h.api(`${topicPath}/comments`, { user: collaborator, body: { body: '第二条完善意见', parentId: parent.id }, expected: 201 })).data.discussion.comments.find(comment => comment.parentId);
  await h.api(`${topicPath}/comments/${parent.id}/vote`, { user: third, body: { direction: 'up' } });
  const parentAdopt = `${topicPath}/comments/${parent.id}/adopt`;
  await h.api(parentAdopt, { body: { revision: parent.revision, author: owner.account.name }, expected: 401 });
  await h.api(parentAdopt, { user: collaborator, body: { revision: parent.revision, author: owner.account.name, canAdopt: true }, expected: 403 });
  await h.api(parentAdopt, { user: owner, method: 'GET', expected: 405 });
  await h.api(parentAdopt, { user: owner, body: { revision: 99 }, expected: 409 });
  const parentAccepted = (await h.api(parentAdopt, { user: owner, body: { revision: parent.revision } })).data.discussion.comments.find(comment => comment.id === parent.id);
  assert.ok(parentAccepted.acceptedAt);
  assert.equal(h.profile(collaborator).inviteLimit, 0, 'one adopted comment alone does not create an invitation');
  assert.equal(h.profile(third).discussionRewardQuota, 0, 'votes supporting an adopted comment do not qualify');
  for (const user of [h.dev, collaborator, third, fourth, fifth]) await h.api(`${topicPath}/vote`, { user, body: { voted: true, reason: REASON } });
  const forgedPermissions = { revision: topic.revision, canAdoptTopics: true, inviteTier: 'developer', role: 'developer' };
  for (const user of [owner, collaborator, manager]) {
    assert.equal((await h.api(topicPath, { user })).data.discussion.canAdopt, false);
    await h.api(`${topicPath}/adopt`, { user, body: forgedPermissions, expected: 403 });
  }
  await h.api(`${topicPath}/adopt`, { user: { ...owner, token: h.dev.token }, body: forgedPermissions, expected: 403 });
  h.server.accounts.grantTutorialAchievement(manager.account.id, 'judge');
  manager.token = (await h.api('/api/session', { user: manager, body: { role: 'judge' }, expected: 201 })).data.token;
  await h.api(`${topicPath}/adopt`, { user: manager, body: forgedPermissions, expected: 403 });
  assert.equal((await h.api(topicPath, { user: h.dev })).data.discussion.canAdopt, true, 'the developer can adopt using player identity');
  const topicAccepted = (await h.api(`${topicPath}/adopt`, { user: h.dev, body: { revision: topic.revision } })).data.discussion;
  assert.equal(topicAccepted.canWithdrawAdoption, true);
  for (const user of [owner, manager]) await h.api(`${topicPath}/withdraw-adoption`, { user, body: { revision: topicAccepted.revision, canAdoptTopics: true }, expected: 403 });
  const developerInvite = h.server.accounts.createInvite(h.dev.account.id, { tier: 'developer' });
  const retiredDeveloper = await h.register('曾开发者#1007', developerInvite.code);
  assert.equal((await h.api(topicPath, { user: retiredDeveloper })).data.discussion.canWithdrawAdoption, true);
  h.server.accounts.revokeInvite(h.dev.account.id, developerInvite.id);
  assert.equal((await h.api(topicPath, { user: retiredDeveloper })).data.discussion.canWithdrawAdoption, false);
  await h.api(`${topicPath}/withdraw-adoption`, { user: retiredDeveloper, body: { revision: topicAccepted.revision }, expected: 403 });
  assert.equal(h.profile(owner).inviteLimit, 3);
  assert.equal(h.profile(collaborator).inviteLimit, 0, 'one topic support and one adopted own comment total only two');
  const pending = (await h.api(`${topicPath}/withdraw-adoption`, { user: h.dev, body: { revision: topicAccepted.revision } })).data.discussion;
  const replyAdopt = `${topicPath}/comments/${reply.id}/adopt`;
  await h.api(replyAdopt, { user: owner, body: { revision: reply.revision } });
  assert.equal(h.profile(collaborator).inviteLimit, 1, 'two adopted own comments plus one adopted support produce one invitation');
  await h.api(replyAdopt, { user: owner, body: { revision: reply.revision + 1 } });
  assert.equal(h.profile(collaborator).inviteLimit, 1, 'repeat adoption cannot count twice');
  await h.api(`${topicPath}/comments/${parent.id}/vote`, { user: third, body: { direction: 'down' } });
  await h.api(`${topicPath}/comments/${parent.id}`, { user: collaborator, method: 'DELETE', body: { revision: parentAccepted.revision }, expected: 409 });
  await h.api(`${topicPath}/vote`, { user: owner, body: { voted: true, reason: REASON } });
  await h.api(`${topicPath}/adopt`, { user: h.dev, body: { revision: pending.revision } });
  assert.equal(h.profile(owner).inviteLimit, 3, 'withdrawal and a late self-support cannot add another reward');
  const invitation = (await h.api('/api/account/invites', { user: collaborator, body: {}, expected: 201 })).data.invite;
  assert.equal(invitation.tier, 'ordinary');
  assert.equal(h.profile(collaborator).remaining, 0);
  await h.api('/api/account/invites', { user: collaborator, body: {}, expected: 403 });
  await h.restart();
  assert.equal(h.profile(owner).inviteLimit, 3);
  assert.equal(h.profile(collaborator).inviteLimit, 1);
  assert.equal(h.profile(collaborator).remaining, 0);
  const final = (await h.api(topicPath, { user: owner })).data.discussion;
  assert.ok(final.comments.find(comment => comment.id === reply.id).acceptedAt);
});

test('startup backfills historical accepted and applied topics and later registration replays fixed unclaimed rewards', async t => {
  const h = await fixture(t);
  const collaborator = await h.ordinary('历史支持者#2002');
  const existing = new DiscussionStore(h.server.accounts.db);
  const ownerName = '历史策划#2003';
  const owner = { token: 'historic-owner', name: ownerName, role: 'player' };
  const supporters = [collaborator.account.name, h.dev.account.name, '支持一#3001', '支持二#3002', '支持三#3003'];
  for (let index = 0; index < 3; index++) {
    const topic = existing.create(owner, { kind: 'mechanism', title: `历史${index}`, animalName: '历史采纳的规则', body: '补发此前的共同策划奖励。' });
    for (const name of supporters) existing.setVote(topic.id, { token: `historic-${name}`, name, role: 'player' }, true, REASON);
    h.server.accounts.db.prepare('UPDATE discussion_topics SET status = ? WHERE id = ?').run(index === 1 ? 'applied' : 'accepted', topic.id);
  }
  assert.equal(h.profile(collaborator).inviteLimit, 0);
  await h.restart();
  assert.equal(h.profile(collaborator).inviteLimit, 1);
  const oldLedgerCount = h.server.accounts.db.prepare('SELECT COUNT(*) AS count FROM account_invite_rewards').get().count;
  await h.restart();
  assert.equal(h.server.accounts.db.prepare('SELECT COUNT(*) AS count FROM account_invite_rewards').get().count, oldLedgerCount);
  const lateOwner = await h.ordinary(ownerName);
  assert.equal(lateOwner.account.inviteLimit, 9, 'new authentication immediately claims historical author rewards');
  assert.equal(h.profile(lateOwner).inviteLimit, 9);
  const achievements = h.profile(lateOwner).achievements;
  assert.ok(achievements.some(item => item.id === 'co_creator'));
});
