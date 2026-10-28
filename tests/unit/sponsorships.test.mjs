import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';
import { SponsorshipStore, SponsorshipError, SPONSORSHIP_KINDS } from '../../lib/sponsorships.mjs';

const INITIAL_TIME = Date.parse('2026-10-13T06:00:00.000Z');
const DAY = 86400000;
const alice = { id: 'alice', name: '假的前端姓名#9999' };
const bob = { id: 'bob' };

function fixture(t, path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  new AccountStore(db);
  const seed = db.prepare(`INSERT OR IGNORE INTO accounts(id,name,password_hash,management_password_hash,
    invite_tier,redeemed_invite_id,is_legacy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`);
  for (const [id, name, tier, bound] of [
    ['alice', '你的同行#1001', 'ordinary', true],
    ['bob', '另一个玩家#1002', 'ordinary', true],
    ['manager', '小酒馆管理#1003', 'management', true],
    ['developer', '开发者#1004', 'developer', true],
    ['legacy', '旧管理#1005', 'management', false],
  ]) seed.run(id, name, 'test-hash', 'test-owner-hash', tier, bound ? `invite-${id}` : null,
    bound ? 0 : 1, new Date(INITIAL_TIME).toISOString(), new Date(INITIAL_TIME).toISOString());
  let now = INITIAL_TIME;
  const notifications = new NotificationStore(db, { now: () => now });
  const store = new SponsorshipStore(db, { notifications, now: () => now });
  t?.after(() => db.close());
  return { db, notifications, store, advance: time => { now += time; } };
}

const payload = overrides => ({ kind: 'daily_rewards', idea: '每次触发苦命鸳鸯时发放奖金。', budget: '每月约 100 元，沟通调整。', requestId: randomUUID(), ...overrides });
const count = (f, table) => f.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count;
const throwsStatus = (work, status = 400, code) => assert.throws(work, error => error instanceof SponsorshipError && error.status === status && (!code || error.code === code));

test('adds an indexed sponsorship table to the existing SQLite database and keeps account data unchanged', t => {
  const f = fixture(t);
  assert.equal(count(f, 'accounts'), 5);
  assert.deepEqual(f.store.latest(alice), { application: null });
  const indexes = f.db.prepare('PRAGMA index_list(account_sponsorships)').all().map(row => row.name);
  assert.ok(indexes.includes('account_sponsorships_latest_idx'));
  assert.ok(indexes.includes('account_sponsorships_daily_idx'));
  for (const actor of [null, {}, { id: 'missing' }, { id: 'legacy' }]) {
    throwsStatus(() => f.store.latest(actor), 401);
    throwsStatus(() => f.store.submit(actor, payload()), 401);
  }
  assert.throws(() => new SponsorshipStore(f.db, { notifications: { db: null } }), /同一 SQLite/);
});

