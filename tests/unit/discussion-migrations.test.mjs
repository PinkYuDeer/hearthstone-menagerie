import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '../../lib/discussions.mjs';
import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';

const targetIds = ['df6e8795-55f0-49b5-8753-0328c1f75dd7', '1bd33b1f-a133-4644-bf2f-c0ae9519f767'];
const legacyAuthor = { token: 'old-author-token', name: '隐蔽之裤', role: 'judge' };
const newAuthor = { token: 'new-author-token', name: '隐蔽之裤#566925', role: 'player', allowNameOwnership: true };
const voter = { token: 'voter-token', name: '投票人#1234', role: 'player' };
const developer = { token: 'developer-token', name: '开发者#5678', role: 'player', canAdoptTopics: true };
const proposal = { kind: 'new', title: '河豚', animalName: '对河豚造成伤害会失分', body: '保留正文', skillName: '毒素' };
const roosterTopicId = 'a8e18536-e7a4-4003-ac43-bcc5a7ec077a';

function existingTopic(store, id, author = legacyAuthor, title = '河豚') {
  const topic = store.create(author, { ...proposal, title });
  store.db.prepare('UPDATE discussion_topics SET id = ? WHERE id = ?').run(id, topic.id);
  return store.get(id, author);
}

function rawTopic(db, id) { return { ...db.prepare('SELECT * FROM discussion_topics WHERE id = ?').get(id) }; }

test('migrates only the two requested legacy proposal authors and restores BattleTag ownership', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const original = new DiscussionStore(db);
  const expected = new Map();
  for (const [index, id] of targetIds.entries()) {
    existingTopic(original, id, legacyAuthor, index ? '杜鹃' : '河豚');
    original.addComment(id, voter, { body: '保留评论' });
    original.setVote(id, voter, true, '这个提议会让比赛更有趣也更加公平');
    const comment = original.get(id).comments[0];
    original.setCommentVote(id, comment.id, legacyAuthor, 'up');
    expected.set(id, { ...rawTopic(db, id), author_name: newAuthor.name });
  }
  const unrelated = original.create(legacyAuthor, { ...proposal, title: '无关议题' });
  const unrelatedBefore = rawTopic(db, unrelated.id);
  const commentsBefore = db.prepare('SELECT * FROM discussion_comments ORDER BY id').all();
  const votesBefore = db.prepare('SELECT * FROM discussion_votes ORDER BY topic_id').all();
  const commentVotesBefore = db.prepare('SELECT * FROM discussion_comment_votes ORDER BY comment_id').all();
  const restarted = new DiscussionStore(db);
  for (const id of targetIds) {
    assert.deepEqual(rawTopic(db, id), expected.get(id));
    const detail = restarted.get(id, newAuthor);
    assert.equal(detail.author.name, newAuthor.name);
    assert.equal(detail.canEdit, true);
    assert.equal(detail.voteCount, 1);
    assert.equal(detail.commentCount, 1);
    assert.equal(restarted.get(id, { ...legacyAuthor, token: 'other-session', allowNameOwnership: true }).canEdit, false);
    assert.equal(restarted.get(id, legacyAuthor).canEdit, true, 'original session ownership stays valid');
  }
  assert.deepEqual(rawTopic(db, unrelated.id), unrelatedBefore);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_comments ORDER BY id').all(), commentsBefore);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_votes ORDER BY topic_id').all(), votesBefore);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_comment_votes ORDER BY comment_id').all(), commentVotesBefore);
  new DiscussionStore(db);
  for (const id of targetIds) assert.deepEqual(rawTopic(db, id), expected.get(id), 'later startups are idempotent');
  const edited = restarted.update(targetIds[0], newAuthor, { ...proposal, body: '新战网身份可以编辑', revision: 1 });
  assert.equal(edited.body, '新战网身份可以编辑');
});

test('does not rewrite an identified proposal if its owner already differs from the old name', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const original = new DiscussionStore(db);
  existingTopic(original, targetIds[0], { ...legacyAuthor, name: '其他作者#5678' });
  const before = rawTopic(db, targetIds[0]);
  new DiscussionStore(db);
  assert.deepEqual(rawTopic(db, targetIds[0]), before);
});

