import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';

const author = { token: 'recommendation-author', name: '议题作者#1234', role: 'player' };
const participant = { token: 'recommendation-participant', name: '议题参与#1234', role: 'player' };
const developer = { token: 'recommendation-developer', name: '议题开发#1234', role: 'player', canAdoptTopics: true, canModerateDiscussions: true };
const payload = overrides => ({ kind: 'new', title: '随机推荐议题', animalName: '推荐内容介绍', body: '推荐内容正文', ...overrides });

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { db, store: new DiscussionStore(db) };
}

test('discussion lists default to twelve topics and preserve explicit limits without unsolicited recommendations', t => {
  const { store } = fixture(t);
  for (let i = 0; i < 15; i++) store.create(author, payload({ title: `议题 ${i}` }));
  const first = store.list();
  const second = store.list({ page: 2 });
  assert.equal(first.limit, 12);
  assert.equal(first.items.length, 12);
  assert.equal(first.total, 15);
  assert.equal(first.pageCount, 2);
  assert.equal(second.items.length, 3);
  assert.equal(new Set([...first.items, ...second.items].map(item => item.id)).size, 15);
  assert.equal(Object.hasOwn(first, 'recommendations'), false);
  assert.equal(store.list({ limit: 5 }).items.length, 5);
});

test('random recommendations cover the whole pending pool independently of main filters and pagination', t => {
  const { db, store } = fixture(t);
  const pending = [
    payload({ title: '新增动物' }),
    payload({ kind: 'change', animalId: 1, title: '动物调整' }),
    payload({ kind: 'website', requestType: 'new', title: '网站改进' }),
    payload({ kind: 'mechanism', requestType: 'change', title: '游戏机制' }),
  ].map(input => store.create(author, input));
  for (const status of ['accepted', 'applied', 'expired']) {
    const topic = store.create(author, payload({ title: status }));
    db.prepare('UPDATE discussion_topics SET status = ? WHERE id = ?').run(status, topic.id);
  }
  const due = store.create(author, payload({ title: '已经到期' }));
  db.prepare('UPDATE discussion_topics SET expires_at = ? WHERE id = ?').run(new Date(0).toISOString(), due.id);
  const page = store.list({ recommendations: 'random', status: 'applied', kind: 'achievement', query: '不匹配的搜索', page: 999, limit: 1 });
  assert.equal(page.items.length, 0);
  assert.equal(page.total, 0);
  assert.equal(page.recommendations.length, 4);
  assert.deepEqual(new Set(page.recommendations.map(item => item.id)), new Set(pending.map(item => item.id)));
  assert.ok(page.recommendations.every(item => item.status === 'pending'));
  assert.equal(store.get(due.id).status, 'expired', 'expiry runs before recommending');
});

test('random recommendations are unique, capped at four, and return smaller pools without duplicates', t => {
  const { store } = fixture(t);
  const topics = Array.from({ length: 10 }, (_, i) => store.create(author, payload({ title: `推荐 ${i}` })));
  for (let request = 0; request < 8; request++) {
    const result = store.list({ recommendations: 'random', limit: 1 });
    assert.equal(result.recommendations.length, 4);
    assert.equal(new Set(result.recommendations.map(item => item.id)).size, 4);
    assert.ok(result.recommendations.every(item => topics.some(topic => topic.id === item.id)));
  }
  for (const topic of topics.slice(2)) store.delete(topic.id, author, { revision: topic.revision });
  assert.deepEqual(new Set(store.list({ recommendations: 'random' }).recommendations.map(item => item.id)), new Set(topics.slice(0, 2).map(item => item.id)));
  for (const topic of topics.slice(0, 2)) store.delete(topic.id, author, { revision: topic.revision });
  assert.deepEqual(store.list({ recommendations: 'random' }).recommendations, []);
});

test('selected recommendations preserve requested order and refresh identical list projections after edits and participation', t => {
  const { store } = fixture(t);
  const first = store.create(author, payload({ positiveBody: '初始收益', negativeBody: '初始代价' }));
  const second = store.create(author, payload({ title: '第二个议题' }));
  store.setVote(first.id, developer, true, '这个提议能让比赛过程更加有趣且公平');
  store.addComment(first.id, participant, { body: '补充具体机制与发生阶段' });
  store.update(first.id, author, payload({ title: '修改后的议题', positiveBody: '新的收益', negativeBody: '新的代价', revision: first.revision }));
  const ids = [second.id, first.id, second.id, randomUUID()];
  const selected = store.list({ recommendations: 'selected', recommendationIds: ids, query: '主列表不匹配' }, developer);
  assert.equal(selected.items.length, 0);
  assert.deepEqual(selected.recommendations.map(item => item.id), [second.id, first.id]);
  const expected = store.list({ limit: 50 }, developer).items;
  assert.deepEqual(selected.recommendations, [expected.find(item => item.id === second.id), expected.find(item => item.id === first.id)]);
  const updated = selected.recommendations[1];
  assert.equal(updated.revision, 2);
  assert.equal(updated.positiveBody, '新的收益');
  assert.equal(updated.voteCount, 1);
  assert.equal(updated.votedByMe, true);
  assert.equal(updated.commentCount, 1);
  assert.equal(updated.canEdit, false);
  assert.equal(updated.canAdopt, true);
  assert.equal(updated.canModerate, true);
  const ownerView = store.list({ recommendations: 'selected', recommendationIds: [first.id] }, author).recommendations[0];
  assert.equal(ownerView.canEdit, true);
  assert.equal(ownerView.votedByMe, false);
});

test('selected refresh removes topics that are no longer pending without filling from other candidates', t => {
  const { db, store } = fixture(t);
  const topics = Array.from({ length: 5 }, (_, i) => store.create(author, payload({ title: `原推荐 ${i}` })));
  store.adopt(topics[1].id, developer, { revision: topics[1].revision });
  store.delete(topics[2].id, author, { revision: topics[2].revision });
  db.prepare('UPDATE discussion_topics SET expires_at = ? WHERE id = ?').run(new Date(0).toISOString(), topics[3].id);
  const result = store.list({ recommendations: 'selected', recommendationIds: topics.slice(0, 4).map(topic => topic.id) });
  assert.deepEqual(result.recommendations.map(item => item.id), [topics[0].id]);
  assert.equal(result.items.some(item => item.id === topics[4].id), true, 'unselected pending topics do not fill the gap');
  db.prepare("UPDATE discussion_topics SET status = 'applied' WHERE id = ?").run(topics[0].id);
  assert.deepEqual(store.list({ recommendations: 'selected', recommendationIds: [topics[0].id] }).recommendations, []);
  assert.deepEqual(store.list({ recommendations: 'selected' }).recommendations, []);
});

test('recommendation parameters reject invalid mode, IDs, counts and conflicting selection settings', t => {
  const { store } = fixture(t);
  const id = randomUUID();
  for (const options of [
    { recommendations: '' }, { recommendations: 'all' }, { recommendations: null },
    { recommendations: 'selected', recommendationIds: null },
    { recommendations: 'selected', recommendationIds: id },
    { recommendations: 'selected', recommendationIds: [1] },
    { recommendations: 'selected', recommendationIds: ['missing'] },
    { recommendations: 'selected', recommendationIds: [id, id, id, id, id] },
    { recommendations: 'random', recommendationIds: [id] },
    { recommendationIds: [id] },
  ]) assert.throws(() => store.list(options), error => error.status === 400);
  assert.deepEqual(store.list({ recommendations: 'selected', recommendationIds: [id] }).recommendations, []);
});
