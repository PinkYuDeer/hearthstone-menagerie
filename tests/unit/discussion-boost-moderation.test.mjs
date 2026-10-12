import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';

const author = { token: 'author-session', name: '作者#1234', role: 'player' };
const supporter = { token: 'supporter-session', name: '支持者#5678', role: 'player' };
const moderator = { token: 'moderator-session', name: '管理#7777', role: 'player', canModerateDiscussions: true };
const developer = { token: 'developer-session', name: '开发#9999', role: 'judge', canModerateDiscussions: true, canAdoptTopics: true };
const reason = '我认为这个玩法能够使比赛更加有趣和公平';
const removalReason = '支持理由没有说明实际想法，暂时撤回这次支持';
const input = { kind: 'new', title: '新动物', animalName: '一句话简要介绍', body: '动物技能的完整说明' };

function fixture(t, options = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const notifications = [];
  const store = new DiscussionStore(db, { onNotify: event => notifications.push(event), ...options });
  const topic = store.create(author, input);
  const events = () => db.prepare('SELECT * FROM discussion_vote_events WHERE topic_id=? ORDER BY created_at,id').all(topic.id);
  const audit = () => db.prepare('SELECT * FROM discussion_moderation_logs ORDER BY created_at,id').all();
  return { db, store, topic, notifications, events, audit };
}

