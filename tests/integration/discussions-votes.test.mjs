import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from '../../server.mjs';

async function start(dataFile) {
  const server = await createServer({ authEnabled: false, dataFile });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

async function stop(server) {
  server.closeEventStreams?.();
  server.closeAllConnections?.();
  if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

test('discussion votes authenticate session identity, recover across roles, and persist across restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-discussion-votes-'));
  const dataFile = join(directory, 'rooms.json');
  let harness = await start(dataFile);
  let currentServer = harness.server;
  t.after(async () => {
    if (currentServer) await stop(currentServer);
    await rm(directory, { recursive: true, force: true });
  });
  async function api(path, { token, body, method = body === undefined ? 'GET' : 'POST', expected = 200 } = {}) {
    const response = await fetch(`${harness.base}${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const value = await response.json();
    assert.equal(response.status, expected, `${path}: ${JSON.stringify(value)}`);
    return value;
  }
  const session = (name, role) => api('/api/session', { body: { name, role }, expected: 201 });
  const original = await session('投票玩家#1000', 'player');
  const recovered = await session('投票玩家#1000', 'judge');
  const other = await session('另一位玩家#2000', 'player');
  assert.notEqual(original.token, recovered.token);
  const { discussion: topic } = await api('/api/discussions', {
    token: original.token,
    body: { kind: 'new', title: '长颈鹿', animalName: '登高望远', body: '建议一个新技能。' },
    expected: 201,
  });
  const { discussion: withComment } = await api(`/api/discussions/${topic.id}`, {
    token: other.token, body: { body: '欢迎提出意见' }, expected: 201,
  });
  const comment = withComment.comments[0];
  const votePath = `/api/discussions/${topic.id}/vote`;
  const commentVotePath = `/api/discussions/${topic.id}/comments/${comment.id}/vote`;
  const forged = { name: original.name, token: original.token, voter_name: original.name, voter_identity: original.name };
  await api(votePath, { body: { voted: true, reason: '这个提议会让比赛更有趣也更加公平', ...forged }, expected: 401 });
  await api(commentVotePath, { body: { direction: 'up', ...forged }, expected: 401 });
  await api(votePath, { token: 'missing-session', body: { voted: true, reason: '这个提议会让比赛更有趣也更加公平' }, expected: 401 });
  await api(commentVotePath, { token: 'missing-session', body: { direction: 'up' }, expected: 401 });

  for (const reason of [undefined, '太短', '十'.repeat(10), '理由'.repeat(1001)]) {
    await api(votePath, { token: original.token, body: { voted: true, reason }, expected: 400 });
  }
  const unchanged = (await api(`/api/discussions/${topic.id}`, { token: original.token })).discussion;
  assert.equal(unchanged.voteCount, 0);
  assert.equal(unchanged.commentCount, 1, 'failed votes leave no explanation behind');
  assert.equal((await api(votePath, { token: original.token, body: { voted: true, reason: '这个提议会让比赛更有趣也更加公平' } })).discussion.voteCount, 0);
  const retried = await Promise.all([original, recovered].map(identity => api(votePath, {
    token: identity.token, body: { voted: true, reason: '这个提议会让比赛更有趣也更加公平' },
  })));
  for (const result of retried) {
    assert.equal(result.discussion.voteCount, 0);
    assert.equal(result.discussion.votedByMe, true);
    assert.equal(result.discussion.boosts.length, 1, 'parallel retries never duplicate the explanation');
  }
  await api(votePath, { token: original.token, body: { voted: 'yes' }, expected: 400 });
  assert.equal((await api(votePath, { token: other.token, body: { voted: true, reason: '这个提议会让比赛更有趣也更加公平', ...forged } })).discussion.voteCount, 1);

  await api(commentVotePath, { token: original.token, body: { direction: 'up' } });
  const repeatedComment = (await api(commentVotePath, { token: recovered.token, body: { direction: 'up' } })).discussion.comments[0];
  assert.equal(repeatedComment.upVoteCount, 1);
  assert.equal(repeatedComment.votedDirection, 'up');
  const reversed = (await api(commentVotePath, { token: recovered.token, body: { direction: 'down' } })).discussion.comments[0];
  assert.equal(reversed.upVoteCount, 0);
  assert.equal(reversed.downVoteCount, 1);
  await api(commentVotePath, { token: original.token, body: { direction: 'unknown' }, expected: 400 });
  await api(commentVotePath, { token: original.token, body: {}, expected: 400 });
  const otherVote = (await api(commentVotePath, { token: other.token, body: { direction: 'up', ...forged } })).discussion.comments[0];
  assert.equal(otherVote.downVoteCount, 1);
  assert.equal(otherVote.upVoteCount, 1);
  assert.equal(otherVote.votedDirection, 'up');
  const beforeRestart = (await api(`/api/discussions/${topic.id}`, { token: recovered.token })).discussion;
  assert.equal(beforeRestart.votedByMe, true);
  assert.equal(beforeRestart.comments[0].votedDirection, 'down');
  assert.equal((await api('/api/discussions', { token: recovered.token })).items[0].votedByMe, true);

  await stop(harness.server);
  currentServer = null;
  harness = await start(dataFile);
  currentServer = harness.server;
  const newSession = await session('投票玩家#1000', 'player');
  const persisted = (await api(`/api/discussions/${topic.id}`, { token: newSession.token })).discussion;
  assert.equal(persisted.voteCount, 1);
  assert.equal(persisted.votedByMe, true);
  const explanations = persisted.boosts.filter(item => item.body === '这个提议会让比赛更有趣也更加公平');
  assert.equal(explanations.length, 2);
  assert.deepEqual(explanations.map(item => item.author.name).sort(), [original.name, other.name].sort());
  assert.equal(persisted.commentCount, 1);
  assert.equal(persisted.comments[0].upVoteCount, 1);
  assert.equal(persisted.comments[0].downVoteCount, 1);
  assert.equal(persisted.comments[0].votedDirection, 'down');
  assert.equal((await api(votePath, { token: newSession.token, body: { voted: true, reason: '这个提议会让比赛更有趣也更加公平' } })).discussion.voteCount, 1);
  assert.equal((await api(commentVotePath, { token: newSession.token, body: { direction: 'down' } })).discussion.comments[0].downVoteCount, 1);
  const withdrawnSupport = (await api(votePath, { token: newSession.token, body: { voted: false } })).discussion;
  assert.equal(withdrawnSupport.voteCount, 1);
  assert.deepEqual(withdrawnSupport.boosts.map(boost => boost.author.name), [other.name], 'only the still-supported reason remains');
  assert.equal((await api(`/api/discussions/${topic.id}`, { token: original.token })).discussion.votedByMe, false);
  await api(commentVotePath, { token: newSession.token, body: { direction: null } });
  const cancelled = (await api(commentVotePath, { token: recovered.token, body: { direction: null } })).discussion.comments[0];
  assert.equal(cancelled.votedDirection, null);
  assert.equal(cancelled.upVoteCount, 1);
  assert.equal(cancelled.downVoteCount, 0);
  await stop(harness.server);
  currentServer = null;
  const db = new DatabaseSync(`${dataFile}.sqlite`);
  try {
    assert.deepEqual({ ...db.prepare('SELECT voter_identity, voter_name FROM discussion_votes').get() }, {
      voter_identity: other.name, voter_name: other.name,
    });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_boosts').get().n, 1);
    assert.deepEqual({ ...db.prepare('SELECT voter_identity, voter_name, direction FROM discussion_comment_votes').get() }, {
      voter_identity: other.name, voter_name: other.name, direction: 1,
    });
  } finally {
    db.close();
  }
});

test('legacy vote retries keep support and its Boost until explicitly cancelled', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-discussion-legacy-vote-'));
  const harness = await start(join(directory, 'rooms.json'));
  t.after(async () => {
    await stop(harness.server);
    await rm(directory, { recursive: true, force: true });
  });
  const headers = { 'content-type': 'application/json' };
  async function identity(name, role) {
    const response = await fetch(`${harness.base}/api/session`, { method: 'POST', headers, body: JSON.stringify({ name, role }) });
    assert.equal(response.status, 201);
    return response.json();
  }
  const owner = await identity('议题作者#2000', 'player');
  const original = await identity('旧页面用户#1000', 'player');
  const recovered = await identity('旧页面用户#1000', 'judge');
  const response = await fetch(`${harness.base}/api/discussions`, {
    method: 'POST', headers: { ...headers, authorization: `Bearer ${owner.token}` },
    body: JSON.stringify({ kind: 'new', title: '斑马', animalName: '黑白分明', body: '支持旧页面' }),
  });
  assert.equal(response.status, 201);
  const { discussion } = await response.json();
  async function vote(token, payload, expected = 200) {
    const result = await fetch(`${harness.base}/api/discussions/${discussion.id}/vote`, { method: 'POST', headers: { ...headers, authorization: `Bearer ${token}` }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
    assert.equal(result.status, expected);
    return (await result.json()).discussion;
  }
  await vote(original.token, undefined, 400);
  const supported = await vote(original.token, { reason: '这个动物让玩法更有趣而且丰富选择' });
  assert.equal(supported.voteCount, 1);
  assert.equal(supported.votedByMe, true);
  assert.equal(supported.boosts.length, 1);
  const retries = await Promise.all([
    vote(original.token, { reason: '这个动物让玩法更有趣而且丰富选择' }),
    vote(recovered.token),
    vote(original.token, {}),
  ]);
  for (const retried of retries) {
    assert.equal(retried.voteCount, 1, 'requests without voted cannot withdraw existing support');
    assert.equal(retried.votedByMe, true);
    assert.equal(retried.boosts.length, 1, 'legacy retries do not duplicate the Boost');
    assert.deepEqual(retried.boosts, supported.boosts, 'legacy retries preserve the current reason, ID and publication time');
    assert.equal(retried.updatedAt, supported.updatedAt, 'retries are idempotent');
  }
  const cancelled = await vote(recovered.token, { voted: false });
  assert.equal(cancelled.voteCount, 0);
  assert.equal(cancelled.votedByMe, false);
  assert.deepEqual(cancelled.boosts, [], 'explicit withdrawal removes the current explanation');
  await vote(original.token, undefined, 400);
  const newReason = '再次考虑后这个动物能让阵容选择更加丰富';
  const renewed = await vote(original.token, { voted: true, reason: newReason });
  assert.equal(renewed.voteCount, 1);
  assert.equal(renewed.boosts.length, 1);
  assert.equal(renewed.boosts[0].body, newReason);
  assert.notEqual(renewed.boosts[0].id, supported.boosts[0].id);
  assert.ok(renewed.boosts[0].createdAt > supported.boosts[0].createdAt);
  const repeated = await vote(recovered.token, { voted: true, reason: '重复请求的新理由不应替换已经发布的理由' });
  assert.deepEqual(repeated.boosts, renewed.boosts);
  assert.deepEqual((await vote(recovered.token, { voted: false })).boosts, []);
  assert.deepEqual((await vote(original.token, { voted: false })).boosts, []);
});

test('mechanism topics support authenticated API edits, votes, replies and restart persistence', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-discussion-mechanism-'));
  const dataFile = join(directory, 'rooms.json');
  let harness = await start(dataFile);
  t.after(async () => {
    await stop(harness.server);
    await rm(directory, { recursive: true, force: true });
  });
  async function api(path, { token, body, method = body === undefined ? 'GET' : 'POST', expected = 200 } = {}) {
    const response = await fetch(`${harness.base}${path}`, {
      method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  }
  const identity = await api('/api/session', { body: { name: '机制提议人#1000', role: 'player' }, expected: 201 });
  const payload = { kind: 'mechanism', title: '积分规则', animalName: '调整基础积分', body: '完整建议\n以及补充说明' };
  await api('/api/discussions', { body: payload, expected: 401 });
  await api('/api/discussions', { token: identity.token, body: { ...payload, title: '超过五字标题' }, expected: 400 });
  const { discussion: created } = await api('/api/discussions', { token: identity.token, body: payload, expected: 201 });
  const path = `/api/discussions/${created.id}`;
  assert.equal(created.animalId, null);
  const { discussion: edited } = await api(path, { token: identity.token, method: 'PATCH', body: { ...payload, title: '抽签流程', revision: 1 } });
  assert.equal(edited.title, '抽签流程');
  const { discussion: withComment } = await api(path, { token: identity.token, body: { body: '赞同改进' }, expected: 201 });
  await api(path, { token: identity.token, body: { body: '补充意见', parentId: withComment.comments[0].id }, expected: 201 });
  await api(`${path}/vote`, { token: identity.token, body: { voted: true, reason: '这个提议会让比赛更有趣也更加公平' } });
  const list = await api('/api/discussions?kind=mechanism');
  assert.equal(list.total, 1);
  assert.equal(list.animalCount, 0);
  assert.deepEqual(list.animalFilters, []);
  await stop(harness.server);
  harness = await start(dataFile);
  const recovered = await api('/api/session', { body: { name: '机制提议人#1000', role: 'judge' }, expected: 201 });
  const { discussion: restored } = await api(path, { token: recovered.token });
  assert.equal(restored.kind, 'mechanism');
  assert.equal(restored.canEdit, true);
  assert.equal(restored.voteCount, 0);
  assert.equal(restored.comments.length, 2);
  assert.equal(restored.boosts.length, 1);
  assert.equal(restored.comments.filter(comment => comment.parentId).length, 1);
  await api(path, { token: recovered.token, method: 'DELETE', body: { revision: restored.revision } });
  await api(path, { expected: 404 });
});
