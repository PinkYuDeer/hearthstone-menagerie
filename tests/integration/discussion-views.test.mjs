import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const proposal = { kind: 'website', requestType: 'new', title: '浏览统计', animalName: '查看议题热度', body: '为每个议题记录浏览次数' };

async function fixture(t, authEnabled = false) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-discussion-views-'));
  let server, base;
  async function start() {
    server = await createServer({ authEnabled, dataFile: join(directory, 'rooms.json'), mengConfig: null });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() {
    server.closeEventStreams?.();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  t.after(async () => { if (server?.listening) await stop(); await rm(directory, { recursive: true, force: true }); });
  await start();
  async function api(path, { token, cookie, body, method = body === undefined ? 'GET' : 'POST', expected = 200, headers } = {}) {
    const response = await fetch(base + path, { method, headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(cookie ? { Cookie: cookie } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers,
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await response.json();
    assert.equal(response.status, expected, `${path}: ${JSON.stringify(data)}`);
    return { data, response };
  }
  return { api, directory, get server() { return server; }, restart: async () => { await stop(); await start(); } };
}

test('view API authenticates visits, deduplicates concurrent sessions, persists and keeps GET side-effect free', async t => {
  const h = await fixture(t);
  const session = async (name, role = 'player') => (await h.api('/api/session', { body: { name, role }, expected: 201 })).data;
  const first = await session('浏览者#1234');
  const topic = (await h.api('/api/discussions', { token: first.token, body: proposal, expected: 201 })).data.discussion;
  const path = `/api/discussions/${topic.id}`;
  assert.equal(topic.viewCount, 0);
  assert.equal((await h.api(path)).data.discussion.viewCount, 0);
  await h.api(path + '/views', { body: { token: first.token, viewerIdentity: 'spoof' }, expected: 401 });
  await h.api(path + '/views', { token: first.token, expected: 405 });
  await h.api('/api/discussions/bad-id/views', { token: first.token, body: {}, expected: 404 });
  await h.api('/api/discussions/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/views', { token: first.token, body: {}, expected: 404 });
  const visits = await Promise.all(Array.from({ length: 8 }, () => h.api(path + '/views', { token: first.token, body: {} })));
  assert.ok(visits.every(({ data }) => data.viewCount === 1));
  const rotated = await session(first.name, 'judge');
  assert.deepEqual((await h.api(path + '/views', { token: rotated.token, body: { viewerIdentity: 'spoof' } })).data, { viewCount: 1 });
  const second = await session('另一浏览者#5678');
  assert.deepEqual((await h.api(path + '/views', { token: second.token, body: {} })).data, { viewCount: 2 });
  const detail = (await h.api(path)).data.discussion;
  assert.equal(detail.viewCount, 2);
  assert.equal(detail.updatedAt, topic.updatedAt);
  assert.equal(detail.revision, topic.revision);
  const listing = (await h.api('/api/discussions?recommendations=random')).data;
  assert.equal(listing.items[0].viewCount, 2);
  assert.equal(listing.recommendations[0].viewCount, 2);
  await h.restart();
  const restored = await session(first.name);
  assert.deepEqual((await h.api(path + '/views', { token: restored.token, body: {} })).data, { viewCount: 2 });
  assert.equal((await h.api(path)).data.discussion.viewCount, 2);
});

test('production view identities come from the logged-in account and reject cross-site mutations', async t => {
  const h = await fixture(t, true);
  const invite = JSON.parse(await readFile(join(h.directory, 'developer-invite.json'), 'utf8'));
  const registration = await h.api('/api/auth/register', { body: { name: '账号浏览#1001', password: 'Topic-View!2026', inviteCode: invite.code }, expected: 201 });
  const cookie = registration.response.headers.getSetCookie().find(value => value.startsWith('zoo_account=')).split(';')[0];
  const first = (await h.api('/api/session', { cookie, body: { role: 'player' }, expected: 201 })).data;
  const topic = (await h.api('/api/discussions', { cookie, token: first.token, body: proposal, expected: 201 })).data.discussion;
  const mine = (await h.api('/api/discussions?mine=true', { cookie, token: first.token })).data;
  assert.deepEqual(mine.items.map(item => item.id), [topic.id]);
  assert.equal(mine.mineCount, 1);
  const path = `/api/discussions/${topic.id}/views`;
  await h.api(path, { cookie, token: first.token, body: {}, expected: 403, headers: { Origin: 'https://another-site.example' } });
  assert.deepEqual((await h.api(path, { cookie, token: first.token, body: { accountId: 'fake' } })).data, { viewCount: 1 });
  const next = (await h.api('/api/session', { cookie, body: { role: 'player' }, expected: 201 })).data;
  assert.deepEqual((await h.api(path, { cookie, token: next.token, body: { accountId: 'different' } })).data, { viewCount: 1 });
  await h.restart();
  const restored = (await h.api('/api/session', { cookie, body: { role: 'player' }, expected: 201 })).data;
  assert.deepEqual((await h.api(path, { cookie, token: restored.token, body: {} })).data, { viewCount: 1 });
});

test('mine HTTP filtering uses the current session and preserves combined filters across role changes', async t => {
  const h = await fixture(t);
  const session = async (name, role = 'player') => (await h.api('/api/session', { body: { name, role }, expected: 201 })).data;
  const author = await session('自己的议题#1234');
  const other = await session('别人的议题#5678');
  const own = (await h.api('/api/discussions', { token: author.token, body: proposal, expected: 201 })).data.discussion;
  await h.api('/api/discussions', { token: other.token, body: proposal, expected: 201 });
  const mine = (await h.api(`/api/discussions?mine=true&kind=website&requestType=new&q=浏览&author=${encodeURIComponent(other.name)}`, { token: author.token })).data;
  assert.deepEqual(mine.items.map(item => item.id), [own.id]);
  assert.equal(mine.mineCount, 1);
  assert.equal(mine.total, 1);
  assert.equal((await h.api('/api/discussions?mine=true&kind=new', { token: author.token })).data.total, 0);
  assert.equal((await h.api('/api/discussions?mine=false', { token: author.token })).data.total, 2);
  assert.equal((await h.api('/api/discussions?mine=true')).data.total, 0);
  for (const value of ['1', 'yes', '']) await h.api(`/api/discussions?mine=${value}`, { expected: 400 });
  const rotated = await session(author.name, 'judge');
  assert.deepEqual((await h.api('/api/discussions?mine=true', { token: rotated.token })).data.items.map(item => item.id), [own.id]);
});
