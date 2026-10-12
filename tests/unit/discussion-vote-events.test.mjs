import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';

const author = { token: 'private-author-token', name: '作者#1234', role: 'player' };
const supporter = { token: 'private-supporter-token', name: '支持者#5678', role: 'player' };
const reason = '这个玩法可以让比赛更有趣也更公平';
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new DiscussionStore(db);
  const topic = store.create(author, { kind: 'new', title: '测试动物', animalName: '简短介绍', body: '技能详细介绍' });
  const events = () => db.prepare('SELECT voter_identity,action,request_mode,support_count,created_at FROM discussion_vote_events WHERE topic_id=? ORDER BY created_at,id').all(topic.id).map(row => ({ ...row }));
  return { db, store, topic, events };
}

test('vote history records actual support and withdrawal across sessions without duplicate retries or credentials', t => {
  const { db, store, topic, events } = fixture(t);
  store.setVote(topic.id, supporter, true, reason);
  store.setVote(topic.id, { ...supporter, token: 'rotated', role: 'judge' }, true);
  store.setVote(topic.id, supporter, false);
  store.setVote(topic.id, supporter, false);
  assert.deepEqual(events().map(({ created_at, ...row }) => row), [
    { voter_identity: supporter.name, action: 'support', request_mode: 'explicit', support_count: 1 },
    { voter_identity: supporter.name, action: 'withdraw', request_mode: 'explicit', support_count: 0 },
  ]);
  assert.ok(events()[0].created_at < events()[1].created_at);
  assert.ok(!JSON.stringify(events()).includes(supporter.token));
  assert.deepEqual(store.get(topic.id).boosts, []);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_boosts WHERE topic_id=?').get(topic.id).n, 0);
  const restarted = new DiscussionStore(db);
  assert.equal(restarted.get(topic.id).voteCount, 0);
  assert.deepEqual(restarted.get(topic.id).boosts, []);
  assert.equal(events().length, 2);
});

test('internal legacy toggles and author self-votes record their source while keeping external support counts correct', t => {
  const { store, topic, events } = fixture(t);
  store.toggleVote(topic.id, author, reason);
  store.toggleVote(topic.id, author);
  assert.deepEqual(store.get(topic.id).boosts, []);
  assert.deepEqual(events().map(({ created_at, ...row }) => row), [
    { voter_identity: author.name, action: 'support', request_mode: 'toggle', support_count: 0 },
    { voter_identity: author.name, action: 'withdraw', request_mode: 'toggle', support_count: 0 },
  ]);
});

test('audit failures roll back support, Boost, milestone and withdrawal atomically', t => {
  const { db, store, topic, events } = fixture(t);
  db.exec("CREATE TRIGGER fail_vote_audit BEFORE INSERT ON discussion_vote_events BEGIN SELECT RAISE(ABORT,'audit failure'); END");
  assert.throws(() => store.setVote(topic.id, supporter, true, reason), /audit failure/);
  assert.equal(store.get(topic.id).voteCount, 0);
  assert.equal(store.get(topic.id).boosts.length, 0);
  assert.equal(store.get(topic.id).timeline.supportReachedAt, null);
  assert.deepEqual(events(), []);
  db.exec('DROP TRIGGER fail_vote_audit');
  const supported = store.setVote(topic.id, supporter, true, reason);
  db.exec("CREATE TRIGGER fail_vote_audit BEFORE INSERT ON discussion_vote_events BEGIN SELECT RAISE(ABORT,'audit failure'); END");
  assert.throws(() => store.setVote(topic.id, supporter, false), /audit failure/);
  assert.equal(store.get(topic.id).voteCount, 1);
  assert.equal(store.get(topic.id, supporter).votedByMe, true);
  assert.deepEqual(store.get(topic.id).boosts, supported.boosts, 'failed withdrawal restores the exact existing Boost');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_boosts WHERE topic_id=?').get(topic.id).n, 1);
  assert.equal(events().length, 1);
});

test('startup adds an empty vote history to an existing database without inventing past withdrawals or losing votes', t => {
  const { db, store, topic } = fixture(t);
  store.setVote(topic.id, supporter, true, reason);
  db.exec('DROP TABLE discussion_vote_events');
  const upgraded = new DiscussionStore(db);
  assert.equal(upgraded.get(topic.id).voteCount, 1);
  assert.equal(upgraded.get(topic.id).boosts.length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_vote_events').get().n, 0);
  upgraded.setVote(topic.id, supporter, false);
  assert.equal(db.prepare('SELECT action FROM discussion_vote_events').get().action, 'withdraw');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
