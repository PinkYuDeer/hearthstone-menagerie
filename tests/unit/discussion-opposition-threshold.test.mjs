import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';

const author = { token: 'threshold-author', name: '作者#1234', role: 'player' };
const admin = { token: 'threshold-admin', name: '管理#9999', canAdoptTopics: true, canModerateDiscussions: true };
const input = { kind: 'new', title: '需要讨论的新机制', animalName: '完整机制介绍', body: '这是一份可供讨论的机制方案' };
const reason = '这个机制需要考虑更多实际对局中的影响';
const DAY = 86400000;
const voter = (side, index) => ({ token: `${side}-${index}`, name: `${side}${index}#1000` });

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const clock = { value: Date.parse('2026-10-01T00:00:00.000Z') };
  const rewards = [];
  const store = new DiscussionStore(db, { now: () => clock.value, onAdopt: events => rewards.push(...events) });
  const topic = store.create(author, input);
  const vote = (side, index) => store.setVote(topic.id, voter(side, index), true, reason, side === '反对' ? 'down' : 'up');
  return { db, clock, store, topic, rewards, vote };
}

test('timeline follows the larger effective count and a tie keeps support before five votes', t => {
  const { store, topic, vote } = fixture(t);
  assert.equal(store.get(topic.id).timeline.direction, 'up');
  assert.equal(vote('反对', 0).timeline.direction, 'down');
  assert.equal(vote('支持', 0).timeline.direction, 'up');
  const own = store.setVote(topic.id, author, true, reason, 'down');
  assert.equal(own.opposeCount, 1);
  assert.equal(own.timeline.direction, 'up', 'author opposition cannot break a tie');
  for (let i = 1; i < 4; i++) vote('反对', i);
  const fourth = store.get(topic.id);
  assert.equal(fourth.status, 'pending');
  assert.equal(fourth.timeline.direction, 'down');
  assert.equal(fourth.timeline.oppositionReachedAt, null);
  assert.equal(fourth.timeline.voidedAt, null);
});

test('authors cannot delete voided proposals regardless of previous adoption', t => {
  for (const accepted of [false, true]) {
    const { store, topic, vote } = fixture(t);
    if (accepted) store.adopt(topic.id, admin, { revision: topic.revision });
    for (let i = 0; i < 5; i++) vote('反对', i);
    const current = store.get(topic.id, author);
    assert.throws(() => store.delete(topic.id, author, { revision: current.revision }), { status: 409 });
    assert.equal(store.get(topic.id).status, 'voided');
    store.delete(topic.id, admin, { revision: current.revision, reason: '管理审核后删除不当内容' });
    assert.throws(() => store.get(topic.id), { status: 404 });
  }
});

