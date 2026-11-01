import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { AccountSkinStore } from '../../lib/account-skins.mjs';

const password = 'Skin-Lifecycle-Password!2026';

test('deleted skin owners are inaccessible and excluded from stats before purge and after BattleTag recycling', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON');
  const accounts = new AccountStore(db);
  const developer = await accounts.register({ name: '皮肤管理员#1001', password, inviteCode: accounts.bootstrapInvite().code });
  const sponsor = await accounts.register({ name: '旧皮肤主人#1002', password,
    inviteCode: accounts.createInvite(developer.account.id, { tier: 'sponsor' }).code });
  let skins = new AccountSkinStore(db);
  skins.select(sponsor.account.id, { skinId: 'starry-god', accountName: sponsor.account.name });
  assert.equal(skins.snapshot(developer.account.id).skins[1].stats.equippedUsers, 1);
  await accounts.deleteAccount(sponsor.account.id, { currentPassword: password, hideSignature: true,
    confirmation: '注销账户', expectedAccountId: sponsor.account.id });
  const retainedGrant = db.prepare('SELECT * FROM account_skin_grants WHERE account_id=?').get(sponsor.account.id);
  assert.ok(retainedGrant, 'asynchronous purge has not removed the residual asset yet');
  assert.throws(() => skins.snapshot(sponsor.account.id), { status: 404 });
  assert.throws(() => skins.select(sponsor.account.id, { skinId: 'starry-god', accountName: '!deleted:' + sponsor.account.id }), { status: 404 });
  assert.deepEqual(db.prepare('SELECT * FROM account_skin_grants WHERE account_id=?').get(sponsor.account.id), retainedGrant);
  assert.deepEqual(skins.snapshot(developer.account.id).skins.map(skin => skin.stats), [
    { unlockedUsers: 1, equippedUsers: 1, unlockRate: 1 },
    { unlockedUsers: 0, equippedUsers: 0, unlockRate: 0 },
  ]);
  while (accounts.lifecycle.purgeBatch().pending) { /* drain bounded jobs */ }
  const replacement = await accounts.register({ name: sponsor.account.name, password, acknowledgePreviousSignature: true,
    inviteCode: accounts.createInvite(developer.account.id).code });
  assert.notEqual(replacement.account.id, sponsor.account.id);
  skins = new AccountSkinStore(db);
  const fresh = skins.snapshot(replacement.account.id);
  assert.equal(fresh.skins[1].unlocked, false);
  assert.equal(fresh.selectedSkinId, 'default');
  assert.deepEqual(fresh.skins.map(skin => skin.stats), [
    { unlockedUsers: 2, equippedUsers: 2, unlockRate: 1 },
    { unlockedUsers: 0, equippedUsers: 0, unlockRate: 0 },
  ]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM account_skin_grants WHERE account_id=?').get(sponsor.account.id).n, 0);
});
