import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';

const author = { token: 'author-session', name: '作者#1234', role: 'player' };
const other = { token: 'other-session', name: '其他人#1234', role: 'judge' };
const payload = { kind: 'new', title: '新动物', animalName: '新的动物玩法', body: '这是技能的具体效果。' };
const reason = '支持这个议题，因为它能够丰富比赛中的玩法';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const clock = { value: Date.parse('2026-10-12T00:00:00.000Z') };
  const store = new DiscussionStore(db, { now: () => clock.value });
  const create = (actor = author, input = {}) => {
    clock.value++;
    return store.create(actor, { ...payload, ...input });
  };
  const support = (topic, count) => {
    for (let i = 0; i < count; i++) {
      clock.value++;
      store.setVote(topic.id, { token: `supporter-${i}`, name: `支持者${i}#1234`, role: 'player' }, true, reason);
    }
  };
  const setStatus = (topic, status) => db.prepare('UPDATE discussion_topics SET status = ? WHERE id = ?').run(status, topic.id);
  return { db, store, clock, create, support, setStatus };
}

const ids = result => result.items.map(topic => topic.id);

test('mine requires a boolean and uses the authenticated viewer rather than supplied author fields', t => {
  const { store, create } = fixture(t);
  const own = create();
  const theirs = create(other);
  for (const mine of [null, 'true', 'false', 1, 0, [], {}]) {
    assert.throws(() => store.list({ mine }, author), error => error.status === 400);
  }
  assert.deepEqual(ids(store.list({ mine: true, author: other.name, authorToken: other.token }, author)), [own.id]);
  assert.deepEqual(ids(store.list({ mine: true, author: author.name }, other)), [theirs.id]);
  assert.deepEqual(ids(store.list({ mine: true }, { ...author, name: '改名后的作者' })), [own.id], 'the session token retains ownership');
  for (const viewer of [null, {}, { name: author.name, allowNameOwnership: true }, { ...author, token: '' }, { ...author, token: 123 }]) {
    const result = store.list({ mine: true, author: author.name, authorToken: author.token }, viewer);
    assert.equal(result.total, 0);
    assert.equal(result.mineCount, 0);
    assert.deepEqual(result.items, []);
    assert.deepEqual(result.animalFilters, []);
  }
  assert.equal(store.list().mineCount, 0);
});

test('name ownership is opt-in, survives session and role changes, and uses existing NFC ownership rules', t => {
  const { store, create } = fixture(t);
  const owner = { ...author, name: 'Cafe\u0301#1234' };
  const own = create(owner);
  const rotated = { token: 'rotated-session', name: 'Café#1234', role: 'judge', allowNameOwnership: true };
  assert.equal(store.get(own.id, rotated).canEdit, true);
  assert.deepEqual(ids(store.list({ mine: true }, rotated)), [own.id]);
  assert.equal(store.list({}, rotated).mineCount, 1);
  for (const viewer of [{ ...rotated, allowNameOwnership: false }, { ...rotated, name: 'Café#4321' }, { ...rotated, name: ' Café#1234 ' }]) {
    assert.equal(store.get(own.id, viewer).canEdit, false);
    assert.deepEqual(ids(store.list({ mine: true }, viewer)), []);
    assert.equal(store.list({}, viewer).mineCount, 0);
  }
});

test('mine includes every owned status while explicit status and pagination intersect without changing topic ordering', t => {
  const { store, create, support, setStatus } = fixture(t);
  const own = ['pending', 'accepted', 'applied', 'expired', 'voided'].map((status, i) => {
    const topic = create(author, { title: `自己的议题${i}` });
    support(topic, i);
    setStatus(topic, status);
    return { ...topic, status };
  });
  for (const status of ['pending', 'accepted', 'applied', 'expired', 'voided']) setStatus(create(other), status);
  const expected = [own[1], own[0], own[2], own[4], own[3]].map(topic => topic.id);
  const mine = store.list({ mine: true, limit: 2 }, author);
  assert.deepEqual(ids(mine), expected.slice(0, 2));
  assert.equal(mine.total, 5);
  assert.equal(mine.mineCount, 5);
  assert.equal(mine.pageCount, 3);
  assert.deepEqual(ids(store.list({ mine: true, page: 2, limit: 2 }, author)), expected.slice(2, 4));
  assert.deepEqual(ids(store.list({ mine: true, page: 3, limit: 2 }, author)), expected.slice(4));
  assert.deepEqual(ids(store.list({ mine: true, page: 4, limit: 2 }, author)), []);
  for (const topic of own) {
    const result = store.list({ mine: true, status: topic.status }, author);
    assert.deepEqual(ids(result), [topic.id]);
    assert.equal(result.mineCount, 5, 'the sidebar count stays global for this viewer');
  }
  assert.equal(store.list({}, author).total, 6);
  assert.equal(store.list({ mine: false }, author).total, 6);
  assert.equal(store.list({ mine: false }, author).mineCount, 5);
  assert.deepEqual(mine.statusCounts, { pending: 2, accepted: 2, applied: 2, expired: 2, voided: 2 });
});

