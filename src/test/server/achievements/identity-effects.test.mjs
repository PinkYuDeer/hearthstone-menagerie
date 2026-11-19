import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '#server/accounts/accounts.mjs';
import { createIdentityEffects } from '#server/accounts/identity-effects.mjs';

test('the sponsor identity achievement grants the starry name effect; hiding it or lacking it grants none', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let clock = Date.UTC(2026, 10, 19);
  const accounts = new AccountStore(db, { now: () => clock });
  const password = 'Identity-Effect-2026!';
  const developer = (await accounts.register({ name: 'EffectOwner#1001', password, inviteCode: accounts.bootstrapInvite().code })).account;
  const join = async (name, tier) => (await accounts.register({ name, password,
    inviteCode: accounts.createInvite(developer.id, { tier }).code })).account;
  const sponsor = await join('StarSponsor#1001', 'sponsor');
  const ordinary = await join('PlainPlayer#1001', 'ordinary');
  const effect = createIdentityEffects(name => accounts.publicProfile(name), () => clock);
  assert.equal(effect(sponsor.name), 'starry');
  assert.equal(effect(ordinary.name), null);
  assert.equal(effect('Nobody#1001'), null);
  accounts.setAchievementVisibility(sponsor.id, 'sponsor', true);
  assert.equal(effect(sponsor.name), 'starry', 'a page render reuses the short cache');
  clock += 61_000;
  assert.equal(effect(sponsor.name), null, 'a hidden identity stops granting its effect');
});
