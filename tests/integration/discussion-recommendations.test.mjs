import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const proposal = overrides => ({ kind: 'new', title: '推荐议题', animalName: '推荐内容介绍', body: '推荐的正文说明', ...overrides });
const selectedPath = ids => '/api/discussions?recommendations=selected' + ids.map(id => `&recommendationId=${encodeURIComponent(id)}`).join('');

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-discussion-recommendations-'));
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
    const result = await api('/api/auth/register', { body: { name, password: 'Recommendation-Test!2026', inviteCode }, expected: 201 });
    const user = { ...result.data.account, cookie: result.cookie };
    user.token = (await api('/api/session', { user, body: { role: 'player' }, expected: 201 })).data.token;
    return user;
  }
  const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const dev = await register('推荐开发#1234', bootstrap.code);
  const owner = await register('推荐作者#1234', server.accounts.createInvite(dev.id).code);
  return {
    api, dev, owner, get db() { return server.accounts.db; },
    async create(body) { return (await api('/api/discussions', { user: owner, body, expected: 201 })).data.discussion; },
    async list(path = '/api/discussions', user = owner) { return (await api(path, { user })).data; },
    async restart() { await stop(); await start(); },
  };
}

test('HTTP random recommendations include only globally pending topics while the main list paginates by twelve', async t => {
  const h = await fixture(t);
  const topics = [];
  for (let i = 0; i < 15; i++) topics.push(await h.create(proposal({ title: `待应用 ${i}` })));
  for (const [index, status] of ['accepted', 'applied', 'expired'].entries()) {
    h.db.prepare('UPDATE discussion_topics SET status = ? WHERE id = ?').run(status, topics[index].id);
  }
  h.db.prepare('UPDATE discussion_topics SET expires_at = ? WHERE id = ?').run(new Date(0).toISOString(), topics[3].id);
  const first = await h.list();
  assert.equal(first.limit, 12);
  assert.equal(first.items.length, 12);
  assert.equal(first.total, 13);
  assert.equal(first.pageCount, 2);
  assert.equal(Object.hasOwn(first, 'recommendations'), false);
  const second = await h.list('/api/discussions?page=2');
  assert.equal(second.items.length, 1);
  assert.equal(new Set([...first.items, ...second.items].map(item => item.id)).size, 13);
  const filtered = await h.list('/api/discussions?recommendations=random&status=applied&kind=achievement&q=unmatched&page=999&limit=1');
  assert.equal(filtered.items.length, 0);
  assert.equal(filtered.total, 0);
  assert.equal(filtered.recommendations.length, 4);
  assert.equal(new Set(filtered.recommendations.map(item => item.id)).size, 4);
  assert.ok(filtered.recommendations.every(item => item.status === 'pending' && topics.slice(4).some(topic => topic.id === item.id)));
  assert.ok(filtered.recommendations.every(item => Object.hasOwn(item, 'animalStats')), 'recommendations get HTTP topic decoration');
  assert.equal(filtered.recommendations.every(item => item.canEdit), true);
});

test('HTTP selected recommendations keep order and current projection, drop changed states without replacement across restart', async t => {
  const h = await fixture(t);
  const topics = [];
  for (let i = 0; i < 4; i++) topics.push(await h.create(proposal({ title: `原推荐 ${i}`, positiveBody: '原有收益', negativeBody: '原有代价' })));
  const extra = await h.create(proposal({ title: '不应补入的议题' }));
  await h.api(`/api/discussions/${topics[0].id}/vote`, {
    user: h.dev, body: { voted: true, reason: '这个议题能帮助大家发现有趣且公平的新玩法' },
  });
  await h.api(`/api/discussions/${topics[0].id}/comments`, { user: h.dev, body: { body: '建议明确技能阶段' }, expected: 201 });
  const edited = (await h.api(`/api/discussions/${topics[0].id}`, {
    user: h.owner, method: 'PATCH', body: proposal({ title: '更新推荐内容', positiveBody: '修改后的收益', negativeBody: '', revision: topics[0].revision }),
  })).data.discussion;
  const selected = await h.list(selectedPath([topics[1].id, topics[0].id, topics[1].id, randomUUID()]) + '&q=unmatched&limit=12', h.dev);
  assert.equal(selected.items.length, 0);
  assert.deepEqual(selected.recommendations.map(item => item.id), [topics[1].id, topics[0].id]);
  const items = (await h.list('/api/discussions?limit=50', h.dev)).items;
  assert.deepEqual(selected.recommendations, [items.find(item => item.id === topics[1].id), items.find(item => item.id === topics[0].id)]);
  assert.equal(selected.recommendations[1].positiveBody, '修改后的收益');
  assert.equal(selected.recommendations[1].negativeBody, '');
  assert.equal(selected.recommendations[1].voteCount, 1);
  assert.equal(selected.recommendations[1].votedByMe, true);
  assert.equal(selected.recommendations[1].commentCount, 1);
  assert.equal(selected.recommendations[1].canEdit, false);
  assert.equal(selected.recommendations[1].canAdopt, true);
  assert.equal(selected.recommendations[1].canModerate, true);
  h.db.prepare("UPDATE discussion_topics SET status = 'applied' WHERE id = ?").run(topics[1].id);
  h.db.prepare('UPDATE discussion_topics SET expires_at = ? WHERE id = ?').run(new Date(0).toISOString(), topics[2].id);
  await h.api(`/api/discussions/${topics[3].id}`, { user: h.owner, method: 'DELETE', body: { revision: topics[3].revision } });
  const originalIds = topics.map(topic => topic.id);
  assert.deepEqual((await h.list(selectedPath(originalIds))).recommendations.map(item => item.id), [topics[0].id]);
  await h.api(`/api/discussions/${topics[0].id}/adopt`, { user: h.dev, body: { revision: edited.revision } });
  await h.restart();
  assert.deepEqual((await h.list(selectedPath(originalIds))).recommendations, []);
  assert.deepEqual((await h.list('/api/discussions?recommendations=random')).recommendations.map(item => item.id), [extra.id]);
  assert.deepEqual((await h.list('/api/discussions?recommendations=selected')).recommendations, []);
});

test('HTTP recommendation query validation rejects invalid values and more than four repeated IDs', async t => {
  const h = await fixture(t);
  const id = randomUUID();
  for (const query of [
    'recommendations=', 'recommendations=all',
    'recommendations=selected&recommendationId=missing',
    'recommendations=selected&recommendationId=',
    `recommendations=random&recommendationId=${id}`,
    `recommendationId=${id}`,
    'recommendations=selected' + Array.from({ length: 5 }, () => `&recommendationId=${id}`).join(''),
  ]) await h.api(`/api/discussions?${query}`, { user: h.owner, expected: 400 });
  assert.deepEqual((await h.list(selectedPath([id]))).recommendations, []);
  assert.equal((await h.list('/api/discussions?limit=1')).limit, 1);
});
