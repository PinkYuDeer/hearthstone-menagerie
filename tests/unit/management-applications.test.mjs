import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';
import { ManagementApplicationStore, ManagementApplicationError } from '../../lib/management-applications.mjs';

const INITIAL_TIME = Date.parse('2026-10-14T02:00:00.000Z');
const DAY = 86400000;
const applicant = { id: 'applicant', name: '前端伪造姓名#9999' };
const other = { id: 'other' };
const payload = overrides => ({ requestId: randomUUID(), idea: '想帮助安排每周的趣味比赛。', availability: '周末晚间，可以沟通调整。', ...overrides });

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  new AccountStore(db);
  const seed = db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,
    invite_tier,redeemed_invite_id,is_legacy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`);
  for (const [id, name, tier, bound] of [
    ['applicant', '你的同行#2001', 'ordinary', true],
    ['other', '另一个选手#2002', 'ordinary', true],
    ['manager-a', '管理甲#2003', 'management', true],
    ['manager-b', '管理乙#2004', 'management', true],
    ['developer', '开发者#2005', 'developer', true],
    ['legacy', '旧管理#2006', 'management', false],
  ]) seed.run(id, name, 'test-hash', 'test-owner-hash', tier, bound ? `invite-${id}` : null,
    bound ? 0 : 1, new Date(INITIAL_TIME).toISOString(), new Date(INITIAL_TIME).toISOString());
  let now = INITIAL_TIME;
  const notifications = new NotificationStore(db, { now: () => now });
  const store = new ManagementApplicationStore(db, { notifications, now: () => now });
  t.after(() => db.close());
  return { db, notifications, store, advance: time => { now += time; } };
}

const count = (f, table) => f.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count;
const throwsStatus = (work, status = 400, code) => assert.throws(work, error => error instanceof ManagementApplicationError && error.status === status && (!code || error.code === code));

test('an invited player application notifies every active manager and developer without granting an identity', t => {
  const f = fixture(t), body = payload({ idea: '说说你的想法。\n愿意协助安排比赛。' });
  const result = f.store.submit(applicant, { ...body, name: '伪造#9999', accountId: 'developer', recipientNames: ['另一个选手#2002'] });
  assert.equal(result.replayed, false);
  assert.deepEqual(Object.fromEntries(['id','idea','availability','createdAt'].map(key => [key,result.application[key]])), { id: result.application.id, idea: body.idea, availability: body.availability, createdAt: new Date(INITIAL_TIME).toISOString() });
  assert.deepEqual(f.store.latest(applicant), { application: result.application });
  assert.deepEqual(f.store.latest(other), { application: null });
  for (const id of ['manager-a', 'manager-b', 'developer']) {
    const [notice] = f.notifications.list(id).items;
    assert.equal(f.notifications.summary(id).unreadCount, 1);
    assert.equal(notice.kind, 'management_application');
    assert.equal(notice.title, '新的小酒馆管理申请');
    assert.ok(notice.body.includes('你的同行#2001'));
    assert.ok(notice.body.includes(body.idea));
    assert.ok(notice.body.includes(body.availability));
    assert.ok(!notice.body.includes('伪造#9999'));
    assert.equal(notice.url, `/profile?application=${result.application.id}&applicationType=management#achievements`);
  }
  for (const id of ['applicant', 'other', 'legacy']) assert.equal(f.notifications.summary(id).unreadCount, 0);
  assert.equal(f.db.prepare('SELECT invite_tier FROM accounts WHERE id = ?').get(applicant.id).invite_tier, 'ordinary');
  assert.equal(count(f, 'account_achievements'), 0);
});

test('management requests require an invited database account and the existing notification connection', t => {
  const f = fixture(t);
  for (const actor of [null, {}, { id: 'missing' }, { id: 'legacy' }]) {
    throwsStatus(() => f.store.latest(actor), 401, 'AUTH_REQUIRED');
    throwsStatus(() => f.store.submit(actor, payload()), 401, 'AUTH_REQUIRED');
  }
  assert.throws(() => new ManagementApplicationStore(f.db, { notifications: { db: null } }), /同一 SQLite/);
  const indexes = f.db.prepare('PRAGMA index_list(account_management_applications)').all().map(row => row.name);
  assert.ok(indexes.includes('account_management_applications_latest_idx'));
  assert.ok(indexes.includes('account_management_applications_daily_idx'));
});

