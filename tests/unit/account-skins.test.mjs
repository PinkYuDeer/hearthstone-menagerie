import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { AccountSkinStore, skinMigrationPlan } from '../../lib/account-skins.mjs';

const stamp = '2026-10-27T12:00:00.000Z';
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  new AccountStore(db);
  t.after(() => db.close());
  const add = (id, name, tier = 'ordinary') => db.prepare(`INSERT INTO accounts
    (id,name,password_hash,management_password_hash,invite_tier,created_at,updated_at) VALUES (?,?,'unused','unused',?,?,?)`).run(id, name, tier, stamp, stamp);
  return { db, add };
}

test('migration retains all four legacy owners by account ID and never resets a saved choice', t => {
  const { db, add } = fixture(t);
  ['四维#51547','唛唛唛朴#5320','天道啊啊啊#5541','闪亮培根#5713'].forEach((name, index) => add(String(index), name));
  add('ordinary', '四维#51548');
  const plan = skinMigrationPlan(db);
  assert.equal(plan.legacy.length, 4);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'account_skin_%'").get().n, 0, 'dry planning is read-only');
  let skins = new AccountSkinStore(db);
  for (const grant of plan.legacy) {
    const own = skins.snapshot(grant.accountId);
    assert.equal(own.selectedSkinId, 'starry-god');
    assert.equal(own.summary.switchCount, 0);
    assert.equal(own.skins[1].source, 'legacy-gift');
  }
  assert.equal(skins.snapshot('ordinary').skins[1].unlocked, false);
  const name = skins.snapshot('0').accountName;
  skins.select('0', { skinId: 'default', accountName: name });
  db.prepare("UPDATE accounts SET name='新名字#51547' WHERE id='0'").run();
  skins = new AccountSkinStore(db);
  assert.equal(skins.snapshot('0').selectedSkinId, 'default');
  assert.equal(skins.snapshot('0').skins[1].unlocked, true);
  assert.equal(skinMigrationPlan(db).legacy.length, 0);
  assert.equal(skins.appearances(['四维#51547', '新名字#51547']).appearances.every(row => row.skinId === 'default'), true);
});

test('sponsor unlocks are permanent assets, start on default, and stats count real owners and selections', t => {
  const { db, add } = fixture(t);
  add('sponsor', '赞助者#1000', 'sponsor'); add('higher', '创始者#1001', 'founder'); add('ordinary', '普通人#1002');
  const skins = new AccountSkinStore(db);
  assert.equal(skins.snapshot('sponsor').skins[1].unlocked, true);
  assert.equal(skins.snapshot('sponsor').selectedSkinId, 'default');
  assert.equal(skins.snapshot('higher').skins[1].unlocked, false, 'higher identity is not sponsorship');
  assert.deepEqual(skins.snapshot('ordinary').skins.map(s => s.stats), [
    { unlockedUsers: 3, equippedUsers: 3, unlockRate: 1 }, { unlockedUsers: 1, equippedUsers: 0, unlockRate: 1 / 3 }]);
  skins.grantSponsor('普通人#1002', stamp); skins.grantSponsor('普通人#1002', stamp);
  const first = skins.select('ordinary', { skinId: 'starry-god', accountName: '普通人#1002' });
  assert.equal(first.summary.switchCount, 1);
  assert.equal(first.skins[1].stats.unlockedUsers, 2);
  assert.equal(first.skins[1].stats.equippedUsers, 1);
  assert.equal(skins.select('ordinary', { skinId: 'starry-god', accountName: '普通人#1002' }).summary.switchCount, 1);
  const off = skins.select('ordinary', { skinId: 'default', accountName: '普通人#1002' });
  assert.equal(off.summary.switchCount, 2); assert.equal(off.skins[1].unlocked, true);
  db.prepare("UPDATE accounts SET invite_tier='ordinary' WHERE id='sponsor'").run();
  assert.equal(new AccountSkinStore(db).snapshot('sponsor').skins[1].unlocked, true);
});

test('selection rejects locked, unknown, switched-account and spoofed assets without mutation', t => {
  const { db, add } = fixture(t); add('user', '普通#1000');
  const skins = new AccountSkinStore(db), before = skins.snapshot('user');
  for (const [payload, status] of [[{skinId:'starry-god',accountName:'普通#1000'},403],
    [{skinId:'other',accountName:'普通#1000'},400], [{skinId:'default',accountName:'别人#1000'},409]]) {
    assert.throws(() => skins.select('user', payload), { status });
    assert.deepEqual(skins.snapshot('user'), before);
  }
  assert.throws(() => skins.snapshot('missing'), { status: 404 });
  for (const payload of [null, [], 'starry-god']) assert.throws(() => skins.select('user', payload), { status: 400 });
  assert.throws(() => skins.appearances(Array(101).fill('a')), { status: 400 });
  assert.throws(() => skins.appearances([{}]), { status: 400 });
  assert.deepEqual(skins.appearances([' 普通#1000 ', '普通#1000', '不存在#1000']).appearances,
    [{ name:'普通#1000',skinId:'default' }, { name:'不存在#1000',skinId:'default' }]);
});