test('version 1011 marks only the implemented accepted rooster proposal applied and preserves its discussion', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const original = new DiscussionStore(db);
  existingTopic(original, roosterTopicId, newAuthor, '雄鸡');
  for (let index = 0; index < 5; index++) {
    original.setVote(roosterTopicId, { ...voter, name: `投票人${index}#1234`, token: `voter-${index}` }, true, '这个提议会让比赛更有趣也更加公平');
  }
  original.addComment(roosterTopicId, voter, { body: '保留采纳后的留言' });
  const comment = original.get(roosterTopicId).comments[0];
  original.setCommentVote(roosterTopicId, comment.id, newAuthor, 'up');
  original.adopt(roosterTopicId, developer, { revision: 1 });
  // Migration timestamps stay monotonic even if the stored clock is ahead.
  db.prepare('UPDATE discussion_topics SET updated_at = ? WHERE id = ?').run('2099-01-01T00:00:00.000Z', roosterTopicId);
  const before = rawTopic(db, roosterTopicId);
  const commentsBefore = db.prepare('SELECT * FROM discussion_comments').all();
  const votesBefore = db.prepare('SELECT * FROM discussion_votes ORDER BY voter_identity').all();
  const commentVotesBefore = db.prepare('SELECT * FROM discussion_comment_votes').all();
  const restarted = new DiscussionStore(db);
  const after = rawTopic(db, roosterTopicId);
  assert.deepEqual(after, { ...before, status: 'applied', revision: before.revision + 1, updated_at: '2099-01-01T00:00:00.001Z', applied_at: '2099-01-01T00:00:00.001Z' });
  assert.equal(restarted.get(roosterTopicId, newAuthor).canEdit, true);
  assert.equal(restarted.list({ status: 'applied' }).total, 1);
  assert.equal(restarted.list({ status: 'accepted' }).total, 0);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_comments').all(), commentsBefore);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_votes ORDER BY voter_identity').all(), votesBefore);
  assert.deepEqual(db.prepare('SELECT * FROM discussion_comment_votes').all(), commentVotesBefore);
  new DiscussionStore(db);
  assert.deepEqual(rawTopic(db, roosterTopicId), after, 'restarts do not reapply or increment the revision');
});

test('version 1011 leaves unimplemented, unaccepted or mismatched proposals unchanged', async t => {
  const variants = [
    { name: 'same title, different ID', id: 'different-id', title: '雄鸡', kind: 'new', status: 'accepted' },
    { name: 'same ID, different title', id: roosterTopicId, title: '其他动物', kind: 'new', status: 'accepted' },
    { name: 'same ID, adjustment kind', id: roosterTopicId, title: '雄鸡', kind: 'change', status: 'accepted' },
    { name: 'same ID, still pending', id: roosterTopicId, title: '雄鸡', kind: 'new', status: 'pending' },
    { name: 'same ID, already applied', id: roosterTopicId, title: '雄鸡', kind: 'new', status: 'applied' },
  ];
  for (const variant of variants) await t.test(variant.name, t => {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    const original = new DiscussionStore(db);
    existingTopic(original, variant.id, newAuthor, variant.title);
    if (variant.kind === 'change') db.prepare("UPDATE discussion_topics SET kind = 'change', animal_id = ? WHERE id = ?").run(ANIMAL_ROLE_COUNT, variant.id);
    db.prepare('UPDATE discussion_topics SET status = ? WHERE id = ?').run(variant.status, variant.id);
    const before = rawTopic(db, variant.id);
    new DiscussionStore(db);
    const expected = { ...before };
    if (variant.status === 'accepted') expected.accepted_at = before.updated_at;
    if (variant.status === 'applied') {
      expected.accepted_at = before.updated_at;
      expected.applied_at = before.updated_at;
    }
    assert.deepEqual(rawTopic(db, variant.id), expected);
  });
});

