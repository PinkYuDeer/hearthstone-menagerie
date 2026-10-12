import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { NotificationStore, NotificationError } from '../../lib/notifications.mjs';

const INITIAL_TIME = Date.parse('2026-10-12T12:00:00.000Z');
function fixture(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  new AccountStore(db);
  const seed = db.prepare(`INSERT OR IGNORE INTO accounts(id,name,password_hash,management_password_hash,
    invite_tier,redeemed_invite_id,is_legacy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`);
  for (const [id, name, tier, bound] of [
    ['alice', '甲选手#1001', 'ordinary', true],
    ['bob', '乙选手#1002', 'ordinary', true],
    ['manager', '小酒馆管理#1003', 'management', true],
    ['developer', '开发者#1004', 'developer', true],
    ['legacy', '未邀请#1005', 'management', false],
  ]) seed.run(id, name, 'test-password-hash', 'test-management-hash', tier,
    bound ? `invite-${id}` : null, bound ? 0 : 1, new Date(INITIAL_TIME).toISOString(), new Date(INITIAL_TIME).toISOString());
  let now = INITIAL_TIME;
  const store = new NotificationStore(db, { now: () => now });
  return { db, store, advance: milliseconds => { now += milliseconds; } };
}

function notify(f, overrides = {}) {
  return f.store.create({ kind: 'reply', recipientName: '甲选手#1001', title: '议事厅有新回复',
    body: '乙选手回复了你的留言。', url: '/discussions?topic=abc#comment-def', ...overrides });
}

function throwsStatus(work, status = 400, code) {
  assert.throws(work, error => error instanceof NotificationError && error.status === status && (!code || error.code === code));
}

test('adds indexed notification schema to existing account databases without changing accounts', () => {
  const f = fixture();
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 5);
  assert.deepEqual(f.store.summary('alice'), { unreadCount: 0 });
  const indexes = f.db.prepare('PRAGMA index_list(account_notifications)').all().map(index => index.name);
  assert.ok(indexes.includes('account_notifications_account_idx'));
  assert.ok(indexes.includes('account_notifications_unread_idx'));
  const plan = f.db.prepare('EXPLAIN QUERY PLAN SELECT COUNT(*) FROM account_notifications WHERE account_id = ? AND read_at IS NULL').all('alice');
  assert.ok(plan.some(row => row.detail.includes('account_notifications_unread_idx')));
  f.db.close();
});

test('new and historical notification titles and bodies address the recipient as 您 without changing read state or URLs', () => {
  const f = fixture();
  const created = notify(f, { title:'你有新通知', body:'你好，您的议题有新回复。', eventKey:'wording:1' });
  assert.equal(created.title, '您有新通知');
  assert.equal(created.body, '您好，您的议题有新回复。');
  const url = '/discussions?topic=' + encodeURIComponent('你');
  const readAt = new Date(INITIAL_TIME).toISOString();
  f.db.prepare('UPDATE account_notifications SET title = ?, body = ?, url = ?, read_at = ? WHERE id = ?')
    .run('你的旧通知', '你已获得成就。\n请查看你的主页。', url, readAt, created.id);
  const listed = f.store.list('alice').items[0];
  assert.equal(listed.title, '您的旧通知');
  assert.equal(listed.body, '您已获得成就。\n请查看您的主页。');
  assert.equal(listed.id, created.id); assert.equal(listed.url, url); assert.equal(listed.readAt, readAt);
  assert.equal(f.store.summary('alice').unreadCount, 0);
  assert.equal(notify(f, { eventKey:'wording:1' }), null, 'existing event keys still deduplicate');
  f.store.publish({id:'manager'}, {title:'给你的通知',body:'你有新的赛事安排。',recipientName:'甲选手#1001'});
  const published = f.store.list('alice').items[0];
  assert.equal(published.title, '给您的通知'); assert.equal(published.body, '您有新的赛事安排。');
  const stored = f.db.prepare('SELECT title,body FROM account_notifications WHERE id = ?').get(published.id);
  assert.equal(stored.title, published.title); assert.equal(stored.body, published.body);
  f.db.close();
});

test('notifications retain stable account ownership after an account rename and disappear on account deletion', () => {
  const f = fixture();
  const created = notify(f, { eventKey: 'reply:1' });
  assert.ok(Number.isSafeInteger(created.id));
  assert.deepEqual(created, { id: created.id, kind: 'reply', title: '议事厅有新回复', body: '乙选手回复了您的留言。',
    url: '/discussions?topic=abc#comment-def', createdAt: new Date(INITIAL_TIME).toISOString(), readAt: null });
  f.db.prepare('UPDATE accounts SET name = ? WHERE id = ?').run('新名称#1001', 'alice');
  assert.equal(f.store.list('alice').items[0].id, created.id);
  assert.equal(notify(f), null);
  assert.ok(notify(f, { recipientName: '新名称#1001' }));
  f.db.prepare('DELETE FROM accounts WHERE id = ?').run('alice');
  assert.equal(f.store.summary('alice').unreadCount, 0);
  f.db.close();
});