test('validates bounded ideas and availability before saving while allowing multiline ideas and optional availability', t => {
  const f = fixture(t);
  for (const invalid of [null, [], 'bad', {},
    payload({ requestId: 12 }), payload({ requestId: 'not-a-uuid' }), payload({ requestId: '00000000-0000-0000-0000-000000000000' }),
    payload({ idea: '' }), payload({ idea: '   ' }), payload({ idea: null }), payload({ idea: 1 }), payload({ idea: '🦚'.repeat(1501) }),
    payload({ idea: '含\u0000控制字符' }), payload({ idea: '含\u200B控制字符' }),
    payload({ availability: 'a'.repeat(101) }), payload({ availability: {} }), payload({ availability: '两\n行' }), payload({ availability: '制\u007F符' }),
  ]) throwsStatus(() => f.store.submit(applicant, invalid));
  assert.equal(count(f, 'account_management_applications'), 0);
  assert.equal(count(f, 'account_notifications'), 0);
  const result = f.store.submit(applicant, payload({ idea: '  <script>纯文字</script>\n第二行\t文字  ', availability: null }));
  assert.equal(result.application.idea, '<script>纯文字</script>\n第二行\t文字');
  assert.equal(result.application.availability, '');
  assert.match(f.notifications.list('developer').items[0].body, /暂未填写，待沟通确认/);
  const max = f.store.submit(applicant, payload({ idea: '🦚'.repeat(1500), availability: '夜'.repeat(100) }));
  assert.equal([...max.application.idea].length, 1500);
  assert.equal([...max.application.availability].length, 100);
});

test('idempotency belongs to each account and rejects changed content rather than sending duplicate notices', t => {
  const f = fixture(t), body = payload();
  const created = f.store.submit(applicant, body);
  assert.deepEqual(f.store.submit(applicant, { ...body, requestId: body.requestId.toUpperCase(), idea: ` ${body.idea} ` }), { ...created, replayed: true, created: false });
  for (const change of [{ idea: '改了想法' }, { availability: '改了时间' }]) {
    throwsStatus(() => f.store.submit(applicant, { ...body, ...change }), 409, 'APPLICATION_REQUEST_CONFLICT');
  }
  assert.equal(count(f, 'account_management_applications'), 1);
  assert.equal(count(f, 'account_notifications'), 3);
  const otherApplication = f.store.submit(other, body);
  assert.notEqual(otherApplication.application.id, created.application.id);
  assert.equal(count(f, 'account_notifications'), 6);
});

test('revoked management grants are skipped and achievement-granted managers are included at submission time', t => {
  const f = fixture(t);
  f.db.prepare(`INSERT INTO account_invites(id,code,code_digest,tier,created_at,redeemed_by,redeemed_at,revoked_at)
    VALUES(?,?,?,?,?,?,?,?)`).run('revoked-management', 'revoked-code', 'revoked-digest', 'management',
    new Date(INITIAL_TIME).toISOString(), 'manager-a', new Date(INITIAL_TIME).toISOString(), new Date(INITIAL_TIME).toISOString());
  f.db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)').run('other', 'management', new Date(INITIAL_TIME).toISOString());
  f.store.submit(applicant, payload());
  assert.equal(f.notifications.summary('manager-a').unreadCount, 0);
  for (const id of ['manager-b', 'developer', 'other']) assert.equal(f.notifications.summary(id).unreadCount, 1);
  assert.equal(f.notifications.summary('legacy').unreadCount, 0);
  f.db.prepare('UPDATE account_invites SET revoked_at = NULL WHERE id = ?').run('revoked-management');
  f.db.prepare('DELETE FROM account_achievements WHERE account_id = ?').run('other');
  f.store.submit(applicant, payload({idea:'重新发送的建设想法'}));
  assert.equal(f.notifications.summary('manager-a').unreadCount, 1);
  assert.equal(f.notifications.summary('other').unreadCount, 1);
});

