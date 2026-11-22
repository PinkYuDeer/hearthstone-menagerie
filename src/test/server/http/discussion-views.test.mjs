import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { httpFixture } from '#test/server/support/http.mjs';
import { catalogAnimalId } from '#server/engine/animal-catalog.mjs';
import { DiscussionStore } from '#server/community/discussions.mjs';

const topicInput = { kind: 'change', title: '浏览与我的议题', animalId: catalogAnimalId('fox'), body: '浏览计数与筛选' };

test('view counting → once per viewer and topic per hour; reading the topic never counts', () => {
  const db = new DatabaseSync(':memory:');
  let clock = Date.UTC(2026, 10, 20);
  const store = new DiscussionStore(db, { now: () => clock });
  const author = { token: 'author-token', name: 'ViewAuthor#1001', role: 'player' };
  const topic = store.create(author, topicInput);
  const cases = [
    // [minutes since start, viewer, expected total]
    [0, 'account:a', 1], [10, 'account:a', 1], [20, 'account:b', 2], [59, 'account:a', 2], [61, 'account:a', 3],
  ];
  const start = clock;
  assert.deepEqual(cases.map(([minutes, viewer]) => { clock = start + minutes * 60_000; return store.recordView(topic.id, viewer).viewCount; }),
    cases.map(row => row[2]));
  assert.equal(store.get(topic.id, author).viewCount, 3);
  assert.equal(store.get(topic.id, author).viewCount, 3, 'a read is not a visit');
  assert.throws(() => store.recordView('00000000-0000-4000-8000-000000000000', 'account:a'), { status: 404 });
  db.close();
});

test('mine=true lists only the signed-in account\'s topics, combined with the other filters', async t => {
  const engine = createTestEngine();
  const judge = engine.createSession({ name: 'MineJudge#1001', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'Mine fixture', plannedRounds: 3 });
  const author = engine.createSession({ name: 'MineAuthor#1001', role: 'player' });
  const reader = engine.createSession({ name: 'MineReader#1001', role: 'player' });
  const h = await httpFixture(t, { engine, room }, { authenticated: true });
  const developer = await h.register(author);
  await h.register(reader, h.server.accounts.createInvite(developer.id, { tier: 'ordinary' }).code);
  const own = (await h.request('/api/discussions', { actor: author, body: topicInput })).data.discussion;
  await h.request('/api/discussions', { actor: reader, body: { ...topicInput, title: '别人的议题' } });
  const mine = await h.request('/api/discussions?mine=true', { actor: author });
  assert.deepEqual([mine.data.items.map(item => item.id), mine.data.mineCount], [[own.id], 1]);
  const both = await h.request(`/api/discussions?mine=true&animalId=${topicInput.animalId}`, { actor: author });
  assert.deepEqual(both.data.items.map(item => item.id), [own.id]);
  assert.equal((await h.request('/api/discussions', { actor: author })).data.items.length, 2);
  assert.equal((await h.request('/api/discussions?mine=yes', { actor: author })).status, 400);
  const view = await h.request(`/api/discussions/${own.id}/views`, { actor: reader, body: {} });
  assert.deepEqual([view.status, view.data], [200, { viewCount: 1 }]);
  assert.equal((await h.request(`/api/discussions/${own.id}/views`, { actor: reader, body: {} })).data.viewCount, 1);
  assert.equal((await h.request(`/api/discussions/${own.id}/views`, { body: {} })).status, 401);
});
