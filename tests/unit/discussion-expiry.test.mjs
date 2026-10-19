import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse('2026-10-12T00:00:00.000Z');
const author = { token: 'expiry-author', name: '作者#1234', role: 'player' };
const other = { token: 'expiry-other', name: '其他人#1234', role: 'judge' };
const developer = { token: 'expiry-developer', name: '开发者#1234', role: 'player', canAdoptTopics: true };
const payload = { kind: 'new', title: '新动物', animalName: '新的动物玩法', skillName: '新技能', body: '这是初版技能介绍。' };
const reason = '支持这个议题，因为它能丰富比赛玩法';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const clock = { value: START };
  const store = new DiscussionStore(db, { now: () => clock.value });
  return { db, clock, store };
}

function failsStatus(fn, expected) {
  assert.throws(fn, error => error.status === expected);
}

test('topics expire at the exact fourteen-day boundary once, leave regular lists and animal filters, and expose only the author countdown', t => {
  const { clock, store } = fixture(t);
  const topic = store.create(author, payload);
  assert.equal(topic.publishedAt, new Date(START).toISOString());
  assert.equal(topic.expiresAt, new Date(START + 14 * DAY).toISOString());
  assert.equal(store.get(topic.id, other).expiresAt, null);
  assert.equal(store.get(topic.id).expiresAt, null);
  assert.equal(store.get(topic.id, { ...author, token: 'new-session', allowNameOwnership: true }).expiresAt, topic.expiresAt);
  clock.value = START + 14 * DAY - 1;
  assert.equal(store.expireTopics(), 0);
  assert.equal(store.get(topic.id, author).status, 'pending');
  clock.value++;
  assert.equal(store.expireTopics(), 1);
  const expired = store.get(topic.id, author);
  assert.equal(expired.status, 'expired');
  assert.equal(expired.revision, 2);
  assert.equal(expired.expiredAt, topic.expiresAt);
  assert.equal(expired.expiresAt, null);
  assert.equal(expired.canEdit, true);
  assert.equal(store.get(topic.id, other).canEdit, false);
  assert.equal(store.get(topic.id, developer).canAdopt, true);
  assert.equal(store.expireTopics(), 0);
  assert.equal(store.get(topic.id).revision, 2);
  const list = store.list();
  assert.equal(list.total, 0);
  assert.deepEqual(list.animalFilters, []);
  assert.deepEqual(list.statusCounts, { pending: 0, accepted: 0, applied: 0, expired: 1, voided: 0 });
  const archive = store.list({ status: 'expired' }, author);
  assert.equal(archive.total, 1);
  assert.equal(archive.animalFilters[0].topicId, topic.id);
});

test('comments, votes, pending edits and restarts preserve the original publication deadline', t => {
  const { db, clock, store } = fixture(t);
  const topic = store.create(author, payload);
  clock.value = START + 13 * DAY;
  store.addComment(topic.id, other, { body: '在临近截止时留言。' });
  store.setVote(topic.id, other, true, reason);
  const edited = store.update(topic.id, author, { ...payload, body: '这是改进后的技能介绍。', revision: topic.revision });
  assert.equal(edited.publishedAt, topic.publishedAt);
  assert.equal(edited.expiresAt, topic.expiresAt);
  const restarted = new DiscussionStore(db, { now: () => clock.value });
  assert.equal(restarted.get(topic.id, author).expiresAt, topic.expiresAt);
  clock.value = START + 14 * DAY;
  const expired = restarted.get(topic.id, author);
  assert.equal(expired.status, 'expired');
  assert.equal(expired.voteCount, 1);
  assert.equal(expired.comments.length, 1);
  assert.equal(expired.body, edited.body);
});

