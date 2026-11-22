import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '#server/accounts/accounts.mjs';

// Ported from the main site (2026-11-22, inventory G25): promoter codes stack 100 ordinary invitations each
// and share one hidden 动物园信使 identity; the main database already holds such grants and their backfill.
const PASSWORD = 'Promoter-2026-Strong!';

async function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let clock = Date.UTC(2026, 10, 22);
  const time = () => clock;
  const accounts = new AccountStore(db, { now: time });
  const dev = (await accounts.register({ name: 'PromoterDev#1001', password: PASSWORD, inviteCode: accounts.bootstrapInvite().code })).account;
  const issue = (tier = 'zoo_promoter') => accounts.createInvite(dev.id, { tier });
  const revoke = invite => accounts.revokeInvite(dev.id, invite.id);
  const join = async (name, invite) => (await accounts.register({ name, password: PASSWORD, inviteCode: invite.code })).account;
  return { db, accounts, time, advance: ms => { clock += ms; }, issue, revoke, join };
}

test('promoter codes: each adds 100 ordinary invitations, one hidden messenger identity, revoking returns step by step', async t => {
  const f = await fixture(t);
  const first = f.issue();
  assert.equal(first.label, '动物园宣发');
  const member = await f.join('宣发园长#1700', first);
  const profile = () => f.accounts.profile(member.id);
  assert.deepEqual([profile().inviteTier, profile().remaining], ['zoo_promoter', 100]);
  const [messenger] = profile().achievements;
  assert.deepEqual([messenger.id, messenger.title], ['zoo_promoter', '动物园信使']);
  assert.throws(() => f.accounts.createInvite(member.id, { tier: 'zoo_promoter' }), { status: 403 });
  for (let i = 0; i < 100; i++) assert.equal(f.accounts.createInvite(member.id).tier, 'ordinary');
  assert.throws(() => f.accounts.createInvite(member.id), { code: 'INVITE_QUOTA' });

  const second = f.issue();
  await f.accounts.redeemInvite(member.id, second.code);
  await assert.rejects(f.accounts.redeemInvite(member.id, second.code));
  assert.deepEqual([profile().inviteLimit, profile().remaining], [200, 100]);
  assert.deepEqual(profile().quotaSources, [{ id: 'zoo_promoter', label: '动物园宣发', count: 2, amount: 200 }]);
  assert.deepEqual(profile().achievements, [messenger], 'a second code adds quota, not a second achievement');
  const holders = () => f.accounts.achievementStats().achievements.find(item => item.id === 'zoo_promoter').unlockedPlayers;
  f.accounts.setAchievementVisibility(member.id, 'zoo_promoter', true);
  assert.deepEqual(f.accounts.publicProfile(member.name).achievements, []);
  assert.equal(holders(), 1);

  await f.accounts.redeemInvite(member.id, f.issue('sponsor').code);
  f.revoke(first);
  assert.deepEqual([profile().inviteLimit, profile().inviteTier], [105, 'zoo_promoter']);
  f.revoke(second);
  assert.deepEqual([profile().inviteLimit, profile().inviteTier, holders()], [5, 'sponsor', 0]);
  assert.deepEqual(profile().achievements.map(item => item.id), ['sponsor']);
});

test('promoter backfill: reopening grants the messenger from the start of the current unbroken ownership, once', async t => {
  const f = await fixture(t);
  const memberInvite = f.issue(), formerInvite = f.issue();
  const member = await f.join('宣发园长#1001', memberInvite);
  const former = await f.join('曾有宣发#1002', formerInvite);
  f.revoke(formerInvite);
  f.revoke(memberInvite);
  f.advance(1000);
  const newPeriod = f.issue();
  await f.accounts.redeemInvite(member.id, newPeriod.code);
  const earnedAt = new Date(f.time()).toISOString();
  f.advance(1000);
  await f.accounts.redeemInvite(member.id, f.issue().code);
  f.advance(1000);
  f.revoke(newPeriod);
  f.issue();
  f.db.exec("DELETE FROM account_achievements WHERE tier = 'zoo_promoter'");
  for (let run = 0; run < 2; run++) {
    const store = new AccountStore(f.db, { now: f.time });
    const owners = f.db.prepare("SELECT account_id, earned_at FROM account_achievements WHERE tier = 'zoo_promoter'").all();
    assert.deepEqual(owners.map(row => ({ ...row })), [{ account_id: member.id, earned_at: earnedAt }]);
    assert.deepEqual([store.profile(member.id).remaining, store.profile(former.id).remaining], [100, 0]);
  }
});
