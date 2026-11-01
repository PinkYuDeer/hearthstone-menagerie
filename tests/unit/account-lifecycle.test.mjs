import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';
import { SponsorshipStore } from '../../lib/sponsorships.mjs';
import { ManagementApplicationStore } from '../../lib/management-applications.mjs';

const password = 'Lifecycle-Password!2026';
async function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let time = Date.parse('2026-11-01T01:00:00.000Z');
  const accounts = new AccountStore(db, { now: () => time });
  const invitation = accounts.bootstrapInvite();
  const dev = await accounts.register({ name: '管理员#1001', password, inviteCode: invitation.code });
  const register = (name = '生命周期#1002', extra = {}) => accounts.register({ name, password,
    inviteCode: accounts.createInvite(dev.account.id).code, ...extra });
  const user = await register();
  const remove = (account = user.account, hideSignature = true) => accounts.deleteAccount(account.id, {
    currentPassword: password, confirmation: '注销账户', hideSignature, expectedAccountId: account.id });
  return { db, accounts, dev, user, register, remove, tick: () => { time += 1000; } };
}

test('historical leases canonicalize offsets and fail closed for undated recycled names', async t => {
  const h = await fixture(t), id = h.user.account.id, name = h.user.account.name;
  h.tick();
  await h.remove();
  h.tick();
  const replacement = await h.register(name, { acknowledgePreviousSignature: true });
  assert.equal(h.accounts.resolveHistoricalAccount(name, { at: '2026-11-01 09:00:00+08:00' }), id);
  assert.equal(h.accounts.resolveHistoricalAccount(name, { at: '2026-10-31T18:00:02-07:00' }), replacement.account.id);
  assert.equal(h.accounts.resolveHistoricalAccount(name, { at: null }), null);
  assert.equal(h.accounts.resolveHistoricalAccount(name, { at: 'bad-date' }), null);
  assert.equal(h.accounts.resolveHistoricalAccount(name), replacement.account.id);
});

test('purge retries a failed batch, deletes private threads and copies, and retains shared references', async t => {
  const h = await fixture(t), id = h.user.account.id;
  const notifications = new NotificationStore(h.db);
  const sponsorships = new SponsorshipStore(h.db, { notifications });
  new ManagementApplicationStore(h.db, { notifications });
  const application = sponsorships.submit(h.user.account, { requestId: randomUUID(), kind: 'other', idea: '私人赞助意向', budget: '私人预算' }).application;
  assert.ok(application.id);
  assert.ok(h.db.prepare('SELECT COUNT(*) n FROM account_notifications WHERE account_id=?').get(h.dev.account.id).n > 0);
  h.db.exec('CREATE TABLE shared_history(account_id TEXT,score INTEGER)');
  h.db.prepare('INSERT INTO shared_history VALUES(?,7)').run(id);
  for (let n = 0; n < 6; n++) h.db.prepare('INSERT INTO account_achievement_privacy(account_id,achievement_id,hidden_at) VALUES(?,?,?)')
    .run(id, 'private-' + n, new Date().toISOString());
  await h.remove();
  assert.throws(() => sponsorships.get(h.dev.account, application.id), /不存在/);
  h.db.exec("CREATE TRIGGER fail_purge BEFORE DELETE ON account_achievement_privacy BEGIN SELECT RAISE(ABORT,'retry me'); END");
  assert.throws(() => h.accounts.lifecycle.purgeBatch({ limit: 2 }), /retry me/);
  assert.match(h.db.prepare('SELECT last_error FROM account_deletion_jobs WHERE account_id=?').get(id).last_error, /retry me/);
  h.db.exec('DROP TRIGGER fail_purge');
  let batches = 0, result;
  do {
    result = h.accounts.lifecycle.purgeBatch({ limit: 2 });
    assert.ok(result.changes <= 2);
    assert.ok(++batches < 100);
  } while (result.pending);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM account_application_requests WHERE account_id=?').get(id).n, 0);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM account_sponsorships WHERE account_id=?').get(id).n, 0);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM account_notifications WHERE account_id=?').get(h.dev.account.id).n, 0);
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM shared_history WHERE account_id=?').get(id).n, 1);
  assert.ok(h.db.prepare('SELECT completed_at FROM account_deletion_jobs WHERE account_id=?').get(id).completed_at);
  assert.equal(h.accounts.lifecycle.purgeBatch().pending, false);
  assert.equal(h.accounts.authenticate(h.user.token), null);
  assert.equal(h.accounts.authenticate(h.dev.token).id, h.dev.account.id);
});

test('hidden old notifications stay hidden while a new same-name author is displayed normally', async t => {
  const h = await fixture(t), name = h.user.account.name;
  let at = '2026-11-01T01:00:00.000Z';
  const notifications = new NotificationStore(h.db, { now: () => Date.parse(at),
    projectText: (text, row) => h.accounts.lifecycle.hideSignatures(text, { at: row.created_at }) });
  notifications.create({ recipientAccountId: h.dev.account.id, kind: 'system', title: name + ' 发布了议题', body: '作者 ' + name });
  h.tick();
  await h.remove();
  h.tick();
  await h.register(name, { acknowledgePreviousSignature: true });
  at = '2026-11-01T01:00:02.000Z';
  notifications.create({ recipientAccountId: h.dev.account.id, kind: 'system', title: name + ' 发布了新议题', body: '新作者 ' + name });
  const page = notifications.list(h.dev.account.id);
  assert.equal(page.items[0].title, name + ' 发布了新议题');
  assert.equal(page.items[1].title, '已注销账号 发布了议题');
});

test('revoking the former invitation remains available after its recipient deleted the account', async t => {
  const h = await fixture(t);
  const invite = h.db.prepare('SELECT redeemed_invite_id id FROM accounts WHERE id=?').get(h.user.account.id);
  await h.remove();
  assert.doesNotThrow(() => h.accounts.revokeInvite(h.dev.account.id, invite.id));
  const history = h.accounts.listInvites(h.dev.account.id);
  assert.equal(history.find(item => item.id === invite.id).redeemedBy, '已注销账号');
});