test('mine intersects kind, request type, search, existing animal and new-animal filters', t => {
  const { store, create, setStatus } = fixture(t);
  const expiredChange = create(author, { kind: 'change', animalId: 3, animalName: '狮子', title: '狮子速度调整', body: '增加草原上的移动速度' });
  setStatus(expiredChange, 'expired');
  create(author, { kind: 'change', animalId: 4, title: '其他调整' });
  const website = create(author, { kind: 'website', requestType: 'new', title: '添加颜色', animalName: '显示主题色' });
  create(author, { kind: 'website', requestType: 'change', title: '调整颜色', animalName: '调整主题色' });
  const animal = create(author, { title: '新斑马', animalName: '斑马' });
  create(other, { kind: 'change', animalId: 3, animalName: '狮子', title: '别人的狮子速度调整' });
  assert.deepEqual(ids(store.list({ mine: true, kind: 'change', animalId: 3, query: '移动速度' }, author)), [expiredChange.id]);
  assert.deepEqual(ids(store.list({ mine: true, kind: 'website', requestType: 'new', query: '颜色' }, author)), [website.id]);
  assert.deepEqual(ids(store.list({ mine: true, newTopicId: animal.id, query: '斑马' }, author)), [animal.id]);
  assert.equal(store.list({ mine: true, kind: 'change', newTopicId: animal.id }, author).total, 0);
  const empty = store.list({ mine: true, query: '不存在的搜索词', page: 5, limit: 1 }, author);
  assert.equal(empty.total, 0);
  assert.equal(empty.pageCount, 0);
  assert.equal(empty.mineCount, 5);
});

test('animal filters merge animal adjustments and new topics by external support with deterministic ties', t => {
  const { store, create, support, clock } = fixture(t);
  const change = (animalId, actor = author) => create(actor, { kind: 'change', animalId, animalName: `动物${animalId}`, title: `调整动物${animalId}` });
  const aggregated = [change(3), change(3)];
  support(aggregated[0], 1);
  support(aggregated[1], 2);
  for (const topic of aggregated) store.setVote(topic.id, author, true, reason);
  const newHigh = create(author, { title: '支持最多的新动物' });
  support(newHigh, 4);
  const changeTwo = change(2, other);
  support(changeTwo, 2);
  const newEarlier = create(author, { title: '同票较早的新动物' });
  support(newEarlier, 2);
  const newLater = create(author, { title: '同票较晚的新动物' });
  support(newLater, 2);
  change(4);
  change(1);
  const selfAuthor = { token: 'self-author', name: ' Cafe\u0301#1234 ', role: 'player' };
  const selfOnly = create(selfAuthor, { title: '作者自己的投票' });
  clock.value++;
  store.setVote(selfOnly.id, { ...selfAuthor, token: 'self-rotated', name: 'Café#1234' }, true, reason);
  const filters = store.list().animalFilters;
  const key = item => item.kind === 'change' ? `animal:${item.animalId}` : item.topicId;
  assert.deepEqual(filters.map(key), [newHigh.id, 'animal:3', 'animal:2', newLater.id, newEarlier.id, 'animal:1', 'animal:4', selfOnly.id]);
  assert.deepEqual(filters.map(item => item.voteCount), [4, 3, 2, 2, 2, 0, 0, 0]);
  assert.equal(filters.find(item => item.animalId === 3).topicCount, 2);
  assert.equal(store.list().animalCount, 8);
  assert.deepEqual(store.list().animalFilters, filters, 'equal-vote order is stable across reads');
});

test('animal filters follow status and mine ownership while retaining the sidebar scope', t => {
  const { store, create, support, setStatus } = fixture(t);
  const pending = create(author, { kind: 'change', animalId: 1, title: '自己的动物调整' });
  const expired = create(author, { title: '自己已过期的新动物' });
  const voided = create(author, { kind: 'change', animalId: 1, title: '自己被作废的调整' });
  const accepted = create(author, { title: '自己待应用的新动物' });
  const theirs = create(other, { kind: 'change', animalId: 1, title: '别人的调整' });
  support(pending, 1);
  support(expired, 3);
  support(voided, 2);
  support(accepted, 4);
  support(theirs, 5);
  setStatus(expired, 'expired');
  setStatus(voided, 'voided');
  setStatus(accepted, 'accepted');
  const mine = store.list({ mine: true, kind: 'website', query: '没有匹配项' }, author);
  assert.equal(mine.total, 0);
  assert.equal(mine.mineCount, 4);
  assert.deepEqual(mine.animalFilters.map(item => [item.kind, item.topicId ?? item.animalId, item.topicCount, item.voteCount]), [
    ['new', accepted.id, 1, 4], ['change', 1, 2, 3], ['new', expired.id, 1, 3],
  ], 'animal sidebar is scoped by status/ownership rather than the selected kind/search');
  assert.deepEqual(store.list({ mine: true, status: 'accepted' }, author).animalFilters.map(item => item.topicId), [accepted.id]);
  assert.deepEqual(store.list({ mine: true, status: 'voided' }, author).animalFilters.map(item => [item.animalId, item.voteCount]), [[1, 2]]);
  assert.deepEqual(store.list({ mine: true, status: 'expired' }, other).animalFilters, []);
  assert.deepEqual(store.list().animalFilters.map(item => [item.kind, item.voteCount]), [['change', 6], ['new', 4]]);
});