test('recipient lookup normalizes Unicode and skips unavailable or uninvited legacy accounts', () => {
  const f = fixture();
  f.db.prepare('UPDATE accounts SET name = ? WHERE id = ?').run('Café#1001', 'alice');
  assert.ok(notify(f, { recipientName: '  Cafe\u0301#1001  ' }));
  for (const recipientName of ['不存在#1001', '未邀请#1005', '旧名字', null, {}]) {
    assert.equal(notify(f, { recipientName }), null);
  }
  assert.equal(f.store.summary('alice').unreadCount, 1);
  f.db.close();
});

test('event keys deduplicate each recipient independently and keyless notifications remain distinct', () => {
  const f = fixture();
  const first = notify(f, { eventKey: 'comment:123:reply' });
  assert.equal(notify(f, { eventKey: 'comment:123:reply', body: 'duplicate body' }), null);
  assert.ok(notify(f, { recipientName: '乙选手#1002', eventKey: 'comment:123:reply' }));
  assert.ok(notify(f));
  assert.ok(notify(f));
  assert.equal(f.store.summary('alice').unreadCount, 3);
  assert.equal(f.store.list('alice').items.find(item => item.id === first.id).body, '乙选手回复了您的留言。');
  f.db.close();
});

test('uses descending keyset pagination without exposing other accounts or skipping after a new arrival', () => {
  const f = fixture();
  const ids = Array.from({ length: 5 }, (_, index) => notify(f, { eventKey: `page:${index}` }).id);
  notify(f, { recipientName: '乙选手#1002' });
  const first = f.store.list('alice', { limit: 2 });
  assert.deepEqual(first.items.map(item => item.id), [ids[4], ids[3]]);
  assert.equal(first.unreadCount, 5);
  assert.equal(first.hasMore, true);
  assert.equal(first.nextCursor, ids[3]);
  const arriving = notify(f);
  const second = f.store.list('alice', { before: first.nextCursor, limit: 2 });
  assert.deepEqual(second.items.map(item => item.id), [ids[2], ids[1]]);
  assert.equal(second.unreadCount, 6);
  const last = f.store.list('alice', { before: second.nextCursor, limit: 2 });
  assert.deepEqual(last.items.map(item => item.id), [ids[0]]);
  assert.equal(last.hasMore, false);
  assert.equal(last.nextCursor, null);
  assert.equal(f.store.list('alice').items[0].id, arriving.id);
  assert.equal(f.store.list('missing').items.length, 0);
  f.db.close();
});

test('only marks owned IDs read, preserves the first read timestamp, and supports all-read', () => {
  const f = fixture();
  const first = notify(f);
  const second = notify(f);
  const other = notify(f, { recipientName: '乙选手#1002' });
  f.advance(1000);
  assert.deepEqual(f.store.markRead('alice', { ids: [first.id, other.id, first.id] }), { unreadCount: 1 });
  assert.equal(f.store.summary('bob').unreadCount, 1);
  const firstRead = f.store.list('alice').items.find(item => item.id === first.id).readAt;
  f.advance(1000);
  f.store.markRead('alice', { ids: [first.id] });
  assert.equal(f.store.list('alice').items.find(item => item.id === first.id).readAt, firstRead);
  assert.deepEqual(f.store.markRead('alice', { all: true }), { unreadCount: 0 });
  assert.ok(f.store.list('alice').items.find(item => item.id === second.id).readAt);
  assert.deepEqual(f.store.markRead('alice', { ids: [] }), { unreadCount: 0 });
  assert.equal(f.store.summary('bob').unreadCount, 1);
  f.db.close();
});