test('the fifth leading opposition atomically voids a topic and freezes participation across restarts', t => {
  const { db, clock, store, topic, rewards, vote } = fixture(t);
  const comment = store.addComment(topic.id, voter('留言', 0), { body: '应当保留的讨论内容' }).comments[0];
  for (let i = 0; i < 4; i++) vote('反对', i);
  clock.value += DAY;
  const fifth = vote('反对', 4);
  assert.equal(fifth.status, 'voided');
  assert.equal(fifth.revision, topic.revision + 1);
  assert.equal(fifth.opposeCount, 5);
  assert.equal(fifth.timeline.direction, 'down');
  assert.equal(fifth.timeline.oppositionReachedAt, fifth.updatedAt);
  assert.equal(fifth.timeline.voidedAt, fifth.updatedAt);
  assert.equal(fifth.timeline.supportReachedAt, null);
  assert.deepEqual(rewards, []);
  assert.equal(store.get(topic.id, author).canEdit, false);
  assert.equal(store.get(topic.id, admin).canAdopt, false);
  assert.equal(store.get(topic.id, voter('留言', 0)).comments[0].canEdit, false);
  for (const direction of ['up', 'down']) {
    assert.throws(() => store.setVote(topic.id, voter('新选民', 0), true, reason, direction), error => error.status === 409);
    assert.throws(() => store.setVote(topic.id, voter('反对', 4), false, undefined, direction), error => error.status === 409);
  }
  for (const action of [
    () => store.addComment(topic.id, author, { body: '关闭后的留言' }),
    () => store.updateComment(topic.id, comment.id, voter('留言', 0), { revision: 1, body: '关闭后改动' }),
    () => store.deleteComment(topic.id, comment.id, voter('留言', 0), { revision: 1 }),
    () => store.setCommentVote(topic.id, comment.id, author, 'up'),
    () => store.adoptComment(topic.id, comment.id, author, { revision: 1 }),
    () => store.adopt(topic.id, admin, { revision: fifth.revision }),
    () => store.update(topic.id, author, { ...input, body: '关闭后改动', revision: fifth.revision }),
  ]) assert.throws(action, error => error.status === 409);
  const rowBefore = db.prepare('SELECT * FROM discussion_topics WHERE id=?').get(topic.id);
  clock.value += 30 * DAY;
  const restarted = new DiscussionStore(db, { now: () => clock.value });
  assert.equal(restarted.get(topic.id).status, 'voided');
  assert.deepEqual(db.prepare('SELECT * FROM discussion_topics WHERE id=?').get(topic.id), rowBefore);
  assert.equal(restarted.list({ status: 'voided' }).total, 1);
  assert.equal(restarted.list().statusCounts.voided, 1);
  assert.equal(restarted.list().total, 0, 'voided proposals stay in their archive rather than current topics');
  assert.deepEqual(restarted.list().animalFilters, []);
  assert.deepEqual(restarted.list({ recommendations: 'random' }).recommendations, []);
  const audit = db.prepare('SELECT opposition_count,support_count FROM discussion_vote_events ORDER BY created_at DESC LIMIT 1').get();
  assert.deepEqual({ ...audit }, { opposition_count: 5, support_count: 0 });
});

test('five opposition tied with support stays pending until it leads; applied topics remain closed', t => {
  const { db, store, topic, vote } = fixture(t);
  for (let i = 0; i < 5; i++) vote('支持', i);
  for (let i = 0; i < 5; i++) vote('反对', i);
  const tied = store.get(topic.id);
  assert.equal(tied.status, 'pending');
  assert.equal(tied.timeline.direction, 'up');
  assert.ok(tied.timeline.oppositionReachedAt);
  assert.equal(tied.timeline.voidedAt, null);
  const leading = store.setVote(topic.id, voter('支持', 0), false);
  assert.equal(leading.status, 'voided', 'a support withdrawal can make five opposition lead');
  assert.equal(leading.timeline.oppositionReachedAt, tied.timeline.oppositionReachedAt);
  const applied = store.create(author, { ...input, title: 'applied' });
  store.adopt(applied.id, admin, { revision: 1 });
  for (let i = 0; i < 4; i++) store.setVote(applied.id, voter('反对', i), true, reason, 'down');
  db.prepare("UPDATE discussion_topics SET status='applied' WHERE id=?").run(applied.id);
  assert.throws(() => store.setVote(applied.id, voter('反对', 4), true, reason, 'down'), error => error.status === 409);
  assert.equal(new DiscussionStore(db).get(applied.id).status, 'applied');
  assert.equal(store.get(applied.id).timeline.voidedAt, null);
});

test('moderation clears an invalid opposition threshold and reopens using the original deadline', t => {
  const { db, clock, store, topic, vote } = fixture(t);
  for (let i = 0; i < 5; i++) vote('反对', i);
  const before = store.get(topic.id);
  const reopened = store.deleteBoost(topic.id, before.oppositions[0].id, admin, { reason });
  assert.equal(reopened.status, 'pending');
  assert.equal(reopened.opposeCount, 4);
  assert.equal(reopened.timeline.oppositionReachedAt, null);
  assert.equal(reopened.timeline.voidedAt, null);
  assert.equal(reopened.revision, before.revision + 1);
  assert.equal(store.get(topic.id, author).expiresAt, topic.expiresAt);
  clock.value += DAY;
  const revoided = store.setVote(topic.id, voter('新反对', 0), true, reason, 'down');
  assert.equal(revoided.status, 'voided');
  assert.ok(revoided.timeline.oppositionReachedAt > before.timeline.oppositionReachedAt);
  clock.value += 15 * DAY;
  const expired = store.deleteBoost(topic.id, revoided.oppositions[0].id, admin, { reason });
  assert.equal(expired.status, 'expired');
  assert.equal(expired.expiredAt, topic.expiresAt);
  assert.equal(expired.timeline.oppositionReachedAt, null);
  assert.equal(expired.timeline.voidedAt, null);
  assert.equal(new DiscussionStore(db, { now: () => clock.value }).get(topic.id).status, 'expired');
});

