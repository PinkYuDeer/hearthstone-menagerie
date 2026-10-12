import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const PERIOD = 14 * 24 * 60 * 60 * 1000;
const proposal = { kind: 'website', requestType: 'change', title: '优化议事厅的页面展示', animalName: '让议题更加容易发现', body: '建议完善议题的展示方式，让大家更方便参与策划。' };

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-discussion-expiry-'));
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
    server = await createServer({ authEnabled: false, dataFile, mengConfig: null });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
  }
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  await start();
  async function api(path, { token, body, method = body === undefined ? 'GET' : 'POST', expected = 200 } = {}) {
    const response = await fetch(origin + path, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json();
    assert.equal(response.status, expected, `${path}: ${JSON.stringify(result)}`);
    return result;
  }
  const identity = async name => (await api('/api/session', { body: { name, role: 'player' }, expected: 201 })).token;
  return { api, identity, get db() { return server.accounts.db; }, async restart() { await stop(); await start(); } };
}

test('HTTP expiry archives a topic, blocks stale interactions, and lets its author republish without losing votes or comments', async t => {
  const h = await fixture(t);
  const owner = await h.identity('议题作者#9101');
  const visitor = await h.identity('议题读者#9102');
  const topic = (await h.api('/api/discussions', { token: owner, body: proposal, expected: 201 })).discussion;
  const path = `/api/discussions/${topic.id}`;
  assert.equal(Date.parse(topic.expiresAt) - Date.parse(topic.publishedAt), PERIOD);
  assert.equal((await h.api(path, { token: visitor })).discussion.expiresAt, null);
  assert.equal((await h.api(path)).discussion.expiresAt, null);
  const populated = (await h.api(`${path}/comments`, { token: visitor, body: { body: '希望能够保留之前的留言。' }, expected: 201 })).discussion;
  const comment = populated.comments[0];
  await h.api(`${path}/comments/${comment.id}/vote`, { token: owner, body: { direction: 'up' } });
  await h.api(`${path}/vote`, { token: visitor, body: { voted: true, reason: '这个调整让大家参与策划更加方便。' } });
  const deadline = new Date(Date.now() - 1000).toISOString();
  h.db.prepare('UPDATE discussion_topics SET expires_at = ? WHERE id = ?').run(deadline, topic.id);
  await h.api(`${path}/vote`, { token: owner, body: { voted: true, reason: '现在已经超过支持期限，不能再计票。' }, expected: 409 });
  const expired = (await h.api(path, { token: owner })).discussion;
  assert.equal(expired.status, 'expired');
  assert.equal(expired.expiredAt, deadline);
  assert.equal(expired.expiresAt, null);
  assert.equal(expired.revision, topic.revision + 1);
  assert.equal(expired.voteCount, 1);
  assert.equal(expired.comments[0].upVoteCount, 1);
  assert.equal(expired.boosts.length, 1);
  const regular = await h.api('/api/discussions', { token: owner });
  assert.equal(regular.total, 0);
  assert.equal(regular.statusCounts.expired, 1);
  const archive = await h.api('/api/discussions?status=expired', { token: owner });
  assert.equal(archive.total, 1);
  assert.equal(archive.items[0].canEdit, true);
  await h.api(`${path}/comments`, { token: visitor, body: { body: '到期后不能再发新评论。' }, expected: 409 });
  await h.api(`${path}/comments/${comment.id}/vote`, { token: owner, body: { direction: 'down' }, expected: 409 });
  await h.api(path, { token: visitor, method: 'PATCH', body: { ...proposal, body: '别人不能重新发布作者的议题。', revision: expired.revision }, expected: 403 });
  const recoveredOwner = await h.identity('议题作者#9101');
  await h.api(path, { token: recoveredOwner, method: 'PATCH', body: { ...proposal, body: '作者已补充了更具体的展示建议。', revision: topic.revision }, expected: 409 });
  const before = Date.now();
  const renewed = (await h.api(path, { token: recoveredOwner, method: 'PATCH', body: { ...proposal, body: '作者已补充了更具体的展示建议。', revision: expired.revision } })).discussion;
  assert.equal(renewed.status, 'pending');
  assert.equal(renewed.expiredAt, null);
  assert.equal(renewed.createdAt, topic.createdAt);
  assert.ok(Date.parse(renewed.publishedAt) >= before);
  assert.equal(Date.parse(renewed.expiresAt) - Date.parse(renewed.publishedAt), PERIOD);
  assert.equal(renewed.voteCount, expired.voteCount);
  assert.deepEqual(renewed.comments.map(({ canAdopt, ...item }) => item), expired.comments.map(({ canAdopt, ...item }) => item));
  assert.deepEqual(renewed.boosts, expired.boosts);
  assert.equal((await h.api('/api/discussions', { token: recoveredOwner })).items[0].id, topic.id);
  assert.equal((await h.api('/api/discussions?status=expired')).total, 0);
  await h.restart();
  const reconnected = await h.identity('议题作者#9101');
  const persisted = (await h.api(path, { token: reconnected })).discussion;
  assert.equal(persisted.expiresAt, renewed.expiresAt, 'restart must not renew the publication period');
  assert.equal(persisted.publishedAt, renewed.publishedAt);
  assert.equal(persisted.comments.length, 1);
});

test('reaching five supporters permanently removes the expiry countdown even if a vote is later withdrawn', async t => {
  const h = await fixture(t);
  const owner = await h.identity('持续议题#9200');
  const topic = (await h.api('/api/discussions', { token: owner, body: proposal, expected: 201 })).discussion;
  const path = `/api/discussions/${topic.id}`;
  const voters = [];
  for (let i = 1; i <= 5; i++) {
    const token = await h.identity(`支持者#920${i}`);
    voters.push(token);
    await h.api(`${path}/vote`, { token, body: { voted: true, reason: '这个调整能让议事厅的体验更加顺畅。' } });
  }
  const reached = (await h.api(path, { token: owner })).discussion;
  assert.ok(reached.timeline.supportReachedAt);
  assert.equal(reached.expiresAt, null);
  await h.api(`${path}/vote`, { token: voters[0], body: { voted: false } });
  h.db.prepare('UPDATE discussion_topics SET expires_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', topic.id);
  await h.restart();
  const newOwner = await h.identity('持续议题#9200');
  const current = (await h.api(path, { token: newOwner })).discussion;
  assert.equal(current.status, 'pending');
  assert.equal(current.voteCount, 4);
  assert.equal(current.timeline.supportReachedAt, reached.timeline.supportReachedAt);
  assert.equal(current.expiresAt, null);
  assert.equal((await h.api('/api/discussions')).total, 1);
});
