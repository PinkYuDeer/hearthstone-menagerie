import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '#server/accounts/accounts.mjs';
import { AccountSkinStore } from '#server/accounts/account-skins.mjs';
import { createIdentityEffects, createJudgeLevels } from '#server/accounts/identity-effects.mjs';

test('赞助解锁皮肤，房间只显示该账户装备的外观', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const clock = Date.UTC(2026, 10, 19);
  const accounts = new AccountStore(db, { now: () => clock });
  const password = 'Identity-Effect-2026!';
  const developer = (await accounts.register({ name: 'EffectOwner#1001', password, inviteCode: accounts.bootstrapInvite().code })).account;
  const join = async (name, tier) => (await accounts.register({ name, password,
    inviteCode: accounts.createInvite(developer.id, { tier }).code })).account;
  const sponsor = await join('StarSponsor#1001', 'sponsor');
  const ordinary = await join('PlainPlayer#1001', 'ordinary');
  const effect = createIdentityEffects(name => skins.equipped(name));
  const skins = new AccountSkinStore(db, { onChange: () => effect.clear() });
  assert.equal(effect(sponsor.name), null);
  assert.throws(() => skins.select(ordinary.id, { skinId: 'starry-god', accountName: ordinary.name }), { status: 403 });
  const choose = skinId => skins.select(sponsor.id, { skinId, accountName: sponsor.name });
  assert.equal(choose('starry-god').summary.switchCount, 1);
  assert.equal(choose('starry-god').summary.switchCount, 1);
  assert.equal(effect(sponsor.name), 'starry');
  choose('default');
  assert.equal(effect(sponsor.name), null);
});

test('裁判席等级取账户已获得的最高上帝服务成就，无成就或无账户为空，新成就清缓存后生效', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const accounts = new AccountStore(db, { now: () => Date.UTC(2026, 10, 25) });
  const owner = (await accounts.register({ name: 'JudgeOwner#1001', password: 'Judge-Level-2026!',
    inviteCode: accounts.bootstrapInvite().code })).account;
  const level = createJudgeLevels(name => accounts.godServiceLevel(name));
  const earn = tier => db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)')
    .run(owner.id, tier, '2026-11-25T00:00:00.000Z');
  assert.equal(level(owner.name), null);
  assert.equal(level('Nobody#0000'), null);
  earn('god_service_apprentice');
  earn('god_service_senior');
  assert.equal(level(owner.name), null, 'a cached answer holds until a new tier clears it');
  level.clear();
  assert.equal(level(owner.name), 'senior', 'the highest earned tier wins');
});
