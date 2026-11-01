import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';
import { AnimalFeedbackStore, AnimalFeedbackError } from '../../lib/animal-feedback.mjs';
import { CommunityIdentityStore } from '../../lib/community-identities.mjs';

const INITIAL_TIME = Date.parse('2026-10-14T06:00:00.000Z');
const alice = { id: 'alice', name: '伪造客户端姓名#9999' };
const bob = { id: 'bob' };
const payload = overrides => ({ field: 'author', message: '这里的原创作者是否应当补充共同作者？\n可提供原始记录。', currentCredit: '当前作者#1000', requestId: randomUUID(), ...overrides });
const revisionPayload = overrides => payload({ field: 'revision', revisionId: 'animal-12-1013-adopted-42',
  revisionVersion: '1013', revisionSummary: '完善反弹积分与场内效果的结算方式', ...overrides });

function fixture(t, path = ':memory:', beforeFeedback) {
  const db = new DatabaseSync(path);
  t?.after(() => db.close());
  db.exec('PRAGMA foreign_keys = ON');
  new AccountStore(db);
  const seed = db.prepare(`INSERT OR IGNORE INTO accounts(id,name,password_hash,management_password_hash,
    invite_tier,redeemed_invite_id,is_legacy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`);
  for (const [id, name, tier, bound] of [
    ['alice', '反馈玩家#1001', 'ordinary', true], ['bob', '另一个玩家#1002', 'ordinary', true],
    ['manager', '小酒馆管理#1003', 'management', true], ['developer', '开发者#1004', 'developer', true],
    ['legacy', '旧管理#1005', 'management', false],
  ]) seed.run(id, name, 'test-hash', 'test-owner-hash', tier, bound ? `invite-${id}` : null,
    bound ? 0 : 1, new Date(INITIAL_TIME).toISOString(), new Date(INITIAL_TIME).toISOString());
  let now = INITIAL_TIME;
  const notifications = new NotificationStore(db, { now: () => now });
  beforeFeedback?.(db);
  const store = new AnimalFeedbackStore(db, { notifications, now: () => now });
  return { db, notifications, store, advance: time => { now += time; } };
}

const count = (f, table) => f.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count;
const throwsStatus = (work, status = 400, code) => assert.throws(work, error => error instanceof AnimalFeedbackError && error.status === status && (!code || error.code === code));

test('initializes an additive indexed table and requires an invited account for report access', t => {
  const f = fixture(t);
  assert.equal(count(f, 'accounts'), 5);
  assert.equal(count(f, 'animal_credit_feedback'), 0);
  assert.ok(f.db.prepare('PRAGMA index_list(animal_credit_feedback)').all().some(row => row.name === 'animal_credit_feedback_account_idx'));
  assert.throws(() => new AnimalFeedbackStore(f.db, { notifications: { db: null } }), /同一 SQLite/);
  for (const actor of [null, {}, { id: 'missing' }, { id: 'legacy' }]) {
    throwsStatus(() => f.store.submit(actor, 1, payload()), 401);
    throwsStatus(() => f.store.get(actor, randomUUID()), 401);
  }
});

test('validates animal IDs, fields, retry IDs and bounded plain text before writing', t => {
  const f = fixture(t);
  for (const id of [0, -1, 29, 1.1, '1', NaN, Infinity]) throwsStatus(() => f.store.submit(alice, id, payload()), 404);
  for (const body of [null, [], 'bad', {}, payload({ field: '__proto__' }), payload({ field: 'unknown' }), payload({ field: {} }),
    payload({ requestId: '' }), payload({ requestId: 'invalid' }), payload({ requestId: '00000000-0000-0000-0000-000000000000' }),
    payload({ message: null }), payload({ message: 1 }), payload({ message: '' }), payload({ message: '  ' }), payload({ message: '🦚'.repeat(1001) }),
    payload({ message: '\u0000' }), payload({ message: '含\u200B控制字符' }), payload({ currentCredit: 1 }),
    payload({ currentCredit: '两\n行' }), payload({ currentCredit: '名'.repeat(301) }),
  ]) throwsStatus(() => f.store.submit(alice, 1, body));
  assert.equal(count(f, 'animal_credit_feedback'), 0);
  assert.equal(count(f, 'account_notifications'), 0);
  const created = f.store.submit(alice, 27, payload({ message: `  ${'🦚'.repeat(1000)}  `, currentCredit: '名'.repeat(300) }));
  assert.equal([...created.feedback.message].length, 1000);
  assert.equal([...created.feedback.currentCredit].length, 300);
});