test('moderation can remove a leading opposition without losing its five-person historical milestone', t => {
  const { store, topic, vote } = fixture(t);
  for (let i = 0; i < 5; i++) vote('支持', i);
  for (let i = 0; i < 6; i++) vote('反对', i);
  const before = store.get(topic.id);
  const tied = store.deleteBoost(topic.id, before.oppositions[0].id, admin, { reason });
  assert.equal(tied.status, 'pending');
  assert.equal(tied.voteCount, 5);
  assert.equal(tied.opposeCount, 5);
  assert.equal(tied.timeline.direction, 'up');
  assert.equal(tied.timeline.oppositionReachedAt, before.timeline.oppositionReachedAt);
  assert.equal(tied.timeline.voidedAt, null);
});

test('moderating support that breaks a tie voids pending topics without granting rewards', t => {
  const { store, topic, rewards, vote } = fixture(t);
  for (let i = 0; i < 5; i++) vote('支持', i);
  for (let i = 0; i < 5; i++) vote('反对', i);
  const tied = store.get(topic.id);
  const voided = store.deleteBoost(topic.id, tied.boosts[0].id, admin, { reason });
  assert.equal(voided.status, 'voided');
  assert.equal(voided.timeline.supportReachedAt, null);
  assert.equal(voided.timeline.oppositionReachedAt, tied.timeline.oppositionReachedAt);
  assert.deepEqual(rewards, []);
});

test('accepted opposition voids and moderation restores the prior status without changing adoption history or rewards', t => {
  const { db, clock, store, topic, rewards, vote } = fixture(t);
  vote('支持', 0);
  const accepted = store.adopt(topic.id, admin, { revision: topic.revision });
  const snapshots = db.prepare('SELECT * FROM discussion_adoption_reward_snapshots').all();
  const awarded = structuredClone(rewards);
  for (let i = 0; i < 5; i++) vote('反对', i);
  const voided = store.get(topic.id);
  assert.equal(voided.status, 'voided');
  assert.equal(voided.timeline.acceptedAt, accepted.timeline.acceptedAt);
  assert.equal(db.prepare('SELECT voided_from_status FROM discussion_topics WHERE id=?').get(topic.id).voided_from_status, 'accepted');
  assert.deepEqual(db.prepare('SELECT * FROM discussion_adoption_reward_snapshots').all(), snapshots);
  assert.deepEqual(rewards, awarded);
  const restarted = new DiscussionStore(db, { now: () => clock.value });
  assert.equal(restarted.get(topic.id).status, 'voided');
  clock.value += 30 * DAY;
  const restored = restarted.deleteBoost(topic.id, voided.oppositions[0].id, admin, { reason });
  assert.equal(restored.status, 'accepted', 'restored acceptance remains exempt from publication expiry');
  assert.equal(restored.timeline.acceptedAt, accepted.timeline.acceptedAt);
  assert.equal(restored.timeline.voidedAt, null);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_adoption_reward_snapshots').all(), snapshots);
  assert.deepEqual(rewards, awarded);
  const replayed = [];
  const rewardStore = new DiscussionStore(db, { now: () => clock.value, onAdopt: events => replayed.push(...events) });
  rewardStore.reconcileQuotaRewards();
  assert.deepEqual(replayed.map(event => [event.kind, event.name]), awarded.map(event => [event.kind, event.name]));
});

test('a withdrawn adoption remains pending after void and moderation even with an accepted-at history', t => {
  const { db, store, topic, vote } = fixture(t);
  const accepted = store.adopt(topic.id, admin, { revision: topic.revision });
  const pending = store.withdrawAdoption(topic.id, admin, { revision: accepted.revision });
  assert.ok(pending.timeline.acceptedAt);
  for (let i = 0; i < 5; i++) vote('反对', i);
  const voided = store.get(topic.id);
  assert.equal(db.prepare('SELECT voided_from_status FROM discussion_topics WHERE id=?').get(topic.id).voided_from_status, 'pending');
  const restored = store.deleteBoost(topic.id, voided.oppositions[0].id, admin, { reason });
  assert.equal(restored.status, 'pending');
  assert.equal(restored.timeline.acceptedAt, accepted.timeline.acceptedAt);
});

