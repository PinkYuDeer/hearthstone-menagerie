import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';

const author = { token: 'recommendation-author', name: '议题作者#1234', role: 'player' };
const participant = { token: 'recommendation-participant', name: '议题参与#1234', role: 'player' };
const developer = { token: 'recommendation-developer', name: '议题开发#1234', role: 'player', canAdoptTopics: true, canModerateDiscussions: true };
const payload = overrides => ({ kind: 'new', title: '随机推荐议题', animalName: '推荐内容介绍', body: '推荐内容正文', ...overrides });

function fixture(t, options = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { db, store: new DiscussionStore(db, options) };
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function seedSupports(db, topic, count) {
  const insert = db.prepare('INSERT INTO discussion_votes (topic_id, voter_identity, voter_name, created_at) VALUES (?, ?, ?, ?)');
  for (let i = 0; i < count; i++) insert.run(topic.id, `抽样支持${i}#1234`, `抽样支持${i}#1234`, topic.createdAt);
}

function tallySamples(store, topics, samples) {
  const counts = new Map(topics.map(topic => [topic.id, Array(4).fill(0)]));
  for (let i = 0; i < samples; i++) {
    const recommendations = store.list({ recommendations: 'random', query: '不匹配正文以跳过主列表投影' }).recommendations;
    assert.equal(recommendations.length, Math.min(4, topics.length));
    assert.equal(new Set(recommendations.map(topic => topic.id)).size, recommendations.length);
    recommendations.forEach((topic, position) => counts.get(topic.id)[position]++);
  }
  return counts;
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

test('weighted recommendations favor high support first and low support fourth while keeping zero-vote topics eligible', t => {
  const { db, store } = fixture(t, { random: seededRandom(20261013) });
  const supportCounts = [0, 3, 15, 63];
  const topics = supportCounts.map(count => {
    const topic = store.create(author, payload({ title: `${count} 人支持` }));
    seedSupports(db, topic, count);
    return topic;
  });
  const samples = 5000;
  const counts = tallySamples(store, topics, samples);
  for (let i = 1; i < topics.length; i++) {
    assert.ok(counts.get(topics[i].id)[0] > counts.get(topics[i - 1].id)[0], 'first-slot frequency rises with effective support');
    assert.ok(counts.get(topics[i].id)[3] < counts.get(topics[i - 1].id)[3], 'fourth-slot frequency falls with effective support');
  }
  assert.ok(counts.get(topics[3].id)[0] / samples > 0.48);
  assert.ok(counts.get(topics[0].id)[3] / samples > 0.5);
  assert.ok(counts.get(topics[0].id)[0] > 200, 'zero-vote proposals still have positive first-slot probability');
});

test('middle positions sample remaining topics uniformly even when their support counts differ substantially', t => {
  const uniformRandom = seededRandom(71345);
  let draw = 0;
  const { db, store } = fixture(t, { random: () => {
    // Hold the weighted endpoints fixed, then inspect only the uniform draws.
    const position = draw++ % 4;
    return position < 2 ? 0 : uniformRandom();
  } });
  const topics = [0, 3, 15, 63, 255].map(count => {
    const topic = store.create(author, payload({ title: `${count} 人支持的中间候选` }));
    seedSupports(db, topic, count);
    return topic;
  });
  const samples = 4500;
  const counts = tallySamples(store, topics, samples);
  const sortedIds = topics.map(topic => topic.id).sort();
  assert.equal(counts.get(sortedIds[0])[0], samples);
  assert.equal(counts.get(sortedIds[1])[3], samples);
  for (const id of sortedIds.slice(2)) {
    for (const position of [1, 2]) {
      assert.ok(Math.abs(counts.get(id)[position] / samples - 1 / 3) < 0.035, 'middle candidates have equal probability independent of support');
    }
  }
});

test('equal effective support gives every topic a fair probability at each of the four positions', t => {
  const { db, store } = fixture(t, { random: seededRandom(496337) });
  const topics = Array.from({ length: 6 }, (_, i) => {
    const topic = store.create(author, payload({ title: `同票候选 ${i}` }));
    seedSupports(db, topic, 3);
    return topic;
  });
  const samples = 4500;
  const counts = tallySamples(store, topics, samples);
  for (const topic of topics) {
    for (const count of counts.get(topic.id)) {
      assert.ok(Math.abs(count / samples - 1 / topics.length) < 0.035, 'equal support does not privilege a slot or candidate');
    }
  }
});

test('small pools retain a weighted first position and uniformly order the remaining topics', t => {
  const { db, store } = fixture(t, { random: seededRandom(718231) });
  const topics = [0, 3, 63].map(count => {
    const topic = store.create(author, payload({ title: `小池 ${count}` }));
    seedSupports(db, topic, count);
    return topic;
  });
  const samples = 4000;
  const counts = tallySamples(store, topics, samples);
  assert.ok(counts.get(topics[2].id)[0] / samples > 0.65);
  for (const topic of topics) {
    assert.ok(Math.abs(counts.get(topic.id)[1] - counts.get(topic.id)[2]) / samples < 0.035, 'remaining small-pool slots have no extra weighting');
    assert.equal(counts.get(topic.id)[3], 0);
  }
});

test('normalized author self-support does not change recommendation weights or seeded selections', t => {
  let random = seededRandom(582491);
  const { db, store } = fixture(t, { random: () => random() });
  const self = { ...author, name: ' Café#1234 ' };
  const topics = [0, 3, 15, 63].map(count => {
    const topic = store.create(self, payload({ title: `自票不加权 ${count}` }));
    seedSupports(db, topic, count);
    return topic;
  });
  const sampleIds = () => Array.from({ length: 256 }, () => store.list({ recommendations: 'random', query: '不匹配' }).recommendations.map(topic => topic.id));
  const before = sampleIds();
  store.setVote(topics[0].id, self, true, '作者自己表示支持但不能改变推荐抽样权重');
  db.prepare('INSERT INTO discussion_votes (topic_id, voter_identity, voter_name, created_at) VALUES (?, ?, ?, ?)')
    .run(topics[0].id, 'Cafe\u0301#1234', 'Cafe\u0301#1234', topics[0].createdAt);
  assert.equal(store.get(topics[0].id, self).voteCount, 0);
  assert.equal(store.get(topics[0].id, self).votedByMe, true);
  random = seededRandom(582491);
  assert.deepEqual(sampleIds(), before);
});

test('recommendation random source requires a function and selected refresh does not draw randomness', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  assert.throws(() => new DiscussionStore(db, { random: 1 }), /random 必须是函数/);
  const store = new DiscussionStore(db, { random: () => { throw new Error('不应抽样'); } });
  const topic = store.create(author, payload());
  assert.deepEqual(store.list({ recommendations: 'selected', recommendationIds: [topic.id] }).recommendations.map(item => item.id), [topic.id]);
  assert.equal(Object.hasOwn(store.list(), 'recommendations'), false);
});