test('five supporters permanently exempt a topic even if a supporter later withdraws; accepted and applied topics are exempt too', t => {
  const { db, clock, store } = fixture(t);
  const supported = store.create(author, payload);
  const accepted = store.create(author, { ...payload, title: '提前采纳' });
  const applied = store.create(author, { ...payload, title: '已经应用' });
  store.adopt(accepted.id, developer, { revision: 1 });
  store.adopt(applied.id, developer, { revision: 1 });
  db.prepare("UPDATE discussion_topics SET status = 'applied', applied_at = ? WHERE id = ?").run(new Date(START).toISOString(), applied.id);
  const voters = Array.from({ length: 5 }, (_, i) => ({ ...other, token: `voter-${i}`, name: `支持者${i}#1234` }));
  for (const voter of voters) store.setVote(supported.id, voter, true, reason);
  const milestone = store.get(supported.id, author).timeline.supportReachedAt;
  assert.ok(milestone);
  assert.equal(store.get(supported.id, author).expiresAt, null);
  store.setVote(supported.id, voters[0], false);
  clock.value = START + 28 * DAY;
  assert.equal(store.expireTopics(), 0);
  assert.equal(store.get(supported.id).status, 'pending');
  assert.equal(store.get(supported.id).voteCount, 4);
  assert.equal(store.get(supported.id).timeline.supportReachedAt, milestone);
  assert.equal(store.get(accepted.id).status, 'accepted');
  assert.equal(store.get(applied.id).status, 'applied');
});

test('a fifth supporter arriving at the deadline cannot vote or reopen an expired topic; expiry persists after rejected writes', t => {
  const { db, clock, store } = fixture(t);
  const topic = store.create(author, payload);
  for (let i = 0; i < 4; i++) store.setVote(topic.id, { ...other, name: `支持者${i}#1234` }, true, reason);
  clock.value = START + 14 * DAY;
  failsStatus(() => store.setVote(topic.id, other, true, reason), 409);
  const row = db.prepare('SELECT status, revision FROM discussion_topics WHERE id = ?').get(topic.id);
  assert.equal(row.status, 'expired');
  assert.equal(row.revision, 2);
  assert.equal(store.get(topic.id).voteCount, 4);
  failsStatus(() => store.addComment(topic.id, other, { body: '截止后留言' }), 409);
});

test('only the author can republish after a real change, retaining votes, boosts and threaded comments with a new fourteen-day period', t => {
  const { clock, store } = fixture(t);
  const topic = store.create(author, payload);
  store.setVote(topic.id, other, true, reason);
  const first = store.addComment(topic.id, other, { body: '保留的留言' }).comments[0];
  const before = store.addComment(topic.id, author, { body: '保留的回复', parentId: first.id });
  clock.value = START + 15 * DAY;
  const expired = store.get(topic.id, author);
  failsStatus(() => store.update(topic.id, other, { ...payload, body: '别人改动', revision: expired.revision }), 403);
  failsStatus(() => store.update(topic.id, author, { ...payload, revision: expired.revision }), 400);
  failsStatus(() => store.update(topic.id, author, { ...payload, body: '作者改动', revision: topic.revision }), 409);
  const republished = store.update(topic.id, author, { ...payload, body: '作者修订后的新方案。', revision: expired.revision });
  assert.equal(republished.status, 'pending');
  assert.equal(republished.revision, 3);
  assert.equal(republished.createdAt, topic.createdAt);
  assert.equal(republished.publishedAt, republished.updatedAt);
  assert.equal(Date.parse(republished.publishedAt), clock.value + 1, 'republication timestamp is newer than the expiry revision');
  assert.equal(republished.expiresAt, new Date(Date.parse(republished.publishedAt) + 14 * DAY).toISOString());
  assert.equal(republished.expiredAt, null);
  assert.equal(republished.voteCount, 1);
  assert.deepEqual(republished.boosts, before.boosts);
  assert.deepEqual(republished.comments.map(comment => [comment.id, comment.parentId, comment.body]), before.comments.map(comment => [comment.id, comment.parentId, comment.body]));
  assert.equal(store.list().items[0].id, topic.id);
  assert.equal(store.list({ status: 'expired' }).total, 0);
  clock.value = Date.parse(republished.expiresAt);
  assert.equal(store.get(topic.id).status, 'expired');
});

