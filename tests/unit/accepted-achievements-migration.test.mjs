import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { ACCEPTED_ACHIEVEMENT_TOPICS } from '../../lib/migrations/accepted-achievements.mjs';
import { GAMEPLAY_ACHIEVEMENTS } from '../../lib/gameplay-achievements.mjs';

const author = { token:'achievement-author', name:'成就提议人#1015', role:'player' };
const raw = (db, id) => ({ ...db.prepare('SELECT * FROM discussion_topics WHERE id = ?').get(id) });
function proposal(store, topic, { status='accepted', title=topic.title } = {}) {
  const created = store.create(author, { kind:topic.kind, requestType:topic.kind==='mechanism'?'change':'new', title, animalName:'成就说明', body:'保留原始成就提案' });
  store.db.prepare("UPDATE discussion_topics SET id=?,status=?,accepted_at=updated_at WHERE id=?").run(topic.id,status,created.id);
  return raw(store.db, topic.id);
}

test('only the five implemented accepted achievement proposals become applied on startup', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = new DiscussionStore(db);
  assert.equal(ACCEPTED_ACHIEVEMENT_TOPICS.length, 5);
  const before = new Map();
  for (const topic of ACCEPTED_ACHIEVEMENT_TOPICS) {
    assert.ok(GAMEPLAY_ACHIEVEMENTS[topic.achievementId]);
    before.set(topic.id, proposal(store, topic));
    store.addComment(topic.id, author, { body:'采纳前的评论' });
  }
  const comments = db.prepare('SELECT * FROM discussion_comments ORDER BY id').all();
  new DiscussionStore(db);
  for (const topic of ACCEPTED_ACHIEVEMENT_TOPICS) {
    const previous = before.get(topic.id), next = raw(db, topic.id);
    assert.deepEqual(next, { ...previous, status:'applied', applied_at:next.applied_at,
      updated_at:next.applied_at, revision:previous.revision+1 });
    assert.ok(next.applied_at > previous.updated_at);
  }
  assert.deepEqual(db.prepare('SELECT * FROM discussion_comments ORDER BY id').all(), comments);
  const once = db.prepare('SELECT * FROM discussion_topics ORDER BY id').all();
  new DiscussionStore(db);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_topics ORDER BY id').all(), once);
  assert.equal(GAMEPLAY_ACHIEVEMENTS.being_targeted.title, '被...被针对了！');
});

for (const variant of ['pending', 'wrong-title', 'wrong-id']) test(`unimplemented or ${variant} topics stay untouched`, t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = new DiscussionStore(db);
  const topic = { ...ACCEPTED_ACHIEVEMENT_TOPICS[0], ...(variant === 'wrong-id' ? { id:'unrelated-proposal' } : {}) };
  const before = proposal(store, topic, { status:variant==='pending'?'pending':'accepted', title:variant==='wrong-title'?'其他成就':topic.title });
  new DiscussionStore(db);
  assert.deepEqual(raw(db, topic.id), before);
});