test('unread filtering fills five-item pages before pagination and keeps all-history compatibility', () => {
  const f = fixture();
  const ids = Array.from({ length: 11 }, () => notify(f).id);
  const readIds = ids.filter((_, index) => index % 3 === 0);
  f.store.markRead('alice', { ids: readIds });
  const other = notify(f, { recipientName: '乙选手#1002' });
  const unreadIds = ids.filter(id => !readIds.includes(id)).reverse();
  const first = f.store.list('alice', { status: 'unread', limit: 5 });
  assert.deepEqual(first.items.map(row => row.id), unreadIds.slice(0, 5));
  assert.equal(first.hasMore, true);
  assert.equal(first.nextCursor, unreadIds[4]);
  assert.equal(first.unreadCount, 7);
  assert.ok(first.items.every(row => row.readAt === null));
  const second = f.store.list('alice', { status: 'unread', limit: 5, before: first.nextCursor });
  assert.deepEqual(second.items.map(row => row.id), unreadIds.slice(5));
  assert.equal(second.hasMore, false);
  assert.equal(second.nextCursor, null);
  assert.deepEqual(f.store.list('alice'), f.store.list('alice', { status: 'all' }));
  assert.equal(f.store.list('alice').items.length, 11);
  assert.deepEqual(f.store.list('bob', { status: 'unread' }).items.map(row => row.id), [other.id]);
  f.store.markRead('alice', { all: true });
  assert.deepEqual(f.store.list('alice', { status: 'unread', limit: 5 }), {
    items: [], unreadCount: 0, hasMore: false, nextCursor: null,
  });
  assert.equal(f.store.list('alice', { status: 'all' }).items.length, 11);
  assert.equal(f.store.list('bob', { status: 'unread' }).items.length, 1);
  f.db.close();
});

test('rejects invalid pagination and read requests before mutating anything', () => {
  const f = fixture();
  const created = notify(f);
  for (const payload of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { before: 0 }, { before: '1' }, { before: Number.MAX_SAFE_INTEGER + 1 },
    { status: 'read' }, { status: '' }, { status: null }, { status: ['unread'] }, { status: "unread' OR 1=1" }]) {
    throwsStatus(() => f.store.list('alice', payload));
  }
  for (const payload of [null, [], {}, { all: true, ids: [] }, { all: 'true' }, { ids: [0] },
    { ids: [-1] }, { ids: [1.2] }, { ids: ['1'] }, { ids: [Number.MAX_SAFE_INTEGER + 1] }, { ids: Array(101).fill(created.id) }]) {
    throwsStatus(() => f.store.markRead('alice', payload));
  }
  assert.equal(f.store.summary('alice').unreadCount, 1);
  f.db.close();
});

test('create participates in an enclosing discussion transaction and rolls back with it', () => {
  const f = fixture();
  f.db.exec('BEGIN IMMEDIATE');
  notify(f, { eventKey: 'rollback' });
  assert.equal(f.store.summary('alice').unreadCount, 1);
  f.db.exec('ROLLBACK');
  assert.equal(f.store.summary('alice').unreadCount, 0);
  assert.ok(notify(f, { eventKey: 'rollback' }));
  f.db.close();
});