test('expired topics freeze comment activity but authors may delete them or developers may adopt without five votes', t => {
  const { clock, store } = fixture(t);
  const topic = store.create(author, payload);
  const deletable = store.create(author, { ...payload, title: '可删除' });
  const comment = store.addComment(topic.id, other, { body: '已存在留言' }).comments[0];
  clock.value = START + 14 * DAY;
  const expired = store.get(topic.id, author);
  assert.equal(expired.comments[0].canEdit, false);
  failsStatus(() => store.updateComment(topic.id, comment.id, other, { body: '改留言', revision: 1 }), 409);
  failsStatus(() => store.deleteComment(topic.id, comment.id, other, { revision: 1 }), 409);
  failsStatus(() => store.setCommentVote(topic.id, comment.id, author, 'up'), 409);
  failsStatus(() => store.adoptComment(topic.id, comment.id, author, { revision: 1 }), 409);
  failsStatus(() => store.adopt(topic.id, author, { revision: expired.revision }), 403);
  const adopted = store.adopt(topic.id, developer, { revision: expired.revision });
  assert.equal(adopted.status, 'accepted');
  assert.equal(adopted.voteCount, 0);
  // Existing accepted/applied-topic comment voting remains available.
  assert.equal(store.setCommentVote(topic.id, comment.id, author, 'up').comments[0].upVoteCount, 1);
  const expiredDeletable = store.get(deletable.id, author);
  failsStatus(() => store.delete(deletable.id, other, { revision: expiredDeletable.revision }), 403);
  assert.equal(store.delete(deletable.id, author, { revision: expiredDeletable.revision }).deleted, true);
});

test('old CHECK schemas gain expiry fields once and preserve associated rows and historical five-support milestones', t => {
  const { db, clock, store } = fixture(t);
  const topic = store.create(author, payload);
  const comment = store.addComment(topic.id, other, { body: '历史留言' }).comments[0];
  store.setCommentVote(topic.id, comment.id, author, 'up');
  for (let i = 0; i < 5; i++) store.setVote(topic.id, { ...other, name: `老支持者${i}#1234` }, true, reason);
  const oldSql = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'discussion_topics'").get().sql
    .replace(/CREATE TABLE (?:(?:"discussion_topics")|discussion_topics)/, 'CREATE TABLE legacy_topics')
    .replace(", 'expired'", '')
    .replace(/,\s*published_at TEXT/, '').replace(/,\s*expires_at TEXT/, '').replace(/,\s*expired_at TEXT/, '');
  const columns = db.prepare('PRAGMA table_info(discussion_topics)').all().map(column => column.name)
    .filter(name => !['published_at', 'expires_at', 'expired_at'].includes(name)).join(', ');
  db.exec(`PRAGMA foreign_keys = OFF; ${oldSql};
    INSERT INTO legacy_topics (${columns}) SELECT ${columns} FROM discussion_topics;
    DROP TABLE discussion_topics; ALTER TABLE legacy_topics RENAME TO discussion_topics;
    UPDATE discussion_topics SET support_reached_at = NULL;
    PRAGMA foreign_keys = ON;`);
  clock.value = START + 30 * DAY;
  const migrated = new DiscussionStore(db, { now: () => clock.value });
  const detail = migrated.get(topic.id, author);
  assert.equal(detail.status, 'pending');
  assert.equal(detail.publishedAt, topic.createdAt);
  assert.equal(detail.voteCount, 5);
  assert.ok(detail.timeline.supportReachedAt);
  assert.equal(detail.expiresAt, null);
  assert.equal(detail.comments[0].id, comment.id);
  assert.equal(detail.comments[0].upVoteCount, 1);
  assert.equal(detail.boosts.length, 5);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const before = db.prepare('SELECT * FROM discussion_topics WHERE id = ?').get(topic.id);
  new DiscussionStore(db, { now: () => clock.value });
  assert.deepEqual(db.prepare('SELECT * FROM discussion_topics WHERE id = ?').get(topic.id), before);
});

test('startup backfills the original deadline and expires old unsupported topics without dropping their discussion history', t => {
  const { db, clock, store } = fixture(t);
  const topic = store.create(author, payload);
  store.setVote(topic.id, other, true, reason);
  const comment = store.addComment(topic.id, other, { body: '旧议题的留言' }).comments[0];
  db.prepare('UPDATE discussion_topics SET published_at = NULL, expires_at = NULL WHERE id = ?').run(topic.id);
  clock.value = START + 30 * DAY;
  const restarted = new DiscussionStore(db, { now: () => clock.value });
  const expired = restarted.get(topic.id, author);
  assert.equal(expired.status, 'expired');
  assert.equal(expired.publishedAt, topic.createdAt);
  assert.equal(expired.expiredAt, topic.expiresAt);
  assert.equal(expired.revision, 2);
  assert.equal(expired.voteCount, 1);
  assert.equal(expired.boosts.length, 1);
  assert.equal(expired.comments[0].id, comment.id);
  assert.equal(new DiscussionStore(db, { now: () => clock.value }).get(topic.id).revision, 2);
});