test('absent management recipients do not leave a falsely successful saved application', t => {
  const f = fixture(t);
  f.db.prepare("UPDATE accounts SET redeemed_invite_id = NULL WHERE id IN ('manager-a','manager-b','developer')").run();
  throwsStatus(() => f.store.submit(applicant, payload()), 503, 'APPLICATION_NO_MANAGERS');
  assert.equal(count(f, 'account_management_applications'), 0);
  assert.equal(count(f, 'account_notifications'), 0);
});

test('delivery failure rolls back the application and all earlier notices, allowing reuse of the request ID', t => {
  const f = fixture(t), body = payload();
  f.db.exec(`CREATE TRIGGER reject_management_application BEFORE INSERT ON account_notifications
    WHEN NEW.account_id = 'manager-b' BEGIN SELECT RAISE(ABORT, 'simulated notification failure'); END`);
  assert.throws(() => f.store.submit(applicant, body), /simulated notification failure/);
  assert.equal(count(f, 'account_management_applications'), 0);
  assert.equal(count(f, 'account_notifications'), 0);
  f.db.exec('DROP TRIGGER reject_management_application');
  assert.equal(f.store.submit(applicant, body).replayed, false);
  assert.equal(count(f, 'account_notifications'), 3);
  for (const id of ['manager-a','manager-b','developer']) f.notifications.markRead(id,{all:true});
  f.notifications.create = () => null;
  assert.throws(() => f.store.submit(applicant, payload({idea:'发送失败的新想法'})), /not saved/);
  assert.equal(count(f, 'account_management_applications'), 1);
  assert.equal(count(f, 'account_notifications'), 3);
});

test('daily limits isolate accounts, do not block retries, and expire on a rolling 24-hour boundary', t => {
  const f = fixture(t), first = payload();
  const created = f.store.submit(applicant, first);
  for (let i = 1; i < 5; i++) f.store.submit(applicant, payload({idea:'调整想法 '+i}));
  throwsStatus(() => f.store.submit(applicant, payload({idea:'第六次修改'})), 429, 'APPLICATION_RATE_LIMIT');
  assert.equal(f.store.submit(applicant, first).replayed, true);
  assert.equal(count(f, 'account_management_applications'), 1);
  assert.equal(count(f, 'account_notifications'), 3);
  assert.equal(f.store.submit(other, payload()).replayed, false);
  f.advance(DAY);
  assert.equal(f.store.submit(applicant, payload()).replayed, false);
});

test('management notice text remains verbatim at write and historical read boundaries while system text stays respectful', t => {
  const f = fixture(t);
  const notice = f.notifications.create({ kind: 'management_application', recipientName: '你的同行#2001',
    title: '你的管理申请', body: '申请人：你的同行#2001\n说明：你的想法', eventKey: 'management-wording' });
  assert.equal(notice.title, '你的管理申请');
  assert.equal(notice.body, '申请人：你的同行#2001\n说明：你的想法');
  assert.deepEqual(f.notifications.list('applicant').items[0], notice);
  f.db.prepare('INSERT INTO account_notifications(account_id,kind,title,body,created_at) VALUES(?,?,?,?,?)')
    .run('applicant', 'management_application', '你的旧申请', '你的旧想法', new Date(INITIAL_TIME).toISOString());
  assert.equal(f.notifications.list('applicant').items[0].body, '你的旧想法');
  const system = f.notifications.create({ kind: 'system', recipientName: '你的同行#2001', title: '你的通知', body: '你已获得奖励。' });
  assert.equal(system.title, '您的通知');
  assert.equal(system.body, '您已获得奖励。');
});

test('equal timestamps keep the latest application stable and deleting an account deletes its application data', t => {
  const f = fixture(t);
  f.store.submit(applicant, payload());
  const last = f.store.submit(applicant, payload({ idea: '后一次提交' }));
  assert.deepEqual(f.store.latest(applicant), { application: last.application });
  f.db.prepare('DELETE FROM accounts WHERE id = ?').run(applicant.id);
  assert.equal(count(f, 'account_management_applications'), 0);
});
