import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { reconcileDiscussionBoosts } from '../../lib/discussion-boosts.mjs';

const author = { token: 'owner', name: '作者#1234', role: 'player' };
const voter = { token: 'voter', name: 'Café#5678', role: 'player' };
const reason = '这个新机制能让比赛更加有趣和公平';
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new DiscussionStore(db);
  const topic = store.create(author, { kind: 'new', title: '新动物', animalName: '动物的一句话介绍', body: '技能完整介绍' });
  return { db, store, topic };
}

test('startup keeps only the newest current Boost per normalized identity and does not restore withdrawn votes', t => {
  const { db, store, topic } = fixture(t);
  store.setVote(topic.id, voter, true, reason);
  db.exec('DROP INDEX discussion_boosts_author_idx');
  const oldTime = '2026-01-01T00:00:00.000Z';
  db.prepare('UPDATE discussion_boosts SET created_at=? WHERE topic_id=?').run(oldTime, topic.id);
  const insert = db.prepare('INSERT INTO discussion_boosts (id,topic_id,body,author_name,created_at) VALUES(?,?,?,?,?)');
  insert.run('latest', topic.id, '这是目前最新的支持理由', ' Cafe\u0301#5678 ', '2026-02-01T00:00:00.000Z');
  insert.run('withdrawn', topic.id, '这是已经取消的支持理由', '其他人#9999', '2026-03-01T00:00:00.000Z');
  const votesBefore = db.prepare('SELECT * FROM discussion_votes').all();
  const eventsBefore = db.prepare('SELECT * FROM discussion_vote_events').all();
  const upgraded = new DiscussionStore(db);
  const detail = upgraded.get(topic.id, voter);
  assert.equal(detail.voteCount, 1);
  assert.equal(detail.votedByMe, true);
  assert.deepEqual(detail.boosts, [{ id: 'latest', body: '这是目前最新的支持理由', author: { name: voter.name }, createdAt: '2026-02-01T00:00:00.000Z', canModerate: false }]);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_votes').all(), votesBefore);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_vote_events').all(), eventsBefore);
  assert.throws(() => insert.run('duplicate', topic.id, reason, voter.name, oldTime), /UNIQUE constraint failed/);
  assert.deepEqual(new DiscussionStore(db).get(topic.id).boosts, detail.boosts);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('Boost reconciliation handles simultaneous name swaps under its uniqueness index', t => {
  const { db, store, topic } = fixture(t);
  const second = { ...voter, name: '另一个人#9000', token: 'second' };
  store.setVote(topic.id, voter, true, reason);
  store.setVote(topic.id, second, true, '第二个人有不同但完整的支持理由');
  const original = db.prepare('SELECT * FROM discussion_boosts ORDER BY author_name').all();
  const rename = name => name === voter.name ? second.name : name === second.name ? voter.name : name;
  db.exec('BEGIN IMMEDIATE');
  const result = reconcileDiscussionBoosts(db, rename);
  db.exec('COMMIT');
  assert.deepEqual(result, { deleted: 0, updated: 2 });
  for (const row of original) {
    assert.deepEqual({ ...db.prepare('SELECT * FROM discussion_boosts WHERE id=?').get(row.id) }, { ...row, author_name: rename(row.author_name) });
  }
});

test('merging opposite vote reasons keeps the reason matching the surviving vote direction', t => {
  const { db, store, topic } = fixture(t);
  const second = { ...voter, name: '另一个人#9000', token: 'second' };
  const opposed = store.setVote(topic.id, second, true, reason, 'down');
  store.setVote(topic.id, voter, true, '这个较晚发布的支持理由在身份合并后不应覆盖反对理由');
  db.prepare('DELETE FROM discussion_votes WHERE topic_id=? AND voter_identity=?').run(topic.id, voter.name);
  db.exec('BEGIN IMMEDIATE');
  const result = reconcileDiscussionBoosts(db, name => name === voter.name ? second.name : name);
  db.exec('COMMIT');
  assert.deepEqual(result, { deleted: 1, updated: 0 });
  const reconciled = store.get(topic.id, second);
  assert.deepEqual(reconciled.boosts, []);
  assert.deepEqual(reconciled.oppositions, opposed.oppositions);
  assert.equal(reconciled.opposedByMe, true);
});

test('failed migration leaves every original reason intact instead of partially cleaning the table', t => {
  const { db, store, topic } = fixture(t);
  store.setVote(topic.id, voter, true, reason);
  db.exec('DROP INDEX discussion_boosts_author_idx');
  db.prepare('INSERT INTO discussion_boosts (id,topic_id,body,author_name,created_at) VALUES(?,?,?,?,?)').run('newer', topic.id, reason, ' Cafe\u0301#5678 ', '2099-01-01T00:00:00.000Z');
  const before = db.prepare('SELECT * FROM discussion_boosts ORDER BY id').all();
  db.exec("CREATE TRIGGER fail_boost_cleanup BEFORE INSERT ON discussion_boosts BEGIN SELECT RAISE(ABORT,'cleanup failure'); END");
  assert.throws(() => new DiscussionStore(db), /cleanup failure/);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_boosts ORDER BY id').all(), before);
  db.exec('DROP TRIGGER fail_boost_cleanup');
  assert.equal(new DiscussionStore(db).get(topic.id).boosts.length, 1);
});