test('derives reporter identity and recipients from database rights and sends a deep link to the saved report', t => {
  const f = fixture(t), body = payload();
  const result = f.store.submit(alice, 18, { ...body, reporterName: '伪造#9999', accountId: 'developer', recipientNames: ['另一个玩家#1002'] });
  assert.equal(result.replayed, false);
  assert.deepEqual(result.feedback, { id: result.feedback.id, animalId: 18, field: 'author', message: body.message,
    currentCredit: body.currentCredit, reporterName: '反馈玩家#1001', createdAt: new Date(INITIAL_TIME).toISOString() });
  assert.match(result.feedback.id, /^[a-f0-9-]{36}$/);
  for (const id of ['developer', 'manager']) {
    const items = f.notifications.list(id).items;
    assert.equal(items.length, 1);
    assert.equal(items[0].kind, 'animal_credit_feedback');
    assert.equal(items[0].url, `/animal.html?id=18&feedback=${result.feedback.id}#animal-credit-feedback`);
    assert.match(items[0].body, /原创作者/);
  }
  for (const id of ['alice', 'bob', 'legacy']) assert.equal(f.notifications.summary(id).unreadCount, 0);
  assert.equal(f.db.prepare('SELECT invite_tier FROM accounts WHERE id = ?').get('alice').invite_tier, 'ordinary');
});

test('only the reporter and currently authorized managers can read a saved report', t => {
  const f = fixture(t), result = f.store.submit(alice, 15, payload({ field: 'optimizer' }));
  for (const actor of [alice, { id: 'manager' }, { id: 'developer' }]) assert.deepEqual(f.store.get(actor, result.feedback.id.toUpperCase()), { feedback: result.feedback });
  throwsStatus(() => f.store.get(bob, result.feedback.id), 403, 'ANIMAL_FEEDBACK_FORBIDDEN');
  for (const id of [randomUUID(), 'bad-id', undefined]) throwsStatus(() => f.store.get(alice, id), 404);
  f.db.prepare("UPDATE accounts SET invite_tier = 'ordinary' WHERE id = 'manager'").run();
  throwsStatus(() => f.store.get({ id: 'manager' }, result.feedback.id), 403);
});

test('feedback credit snapshots follow author rename and deletion privacy for another reporter', t => {
  const f = fixture(t);
  const accounts = new AccountStore(f.db);
  const identities = new CommunityIdentityStore(f.db, {
    resolveAccountId: (name, options) => accounts.resolveHistoricalAccount(name, options),
    publicIdentity: (id, options) => accounts.publicIdentity(id, options),
  });
  identities.bindCatalogHistory({ 1: { author: { name: '另一个玩家#1002' } } });
  const store = new AnimalFeedbackStore(f.db, { notifications: f.notifications, now: () => INITIAL_TIME, identities });
  const result = store.submit(alice, 1, revisionPayload({ currentCredit: '另一个玩家#1002', revisionSummary: '另一个玩家#1002 提交的修订' }));
  accounts.lifecycle.rename(f.db.prepare('SELECT * FROM accounts WHERE id=?').get('bob'), '玩家新名字#1002', new Date(INITIAL_TIME + 1).toISOString());
  assert.equal(store.get({ id: 'manager' }, result.feedback.id).feedback.currentCredit, '玩家新名字#1002');
  accounts.lifecycle.tombstone(f.db.prepare('SELECT * FROM accounts WHERE id=?').get('bob'), true, new Date(INITIAL_TIME + 2).toISOString());
  const hidden = store.get({ id: 'manager' }, result.feedback.id).feedback;
  assert.equal(hidden.currentCredit, '已注销账号');
  assert.equal(hidden.revisionSummary, '已注销账号 提交的修订');
  assert.equal(hidden.reporterName, '反馈玩家#1001');
  assert.equal(f.db.prepare('SELECT current_credit FROM animal_credit_feedback WHERE id=?').get(result.feedback.id).current_credit, '另一个玩家#1002');
});

test('safe retries are account-owned, case-normalized and cannot change the original report', t => {
  const f = fixture(t), body = payload(), result = f.store.submit(alice, 1, body);
  assert.deepEqual(f.store.submit(alice, 1, { ...body, requestId: body.requestId.toUpperCase(), message: ` ${body.message} ` }), { ...result, replayed: true });
  for (const [animalId, changes] of [[2, {}], [1, { field: 'optimizer' }], [1, { message: '另一份说明' }], [1, { currentCredit: '别人#1234' }]]) {
    throwsStatus(() => f.store.submit(alice, animalId, { ...body, ...changes }), 409, 'ANIMAL_FEEDBACK_REQUEST_CONFLICT');
  }
  const other = f.store.submit(bob, 1, body);
  assert.notEqual(result.feedback.id, other.feedback.id);
  assert.equal(count(f, 'animal_credit_feedback'), 2);
  assert.equal(count(f, 'account_notifications'), 4);
});

