import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';

const author = { token: 'author', name: '作者#1234', role: 'player' };
const voter = { token: 'voter', name: '玩家#5678', role: 'player' };
const admin = { token: 'admin', name: '管理#9999', canAdoptTopics: true, canModerateDiscussions: true };
const reason = '这个机制需要考虑更多实际对局中的影响';
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const rewards = [], notifications = [];
  const store = new DiscussionStore(db, { onAdopt: events => rewards.push(...events), onNotify: notice => notifications.push(notice) });
  const topic = store.create(author, { kind: 'new', title: '新动物', animalName: '机制介绍', body: '完整的技能设计说明' });
  return { db, store, topic, rewards, notifications };
}

test('topic opposition keeps support counts and adoption rewards limited to supporters', t => {
  const { db, store, topic, rewards } = fixture(t);
  const opposed = store.setVote(topic.id, voter, true, reason, 'down');
  assert.equal(opposed.voteCount, 0);
  assert.equal(opposed.opposeCount, 1);
  assert.equal(opposed.votedByMe, false);
  assert.equal(opposed.opposedByMe, true);
  assert.equal(opposed.votedDirection, 'down');
  assert.equal(opposed.voted, true);
  assert.deepEqual(opposed.boosts, []);
  assert.equal(opposed.oppositions[0].body, reason);
  assert.equal(opposed.oppositions[0].direction, 'down');
  store.setVote(topic.id, author, true, reason, 'down');
  assert.equal(store.get(topic.id).opposeCount, 1, 'self-opposition follows the self-support counting rule');
  const supporter = { ...voter, name: '支持者#1000', token: 'supporter' };
  store.setVote(topic.id, supporter, true, reason);
  const listed = store.list({}, voter).items.find(item => item.id === topic.id);
  assert.equal(listed.voteCount, 1);
  assert.equal(listed.votedByMe, false);
  assert.equal(listed.opposedByMe, true);
  assert.equal(store.get(topic.id).timeline.supportReachedAt, null);
  store.adopt(topic.id, admin, { revision: topic.revision });
  assert.deepEqual(rewards.filter(event => event.kind === 'topic_support').map(event => event.name), [supporter.name]);
  assert.equal(db.prepare('SELECT support_count FROM discussion_vote_events WHERE action=?').get('oppose').support_count, 0);
});

test('opposition and support switch atomically after validating a fresh reason and withdrawals affect only their direction', t => {
  const { db, store, topic } = fixture(t);
  const supported = store.setVote(topic.id, voter, true, reason);
  for (const invalid of [undefined, '', '太短', '字'.repeat(2001), `${reason}，\n。`, `${reason}\u0000`]) {
    assert.throws(() => store.setVote(topic.id, voter, true, invalid, 'down'), error => error.status === 400);
    assert.deepEqual(store.get(topic.id).boosts, supported.boosts);
  }
  const opposed = store.setVote(topic.id, { ...voter, token: 'rotated' }, true, reason, 'down');
  assert.equal(opposed.voteCount, 0);
  assert.equal(opposed.opposeCount, 1);
  assert.deepEqual(opposed.boosts, []);
  assert.notEqual(opposed.oppositions[0].id, supported.boosts[0].id);
  const retry = store.setVote(topic.id, voter, true, undefined, 'down');
  assert.deepEqual(retry.oppositions, opposed.oppositions);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_vote_events').get().n, 2);
  assert.equal(store.setVote(topic.id, voter, false).opposedByMe, true, 'a delayed support withdrawal cannot cancel opposition');
  assert.equal(store.setVote(topic.id, voter, false, undefined, 'down').votedDirection, null);
  assert.deepEqual(store.get(topic.id).oppositions, []);
  store.setVote(topic.id, voter, true, reason, 'down');
  assert.throws(() => store.setVote(topic.id, voter, true), /支持理由/);
  const switchedBack = store.setVote(topic.id, voter, true, '重新思考后我认为这个技能仍然值得支持');
  assert.equal(switchedBack.voteCount, 1);
  assert.equal(switchedBack.opposeCount, 0);
  assert.deepEqual(switchedBack.oppositions, []);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_votes WHERE topic_id=?').get(topic.id).n, 1);
  assert.throws(() => store.setVote(topic.id, voter, true, reason, 'invalid'), /投票方向/);
});

