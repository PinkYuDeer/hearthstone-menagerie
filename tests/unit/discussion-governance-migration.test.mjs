import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { DISCUSSION_GOVERNANCE_TOPICS } from '../../lib/migrations/discussion-governance-topics.mjs';

test('startup applies the two exact accepted governance proposals once without altering their content or votes', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new DiscussionStore(db);
  const author = { token: 'author', name: '作者#1234', role: 'player' };
  const developer = { token: 'developer', name: '开发者#1234', role: 'player', canAdoptTopics: true };
  for (const topic of DISCUSSION_GOVERNANCE_TOPICS) {
    const created = store.create(author, { kind: topic.kind, requestType: 'change', title: topic.title,
      animalName: '明确社区议题与教程资格的规则', body: '保留作者原提议文字及其社区投票记录。' });
    db.prepare('UPDATE discussion_topics SET id=? WHERE id=?').run(topic.id, created.id);
    store.setVote(topic.id, developer, true, '这能让社区的规则与资格记录变得更明确。');
    store.adopt(topic.id, developer, { revision: store.get(topic.id).revision });
  }
  const before = DISCUSSION_GOVERNANCE_TOPICS.map(topic => store.get(topic.id));
  const migrated = new DiscussionStore(db);
  for (let i = 0; i < before.length; i++) {
    const after = migrated.get(before[i].id);
    assert.equal(after.status, 'applied');
    assert.ok(after.timeline.appliedAt);
    assert.equal(after.timeline.acceptedAt, before[i].timeline.acceptedAt);
    for (const key of ['title', 'body', 'voteCount', 'createdAt']) assert.equal(after[key], before[i][key]);
    assert.deepEqual(after.author, before[i].author);
    new DiscussionStore(db);
    assert.equal(migrated.get(after.id).revision, after.revision);
  }
});