test('notifications and read status survive database restarts', () => {
  const directory = mkdtempSync(join(tmpdir(), 'zoo-notification-test-'));
  try {
    const path = join(directory, 'accounts.sqlite');
    const first = fixture(path);
    const created = notify(first, { eventKey: 'persisted' });
    first.store.markRead('alice', { ids: [created.id] });
    first.db.close();
    const restarted = fixture(path);
    const items = restarted.store.list('alice').items;
    assert.equal(items.length, 1);
    assert.equal(items[0].id, created.id);
    assert.ok(items[0].readAt);
    assert.equal(notify(restarted, { eventKey: 'persisted' }), null);
    assert.ok(notify(restarted).id > created.id);
    restarted.db.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('stores message text verbatim as plain text and only allows safe internal links', () => {
  const f = fixture();
  const title = '<img src=x onerror=alert(1)>';
  const body = '<script>alert("test")</script>\n第二行';
  const created = notify(f, { title, body, url: '/discussions?topic=%E6%B5%8B%E8%AF%95#comment-123' });
  assert.equal(created.title, title);
  assert.equal(created.body, body);
  for (const url of ['javascript:alert(1)', 'https://evil.example/test', '//evil.example', '/\\evil.example',
    '/%2Fevil.example', '/%5Cevil.example', '/path%0Aevil', '/path\n', '/bad%escape', ' /valid', '/valid ', 123]) {
    throwsStatus(() => notify(f, { url }));
  }
  for (const overrides of [{ title: '' }, { title: 'a'.repeat(81) }, { body: 'a'.repeat(2001) },
    { body: 'before\u0000after' }, { title: 'two\nlines' }, { kind: 'unexpected type' }, { eventKey: 'a'.repeat(201) }]) {
    throwsStatus(() => notify(f, overrides));
  }
  assert.ok(notify(f, { title: '🦚'.repeat(80), body: 'line 1\nline 2\tstill text', url: null }));
  f.db.close();
});

test('publish authorization is checked from the database rather than supplied client tier claims', () => {
  const f = fixture();
  const payload = { title: '公告', body: '新的系统通知。' };
  throwsStatus(() => f.store.publish(null, payload), 401, 'AUTH_REQUIRED');
  throwsStatus(() => f.store.publish({ id: 'alice', inviteTier: 'developer', achievements: [{ id: 'management' }] }, payload), 403);
  throwsStatus(() => f.store.publish({ id: 'legacy', inviteTier: 'management' }, payload), 403);
  throwsStatus(() => f.store.publish({ id: 'does-not-exist', inviteTier: 'developer' }, payload), 403);
  for (const invalid of [null, [], '公告']) throwsStatus(() => f.store.publish({ id: 'developer' }, invalid));
  assert.equal(f.store.canPublish('alice'), false);
  assert.equal(f.store.canPublish('manager'), true);
  assert.equal(f.store.canPublish('developer'), true);
  assert.equal(f.store.canPublish('legacy'), false);
  f.db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)').run('alice', 'management', new Date(INITIAL_TIME).toISOString());
  assert.equal(f.store.canPublish('alice'), true);
  assert.deepEqual(f.store.publish({ id: 'alice' }, payload), { sent: 4 });
  f.db.close();
});

test('revoked invitation identities do not retain notification publishing authority', () => {
  const f = fixture();
  f.db.prepare(`INSERT INTO account_invites(id,code,code_digest,tier,created_at,redeemed_by,redeemed_at,revoked_at)
    VALUES(?,?,?,?,?,?,?,?)`).run('revoked-management', 'test-code', 'test-digest', 'management',
    new Date(INITIAL_TIME).toISOString(), 'manager', new Date(INITIAL_TIME).toISOString(), new Date(INITIAL_TIME).toISOString());
  assert.equal(f.store.canPublish('manager'), false);
  throwsStatus(() => f.store.publish({ id: 'manager' }, { title: '旧管理', body: '不能再发布' }), 403);
  f.db.close();
});

test('broadcast reaches only invitation-bound accounts and targeted announcements reach one account', () => {
  const f = fixture();
  assert.deepEqual(f.store.publish({ id: 'manager' }, { title: '全站公告', body: '给已经加入的所有人。' }), { sent: 4 });
  for (const id of ['alice', 'bob', 'manager', 'developer']) {
    const items = f.store.list(id).items;
    assert.equal(items.length, 1);
    assert.equal(items[0].kind, 'system');
    assert.equal(items[0].url, null);
  }
  assert.equal(f.store.list('legacy').items.length, 0);
  assert.deepEqual(f.store.publish({ id: 'developer' }, { title: '单独通知', body: '仅给甲选手', recipientName: '甲选手#1001' }), { sent: 1 });
  assert.equal(f.store.summary('alice').unreadCount, 2);
  assert.equal(f.store.summary('bob').unreadCount, 1);
  for (const recipientName of ['未邀请#1005', '不存在#1006']) {
    throwsStatus(() => f.store.publish({ id: 'manager' }, { title: '单独通知', body: '不能收到', recipientName }), 404);
  }
  throwsStatus(() => f.store.publish({ id: 'manager' }, { title: '单独通知', body: '缺少标签', recipientName: '没有数字' }));
  throwsStatus(() => f.store.publish({ id: 'manager' }, { title: 'x'.repeat(81), body: '不合法' }));
  throwsStatus(() => f.store.publish({ id: 'manager' }, { title: '不合法', body: 'x'.repeat(2001) }));
  assert.equal(f.store.summary('alice').unreadCount, 2);
  f.db.close();
});

test('a failed broadcast rolls back every recipient and leaves the connection usable', () => {
  const f = fixture();
  f.db.exec(`CREATE TRIGGER fail_one_notification BEFORE INSERT ON account_notifications
    WHEN NEW.account_id = 'bob' BEGIN SELECT RAISE(ABORT, 'simulated recipient failure'); END`);
  assert.throws(() => f.store.publish({ id: 'developer' }, { title: '全部一起写入', body: '中途失败应全部回滚。' }), /simulated recipient failure/);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_notifications').get().n, 0);
  f.db.exec('DROP TRIGGER fail_one_notification');
  assert.deepEqual(f.store.publish({ id: 'developer' }, { title: '再次发布', body: '事务已恢复' }), { sent: 4 });
  f.db.close();
});

test('recipient search requires publisher rights, supports one character and excludes uninvited accounts', () => {
  const f = fixture();
  throwsStatus(() => f.store.searchRecipients(null, '选'), 401);
  for (const id of ['alice', 'legacy', 'does-not-exist']) {
    throwsStatus(() => f.store.searchRecipients({ id, inviteTier: 'developer' }, '选'), 403);
  }
  assert.deepEqual(f.store.searchRecipients({ id: 'manager' }, '甲'), { recipients: [{ name: '甲选手#1001' }] });
  assert.deepEqual(f.store.searchRecipients({ id: 'developer' }, '未'), { recipients: [] });
  assert.deepEqual(f.store.searchRecipients({ id: 'developer' }, '1002'), { recipients: [{ name: '乙选手#1002' }] });
  for (const query of ['', ' ', null, {}, 'a'.repeat(101), 'a\nb']) {
    throwsStatus(() => f.store.searchRecipients({ id: 'developer' }, query));
  }
  f.db.close();
});

test('recipient search treats SQL wildcards literally, normalizes Unicode and caps results at ten names', () => {
  const f = fixture();
  f.db.prepare('UPDATE accounts SET name=? WHERE id=?').run('百分%_\\号#1001', 'alice');
  for (const query of ['%', '_', '\\']) {
    assert.deepEqual(f.store.searchRecipients({ id: 'developer' }, query), { recipients: [{ name: '百分%_\\号#1001' }] });
  }
  f.db.prepare('UPDATE accounts SET name=? WHERE id=?').run('Café#1001', 'alice');
  assert.deepEqual(f.store.searchRecipients({ id: 'developer' }, 'Cafe\u0301'), { recipients: [{ name: 'Café#1001' }] });
  const insert = f.db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,
    invite_tier,redeemed_invite_id,is_legacy,created_at,updated_at)
    SELECT ?,?,password_hash,management_password_hash,invite_tier,?,is_legacy,created_at,updated_at
    FROM accounts WHERE id='alice'`);
  for (let index = 1; index <= 12; index++) insert.run(`search-${index}`, `匹配选手#${1000 + index}`, `search-invite-${index}`);
  const result = f.store.searchRecipients({ id: 'manager' }, '匹配').recipients;
  assert.equal(result.length, 10);
  assert.ok(result.every(row => Object.keys(row).join(',') === 'name'));
  f.db.close();
});

test('multi-recipient publishing normalizes and deduplicates recipients without notifying unrelated accounts', () => {
  const f = fixture();
  f.db.prepare('UPDATE accounts SET name=? WHERE id=?').run('Café#1001', 'alice');
  assert.deepEqual(f.store.publish({ id: 'manager' }, {
    title: '定向通知', body: '给两位选手。', recipientNames: [' Café#1001 ', 'Cafe\u0301#1001', '乙选手#1002'],
  }), { sent: 2 });
  for (const id of ['alice', 'bob']) assert.equal(f.store.list(id).items.length, 1);
  for (const id of ['manager', 'developer', 'legacy']) assert.equal(f.store.list(id).items.length, 0);
  f.db.close();
});

test('invalid recipient arrays never broadcast or partially send and targeted insert failures roll back', () => {
  const f = fixture();
  const payload = { title: '多选通知', body: '所有收件人必须有效。' };
  for (const recipientNames of [[], null, '甲选手#1001', {}, [null], ['没有标签'], Array(101).fill('甲选手#1001')]) {
    throwsStatus(() => f.store.publish({ id: 'manager' }, { ...payload, recipientNames }));
  }
  throwsStatus(() => f.store.publish({ id: 'manager' }, { ...payload, recipientNames: ['甲选手#1001'], recipientName: null }));
  for (const name of ['不存在#1006', '未邀请#1005']) {
    throwsStatus(() => f.store.publish({ id: 'manager' }, { ...payload, recipientNames: ['甲选手#1001', name] }), 404);
  }
  throwsStatus(() => f.store.publish({ id: 'alice', inviteTier: 'developer' }, { ...payload, recipientNames: ['乙选手#1002'] }), 403);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_notifications').get().n, 0);
  f.db.exec(`CREATE TRIGGER fail_one_notification BEFORE INSERT ON account_notifications
    WHEN NEW.account_id = 'bob' BEGIN SELECT RAISE(ABORT, 'simulated recipient failure'); END`);
  assert.throws(() => f.store.publish({ id: 'developer' }, { ...payload, recipientNames: ['甲选手#1001', '乙选手#1002'] }), /simulated recipient failure/);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_notifications').get().n, 0);
  f.db.exec('DROP TRIGGER fail_one_notification');
  assert.deepEqual(f.store.publish({ id: 'developer' }, { ...payload, recipientNames: ['甲选手#1001'] }), { sent: 1 });
  f.db.close();
});
