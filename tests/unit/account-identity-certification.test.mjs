import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migrateAccountIdentities } from '../../lib/migrations/account-identities.mjs';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  t.after(() => db.close());
  return db;
}

const rows = (db, table, order) => db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all().map(row => ({ ...row }));

test('opposition identity renames and alias merges retain the winning direction and its matching public reason', t => {
  const db = fixture(t);
  db.exec(`CREATE TABLE discussion_votes(topic_id TEXT,voter_identity TEXT,voter_name TEXT,direction INTEGER CHECK(direction IN(-1,1)),created_at TEXT,PRIMARY KEY(topic_id,voter_identity));
    CREATE TABLE discussion_comment_votes(comment_id TEXT,voter_identity TEXT,voter_name TEXT,direction INTEGER CHECK(direction IN(-1,1)),created_at TEXT,PRIMARY KEY(comment_id,voter_identity));
    CREATE TABLE discussion_boosts(id TEXT PRIMARY KEY,topic_id TEXT,author_name TEXT,body TEXT,direction INTEGER CHECK(direction IN(-1,1)),created_at TEXT);
    CREATE UNIQUE INDEX boost_identity ON discussion_boosts(topic_id,author_name);`);
  const vote = db.prepare('INSERT INTO discussion_votes VALUES(?,?,?,?,?)');
  vote.run('renamed', '旧反对', '旧反对', -1, '2026-10-01');
  vote.run('merged', '新园长#1234', '新园长#1234', 1, '2026-10-01');
  vote.run('merged', '旧反对', '旧反对', -1, '2026-10-03');
  vote.run('reverse', '旧反对', '旧反对', -1, '2026-10-01');
  vote.run('reverse', '新园长#1234', '新园长#1234', 1, '2026-10-04');
  const boost = db.prepare('INSERT INTO discussion_boosts VALUES(?,?,?,?,?,?)');
  boost.run('rename-down', 'renamed', '旧反对', '改名也保留反对的理由', -1, '2026-10-01');
  boost.run('old-up', 'merged', '新园长#1234', '已被改票替代的支持理由', 1, '2026-10-01');
  boost.run('latest-down', 'merged', '旧反对', '新提交的反对理由', -1, '2026-10-03');
  boost.run('old-down', 'reverse', '旧反对', '被更新支持取代的反对理由', -1, '2026-10-01');
  boost.run('latest-up', 'reverse', '新园长#1234', '更新后的支持理由', 1, '2026-10-04');
  const comment = db.prepare('INSERT INTO discussion_comment_votes VALUES(?,?,?,?,?)');
  comment.run('comment', '旧反对', '旧反对', -1, '2026-10-03');
  comment.run('comment', '新园长#1234', '新园长#1234', 1, '2026-10-01');
  const mapping = { 旧反对: '新园长#1234' };
  const before = [rows(db, 'discussion_votes', 'topic_id,voter_identity'), rows(db, 'discussion_boosts', 'id')];
  assert.equal(migrateAccountIdentities(db, mapping, { dryRun: true }).votesMerged, 3);
  assert.deepEqual([rows(db, 'discussion_votes', 'topic_id,voter_identity'), rows(db, 'discussion_boosts', 'id')], before);
  assert.equal(migrateAccountIdentities(db, mapping).votesMerged, 3);
  assert.deepEqual(rows(db, 'discussion_votes', 'topic_id').map(({ topic_id, voter_identity, direction }) => ({ topic_id, voter_identity, direction })), [
    { topic_id: 'merged', voter_identity: '新园长#1234', direction: -1 },
    { topic_id: 'renamed', voter_identity: '新园长#1234', direction: -1 },
    { topic_id: 'reverse', voter_identity: '新园长#1234', direction: 1 },
  ]);
  assert.deepEqual(rows(db, 'discussion_boosts', 'topic_id').map(({ id, author_name, body, direction }) => ({ id, author_name, body, direction })), [
    { id: 'latest-down', author_name: '新园长#1234', body: '新提交的反对理由', direction: -1 },
    { id: 'rename-down', author_name: '新园长#1234', body: '改名也保留反对的理由', direction: -1 },
    { id: 'latest-up', author_name: '新园长#1234', body: '更新后的支持理由', direction: 1 },
  ]);
  assert.equal(rows(db, 'discussion_comment_votes', 'comment_id')[0].direction, -1);
  assert.equal(migrateAccountIdentities(db, mapping).changedRows, 0);
});

