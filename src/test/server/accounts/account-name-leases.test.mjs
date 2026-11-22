import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '#server/accounts/accounts.mjs';

const PASSWORD = 'Name-Lease-2026-Strong!';
const day = n => Date.UTC(2026, 10, n);
const iso = n => new Date(day(n)).toISOString();

test('name leases: a rename keeps the earlier name\'s games, a re-registered deleted name starts with none', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let clock = day(1);
  const accounts = new AccountStore(db, { now: () => clock });
  const developer = (await accounts.register({ name: 'LeaseOwner#1001', password: PASSWORD, inviteCode: accounts.bootstrapInvite().code })).account;
  const invite = () => accounts.createInvite(developer.id, { tier: 'ordinary' }).code;
  const first = (await accounts.register({ name: 'Lease#1001', password: PASSWORD, inviteCode: invite() })).account;
  clock = day(5);
  const renamed = (await accounts.renameAccount(first.id, { name: 'Leased#1001', currentPassword: PASSWORD, expectedAccountId: first.id })).account;
  const owner = accounts.historyOwner(renamed);
  const cases = [
    // [recorded name, played at, owned by the renamed account]
    ['Lease#1001', iso(3), true], ['Lease#1001', iso(6), false], ['Leased#1001', iso(6), true],
    ['Lease#1001', null, true], ['LeaseOwner#1001', iso(3), false],
  ];
  assert.deepEqual(cases.map(([name, at]) => owner.owns(name, at)), cases.map(row => row[2]));
  assert.equal(accounts.findByName('Lease#1001'), null, 'the old name is free again');
  clock = day(8);
  await accounts.deleteAccount(first.id, { currentPassword: PASSWORD, hideSignature: false, confirmation: '注销账户', expectedAccountId: first.id });
  assert.equal(accounts.findByName('Leased#1001'), null);
  assert.throws(() => accounts.profile(first.id), { code: 'AUTH_REQUIRED' });
  await assert.rejects(accounts.login({ name: 'Leased#1001', password: PASSWORD }));
  clock = day(10);
  await assert.rejects(accounts.register({ name: 'Leased#1001', password: PASSWORD, inviteCode: invite() }), { code: 'REGISTRATION_ACK_REQUIRED' });
  const next = (await accounts.register({ name: 'Leased#1001', password: PASSWORD, inviteCode: invite(), acknowledgePreviousSignature: true })).account;
  const nextOwner = accounts.historyOwner(next);
  assert.deepEqual([nextOwner.owns('Leased#1001', iso(6)), nextOwner.owns('Leased#1001', iso(11)), nextOwner.owns('Leased#1001', null)],
    [false, true, false]);
  assert.equal(accounts.publicIdentity(first.id, { name: 'Leased#1001' }).displayName, 'Leased#1001');
  new AccountStore(db, { now: () => clock });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_name_history').get().n, 4, 'reopening adds no lease');
});

test('purging a deleted account removes its private rows in batches and keeps other accounts\' rows', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const accounts = new AccountStore(db);
  const developer = (await accounts.register({ name: 'PurgeOwner#1001', password: PASSWORD, inviteCode: accounts.bootstrapInvite().code })).account;
  const gone = (await accounts.register({ name: 'PurgeGone#1001', password: PASSWORD,
    inviteCode: accounts.createInvite(developer.id, { tier: 'ordinary' }).code })).account;
  accounts.recordWebsiteActivity(gone.id);
  accounts.recordWebsiteActivity(developer.id);
  await accounts.deleteAccount(gone.id, { currentPassword: PASSWORD, hideSignature: true, confirmation: '注销账户', expectedAccountId: gone.id });
  while (accounts.lifecycle.purgeBatch({ limit: 1 }).pending);
  const owners = db.prepare('SELECT DISTINCT account_id FROM account_website_activity').all().map(row => row.account_id);
  assert.deepEqual(owners, [developer.id]);
  assert.ok(db.prepare('SELECT completed_at FROM account_deletion_jobs WHERE account_id=?').get(gone.id).completed_at);
});