test('a failed switch or opposition withdrawal restores the exact vote and public explanation', t => {
  const { db, store, topic } = fixture(t);
  const supported = store.setVote(topic.id, voter, true, reason);
  db.exec("CREATE TRIGGER reject_vote_audit BEFORE INSERT ON discussion_vote_events BEGIN SELECT RAISE(ABORT,'audit failed'); END");
  assert.throws(() => store.setVote(topic.id, voter, true, reason, 'down'), /audit failed/);
  assert.deepEqual(store.get(topic.id).boosts, supported.boosts);
  assert.equal(store.get(topic.id).opposeCount, 0);
  db.exec('DROP TRIGGER reject_vote_audit');
  const opposed = store.setVote(topic.id, voter, true, reason, 'down');
  db.exec("CREATE TRIGGER reject_vote_audit BEFORE INSERT ON discussion_vote_events BEGIN SELECT RAISE(ABORT,'audit failed'); END");
  assert.throws(() => store.setVote(topic.id, voter, false, undefined, 'down'), /audit failed/);
  assert.deepEqual(store.get(topic.id).oppositions, opposed.oppositions);
  assert.equal(store.get(topic.id).opposeCount, 1);
});

test('startup upgrades legacy support rows and retains opposition and reasons across repeated restarts', t => {
  const { db, store, topic } = fixture(t);
  const supported = store.setVote(topic.id, voter, true, reason);
  for (const table of ['discussion_votes', 'discussion_boosts', 'discussion_vote_events']) db.exec(`ALTER TABLE ${table} DROP COLUMN direction`);
  const upgraded = new DiscussionStore(db);
  assert.deepEqual(upgraded.get(topic.id).boosts, supported.boosts);
  assert.equal(upgraded.get(topic.id, voter).votedDirection, 'up');
  assert.equal(db.prepare('SELECT direction FROM discussion_votes').get().direction, 1);
  const opposed = upgraded.setVote(topic.id, voter, true, reason, 'down');
  assert.deepEqual(new DiscussionStore(db).get(topic.id, voter).oppositions, opposed.oppositions);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('moderating opposition withdraws only opposition and preserves a legitimate historical support milestone', t => {
  const { db, store, topic, notifications } = fixture(t);
  const supporters = Array.from({ length: 5 }, (_, index) => ({ token: `support-${index}`, name: `支持者${index}#1000` }));
  for (const supporter of supporters) store.setVote(topic.id, supporter, true, reason);
  const reachedAt = store.get(topic.id).timeline.supportReachedAt;
  for (const supporter of supporters.slice(0, 2)) store.setVote(topic.id, supporter, false);
  const opposed = store.setVote(topic.id, voter, true, reason, 'down');
  assert.throws(() => store.deleteBoost(topic.id, opposed.oppositions[0].id, voter, { reason }), error => error.status === 403);
  const result = store.deleteBoost(topic.id, opposed.oppositions[0].id, admin, { reason });
  assert.equal(result.voteCount, 3);
  assert.equal(result.opposeCount, 0);
  assert.deepEqual(result.oppositions, []);
  assert.equal(result.timeline.supportReachedAt, reachedAt);
  assert.equal(new DiscussionStore(db).get(topic.id).timeline.supportReachedAt, reachedAt);
  assert.match(notifications.at(-1).title, /反对理由/);
  assert.match(notifications.at(-1).body, /反对理由及对应反对/);
});

test('opposition cannot reach the support milestone and closed topics reject either direction', t => {
  const { db, store, topic } = fixture(t);
  for (let index = 0; index < 5; index++) store.setVote(topic.id, { token: `v${index}`, name: `反对者${index}#1000` }, true, reason, 'down');
  assert.equal(store.get(topic.id).timeline.supportReachedAt, null);
  for (const status of ['applied', 'expired']) {
    db.prepare('UPDATE discussion_topics SET status=? WHERE id=?').run(status, topic.id);
    assert.throws(() => store.setVote(topic.id, voter, true, reason, 'down'), error => error.status === 409);
    assert.throws(() => store.setVote(topic.id, voter, true, reason), error => error.status === 409);
  }
});

test('changing directions after adoption keeps the original reward snapshot fixed across reconciliation', t => {
  const { store, topic, rewards } = fixture(t);
  const originalSupporter = { ...voter, token: 'supporter', name: '原支持者#3456' };
  store.setVote(topic.id, originalSupporter, true, reason);
  store.setVote(topic.id, voter, true, reason, 'down');
  store.adopt(topic.id, admin, { revision: topic.revision });
  store.setVote(topic.id, voter, true, reason);
  store.setVote(topic.id, originalSupporter, true, reason, 'down');
  store.reconcileQuotaRewards();
  const supportRecipients = new Set(rewards.filter(event => event.kind === 'topic_support').map(event => event.name));
  assert.deepEqual([...supportRecipients], [originalSupporter.name]);
});