test('legacy topic vote schemas without direction keep their support and reason during alias consolidation', t => {
  const db = fixture(t);
  db.exec(`CREATE TABLE discussion_votes(topic_id TEXT,voter_identity TEXT,voter_name TEXT,created_at TEXT,PRIMARY KEY(topic_id,voter_identity));
    CREATE TABLE discussion_boosts(id TEXT PRIMARY KEY,topic_id TEXT,author_name TEXT,body TEXT,created_at TEXT);`);
  db.exec(`INSERT INTO discussion_votes VALUES('topic','旧支持','旧支持','2026-10-02'),('topic','园长#1234','园长#1234','2026-10-01');
    INSERT INTO discussion_boosts VALUES('new','topic','旧支持','保留支持理由','2026-10-02'),('old','topic','园长#1234','旧支持理由','2026-10-01')`);
  const mapping = { 旧支持: '园长#1234' };
  migrateAccountIdentities(db, mapping);
  assert.deepEqual(rows(db, 'discussion_votes', 'topic_id'), [{ topic_id: 'topic', voter_identity: '园长#1234', voter_name: '园长#1234', created_at: '2026-10-02' }]);
  assert.deepEqual(rows(db, 'discussion_boosts', 'id'), [{ id: 'new', topic_id: 'topic', author_name: '园长#1234', body: '保留支持理由', created_at: '2026-10-02' }]);
  assert.equal(migrateAccountIdentities(db, mapping).changedRows, 0);
});

function completionAccounts(db, versioned) {
  db.exec(`CREATE TABLE accounts(id TEXT PRIMARY KEY,name TEXT UNIQUE,invite_tier TEXT,issued_count INTEGER,redeemed_invite_id TEXT,is_legacy INTEGER,created_at TEXT);
    INSERT INTO accounts VALUES('source','旧裁判','ordinary',0,NULL,1,'2026-10-01'),('target','裁判#1234','ordinary',0,'bound',0,'2026-10-01');
    CREATE TABLE account_tutorial_completions(account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,mode TEXT,completed_at TEXT,
      ${versioned ? 'completed_version INTEGER NOT NULL DEFAULT 1,' : ''} PRIMARY KEY(account_id,mode));
    CREATE TABLE account_achievements(account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,tier TEXT,earned_at TEXT,PRIMARY KEY(account_id,tier));
    INSERT INTO account_achievements VALUES('source','judge_tutorial','2026-10-01'),('target','judge_tutorial','2026-10-02');`);
}

test('merging legacy accounts keeps the highest completion version and its date without resetting permanent achievement history', t => {
  const db = fixture(t);
  completionAccounts(db, true);
  db.exec(`INSERT INTO account_tutorial_completions VALUES('source','judge','2026-10-04',4),('target','judge','2026-10-02',1),
    ('source','player','2026-10-01',2),('target','player','2026-10-05',5)`);
  const mapping = { 旧裁判: '裁判#1234' }, before = rows(db, 'account_tutorial_completions', 'account_id,mode');
  migrateAccountIdentities(db, mapping, { dryRun: true });
  assert.deepEqual(rows(db, 'account_tutorial_completions', 'account_id,mode'), before);
  migrateAccountIdentities(db, mapping);
  assert.deepEqual(rows(db, 'account_tutorial_completions', 'mode'), [
    { account_id: 'target', mode: 'judge', completed_at: '2026-10-04', completed_version: 4 },
    { account_id: 'target', mode: 'player', completed_at: '2026-10-05', completed_version: 5 },
  ]);
  assert.deepEqual(rows(db, 'account_achievements', 'tier'), [{ account_id: 'target', tier: 'judge_tutorial', earned_at: '2026-10-01' }]);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(migrateAccountIdentities(db, mapping).changedRows, 0);
});

test('equal-version passes keep the first completion date and missing modes transfer before cascading source deletion', t => {
  const db = fixture(t);
  completionAccounts(db, true);
  db.exec(`INSERT INTO account_tutorial_completions VALUES('source','judge','2026-10-01',4),('target','judge','2026-10-04',4),
    ('source','player','2026-10-02',1)`);
  migrateAccountIdentities(db, { 旧裁判: '裁判#1234' });
  assert.deepEqual(rows(db, 'account_tutorial_completions', 'mode'), [
    { account_id: 'target', mode: 'judge', completed_at: '2026-10-01', completed_version: 4 },
    { account_id: 'target', mode: 'player', completed_at: '2026-10-02', completed_version: 1 },
  ]);
});

test('unversioned completion rows retain their initial-version dates across account merges', t => {
  const db = fixture(t);
  completionAccounts(db, false);
  db.exec(`INSERT INTO account_tutorial_completions VALUES('source','judge','2026-10-01'),('target','judge','2026-10-04'),('source','player','2026-10-02')`);
  migrateAccountIdentities(db, { 旧裁判: '裁判#1234' });
  assert.deepEqual(rows(db, 'account_tutorial_completions', 'mode'), [
    { account_id: 'target', mode: 'judge', completed_at: '2026-10-01' },
    { account_id: 'target', mode: 'player', completed_at: '2026-10-02' },
  ]);
  db.exec('ALTER TABLE account_tutorial_completions ADD COLUMN completed_version INTEGER NOT NULL DEFAULT 1 CHECK(completed_version>0)');
  assert.deepEqual(rows(db, 'account_tutorial_completions', 'mode').map(row => row.completed_version), [1, 1]);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
