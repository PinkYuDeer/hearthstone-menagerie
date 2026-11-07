import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { ADOPTED_1107_TOPICS } from '../../lib/migrations/adopted-1107.mjs';
import { GAMEPLAY_ACHIEVEMENTS } from '../../lib/gameplay-achievements.mjs';
import { roleIdForAnimal } from '../../lib/animal-keys.mjs';
import { ROLE_NAMES } from '../../lib/skills.mjs';

const author = { token: 'adopted-author', name: '提议人#1107', role: 'player' };
const raw = (db, id) => ({ ...db.prepare('SELECT * FROM discussion_topics WHERE id = ?').get(id) });
function proposal(store, topic, { status = 'accepted', title = topic.title } = {}) {
  const created = store.create(author, { kind: topic.kind, ...(topic.kind === 'achievement' ? { requestType: 'new' } : {}), title,
    ...(topic.animalId == null ? { animalName: '提议说明' } : { animalId: topic.animalId }), skillName: '原始技能名', body: '保留原始提议内容' });
  store.db.prepare('UPDATE discussion_topics SET id = ?, status = ?, accepted_at = updated_at WHERE id = ?').run(topic.id, status, created.id);
  return raw(store.db, topic.id);
}

test('the nine implemented 1107 proposals point at real animals or achievements', () => {
  assert.equal(ADOPTED_1107_TOPICS.length, 9);
  for (const topic of ADOPTED_1107_TOPICS) {
    if (topic.achievementId) assert.ok(GAMEPLAY_ACHIEVEMENTS[topic.achievementId]);
    else {
      const roleId = roleIdForAnimal(topic.animalKey);
      assert.ok(ROLE_NAMES[roleId]);
      if (topic.kind === 'new') assert.equal(ROLE_NAMES[roleId], topic.title);
      else assert.equal(topic.animalId, roleId);
    }
  }
});

test('accepted 1107 proposals become applied once on startup, keeping comments', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = new DiscussionStore(db);
  const before = new Map();
  for (const topic of ADOPTED_1107_TOPICS) {
    before.set(topic.id, proposal(store, topic));
    store.addComment(topic.id, author, { body: '采纳前的评论' });
  }
  const comments = db.prepare('SELECT * FROM discussion_comments ORDER BY id').all();
  new DiscussionStore(db);
  for (const topic of ADOPTED_1107_TOPICS) {
    const previous = before.get(topic.id), next = raw(db, topic.id);
    assert.deepEqual(next, { ...previous, status: 'applied', applied_at: next.applied_at, updated_at: next.applied_at, revision: previous.revision + 1 });
    assert.ok(next.applied_at > previous.updated_at);
  }
  assert.deepEqual(db.prepare('SELECT * FROM discussion_comments ORDER BY id').all(), comments);
  const once = db.prepare('SELECT * FROM discussion_topics ORDER BY id').all();
  new DiscussionStore(db);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_topics ORDER BY id').all(), once);
});

for (const variant of ['pending', 'wrong-title', 'wrong-id']) test(`${variant} topics stay untouched`, t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = new DiscussionStore(db);
  const topic = { ...ADOPTED_1107_TOPICS[0], ...(variant === 'wrong-id' ? { id: 'unrelated-proposal' } : {}) };
  const before = proposal(store, topic, { status: variant === 'pending' ? 'pending' : 'accepted', title: variant === 'wrong-title' ? '其他动物' : topic.title });
  new DiscussionStore(db);
  assert.deepEqual(raw(db, topic.id), before);
});