test('expands a legacy animal CHECK without losing topics, threaded comments or votes', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const oldMaximum = ANIMAL_ROLE_COUNT - 1;
  db.exec(`CREATE TABLE discussion_topics (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('new', 'change')),
    title TEXT NOT NULL, animal_id INTEGER, animal_name TEXT, skill_name TEXT, body TEXT NOT NULL,
    author_token TEXT NOT NULL, author_name TEXT NOT NULL, author_role TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, edited_at TEXT,
    CHECK ((kind = 'new' AND animal_id IS NULL AND animal_name IS NOT NULL) OR
           (kind = 'change' AND animal_id BETWEEN 1 AND ${oldMaximum}))
  );`);
  const at = '2026-10-08T12:20:28.406Z';
  db.prepare(`INSERT INTO discussion_topics
    (id,kind,title,animal_id,animal_name,skill_name,body,author_token,author_name,author_role,created_at,updated_at)
    VALUES ('existing','change','原有动物',?,'原有动物','技能','原有正文','owner','作者#1234','player',?,?)`).run(oldMaximum, at, at);
  // Existing child rows simulate an already deployed database. Its status
  // column was added later, so copying with SELECT * would scramble columns.
  db.exec(`ALTER TABLE discussion_topics ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'applied'));
    CREATE TABLE discussion_comments (
      id TEXT PRIMARY KEY, topic_id TEXT NOT NULL REFERENCES discussion_topics(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES discussion_comments(id) ON DELETE CASCADE, body TEXT NOT NULL,
      author_token TEXT NOT NULL, author_name TEXT NOT NULL, author_role TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, edited_at TEXT);
    CREATE TABLE discussion_votes (
      topic_id TEXT NOT NULL REFERENCES discussion_topics(id) ON DELETE CASCADE,
      voter_identity TEXT NOT NULL, voter_name TEXT NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY (topic_id, voter_identity));
    CREATE TABLE discussion_comment_votes (
      comment_id TEXT NOT NULL REFERENCES discussion_comments(id) ON DELETE CASCADE,
      voter_identity TEXT NOT NULL, voter_name TEXT NOT NULL, direction INTEGER NOT NULL CHECK (direction IN (-1,1)),
      created_at TEXT NOT NULL, PRIMARY KEY (comment_id, voter_identity));
    INSERT INTO discussion_comments VALUES ('comment','existing',NULL,'保留评论','voter','投票人#1234','player',1,'${at}','${at}',NULL);
    INSERT INTO discussion_comments VALUES ('reply','existing','comment','保留回复','owner','作者#1234','player',1,'${at}','${at}',NULL);
    INSERT INTO discussion_votes VALUES ('existing','投票人#1234','投票人#1234','${at}');
    INSERT INTO discussion_comment_votes VALUES ('reply','投票人#1234','投票人#1234',1,'${at}');`);
  const topicBefore = { ...rawTopic(db, 'existing'), request_type: null, support_reached_at: null, opposition_reached_at: null, voided_at: null, voided_from_status: null, accepted_at: null, applied_at: null,
    published_at: at, expires_at: '2026-10-22T12:20:28.406Z', expired_at: null };
  const store = new DiscussionStore(db, { now: () => Date.parse(at) });
  assert.deepEqual(rawTopic(db, 'existing'), topicBefore);
  const detail = store.get('existing');
  assert.equal(detail.voteCount, 1);
  assert.equal(detail.comments.length, 2);
  assert.equal(detail.comments.find(comment => comment.id === 'reply').parentId, 'comment');
  assert.equal(detail.comments.find(comment => comment.id === 'reply').upVoteCount, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  const added = store.create(newAuthor, { kind: 'change', title: '新动物调整', animalId: ANIMAL_ROLE_COUNT, body: '针对新动物的意见' });
  assert.equal(added.animalId, ANIMAL_ROLE_COUNT);
  assert.equal(store.list({ animalId: ANIMAL_ROLE_COUNT }).total, 1);
  new DiscussionStore(db, { now: () => Date.parse(at) });
  assert.equal(store.get(added.id).animalId, ANIMAL_ROLE_COUNT);
  store.delete('existing', { token: 'owner', name: '作者#1234', role: 'player' }, { revision: 1 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_comments').get().n, 0, 'child cascades still work');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_votes').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_comment_votes').get().n, 0);
});

test('adds mechanism kind to a current-range deployed CHECK while preserving all discussion records', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const original = new DiscussionStore(db);
  const topic = original.create(newAuthor, { ...proposal, kind: 'change', animalId: ANIMAL_ROLE_COUNT });
  original.addComment(topic.id, voter, { body: '原有评论' });
  const comment = original.get(topic.id).comments[0];
  original.addComment(topic.id, newAuthor, { body: '原有回复', parentId: comment.id });
  const reply = original.get(topic.id).comments.find(item => item.parentId === comment.id);
  original.setCommentVote(topic.id, reply.id, voter, 'down');
  for (let index = 0; index < 5; index++) original.setVote(topic.id, { ...voter, name: `投票人${index}#1234` }, true, '这个提议会让比赛更有趣也更加公平');
  original.adopt(topic.id, developer, { revision: 1 });
  // Reconstruct the deployed schema with the current animal range but the
  // older two-kind CHECK, preserving all child foreign-key names and rows.
  const oldSchema = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'discussion_topics'").get().sql
    .replace("'new', 'change', 'mechanism', 'website', 'achievement', 'workshop'", "'new', 'change'")
    .replace("kind IN ('new', 'mechanism', 'website', 'achievement', 'workshop')", "kind = 'new'")
    .replace('CREATE TABLE discussion_topics', 'CREATE TABLE legacy_topics');
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`${oldSchema}; INSERT INTO legacy_topics SELECT * FROM discussion_topics;
    DROP TABLE discussion_topics; ALTER TABLE legacy_topics RENAME TO discussion_topics;`);
  db.exec('PRAGMA foreign_keys = ON');
  const tables = ['discussion_topics', 'discussion_comments', 'discussion_votes', 'discussion_comment_votes'];
  const before = tables.map(table => db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all());
  const migrated = new DiscussionStore(db);
  assert.deepEqual(tables.map(table => db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all()), before);
  assert.equal(migrated.get(topic.id, newAuthor).status, 'accepted');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  const mechanism = migrated.create(newAuthor, { kind: 'mechanism', title: '抽签流程', animalName: '调整第一局抽签方式', body: '完整建议' });
  const restarted = new DiscussionStore(db);
  assert.equal(restarted.get(mechanism.id).kind, 'mechanism');
  assert.deepEqual(tables.slice(1).map(table => db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all()), before.slice(1));
  const pending = restarted.withdrawAdoption(topic.id, developer, { revision: 2 });
  assert.equal(pending.status, 'pending');
  restarted.delete(topic.id, newAuthor, { revision: pending.revision });
  for (const table of tables.slice(1)) assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, `${table} still cascades`);
});