test('new support reasons reject consecutive Unicode punctuation including whitespace bypasses', t => {
  const { store, topic, db } = fixture(t);
  for (const marks of ['！！', '?!', '……', '，，', '。！', '.?', '！ \n ！', '?\t。', '「「']) {
    assert.throws(() => store.setVote(topic.id, supporter, true, `我认为这个玩法能够使比赛更有趣${marks}值得大家支持`), /连续标点符号/);
    assert.equal(store.get(topic.id).voteCount, 0);
    assert.equal(store.get(topic.id).boosts.length, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_vote_events').get().n, 0);
  }
});

test('single punctuation and emoji remain allowed and explicit retries ignore unused reasons', t => {
  const { store, topic } = fixture(t);
  const explanation = '我认为这个玩法更加公平。比赛也会更有趣！🦚🐱';
  const supported = store.setVote(topic.id, supporter, true, explanation);
  const retry = store.setVote(topic.id, { ...supporter, token: 'rotated-session' }, true, '！！');
  assert.equal(retry.voteCount, 1);
  assert.deepEqual(retry.boosts, supported.boosts);
  store.setVote(topic.id, supporter, false, '！！');
  assert.equal(store.get(topic.id).boosts.length, 0);
  assert.throws(() => store.setVote(topic.id, supporter, true, '十个字以内'), /超过 10/);
  assert.throws(() => store.setVote(topic.id, supporter, true, '字'.repeat(2001)), /不能超过 2000/);
});

test('only trusted moderation capability exposes and grants Boost deletion', t => {
  const { store, topic, db } = fixture(t);
  const supported = store.setVote(topic.id, supporter, true, reason);
  const boost = supported.boosts[0];
  assert.equal(boost.canModerate, false);
  assert.equal(store.get(topic.id, moderator).boosts[0].canModerate, true);
  assert.equal(store.get(topic.id, developer).boosts[0].canModerate, true);
  for (const actor of [author, supporter, { ...supporter, role: 'management' }, { ...supporter, role: 'developer' },
    { ...supporter, canAdoptTopics: true }, { ...supporter, canModerateDiscussions: 'true' }]) {
    assert.throws(() => store.deleteBoost(topic.id, boost.id, actor, { reason: removalReason }), error => error.status === 403);
    assert.equal(store.get(topic.id).voteCount, 1);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_moderation_logs').get().n, 0);
});

test('moderation requires bounded deletion reason and the exact topic and displayed Boost', t => {
  const { store, topic, audit } = fixture(t);
  const boost = store.setVote(topic.id, supporter, true, reason).boosts[0];
  for (const options of [null, [], {}, { reason: '' }, { reason: ' ' }, { reason: '字'.repeat(1001) }]) {
    assert.throws(() => store.deleteBoost(topic.id, boost.id, moderator, options), error => error.status === 400);
  }
  const other = store.create(author, { ...input, title: '另一个动物' });
  assert.throws(() => store.deleteBoost(other.id, boost.id, moderator, { reason: removalReason }), error => error.status === 404);
  assert.throws(() => store.deleteBoost('not-a-topic', boost.id, moderator, { reason: removalReason }), error => error.status === 404);
  assert.equal(audit().length, 0);
  assert.equal(store.get(topic.id).boosts[0].id, boost.id);
});

test('deleting a Boost atomically withdraws that person alone and preserves original text in audit and notification', t => {
  const { store, topic, notifications, events, audit } = fixture(t);
  const boost = store.setVote(topic.id, supporter, true, reason).boosts[0];
  const second = { token: 'second-session', name: '其他支持者#8888', role: 'player' };
  store.setVote(topic.id, second, true, '我看好这份提议的机制设计和实现方向');
  store.addComment(topic.id, author, { body: '这条留言保留不被删除' });
  const removed = store.deleteBoost(topic.id, boost.id, moderator, { reason: removalReason });
  assert.equal(removed.voteCount, 1);
  assert.equal(removed.boosts.length, 1);
  assert.equal(removed.boosts[0].author.name, second.name);
  assert.equal(removed.comments.length, 1);
  assert.equal(store.get(topic.id, supporter).votedByMe, false);
  assert.equal(store.get(topic.id, second).votedByMe, true);
  const row = audit()[0];
  assert.equal(row.actor_name, moderator.name);
  assert.equal(row.object_type, 'boost');
  assert.equal(row.object_id, boost.id);
  assert.equal(row.original_author, supporter.name);
  assert.equal(row.original_title, topic.title);
  assert.equal(row.original_body, reason);
  assert.equal(row.reason, removalReason);
  assert.equal(events().at(-1).request_mode, 'moderation');
  assert.equal(events().at(-1).action, 'withdraw');
  assert.equal(events().at(-1).voter_identity, supporter.name);
  assert.equal(events().at(-1).support_count, 1);
  const notice = notifications.find(event => event.kind === 'moderation');
  assert.equal(notice.recipientName, supporter.name);
  assert.match(notice.body, /支持理由及对应支持/);
  assert.ok(notice.body.includes(removalReason));
  assert.equal(notice.url, `/discussions?topic=${topic.id}`);
  assert.ok(!JSON.stringify([...audit(), ...events()]).includes(supporter.token));
});

test('stale Boost deletion never removes a replacement support and repeated deletion never double withdraws', t => {
  const { store, topic, events, audit } = fixture(t);
  const first = store.setVote(topic.id, supporter, true, reason).boosts[0];
  store.setVote(topic.id, supporter, false);
  const second = store.setVote(topic.id, supporter, true, '重新思考之后我仍认可这套规则的设计方向').boosts[0];
  assert.notEqual(second.id, first.id);
  assert.throws(() => store.deleteBoost(topic.id, first.id, moderator, { reason: removalReason }), error => error.status === 404);
  assert.equal(store.get(topic.id).boosts[0].id, second.id);
  assert.equal(store.get(topic.id).voteCount, 1);
  store.deleteBoost(topic.id, second.id, moderator, { reason: removalReason });
  const eventCount = events().length;
  assert.throws(() => store.deleteBoost(topic.id, second.id, moderator, { reason: removalReason }), error => error.status === 404);
  assert.equal(events().length, eventCount);
  assert.equal(audit().length, 1);
});

test('moderating author self-support leaves the external count intact', t => {
  const { store, topic, events } = fixture(t);
  const own = store.setVote(topic.id, author, true, reason).boosts[0];
  store.setVote(topic.id, supporter, true, reason);
  const result = store.deleteBoost(topic.id, own.id, moderator, { reason: removalReason });
  assert.equal(result.voteCount, 1);
  assert.equal(store.get(topic.id, author).votedByMe, false);
  assert.equal(events().at(-1).support_count, 1);
});

test('frozen Boost moderation retracts the support milestone while preserving adoption rewards', t => {
  const awards = [];
  const { db, store, topic } = fixture(t, { onAdopt: records => awards.push(...records) });
  const boosts = [];
  for (let i = 0; i < 5; i++) boosts.push(store.setVote(topic.id, { token: `support-${i}`, name: `支持者${i}#1234` }, true, reason).boosts.at(-1));
  assert.ok(store.get(topic.id).timeline.supportReachedAt);
  const adopted = store.adopt(topic.id, developer, { revision: store.get(topic.id).revision });
  const snapshots = db.prepare('SELECT * FROM discussion_adoption_reward_snapshots').all();
  const awardCount = awards.length;
  assert.equal(adopted.status, 'accepted');
  const result = store.deleteBoost(topic.id, boosts[0].id, moderator, { reason: removalReason });
  assert.equal(result.status, 'accepted');
  assert.equal(result.voteCount, 4);
  assert.equal(result.timeline.supportReachedAt, null);
  assert.equal(result.timeline.acceptedAt, adopted.timeline.acceptedAt);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_adoption_reward_snapshots').all(), snapshots);
  assert.equal(awards.length, awardCount);
  db.prepare("UPDATE discussion_topics SET status='applied' WHERE id=?").run(topic.id);
  const applied = store.deleteBoost(topic.id, result.boosts[0].id, developer, { reason: removalReason });
  assert.equal(applied.status, 'applied');
  assert.equal(applied.voteCount, 3);
  assert.equal(applied.timeline.supportReachedAt, null);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_adoption_reward_snapshots').all(), snapshots);
});

test('moderation preserves the milestone at five supports and retracts it below five until a new threshold is reached', t => {
  let now = Date.parse('2026-10-01T00:00:00Z');
  const { db, store, topic } = fixture(t, { now: () => now });
  const voters = Array.from({ length: 6 }, (_, i) => ({ token: `threshold-${i}`, name: `支持者${i}#1234` }));
  for (const voter of voters) store.setVote(topic.id, voter, true, reason);
  const initial = store.get(topic.id, author), reached = initial.timeline.supportReachedAt;
  assert.ok(reached);
  // An author's own Boost does not contribute to or reset five external votes.
  const own = store.setVote(topic.id, author, true, reason).boosts.find(boost => boost.author.name === author.name);
  now += 86400000;
  const ownRemoved = store.deleteBoost(topic.id, own.id, moderator, { reason: removalReason });
  assert.equal(ownRemoved.voteCount, 6);
  assert.equal(ownRemoved.timeline.supportReachedAt, reached);
  const boostOf = name => store.get(topic.id).boosts.find(boost => boost.author.name === name);
  const five = store.deleteBoost(topic.id, boostOf(voters[0].name).id, moderator, { reason: removalReason });
  assert.equal(five.voteCount, 5);
  assert.equal(five.timeline.supportReachedAt, reached);
  const four = store.deleteBoost(topic.id, boostOf(voters[1].name).id, moderator, { reason: removalReason });
  assert.equal(four.voteCount, 4);
  assert.equal(four.timeline.supportReachedAt, null);
  assert.equal(four.status, 'pending');
  assert.equal(store.get(topic.id, author).expiresAt, topic.expiresAt);
  assert.equal(new DiscussionStore(db, { now: () => now }).get(topic.id).timeline.supportReachedAt, null, 'restart must not restore the deleted milestone');
  now += 86400000;
  const supportedAgain = store.setVote(topic.id, voters[0], true, '经过重新思考我认为这个技能值得继续完善');
  assert.equal(supportedAgain.voteCount, 5);
  assert.ok(Date.parse(supportedAgain.timeline.supportReachedAt) > Date.parse(reached));
  assert.equal(store.get(topic.id, author).expiresAt, null);
});

test('losing five supports after the original deadline expires pending topics immediately but never expires adopted topics', t => {
  let now = Date.parse('2026-10-01T00:00:00Z');
  const { db, store, topic } = fixture(t, { now: () => now });
  const topics = [topic, store.create(author, { ...input, title: '已采纳动物' })];
  for (const item of topics) {
    for (let i = 0; i < 5; i++) store.setVote(item.id, { token: `deadline-${i}`, name: `支持者${i}#1234` }, true, reason);
  }
  store.adopt(topics[1].id, developer, { revision: topics[1].revision });
  now += 15 * 86400000;
  for (const [index, item] of topics.entries()) {
    const before = store.get(item.id);
    const result = store.deleteBoost(item.id, before.boosts[0].id, moderator, { reason: removalReason });
    assert.equal(result.voteCount, 4);
    assert.equal(result.timeline.supportReachedAt, null);
    assert.equal(result.status, index === 0 ? 'expired' : 'accepted');
    const row = db.prepare('SELECT * FROM discussion_topics WHERE id=?').get(item.id);
    assert.equal(row.expires_at, topic.expiresAt);
    assert.equal(row.expired_at, index === 0 ? topic.expiresAt : null);
  }
});

test('failed moderation rolls back the removed milestone and its restored expiry', t => {
  let now = Date.parse('2026-10-01T00:00:00Z');
  const { db, store, topic, notifications } = fixture(t, { now: () => now });
  for (let i = 0; i < 5; i++) store.setVote(topic.id, { token: `rollback-${i}`, name: `支持者${i}#1234` }, true, reason);
  now += 15 * 86400000;
  const before = store.get(topic.id);
  db.exec("CREATE TRIGGER fail_threshold_expiry BEFORE UPDATE OF status ON discussion_topics WHEN NEW.status='expired' BEGIN SELECT RAISE(ABORT,'expiry failure'); END");
  assert.throws(() => store.deleteBoost(topic.id, before.boosts[0].id, moderator, { reason: removalReason }), /expiry failure/);
  const after = store.get(topic.id);
  assert.equal(after.voteCount, 5);
  assert.equal(after.timeline.supportReachedAt, before.timeline.supportReachedAt);
  assert.equal(after.status, 'pending');
  assert.deepEqual(after.boosts, before.boosts);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_moderation_logs').get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM discussion_vote_events WHERE request_mode='moderation'").get().n, 0);
  assert.equal(notifications.filter(event => event.kind === 'moderation').length, 0);
});

test('upgrade retracts legacy milestones invalidated by logged moderation without erasing ordinary withdrawal history', t => {
  let now = Date.parse('2026-10-01T00:00:00Z');
  const { db, store, topic } = fixture(t, { now: () => now });
  const ordinary = store.create(author, { ...input, title: '正常撤票' });
  const voters = Array.from({ length: 5 }, (_, i) => ({ token: `legacy-${i}`, name: `支持者${i}#1234` }));
  for (const item of [topic, ordinary]) for (const voter of voters) store.setVote(item.id, voter, true, reason);
  const reached = store.get(topic.id).timeline.supportReachedAt;
  const ordinaryReached = store.get(ordinary.id).timeline.supportReachedAt;
  now += 86400000;
  store.deleteBoost(topic.id, store.get(topic.id).boosts[0].id, moderator, { reason: removalReason });
  // Reproduce the former implementation's retained timestamp after moderation.
  db.prepare('UPDATE discussion_topics SET support_reached_at=? WHERE id=?').run(reached, topic.id);
  store.setVote(ordinary.id, voters[0], false);
  now += 15 * 86400000;
  const upgraded = new DiscussionStore(db, { now: () => now });
  assert.equal(upgraded.get(topic.id).timeline.supportReachedAt, null);
  assert.equal(upgraded.get(topic.id).status, 'expired');
  assert.equal(upgraded.get(ordinary.id).timeline.supportReachedAt, ordinaryReached);
  assert.equal(upgraded.get(ordinary.id).status, 'pending');
  assert.equal(new DiscussionStore(db, { now: () => now }).get(topic.id).timeline.supportReachedAt, null);
});

test('legacy milestone reconciliation respects re-support after moderation and the most recent invalidation', t => {
  for (const finalWithdrawal of ['ordinary', 'moderation']) {
    let now = Date.parse('2026-10-01T00:00:00Z');
    const { db, store, topic } = fixture(t, { now: () => now });
    const voters = Array.from({ length: 5 }, (_, i) => ({ token: `restored-${i}`, name: `支持者${i}#1234` }));
    for (const voter of voters) store.setVote(topic.id, voter, true, reason);
    const original = store.get(topic.id).timeline.supportReachedAt;
    now += 86400000;
    store.deleteBoost(topic.id, store.get(topic.id).boosts.find(boost => boost.author.name === voters[0].name).id, moderator, { reason: removalReason });
    db.prepare('UPDATE discussion_topics SET support_reached_at=? WHERE id=?').run(original, topic.id);
    now += 86400000;
    store.setVote(topic.id, voters[0], true, reason);
    const restoredAt = db.prepare("SELECT created_at FROM discussion_vote_events WHERE topic_id=? AND action='support' ORDER BY created_at DESC LIMIT 1").get(topic.id).created_at;
    assert.ok(restoredAt > original);
    now += 86400000;
    if (finalWithdrawal === 'ordinary') store.setVote(topic.id, voters[1], false);
    else {
      store.deleteBoost(topic.id, store.get(topic.id).boosts.find(boost => boost.author.name === voters[1].name).id, moderator, { reason: removalReason });
      db.prepare('UPDATE discussion_topics SET support_reached_at=? WHERE id=?').run(original, topic.id);
    }
    now += 15 * 86400000;
    const upgraded = new DiscussionStore(db, { now: () => now });
    assert.equal(upgraded.get(topic.id).voteCount, 4);
    assert.equal(upgraded.get(topic.id).timeline.supportReachedAt, finalWithdrawal === 'ordinary' ? restoredAt : null);
    assert.equal(upgraded.get(topic.id).status, finalWithdrawal === 'ordinary' ? 'pending' : 'expired');
    assert.equal(new DiscussionStore(db, { now: () => now }).get(topic.id).timeline.supportReachedAt, finalWithdrawal === 'ordinary' ? restoredAt : null);
  }
});

test('expired topics permit Boost moderation without reopening the topic', t => {
  let now = Date.parse('2026-10-01T00:00:00Z');
  const { store, topic } = fixture(t, { now: () => now });
  const boost = store.setVote(topic.id, supporter, true, reason).boosts[0];
  now += 15 * 24 * 60 * 60 * 1000;
  const result = store.deleteBoost(topic.id, boost.id, moderator, { reason: removalReason });
  assert.equal(result.status, 'expired');
  assert.equal(result.voteCount, 0);
  assert.deepEqual(result.boosts, []);
});

test('notification and audit failures roll back Boost removal and the corresponding vote', t => {
  const { db, store, topic, events, audit } = fixture(t);
  const supported = store.setVote(topic.id, supporter, true, reason);
  const boost = supported.boosts[0];
  const originalTopic = db.prepare('SELECT * FROM discussion_topics WHERE id=?').get(topic.id);
  db.exec("CREATE TRIGGER fail_moderation BEFORE INSERT ON discussion_moderation_logs BEGIN SELECT RAISE(ABORT,'moderation audit failure'); END");
  assert.throws(() => store.deleteBoost(topic.id, boost.id, moderator, { reason: removalReason }), /moderation audit failure/);
  assert.deepEqual(store.get(topic.id).boosts, supported.boosts);
  assert.equal(store.get(topic.id, supporter).votedByMe, true);
  assert.equal(events().length, 1);
  assert.deepEqual(audit(), []);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_topics WHERE id=?').get(topic.id), originalTopic);
  db.exec('DROP TRIGGER fail_moderation');
  const failingNotify = new DiscussionStore(db, { onNotify: () => { throw new Error('notification failure'); } });
  assert.throws(() => failingNotify.deleteBoost(topic.id, boost.id, moderator, { reason: removalReason }), /notification failure/);
  assert.deepEqual(store.get(topic.id).boosts, supported.boosts);
  assert.equal(store.get(topic.id, supporter).votedByMe, true);
  assert.equal(events().length, 1);
  assert.deepEqual(audit(), []);
});

test('startup extends old audit CHECK constraints without losing logs, support, or foreign keys', t => {
  const { db, store, topic, events, audit } = fixture(t);
  const boost = store.setVote(topic.id, supporter, true, reason).boosts[0];
  const comment = store.addComment(topic.id, author, { body: '用于测试旧管理删除日志的一条留言' }).comments[0];
  store.deleteComment(topic.id, comment.id, moderator, { revision: comment.revision, reason: removalReason });
  const priorEvents = events();
  const priorLogs = audit();
  for (const [table, added] of [['discussion_vote_events', 'moderation'], ['discussion_moderation_logs', 'boost']]) {
    const rows = db.prepare(`SELECT * FROM ${table}`).all();
    const sql = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?").get(table).sql.replace(`, '${added}'`, '');
    db.exec(`DROP TABLE ${table}; ${sql}`);
    const columns = Object.keys(rows[0]);
    const insert = db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`);
    for (const row of rows) insert.run(...columns.map(column => row[column]));
  }
  const upgraded = new DiscussionStore(db);
  assert.deepEqual(events(), priorEvents);
  assert.deepEqual(audit(), priorLogs);
  assert.equal(upgraded.get(topic.id).voteCount, 1);
  assert.equal(upgraded.get(topic.id).boosts[0].id, boost.id);
  upgraded.deleteBoost(topic.id, boost.id, moderator, { reason: removalReason });
  assert.equal(events().at(-1).request_mode, 'moderation');
  assert.equal(audit().at(-1).object_type, 'boost');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const savedEvents = events();
  const savedLogs = audit();
  new DiscussionStore(db);
  assert.deepEqual(events(), savedEvents);
  assert.deepEqual(audit(), savedLogs);
});