test('revision feedback persists exact context, keeps read permissions and links managers to the revision', t => {
  const f = fixture(t), body = revisionPayload(), result = f.store.submit(alice, 12, body);
  assert.deepEqual(result.feedback, {
    id: result.feedback.id, animalId: 12, field: 'revision', message: body.message, currentCredit: body.currentCredit,
    reporterName: '反馈玩家#1001', createdAt: new Date(INITIAL_TIME).toISOString(),
    revisionId: body.revisionId, revisionVersion: body.revisionVersion, revisionSummary: body.revisionSummary,
  });
  assert.deepEqual(f.store.get({ id: 'manager' }, result.feedback.id), { feedback: result.feedback });
  throwsStatus(() => f.store.get(bob, result.feedback.id), 403);
  const stored = f.db.prepare('SELECT revision_id,revision_version,revision_summary FROM animal_credit_feedback').get();
  assert.deepEqual({ ...stored }, { revision_id: body.revisionId, revision_version: body.revisionVersion, revision_summary: body.revisionSummary });
  for (const id of ['manager', 'developer']) {
    const notice = f.notifications.list(id).items[0];
    assert.match(notice.title, /修订署名反馈/);
    for (const value of [body.revisionId, body.revisionVersion, body.revisionSummary]) assert.ok(notice.body.includes(value));
    assert.equal(notice.url, `/animal.html?id=12&feedback=${result.feedback.id}&revision=${body.revisionId}#animal-credit-feedback`);
  }
  assert.deepEqual(f.store.submit(alice, 12, { ...body, revisionSummary: ` ${body.revisionSummary} ` }), { ...result, replayed: true });
  for (const changes of [
    { revisionId: 'animal-12-1012-adopted-41' }, { revisionVersion: '1012' }, { revisionSummary: '另一项修订' },
  ]) throwsStatus(() => f.store.submit(alice, 12, { ...body, ...changes }), 409, 'ANIMAL_FEEDBACK_REQUEST_CONFLICT');
  assert.equal(count(f, 'animal_credit_feedback'), 1);
  assert.equal(count(f, 'account_notifications'), 2);
});

test('revision context requires bounded plain text and a stable URL-safe identifier before any write', t => {
  const f = fixture(t);
  for (const changes of [
    { revisionId: undefined }, { revisionId: '' }, { revisionId: '中文编号' }, { revisionId: '../revision' },
    { revisionId: 'revision?id=1' }, { revisionId: '-starts-with-dash' }, { revisionId: 'r'.repeat(161) },
    { revisionId: 'r\u200bid' }, { revisionVersion: null }, { revisionVersion: 1013 }, { revisionVersion: '' },
    { revisionVersion: '版'.repeat(81) }, { revisionVersion: '1013\n1012' }, { revisionSummary: undefined },
    { revisionSummary: '' }, { revisionSummary: '字'.repeat(601) }, { revisionSummary: '文字\u0000' },
  ]) throwsStatus(() => f.store.submit(alice, 12, revisionPayload(changes)));
  assert.equal(count(f, 'animal_credit_feedback'), 0);
  assert.equal(count(f, 'account_notifications'), 0);
  const result = f.store.submit(alice, 12, revisionPayload({ revisionId: 'r'.repeat(160), revisionVersion: '版'.repeat(80), revisionSummary: '字'.repeat(600) }));
  assert.equal(result.feedback.revisionId.length, 160);
  assert.equal(result.feedback.revisionSummary.length, 600);
});

test('limits fresh reports per account for 60 seconds while permitting retries and other reporters', t => {
  const f = fixture(t), body = payload(), first = f.store.submit(alice, 12, body);
  throwsStatus(() => f.store.submit(alice, 13, payload()), 429, 'ANIMAL_FEEDBACK_RATE_LIMIT');
  assert.deepEqual(f.store.submit(alice, 12, body), { ...first, replayed: true });
  assert.equal(f.store.submit(bob, 12, payload()).replayed, false);
  f.advance(59999);
  throwsStatus(() => f.store.submit(alice, 13, payload()), 429);
  f.advance(1);
  assert.equal(f.store.submit(alice, 13, payload({ field: 'optimizer', currentCredit: null })).feedback.currentCredit, '');
});