test('void state, milestone, vote, reason and audit rollback together on audit failure', t => {
  const { db, store, topic, vote } = fixture(t);
  for (let i = 0; i < 4; i++) vote('反对', i);
  const before = store.get(topic.id);
  db.exec("CREATE TRIGGER reject_opposition_audit BEFORE INSERT ON discussion_vote_events BEGIN SELECT RAISE(ABORT,'vote audit failed'); END");
  assert.throws(() => vote('反对', 4), /vote audit failed/);
  assert.deepEqual(store.get(topic.id), before);
  db.exec('DROP TRIGGER reject_opposition_audit');
  vote('反对', 4);
  const voided = store.get(topic.id);
  db.exec("CREATE TRIGGER reject_opposition_moderation BEFORE INSERT ON discussion_moderation_logs BEGIN SELECT RAISE(ABORT,'moderation audit failed'); END");
  assert.throws(() => store.deleteBoost(topic.id, voided.oppositions[0].id, admin, { reason }), /moderation audit failed/);
  assert.deepEqual(store.get(topic.id), voided);
});

test('legacy status constraints and retained opposition upgrade once with all children intact', t => {
  const { db, store, topic } = fixture(t);
  const comment = store.addComment(topic.id, voter('留言', 0), { body: '旧数据库的留言' }).comments[0];
  store.setCommentVote(topic.id, comment.id, author, 'up');
  // Seed the shape of an existing opposition deployment before automatic void.
  const insertVote = db.prepare('INSERT INTO discussion_votes (topic_id,voter_identity,voter_name,created_at,direction) VALUES(?,?,?,?,-1)');
  const insertReason = db.prepare('INSERT INTO discussion_boosts (id,topic_id,body,author_name,created_at,direction) VALUES(?,?,?,?,?,-1)');
  for (let i = 0; i < 5; i++) {
    const person = voter('历史反对', i), at = `2026-10-02T00:00:00.00${i}Z`;
    insertVote.run(topic.id, person.name, person.name, at);
    insertReason.run(`legacy-reason-${i}`, topic.id, reason, person.name, at);
  }
  const oldSql = db.prepare("SELECT sql FROM sqlite_schema WHERE name='discussion_topics'").get().sql
    .replace(/CREATE TABLE (?:(?:"discussion_topics")|discussion_topics)/, 'CREATE TABLE legacy_topics')
    .replace(", 'voided'", '').replace(/,\s*opposition_reached_at TEXT/, '').replace(/,\s*voided_at TEXT/, '')
    .replace(/,\s*voided_from_status TEXT CHECK \(voided_from_status IN \('pending', 'accepted'\)\)/, '');
  const columns = db.prepare('PRAGMA table_info(discussion_topics)').all().map(column => column.name)
    .filter(name => !['opposition_reached_at', 'voided_at', 'voided_from_status'].includes(name)).join(', ');
  db.exec(`PRAGMA foreign_keys=OFF; ${oldSql}; INSERT INTO legacy_topics (${columns}) SELECT ${columns} FROM discussion_topics;
    DROP TABLE discussion_topics; ALTER TABLE legacy_topics RENAME TO discussion_topics; PRAGMA foreign_keys=ON;`);
  const upgraded = new DiscussionStore(db);
  const result = upgraded.get(topic.id);
  assert.equal(result.status, 'voided');
  assert.equal(result.opposeCount, 5);
  assert.equal(result.timeline.oppositionReachedAt, '2026-10-02T00:00:00.004Z');
  assert.ok(result.timeline.voidedAt >= result.timeline.oppositionReachedAt);
  assert.equal(result.timeline.voidedAt, result.updatedAt);
  assert.equal(result.comments[0].id, comment.id);
  assert.equal(result.comments[0].upVoteCount, 1);
  assert.equal(result.oppositions.length, 5);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const after = db.prepare('SELECT * FROM discussion_topics WHERE id=?').get(topic.id);
  new DiscussionStore(db);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_topics WHERE id=?').get(topic.id), after);
});