test('stores the submitted intention and notifies only currently authorized invited managers using the database identity', t => {
  const f = fixture(t), body = payload({ idea: '说说你的想法。\n原文保留，不改申请者称呼。' });
  const result = f.store.submit(alice, { ...body, accountId: 'developer', name: '伪造#9999', recipientNames: ['另一个玩家#1002'] });
  assert.equal(result.replayed, false);
  assert.deepEqual(Object.fromEntries(['id','kind','idea','budget','createdAt'].map(key => [key,result.application[key]])), {
    id: result.application.id, kind: body.kind, idea: body.idea, budget: body.budget,
    createdAt: new Date(INITIAL_TIME).toISOString(),
  });
  assert.match(result.application.id, /^[a-f0-9-]{36}$/);
  assert.deepEqual(f.store.latest(alice), { application: result.application });
  assert.deepEqual(f.store.latest(bob), { application: null });
  for (const id of ['manager', 'developer']) {
    const items = f.notifications.list(id).items;
    assert.equal(items.length, 1);
    const notice = items[0];
    assert.equal(notice.kind, 'sponsorship');
    assert.match(notice.body, /你的同行#1001/);
    assert.ok(notice.body.includes(body.idea));
    assert.ok(notice.body.includes(body.budget));
    assert.match(notice.body, /日常内战触发条件发放奖金/);
    assert.match(notice.body, /处理此事/);
    assert.equal(notice.url, `/profile?application=${result.application.id}&applicationType=sponsorship#achievements`);
    assert.ok(!notice.body.includes('伪造#9999'));
  }
  for (const id of ['alice', 'bob', 'legacy']) assert.equal(f.notifications.summary(id).unreadCount, 0);
  assert.equal(f.db.prepare('SELECT invite_tier FROM accounts WHERE id = ?').get('alice').invite_tier, 'ordinary');
  assert.equal(count(f, 'account_achievements'), 0, 'a submitted intention never automatically unlocks the sponsor identity');
});

test('sponsorship notices preserve historical input while other notification kinds still address the recipient as 您', t => {
  const f = fixture(t);
  const notice = f.notifications.create({ kind: 'sponsorship', recipientName: '你的同行#1001',
    title: '你的申请', body: '申请人：你的同行#1001\n说明：你的想法', eventKey: 'sponsor-wording' });
  assert.equal(notice.title, '你的申请');
  assert.equal(notice.body, '申请人：你的同行#1001\n说明：你的想法');
  const historical = f.notifications.list('alice').items[0];
  assert.deepEqual(historical, notice);
  const system = f.notifications.create({ kind: 'system', recipientName: '你的同行#1001', title: '你的系统通知', body: '你已获得奖励。' });
  assert.equal(system.title, '您的系统通知');
  assert.equal(system.body, '您已获得奖励。');
});

test('checks support kinds, UUIDs and bounded plain text before saving or notifying', t => {
  const f = fixture(t);
  for (const invalid of [null, [], 'bad', {},
    payload({ kind: 'unknown' }), payload({ kind: '__proto__' }), payload({ kind: {} }),
    payload({ requestId: 12 }), payload({ requestId: '' }), payload({ requestId: 'not-a-uuid' }),
    payload({ requestId: '00000000-0000-0000-0000-000000000000' }), payload({ requestId: '00000000-0000-9000-8000-000000000000' }),
    payload({ idea: '' }), payload({ idea: '   ' }), payload({ idea: null }), payload({ idea: 1 }), payload({ idea: '🦚'.repeat(1501) }),
    payload({ idea: '含\u0000控制字符' }), payload({ idea: '含\u200B控制字符' }),
    payload({ budget: 'a'.repeat(101) }), payload({ budget: {} }), payload({ budget: '两\n行' }), payload({ budget: '制\u007F符' }),
  ]) throwsStatus(() => f.store.submit(alice, invalid));
  assert.equal(count(f, 'account_sponsorships'), 0);
  assert.equal(count(f, 'account_notifications'), 0);
  for (const kind of Object.keys(SPONSORSHIP_KINDS)) {
    const result = f.store.submit(alice, payload({ kind, idea: '  <script>原样文字</script>\n第二行\t文字  ', budget: null }));
    assert.equal(result.application.idea, '<script>原样文字</script>\n第二行\t文字');
    assert.equal(result.application.budget, '');
    assert.equal(result.application.kind, kind);
    assert.ok(f.notifications.list('manager').items[0].body.includes(SPONSORSHIP_KINDS[kind]));
    f.advance(DAY);
  }
  const max = f.store.submit(alice, payload({ idea: '🦚'.repeat(1500), budget: '元'.repeat(100) }));
  assert.equal([...max.application.idea].length, 1500);
  assert.equal([...max.application.budget].length, 100);
});

test('request IDs are case-normalized and owned by each account, with payload conflicts rejected', t => {
  const f = fixture(t), body = payload();
  const created = f.store.submit(alice, body);
  const retry = f.store.submit(alice, { ...body, requestId: body.requestId.toUpperCase(), idea: ` ${body.idea} ` });
  assert.deepEqual(retry, { ...created, replayed: true, created: false });
  assert.equal(count(f, 'account_sponsorships'), 1);
  assert.equal(count(f, 'account_notifications'), 2);
  for (const changed of [{ kind: 'other' }, { idea: '更改想法' }, { budget: '其他预算' }]) {
    throwsStatus(() => f.store.submit(alice, { ...body, ...changed }), 409, 'APPLICATION_REQUEST_CONFLICT');
  }
  const other = f.store.submit(bob, body);
  assert.notEqual(other.application.id, created.application.id);
  assert.equal(count(f, 'account_sponsorships'), 2);
  assert.equal(count(f, 'account_notifications'), 4);
});

test('invitation revocation and achievement-granted publishing rights are evaluated at each submission', t => {
  const f = fixture(t);
  f.db.prepare(`INSERT INTO account_invites(id,code,code_digest,tier,created_at,redeemed_by,redeemed_at,revoked_at)
    VALUES(?,?,?,?,?,?,?,?)`).run('revoked-management', 'revoked-code', 'revoked-digest', 'management',
    new Date(INITIAL_TIME).toISOString(), 'manager', new Date(INITIAL_TIME).toISOString(), new Date(INITIAL_TIME).toISOString());
  f.db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)').run('bob', 'management', new Date(INITIAL_TIME).toISOString());
  f.store.submit(alice, payload());
  assert.equal(f.notifications.summary('manager').unreadCount, 0);
  assert.equal(f.notifications.summary('developer').unreadCount, 1);
  assert.equal(f.notifications.summary('bob').unreadCount, 1);
  assert.equal(f.notifications.summary('legacy').unreadCount, 0);
  f.db.prepare('UPDATE account_invites SET revoked_at = NULL WHERE id = ?').run('revoked-management');
  f.db.prepare('DELETE FROM account_achievements WHERE account_id = ?').run('bob');
  f.store.submit(alice, payload({idea:'新调整的赞助想法'}));
  assert.equal(f.notifications.summary('manager').unreadCount, 1);
  assert.equal(f.notifications.summary('developer').unreadCount, 1);
  assert.equal(f.notifications.summary('bob').unreadCount, 1);
});

