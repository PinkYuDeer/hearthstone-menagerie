import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { RefreshCoinStore } from '../../lib/refresh-coins.mjs';

const password = 'Lifecycle-Coin-Password!2026';

for (const hideSignature of [false, true]) test(`deleted issuer coin history respects hidden signature=${hideSignature} after BattleTag recycling`, async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON');
  let time = Date.parse('2026-11-01T01:00:00.000Z');
  const accounts = new AccountStore(db, { now: () => time });
  const coins = new RefreshCoinStore(db, { now: () => time });
  const issuer = await accounts.register({ name: '曾经的发放者#1001', password, inviteCode: accounts.bootstrapInvite().code });
  const observer = await accounts.register({ name: '其他开发者#1002', password,
    inviteCode: accounts.createInvite(issuer.account.id, { tier: 'developer' }).code });
  coins.grantAll(issuer.account, { amount: 2, reason: '共享发放记录', idempotencyKey: 'before-delete' });
  coins.createCode(issuer.account, { amount: 3, reason: '共享兑换记录', idempotencyKey: 'code-before-delete',
    expiresAt: '2026-12-01T00:00:00Z' });
  time += 1000;
  await accounts.deleteAccount(issuer.account.id, { currentPassword: password, hideSignature,
    confirmation: '注销账户', expectedAccountId: issuer.account.id });
  time += 1000;
  const replacement = await accounts.register({ name: issuer.account.name, password, acknowledgePreviousSignature: true,
    inviteCode: accounts.createInvite(observer.account.id).code });
  assert.notEqual(replacement.account.id, issuer.account.id);
  await accounts.renameAccount(replacement.account.id, { name: '现在的新发放者#1003', currentPassword: password,
    expectedAccountId: replacement.account.id });
  // Read through a different, still-active developer, after private assets have
  // been purged. Shared distribution receipts must preserve the former owner.
  while (accounts.lifecycle.purgeBatch().pending) { /* drain bounded jobs */ }
  const expected = hideSignature ? '已注销账号' : issuer.account.name;
  const restarted = new RefreshCoinStore(db, { now: () => time });
  const grant = restarted.listGrants(observer.account).grants[0];
  const code = restarted.listCodes(observer.account).codes[0];
  for (const receipt of [grant, code]) {
    assert.equal(receipt.actorName, expected);
    assert.equal(receipt.actorAccountId, issuer.account.id);
    assert.notEqual(receipt.actorAccountId, replacement.account.id);
  }
  assert.equal(db.prepare('SELECT actor_name FROM account_refresh_coin_grants').get().actor_name, issuer.account.name);
  assert.equal(db.prepare('SELECT actor_name FROM account_refresh_coin_codes').get().actor_name, issuer.account.name);
});