test('honors earned management roles and revocation when finding recipients and authorizing reads', t => {
  const f = fixture(t);
  f.db.prepare(`INSERT INTO account_invites(id,code,code_digest,tier,created_at,redeemed_by,redeemed_at,revoked_at)
    VALUES(?,?,?,?,?,?,?,?)`).run('revoked', 'revoked-code', 'revoked-digest', 'management',
    new Date(INITIAL_TIME).toISOString(), 'manager', new Date(INITIAL_TIME).toISOString(), new Date(INITIAL_TIME).toISOString());
  f.db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)').run('bob', 'management', new Date(INITIAL_TIME).toISOString());
  const result = f.store.submit(alice, 1, payload());
  assert.equal(f.notifications.summary('manager').unreadCount, 0);
  assert.equal(f.notifications.summary('developer').unreadCount, 1);
  assert.equal(f.notifications.summary('bob').unreadCount, 1);
  assert.deepEqual(f.store.get(bob, result.feedback.id), { feedback: result.feedback });
  throwsStatus(() => f.store.get({ id: 'manager' }, result.feedback.id), 403);
});

test('never reports success when no management recipient is available', t => {
  const f = fixture(t);
  f.db.prepare("UPDATE accounts SET redeemed_invite_id = NULL WHERE id IN ('manager','developer')").run();
  throwsStatus(() => f.store.submit(alice, 1, payload()), 503, 'ANIMAL_FEEDBACK_NO_MANAGERS');
  assert.equal(count(f, 'animal_credit_feedback'), 0);
  assert.equal(count(f, 'account_notifications'), 0);
});

test('rolls back the feedback and all prior notices if any notification fails, then permits retry', t => {
  const f = fixture(t), body = payload();
  f.db.exec(`CREATE TRIGGER reject_management_feedback BEFORE INSERT ON account_notifications
    WHEN NEW.account_id = 'manager' BEGIN SELECT RAISE(ABORT, 'simulated notification failure'); END`);
  assert.throws(() => f.store.submit(alice, 1, body), /simulated notification failure/);
  assert.equal(count(f, 'animal_credit_feedback'), 0);
  assert.equal(count(f, 'account_notifications'), 0);
  f.db.exec('DROP TRIGGER reject_management_feedback');
  assert.equal(f.store.submit(alice, 1, body).replayed, false);
  assert.equal(count(f, 'account_notifications'), 2);
});

