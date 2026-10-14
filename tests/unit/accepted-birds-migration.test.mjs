import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { ACCEPTED_BIRD_TOPICS } from '../../lib/migrations/accepted-birds.mjs';

const author = { token: 'bird-author', name: '提议人#1234', role: 'player' };
const voter = { token: 'bird-voter', name: '支持者#1234', role: 'player' };
const developer = { token: 'bird-developer', name: '开发者#5678', role: 'player', canAdoptTopics: true };
const snapshot = (db, table) => db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all();
const raw = (db, id) => ({ ...db.prepare('SELECT * FROM discussion_topics WHERE id = ?').get(id) });

function createProposal(store, expected, patch = {}) {
  const topic = store.create(author, {
    kind: expected.kind, title: expected.title,
    ...(expected.animalId == null ? { animalName: '待实现的动物介绍' } : { animalId: expected.animalId }),
    skillName: '原始技能名', body: '保留提议内容和采纳后讨论', ...patch,
  });
  store.db.prepare('UPDATE discussion_topics SET id = ? WHERE id = ?').run(patch.id ?? expected.id, topic.id);
  return store.get(patch.id ?? expected.id, author);
}

test('all implemented accepted topics become applied without losing votes, Boosts or threaded comments', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new DiscussionStore(db);
  const before = new Map();
  for (const expected of ACCEPTED_BIRD_TOPICS) {
    createProposal(store, expected);
    for (let index = 0; index < 5; index++) store.setVote(expected.id, { ...voter, name: `支持者${index}#1234` }, true, '这个技能能让趣味比赛更有趣也更丰富');
    store.addComment(expected.id, voter, { body: '原有评论' });
    const comment = store.get(expected.id).comments[0];
    store.addComment(expected.id, author, { body: '作者回复', parentId: comment.id });
    const reply = store.get(expected.id).comments.find(item => item.parentId === comment.id);
    store.setCommentVote(expected.id, reply.id, voter, 'up');
    store.adopt(expected.id, developer, { revision: 1 });
    db.prepare('UPDATE discussion_topics SET updated_at = ? WHERE id = ?').run('2099-01-01T00:00:00.000Z', expected.id);
    before.set(expected.id, raw(db, expected.id));
  }
  const tables = ['discussion_votes', 'discussion_boosts', 'discussion_comments', 'discussion_comment_votes'];
  const childRows = tables.map(table => snapshot(db, table));
  const restarted = new DiscussionStore(db);
  for (const expected of ACCEPTED_BIRD_TOPICS) {
    const previous = before.get(expected.id);
    assert.deepEqual(raw(db, expected.id), { ...previous, status: 'applied', revision: previous.revision + 1, updated_at: '2099-01-01T00:00:00.001Z', applied_at: '2099-01-01T00:00:00.001Z' });
    const detail = restarted.get(expected.id, author);
    assert.equal(detail.voteCount, 5);
    assert.equal(detail.boosts.length, 5);
    assert.equal(detail.commentCount, 2);
    assert.equal(detail.canEdit, true);
  }
  assert.equal(restarted.list({ status: 'accepted' }).total, 0);
  assert.equal(ACCEPTED_BIRD_TOPICS.length, 9);
  assert.equal(restarted.list({ status: 'applied' }).total, ACCEPTED_BIRD_TOPICS.length);
  assert.deepEqual(tables.map(table => snapshot(db, table)), childRows);
  const topicsAfter = snapshot(db, 'discussion_topics');
  new DiscussionStore(db);
  assert.deepEqual(snapshot(db, 'discussion_topics'), topicsAfter, 'repeated startup is idempotent');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('accepted HDT plugin proposal remains accepted and untouched on startup', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new DiscussionStore(db);
  const topic = store.create(author, { kind: 'new', title: 'HDT插件', animalName: '插件', skillName: '自动采集', body: '不在本次实现范围内' });
  const id = '86baa3c6-d00b-483c-87aa-0149214656cb';
  db.prepare('UPDATE discussion_topics SET id = ?, status = ?, accepted_at = updated_at WHERE id = ?').run(id, 'accepted', topic.id);
  const before = raw(db, id);
  new DiscussionStore(db);
  assert.deepEqual(raw(db, id), before);
});

for (const expected of ACCEPTED_BIRD_TOPICS) {
  for (const variant of [
    { name: 'different ID', patch: { id: 'unrelated-topic' }, status: 'accepted' },
    { name: 'different title', patch: { title: '无关修改' }, status: 'accepted' },
    { name: 'unaccepted', patch: {}, status: 'pending' },
    { name: 'already applied', patch: {}, status: 'applied' },
    { name: 'wrong animal or kind', patch: expected.kind === 'change' ? { animalId: 17 } : { kind: 'change', animalId: 16 }, status: 'accepted' },
  ]) test(`${expected.title}: ${variant.name} stays unchanged on startup`, t => {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    const store = new DiscussionStore(db);
    const topic = createProposal(store, expected, variant.patch);
    db.prepare('UPDATE discussion_topics SET status = ? WHERE id = ?').run(variant.status, topic.id);
    const before = raw(db, topic.id);
    new DiscussionStore(db);
    const expectedAfter = { ...before };
    if (variant.status === 'accepted') expectedAfter.accepted_at = before.updated_at;
    if (variant.status === 'applied') {
      expectedAfter.accepted_at = before.updated_at;
      expectedAfter.applied_at = before.updated_at;
    }
    assert.deepEqual(raw(db, topic.id), expectedAfter);
  });
}
