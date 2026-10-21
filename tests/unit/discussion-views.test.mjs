import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';

const HOUR = 60 * 60 * 1000;
const author = { token: 'author', name: '浏览作者#1234', role: 'player', allowNameOwnership: true };
const payload = { kind: 'new', title: '浏览统计', animalName: '测试浏览计数', body: '完整的议题内容' };

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let time = Date.parse('2026-10-21T00:00:00Z');
  const options = { now: () => time };
  const store = new DiscussionStore(db, options);
  const topic = store.create(author, payload);
  return { db, store, topic, options, advance: value => { time += value; } };
}

test('new and existing topics default to zero and read/list/recommendation projections never record views', t => {
  const f = fixture(t);
  f.db.exec('DROP TABLE discussion_topic_viewers; DROP TABLE discussion_topic_view_totals');
  const store = new DiscussionStore(f.db, f.options);
  assert.equal(store.get(f.topic.id).viewCount, 0);
  assert.equal(store.list({}, author).items[0].viewCount, 0);
  assert.equal(store.list({ recommendations: 'random' }).recommendations[0].viewCount, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM discussion_topic_viewers').get().n, 0);
  assert.deepEqual(store.get(f.topic.id, author), f.topic);
});

test('per-account hourly visits use the last counted visit rather than a sliding refresh window', t => {
  const { store, topic, advance, db } = fixture(t);
  assert.deepEqual(store.recordView(topic.id, 'account:one'), { viewCount: 1 });
  const changes = db.prepare('SELECT total_changes() AS n').get().n;
  advance(HOUR - 1);
  assert.deepEqual(store.recordView(topic.id, 'account:one'), { viewCount: 1 });
  assert.equal(db.prepare('SELECT total_changes() AS n').get().n, changes, 'deduplicated visits perform no writes');
  advance(1);
  assert.deepEqual(store.recordView(topic.id, 'account:one'), { viewCount: 2 });
  advance(-HOUR);
  assert.deepEqual(store.recordView(topic.id, 'account:one'), { viewCount: 2 }, 'clock rollback cannot bypass the window');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_topic_viewers').get().n, 1);
});

test('different accounts and topics count separately while all projections share totals without affecting revision or ordering', t => {
  const { store, topic } = fixture(t);
  const other = store.create(author, { ...payload, title: '另一个议题' });
  const originalOrder = store.list().items.map(item => item.id);
  store.recordView(topic.id, 'account:one');
  store.recordView(topic.id, 'account:two');
  store.recordView(other.id, 'account:one');
  const detail = store.get(topic.id, author);
  assert.deepEqual({ ...detail, viewCount: 0 }, topic);
  assert.equal(detail.viewCount, 2);
  const list = store.list({ recommendations: 'selected', recommendationIds: [topic.id] });
  assert.deepEqual(list.items.map(item => item.id), originalOrder);
  assert.equal(list.items.find(item => item.id === topic.id).viewCount, 2);
  assert.equal(list.items.find(item => item.id === other.id).viewCount, 1);
  assert.equal(list.recommendations[0].viewCount, 2);
  assert.equal(store.update(topic.id, author, { ...payload, revision: topic.revision }).viewCount, 2);
  assert.equal(store.addComment(topic.id, author, { body: '浏览后补充留言' }).viewCount, 2);
});

test('view deduplication survives store recreation and does not expose viewer identities', t => {
  const { db, store, topic, options, advance } = fixture(t);
  store.recordView(topic.id, 'account:private-id');
  const restarted = new DiscussionStore(db, options);
  assert.deepEqual(restarted.recordView(topic.id, 'account:private-id'), { viewCount: 1 });
  assert.ok(!JSON.stringify(restarted.get(topic.id)).includes('private-id'));
  advance(HOUR);
  assert.deepEqual(restarted.recordView(topic.id, 'account:private-id'), { viewCount: 2 });
});

test('topic constraint migrations preserve view totals and deduplication foreign keys', t => {
  const { db, store, topic, options } = fixture(t);
  store.recordView(topic.id, 'account:one');
  // Simulate the older unconstrained parent table without changing child data.
  db.exec(`PRAGMA foreign_keys=OFF;
    CREATE TABLE legacy_topics AS SELECT * FROM discussion_topics;
    DROP TABLE discussion_topics;
    ALTER TABLE legacy_topics RENAME TO discussion_topics;
    CREATE UNIQUE INDEX legacy_topic_ids ON discussion_topics(id);
    PRAGMA foreign_keys=ON`);
  const migrated = new DiscussionStore(db, options);
  assert.equal(migrated.get(topic.id).viewCount, 1);
  assert.deepEqual(migrated.recordView(topic.id, 'account:one'), { viewCount: 1 });
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('a failed total update rolls back the visit receipt so retry is counted', t => {
  const { db, store, topic } = fixture(t);
  db.exec("CREATE TRIGGER fail_view_total BEFORE INSERT ON discussion_topic_view_totals BEGIN SELECT RAISE(ABORT, 'view failure'); END");
  assert.throws(() => store.recordView(topic.id, 'account:one'), /view failure/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_topic_viewers').get().n, 0);
  assert.equal(store.get(topic.id).viewCount, 0);
  db.exec('DROP TRIGGER fail_view_total');
  assert.deepEqual(store.recordView(topic.id, 'account:one'), { viewCount: 1 });
});

test('all topic states can be read and counted; deleting a topic removes its count and receipts', t => {
  const { db, store, topic } = fixture(t);
  for (const [i, status] of ['pending', 'accepted', 'applied', 'expired', 'voided'].entries()) {
    db.prepare('UPDATE discussion_topics SET status=? WHERE id=?').run(status, topic.id);
    assert.deepEqual(store.recordView(topic.id, `account:${i}`), { viewCount: i + 1 });
    assert.equal(store.get(topic.id).viewCount, i + 1);
  }
  store.delete(topic.id, { ...author, canModerateDiscussions: true }, { revision: topic.revision, reason: '清理测试议题' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_topic_viewers').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_topic_view_totals').get().n, 0);
  assert.throws(() => store.recordView(topic.id, 'account:one'), { status: 404 });
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('counting requires a stable viewer identity and an existing topic', t => {
  const { store, topic } = fixture(t);
  for (const identity of [undefined, null, '', '   ', {}]) {
    assert.throws(() => store.recordView(topic.id, identity), { status: 403 });
  }
  assert.throws(() => store.recordView('missing', 'account:one'), { status: 404 });
  assert.equal(store.get(topic.id).viewCount, 0);
});