test('does not claim success or persist an intention if there are no authorized management recipients', t => {
  const f = fixture(t);
  f.db.prepare("UPDATE accounts SET redeemed_invite_id = NULL WHERE id IN ('manager','developer')").run();
  throwsStatus(() => f.store.submit(alice, payload()), 503, 'APPLICATION_NO_MANAGERS');
  assert.equal(count(f, 'account_sponsorships'), 0);
  assert.equal(count(f, 'account_notifications'), 0);
});

test('an insertion failure rolls back the intention and all earlier notifications, then permits a safe retry', t => {
  const f = fixture(t), body = payload();
  f.db.exec(`CREATE TRIGGER reject_management_notification BEFORE INSERT ON account_notifications
    WHEN NEW.account_id = 'manager' BEGIN SELECT RAISE(ABORT, 'simulated notification failure'); END`);
  assert.throws(() => f.store.submit(alice, body), /simulated notification failure/);
  assert.equal(count(f, 'account_sponsorships'), 0);
  assert.equal(count(f, 'account_notifications'), 0);
  f.db.exec('DROP TRIGGER reject_management_notification');
  assert.equal(f.store.submit(alice, body).replayed, false);
  assert.equal(count(f, 'account_notifications'), 2);
  const create = f.notifications.create.bind(f.notifications);
  for (const id of ['manager','developer']) f.notifications.markRead(id,{all:true});
  f.notifications.create = () => null;
  assert.throws(() => f.store.submit(alice, payload({idea:'发送失败的新赞助想法'})), /not saved/);
  assert.equal(count(f, 'account_sponsorships'), 1);
  f.notifications.create = create;
});

test('limits fresh submissions per account over 24 hours while allowing idempotent retries even at the limit', t => {
  const f = fixture(t), first = payload();
  const created = f.store.submit(alice, first);
  for (let i = 1; i < 5; i++) f.store.submit(alice, payload({idea:'调整赞助想法 '+i}));
  throwsStatus(() => f.store.submit(alice, payload({idea:'第六次修改'})), 429, 'APPLICATION_RATE_LIMIT');
  assert.equal(f.store.submit(alice, first).replayed, true);
  assert.equal(count(f, 'account_sponsorships'), 1);
  assert.equal(count(f, 'account_notifications'), 2);
  assert.equal(f.store.submit(bob, payload()).replayed, false);
  f.advance(DAY);
  assert.equal(f.store.submit(alice, payload()).replayed, false);
});

test('intentions and retry ownership survive restarts, and newest submissions are stable even at equal timestamps', () => {
  const directory = mkdtempSync(join(tmpdir(), 'zoo-sponsorship-store-'));
  try {
    const path = join(directory, 'accounts.sqlite');
    const f = fixture(null, path), first = payload(), second = payload({ kind: 'other' });
    const created = f.store.submit(alice, first);
    const latest = f.store.submit(alice, second);
    assert.deepEqual(f.store.latest(alice), { application: latest.application });
    f.db.close();
    const restarted = fixture(null, path);
    assert.deepEqual(restarted.store.latest(alice), { application: latest.application });
    assert.deepEqual(restarted.store.submit(alice, first), { ...latest, replayed: true, created:false });
    assert.equal(count(restarted, 'account_sponsorships'), 1);
    assert.equal(count(restarted, 'account_notifications'), 2);
    restarted.db.prepare('DELETE FROM accounts WHERE id = ?').run('alice');
    assert.equal(count(restarted, 'account_sponsorships'), 0, 'owned application data is removed with the account');
    restarted.db.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
