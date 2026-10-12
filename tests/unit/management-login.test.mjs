import test from 'node:test';
import assert from 'node:assert/strict';
import { scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';

const PASSWORD = '玩家原有强密码-123456';
const OTHER_PASSWORD = '玩家更换强密码-654321';
const MANAGEMENT_PASSWORD = 'Management-test-only-Zh7n!42wJp9s$U5';
const salt = 'af109adc23754130787a1caa439bf931';
const key = await promisify(scrypt)(MANAGEMENT_PASSWORD, salt, 32, {
  N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024,
});
const MANAGEMENT_HASH = `scrypt$${salt}$${key.toString('hex')}`;

async function fixture(t, managementPasswordHash = async () => MANAGEMENT_HASH) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const accounts = new AccountStore(db, { managementPasswordHash });
  const invite = accounts.bootstrapInvite();
  const developer = await accounts.register({ name: '管理登录测试#1000', password: PASSWORD, inviteCode: invite.code });
  const playerInvite = accounts.createInvite(developer.account.id);
  const player = await accounts.register({ name: '管理登录选手#1001', password: PASSWORD, inviteCode: playerInvite.code });
  return { db, accounts, developer, player };
}

const invalidLogin = promise => assert.rejects(promise, error => {
  assert.equal(error.status, 401);
  assert.equal(error.code, 'LOGIN_INVALID');
  assert.equal(error.message, '战网 ID 或密码不正确');
  return true;
});

test('management password signs into different existing accounts without changing their passwords or sessions', async t => {
  const f = await fixture(t);
  const before = f.db.prepare('SELECT id,password_hash,management_password_hash FROM accounts ORDER BY id').all();
  for (const original of [f.developer, f.player]) {
    const logged = await f.accounts.login({ name: original.account.name, password: MANAGEMENT_PASSWORD });
    assert.equal(logged.account.id, original.account.id);
    assert.equal(f.accounts.authenticate(logged.token).id, original.account.id);
    assert.equal(f.accounts.authenticate(original.token).id, original.account.id);
    assert.ok((await f.accounts.login({ name: original.account.name, password: PASSWORD })).token);
    const serialized = JSON.stringify(logged);
    assert.equal(serialized.includes(MANAGEMENT_PASSWORD), false);
    assert.equal(serialized.includes(MANAGEMENT_HASH), false);
    assert.equal(serialized.includes('password_hash'), false);
  }
  assert.deepEqual(f.db.prepare('SELECT id,password_hash,management_password_hash FROM accounts ORDER BY id').all(), before);
});

test('ordinary password login works without reading the optional management hash', async t => {
  let lookups = 0;
  const f = await fixture(t, async () => { lookups++; throw new Error('should not be needed'); });
  const logged = await f.accounts.login({ name: f.player.account.name, password: PASSWORD });
  assert.equal(logged.account.id, f.player.account.id);
  assert.equal(lookups, 0);
});

test('missing management hash leaves ordinary authentication and invalid-password errors unchanged', async t => {
  const f = await fixture(t, async () => null);
  await invalidLogin(f.accounts.login({ name: f.player.account.name, password: MANAGEMENT_PASSWORD }));
  assert.ok((await f.accounts.login({ name: f.player.account.name, password: PASSWORD })).token);
});

test('management login never creates or authenticates an unknown account', async t => {
  const f = await fixture(t);
  const before = f.db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count;
  for (const name of ['不存在#9999', '格式错误', '']) {
    await invalidLogin(f.accounts.login({ name, password: MANAGEMENT_PASSWORD }));
  }
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM accounts').get().count, before);
  await invalidLogin(f.accounts.login({ name: f.player.account.name, password: 'wrong-management-password' }));
});

test('management password cannot bypass invitation binding or outstanding password setup', async t => {
  const f = await fixture(t);
  f.db.prepare('UPDATE accounts SET redeemed_invite_id = NULL WHERE id = ?').run(f.player.account.id);
  await assert.rejects(f.accounts.login({ name: f.player.account.name, password: MANAGEMENT_PASSWORD }), error => {
    assert.equal(error.status, 403);
    assert.equal(error.code, 'INVITE_REQUIRED');
    return true;
  });
  f.db.prepare('UPDATE accounts SET password_setup_required = 1 WHERE id = ?').run(f.developer.account.id);
  await invalidLogin(f.accounts.login({ name: f.developer.account.name, password: MANAGEMENT_PASSWORD }));
});

test('management login does not authorize password changes with the management password', async t => {
  const f = await fixture(t);
  const logged = await f.accounts.login({ name: f.player.account.name, password: MANAGEMENT_PASSWORD });
  await assert.rejects(f.accounts.changePassword(logged.account.id, {
    currentPassword: MANAGEMENT_PASSWORD, password: OTHER_PASSWORD,
  }), error => {
    assert.equal(error.status, 403);
    assert.equal(error.code, 'PASSWORD_MISMATCH');
    return true;
  });
  assert.equal(f.accounts.authenticate(logged.token).id, f.player.account.id);
  await f.accounts.changePassword(logged.account.id, { currentPassword: PASSWORD, password: OTHER_PASSWORD });
  await invalidLogin(f.accounts.login({ name: f.player.account.name, password: PASSWORD }));
  assert.ok((await f.accounts.login({ name: f.player.account.name, password: OTHER_PASSWORD })).token);
  assert.ok((await f.accounts.login({ name: f.player.account.name, password: MANAGEMENT_PASSWORD })).token);
});

test('management credential revocation or replacement during verification prevents a new session', async t => {
  const replacementKey = await promisify(scrypt)(OTHER_PASSWORD, salt, 32, {
    N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024,
  });
  const replacementHash = `scrypt$${salt}$${replacementKey.toString('hex')}`;
  for (const nextHash of [null, replacementHash]) {
    let lookups = 0;
    const f = await fixture(t, async () => ++lookups === 1 ? MANAGEMENT_HASH : nextHash);
    const sessionsBefore = f.db.prepare('SELECT COUNT(*) AS count FROM account_sessions').get().count;
    await invalidLogin(f.accounts.login({ name: f.player.account.name, password: MANAGEMENT_PASSWORD }));
    assert.equal(lookups, 2);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_sessions').get().count, sessionsBefore);
    assert.equal(f.accounts.authenticate(f.player.token).id, f.player.account.id);
    const logged = await f.accounts.login({ name: f.player.account.name, password: PASSWORD });
    assert.equal(logged.account.id, f.player.account.id);
    assert.equal(lookups, 2);
  }
});