test('feedback, idempotent retry ownership and cooldown survive SQLite reopen', () => {
  const directory = mkdtempSync(join(tmpdir(), 'zoo-animal-feedback-'));
  try {
    const path = join(directory, 'accounts.sqlite'), body = payload();
    const f = fixture(null, path), created = f.store.submit(alice, 12, body);
    f.db.close();
    const restarted = fixture(null, path);
    assert.deepEqual(restarted.store.get(alice, created.feedback.id), { feedback: created.feedback });
    assert.deepEqual(restarted.store.submit(alice, 12, body), { ...created, replayed: true });
    throwsStatus(() => restarted.store.submit(alice, 13, payload()), 429);
    assert.equal(count(restarted, 'account_notifications'), 2);
    restarted.db.prepare('DELETE FROM accounts WHERE id = ?').run('alice');
    assert.equal(count(restarted, 'animal_credit_feedback'), 0);
    restarted.db.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('migrates old feedback CHECK without losing reports, retries, sequence, indexes, triggers or foreign keys', t => {
  const body = payload(), oldId = randomUUID(), incomingId = randomUUID();
  const f = fixture(t, ':memory:', db => {
    db.exec(`CREATE TABLE animal_credit_feedback (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL, reporter_name TEXT NOT NULL,
      animal_id INTEGER NOT NULL CHECK(animal_id BETWEEN 1 AND 27),
      field TEXT NOT NULL CHECK(field IN ('author','optimizer')),
      message TEXT NOT NULL, current_credit TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE(account_id,request_id)
    );
    CREATE INDEX animal_credit_feedback_account_idx ON animal_credit_feedback(account_id,sequence DESC);
    CREATE INDEX custom_feedback_animal_idx ON animal_credit_feedback(animal_id);
    CREATE TABLE feedback_audit(feedback_id TEXT);
    CREATE TRIGGER custom_feedback_audit AFTER INSERT ON animal_credit_feedback BEGIN
      INSERT INTO feedback_audit(feedback_id) VALUES(NEW.id);
    END;
    CREATE TABLE feedback_reference(id TEXT PRIMARY KEY,feedback_id TEXT REFERENCES animal_credit_feedback(id) ON DELETE CASCADE);`);
    const insert = db.prepare(`INSERT INTO animal_credit_feedback(sequence,id,account_id,request_id,reporter_name,animal_id,field,message,current_credit,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`);
    insert.run(1, oldId, 'alice', body.requestId, '反馈玩家#1001', 12, body.field, body.message, body.currentCredit, new Date(INITIAL_TIME).toISOString());
    insert.run(70, randomUUID(), 'bob', randomUUID(), '另一个玩家#1002', 12, 'optimizer', '已删除的历史条目', '', new Date(INITIAL_TIME).toISOString());
    db.prepare('DELETE FROM animal_credit_feedback WHERE sequence = 70').run();
    db.prepare('INSERT INTO feedback_reference(id,feedback_id) VALUES(?,?)').run(incomingId, oldId);
  });
  assert.equal(f.db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.equal(count(f, 'animal_credit_feedback'), 1);
  assert.equal(count(f, 'feedback_reference'), 1);
  assert.equal(count(f, 'account_notifications'), 0, 'schema migration sends no notifications');
  const old = f.store.get(alice, oldId).feedback;
  assert.equal(old.field, 'author');
  assert.equal(old.message, body.message);
  assert.equal(Object.hasOwn(old, 'revisionId'), false);
  assert.deepEqual(f.store.submit(alice, 12, body), { feedback: old, replayed: true });
  throwsStatus(() => f.store.submit(alice, 12, revisionPayload()), 429);
  f.advance(60000);
  const added = f.store.submit(alice, 12, revisionPayload());
  assert.equal(f.db.prepare('SELECT sequence FROM animal_credit_feedback WHERE id = ?').get(added.feedback.id).sequence, 71);
  assert.ok(f.db.prepare('PRAGMA index_list(animal_credit_feedback)').all().some(row => row.name === 'custom_feedback_animal_idx'));
  assert.ok(f.db.prepare('SELECT feedback_id FROM feedback_audit WHERE feedback_id = ?').get(added.feedback.id));
  assert.equal(count(f, 'feedback_audit'), 3, 'migration does not replay existing INSERT triggers');
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.throws(() => f.db.prepare('UPDATE animal_credit_feedback SET account_id = ? WHERE id = ?').run('missing', oldId), /FOREIGN KEY/);
  new AnimalFeedbackStore(f.db, { notifications: f.notifications });
  assert.equal(count(f, 'animal_credit_feedback'), 2, 'reinitialization preserves migrated and new rows');
  f.db.prepare('DELETE FROM accounts WHERE id = ?').run('alice');
  assert.equal(count(f, 'animal_credit_feedback'), 0);
  assert.equal(count(f, 'feedback_reference'), 0);
});

test('failed migration restores the original table and foreign-key enforcement without losing history', t => {
  let source;
  assert.throws(() => fixture(t, ':memory:', db => {
    source = db;
    db.exec(`CREATE TABLE animal_credit_feedback (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL, reporter_name TEXT NOT NULL,
      animal_id INTEGER NOT NULL CHECK(animal_id BETWEEN 1 AND 27),
      field TEXT NOT NULL CHECK(field IN ('author','optimizer')),
      message TEXT NOT NULL, current_credit TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE(account_id,request_id)
    );
    CREATE INDEX animal_credit_feedback_account_idx ON animal_credit_feedback(account_id,sequence DESC);
    PRAGMA foreign_keys = OFF;`);
    db.prepare(`INSERT INTO animal_credit_feedback(id,account_id,request_id,reporter_name,animal_id,field,message,current_credit,created_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(randomUUID(), 'missing-legacy-account', randomUUID(), '历史玩家#1234', 12, 'author', '历史反馈', '', new Date(INITIAL_TIME).toISOString());
    db.exec('PRAGMA foreign_keys = ON');
  }), /迁移后外键校验失败/);
  assert.equal(source.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.equal(source.prepare('SELECT COUNT(*) AS count FROM animal_credit_feedback').get().count, 1);
  assert.equal(source.prepare('SELECT message FROM animal_credit_feedback').get().message, '历史反馈');
  assert.equal(source.prepare('PRAGMA table_info(animal_credit_feedback)').all().some(row => row.name === 'revision_id'), false);
  assert.ok(source.prepare('PRAGMA index_list(animal_credit_feedback)').all().some(row => row.name === 'animal_credit_feedback_account_idx'));
  assert.equal(source.prepare("SELECT name FROM sqlite_master WHERE name = 'animal_credit_feedback_revision_migration'").get(), undefined);
});
