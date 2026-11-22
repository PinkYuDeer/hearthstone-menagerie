import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore, AccountError, INVITE_TIERS } from '../../lib/accounts.mjs';

const PASSWORD = '强密码-足够长-1234';
const SECOND_PASSWORD = '另一个强密码-56789';
const DAY = 86400000;
const hash = token => createHash('sha256').update(token).digest('hex');
function fixture() {
  const db = new DatabaseSync(':memory:');
  let now = Date.parse('2026-10-12T12:00:00.000Z');
  const accounts = new AccountStore(db, { now: () => now });
  return { db, accounts, advance: ms => { now += ms; }, time: () => now };
}
async function developer(f) {
  const invite = f.accounts.bootstrapInvite();
  const result = await f.accounts.register({ name: '开发者#1000', password: PASSWORD, inviteCode: invite.code });
  return { ...result, invite };
}
async function invited(f, issuer, tier = 'ordinary', name = '选手#1001') {
  const invite = f.accounts.createInvite(issuer.account.id, { tier });
  return { ...await f.accounts.register({ name, password: PASSWORD, inviteCode: invite.code }), invite };
}
const rejectsStatus = (promise, expected) => assert.rejects(promise, error => {
  assert.equal(error.status, expected, error.message);
  return true;
});
function historicalSession(f, accountId) {
  const token = randomBytes(32).toString('base64url');
  f.db.prepare('INSERT INTO account_sessions(token_digest,account_id,created_at,expires_at) VALUES(?,?,?,?)')
    .run(hash(token), accountId, new Date(f.time()).toISOString(), new Date(f.time() + 30 * DAY).toISOString());
  return token;
}

test('bootstraps exactly one developer invitation across store restarts', () => {
  const f = fixture();
  const invitation = f.accounts.bootstrapInvite();
  assert.equal(invitation.tier, 'developer');
  assert.equal(invitation.expiresAt, null);
  assert.equal(invitation.code.length, 30);
  assert.equal(f.accounts.bootstrapInvite(), null);
  assert.equal(new AccountStore(f.db).bootstrapInvite(), null);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_invites').get().n, 1);
});

test('a failed private-file write can recover the same pending bootstrap invitation on restart', async () => {
  const f = fixture();
  assert.equal(f.accounts.pendingBootstrapInvite(), null);
  const original = f.accounts.bootstrapInvite();
  assert.throws(() => { throw new Error('private invitation file write failed'); });
  const restarted = new AccountStore(f.db, { now: f.time });
  assert.equal(restarted.bootstrapInvite(), null);
  assert.deepEqual(restarted.pendingBootstrapInvite(), original);
  assert.deepEqual(restarted.pendingBootstrapInvite(), original);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_invites').get().n, 1);
  await restarted.register({ name: '开发者#1000', password: PASSWORD, inviteCode: original.code });
  assert.equal(restarted.pendingBootstrapInvite(), null);
});

test('a revoked bootstrap invitation cannot be recovered from the pending helper', async () => {
  const f = fixture();
  const original = f.accounts.bootstrapInvite();
  f.db.prepare('UPDATE account_invites SET revoked_at = ? WHERE id = ?').run(new Date(f.time()).toISOString(), original.id);
  assert.equal(new AccountStore(f.db).pendingBootstrapInvite(), null);
  assert.equal(f.accounts.bootstrapInvite(), null);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_invites').get().n, 1);
});

test('registration hashes passwords and management secrets and exposes only safe account data', async () => {
  const f = fixture();
  const dev = await developer(f);
  const account = await invited(f, dev, 'management');
  assert.equal(account.account.inviteLimit, 8);
  assert.equal(account.account.remaining, 8);
  assert.equal(account.account.passwordSetupRequired, false);
  assert.equal(account.account.recoveryInviteBound, true);
  assert.equal(account.account.achievements[0].title, '小酒馆管理');
  assert.match(account.welcome, /欢迎 小酒馆管理/);
  const rows = f.db.prepare('SELECT * FROM accounts').all();
  assert.equal(rows.some(row => JSON.stringify(row).includes(PASSWORD)), false);
  for (const row of rows) {
    assert.match(row.password_hash, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
    assert.match(row.management_password_hash, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
    assert.notEqual(row.password_hash, row.management_password_hash);
  }
  assert.notEqual(rows[0].management_password_hash, rows[1].management_password_hash);
  assert.equal(JSON.stringify(account.account).includes('hash'), false);
  assert.equal(JSON.stringify(account.account).includes(account.invite.code), false);
});

test('accepts pasted invitation messages with a prefix, line breaks and invite links', async () => {
  const f = fixture();
  const bootstrap = f.accounts.bootstrapInvite();
  const copiedBootstrap = `网站开发者专属邀请码：${bootstrap.code}\n点击链接直达：\nhttps://web.pinkyudeer.asia/auth?redeem=1#invite=${bootstrap.code}`;
  const dev = await f.accounts.register({ name: '粘贴开发者#1000', password: PASSWORD, inviteCode: copiedBootstrap });
  const ordinary = f.accounts.createInvite(dev.account.id);
  const copiedOrdinary = `普通玩家专属邀请码：${ordinary.code}\n点击链接直达：\nhttps://web.pinkyudeer.asia/auth?redeem=1#invite=${ordinary.code}`;
  const player = await f.accounts.register({ name: '粘贴选手#1001', password: PASSWORD, inviteCode: copiedOrdinary });
  const management = f.accounts.createInvite(dev.account.id, { tier: 'management' });
  const upgraded = await f.accounts.redeemInvite(player.account.id, `小酒馆管理专属邀请码：${management.code}\n点击链接直达：\nhttps://web.pinkyudeer.asia/auth?redeem=1#invite=${management.code}`);
  assert.equal(upgraded.inviteTier, 'management');
});

test('single-use invitation and duplicate name are protected against concurrent registration', async () => {
  const f = fixture();
  const dev = await developer(f);
  const invite = f.accounts.createInvite(dev.account.id);
  const results = await Promise.allSettled([
    f.accounts.register({ name: '并发甲#123', password: PASSWORD, inviteCode: invite.code }),
    f.accounts.register({ name: '并发乙#123', password: PASSWORD, inviteCode: invite.code }),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'INVITE_INVALID');
  const usedName = results.find(result => result.status === 'fulfilled').value.account.name;
  const second = f.accounts.createInvite(dev.account.id);
  await rejectsStatus(f.accounts.register({ name: usedName, password: PASSWORD, inviteCode: second.code }), 409);
  assert.equal(f.accounts.listInvites(dev.account.id).find(row => row.id === second.id).status, 'active');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 2);
});

test('registration rejects expired, revoked and unknown invitations', async () => {
  const f = fixture();
  const dev = await developer(f);
  const expired = f.accounts.createInvite(dev.account.id, { expiresAt: new Date(f.time() + 1000).toISOString() });
  const revoked = f.accounts.createInvite(dev.account.id);
  f.accounts.revokeInvite(dev.account.id, revoked.id);
  f.advance(1000);
  for (const code of [expired.code, revoked.code, 'not-a-real-code']) {
    await rejectsStatus(f.accounts.register({ name: '未加入#200', password: PASSWORD, inviteCode: code }), 400);
  }
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 1);
});

test('unqualified invitation deadlines expire at the exact Beijing wall-clock boundary', async () => {
  const f = fixture();
  const dev = await developer(f);
  const invite = f.accounts.createInvite(dev.account.id, { expiresAt: '2026-10-13T00:30' });
  assert.equal(invite.expiresAt, '2026-10-12T16:30:00.000Z');
  f.advance(Date.parse(invite.expiresAt) - f.time() - 1);
  assert.equal(f.accounts.listInvites(dev.account.id).find(row => row.id === invite.id).status, 'active');
  f.advance(1);
  assert.equal(f.accounts.listInvites(dev.account.id).find(row => row.id === invite.id).status, 'expired');
  await rejectsStatus(f.accounts.register({ name: '截止验证#200', password: PASSWORD, inviteCode: invite.code }), 400);
  f.db.close();
});

test('password policy applies to registration, recovery and changes and allows Chinese', async () => {
  const f = fixture();
  const bootstrap = f.accounts.bootstrapInvite();
  for (const password of ['123456789', 'x'.repeat(129), 1234567890, null]) {
    await rejectsStatus(f.accounts.register({ name: '密码测试#300', password, inviteCode: bootstrap.code }), 400);
  }
  const result = await f.accounts.register({ name: '密码测试#300', password: '这里中文密码正好十个字', inviteCode: bootstrap.code });
  assert.ok(result.token);
  await rejectsStatus(f.accounts.changePassword(result.account.id, { currentPassword: '这里中文密码正好十个字', password: 'short' }), 400);
  await rejectsStatus(f.accounts.recover({ name: result.account.name, inviteCode: bootstrap.code, password: 'short' }), 400);
});

test('login returns a digest-only 32-byte session, and rejects invalid or missing credentials uniformly', async () => {
  const f = fixture();
  const dev = await developer(f);
  const logged = await f.accounts.login({ name: dev.account.name, password: PASSWORD });
  assert.equal(Buffer.from(logged.token, 'base64url').length, 32);
  const row = f.db.prepare('SELECT * FROM account_sessions WHERE token_digest = ?').get(hash(logged.token));
  assert.equal(JSON.stringify(row).includes(logged.token), false);
  assert.equal(Date.parse(row.expires_at) - Date.parse(row.created_at), 30 * DAY);
  const errors = [];
  for (const input of [
    { name: dev.account.name, password: SECOND_PASSWORD },
    { name: '不存在#333', password: PASSWORD },
    { name: 'missing-tag', password: PASSWORD },
    {},
  ]) {
    try { await f.accounts.login(input); } catch (error) { errors.push([error.status, error.code, error.message]); }
  }
  assert.equal(errors.length, 4);
  assert.deepEqual(errors, Array(4).fill([401, 'LOGIN_INVALID', '战网 ID 或密码不正确']));
});

test('sessions expire at the exact boundary and cannot be used after logout', async () => {
  const f = fixture();
  const dev = await developer(f);
  const another = await f.accounts.login({ name: dev.account.name, password: PASSWORD });
  assert.equal(f.accounts.authenticate(dev.token).name, dev.account.name);
  f.accounts.logout(dev.token);
  assert.equal(f.accounts.authenticate(dev.token), null);
  assert.ok(f.accounts.authenticate(another.token));
  f.advance(30 * DAY - 1);
  assert.ok(f.accounts.authenticate(another.token));
  f.advance(1);
  assert.equal(f.accounts.authenticate(another.token), null);
  for (const token of [null, '', 'x'.repeat(43), 'a'.repeat(500), 123]) assert.equal(f.accounts.authenticate(token), null);
});

test('changing a password requires the current password and revokes all old sessions', async () => {
  const f = fixture();
  const dev = await developer(f);
  const second = await f.accounts.login({ name: dev.account.name, password: PASSWORD });
  await rejectsStatus(f.accounts.changePassword(dev.account.id, { currentPassword: SECOND_PASSWORD, password: SECOND_PASSWORD }), 403);
  assert.ok(f.accounts.authenticate(dev.token));
  const updated = await f.accounts.changePassword(dev.account.id, { currentPassword: PASSWORD, password: SECOND_PASSWORD });
  assert.equal(f.accounts.authenticate(dev.token), null);
  assert.equal(f.accounts.authenticate(second.token), null);
  assert.ok(f.accounts.authenticate(updated.token));
  await rejectsStatus(f.accounts.login({ name: dev.account.name, password: PASSWORD }), 401);
  assert.ok((await f.accounts.login({ name: dev.account.name, password: SECOND_PASSWORD })).token);
});

test('recovery uses only the account-bound invitation even after its expiry and revokes every session', async () => {
  const f = fixture();
  const dev = await developer(f);
  const player = await invited(f, dev);
  f.advance(8 * DAY);
  const unknown = f.accounts.createInvite(dev.account.id);
  const failures = [];
  for (const [name, code] of [[player.account.name, unknown.code], ['不存在#444', player.invite.code], ['invalid-name', player.invite.code]]) {
    try { await f.accounts.recover({ name, inviteCode: code, password: SECOND_PASSWORD }); } catch (error) { failures.push([error.status, error.code, error.message]); }
  }
  assert.deepEqual(failures, Array(3).fill([403, 'RECOVERY_INVALID', '战网 ID 或对应邀请码不正确']));
  const recovered = await f.accounts.recover({ name: player.account.name, inviteCode: player.invite.code.toLowerCase(), password: SECOND_PASSWORD });
  assert.equal(f.accounts.authenticate(player.token), null);
  assert.ok(f.accounts.authenticate(recovered.token));
  assert.ok((await f.accounts.login({ name: player.account.name, password: SECOND_PASSWORD })).token);
});

test('management, sponsor and beta have fixed child invitation quotas and ordinary children cannot invite', async () => {
  const f = fixture();
  const dev = await developer(f);
  for (const tier of ['management', 'sponsor', 'beta']) {
    const member = await invited(f, dev, tier, `${tier}#555`);
    const expected = INVITE_TIERS[tier].limit;
    for (let i = 0; i < expected; i += 1) {
      const invitation = f.accounts.createInvite(member.account.id, { expiresAt: null });
      assert.equal(invitation.tier, 'ordinary');
      assert.equal(Date.parse(invitation.expiresAt) - f.time(), 7 * DAY);
    }
    assert.equal(f.accounts.profile(member.account.id).issued, expected);
    assert.equal(f.accounts.profile(member.account.id).remaining, 0);
    assert.throws(() => f.accounts.createInvite(member.account.id), error => error.code === 'INVITE_QUOTA');
    assert.throws(() => f.accounts.createInvite(member.account.id, { tier: 'beta' }), error => error.code === 'INVITE_FORBIDDEN');
  }
  const player = await invited(f, dev, 'ordinary', '普通#555');
  assert.deepEqual(player.account.achievements, []);
  assert.equal(player.welcome, undefined);
  assert.equal(player.account.canInvite, false);
  assert.throws(() => f.accounts.createInvite(player.account.id), error => error.code === 'INVITE_QUOTA');
});

test('persisted beta identities display the founding-player name without changing rights or tier IDs', async () => {
  const f = fixture(), dev = await developer(f);
  const member = await invited(f, dev, 'beta');
  assert.match(member.welcome, /欢迎 初创园长/);
  const restarted = new AccountStore(f.db, { now: f.time });
  const profile = restarted.profile(member.account.id);
  assert.equal(profile.inviteTier, 'beta');
  assert.equal(profile.inviteLabel, '初创园长');
  assert.equal(profile.inviteLimit, 2);
  assert.equal(profile.remaining, 2);
  assert.equal(profile.achievements.find(item => item.id === 'beta').title, '初创园长');
  assert.deepEqual(profile.quotaSources, [{ id: 'beta', label: '初创园长', amount: 2 }]);
  assert.equal(restarted.publicProfile(member.account.name).achievements.find(item => item.id === 'beta').title, '初创园长');
  assert.equal(restarted.listInvites(dev.account.id).find(item => item.id === member.invite.id).label, '初创园长');
  assert.equal(f.db.prepare('SELECT tier FROM account_achievements WHERE account_id = ?').get(member.account.id).tier, 'beta');
});

test('developers can issue every tier with custom expiry without quota exhaustion', async () => {
  const f = fixture();
  const dev = await developer(f);
  const expiresAt = new Date(f.time() + 14 * DAY).toISOString();
  for (const tier of Object.keys(INVITE_TIERS)) {
    assert.equal(f.accounts.createInvite(dev.account.id, { tier, expiresAt }).expiresAt, expiresAt);
  }
  for (let i = 0; i < 20; i += 1) f.accounts.createInvite(dev.account.id, { expiresAt: null });
  assert.equal(f.accounts.profile(dev.account.id).issued, Object.keys(INVITE_TIERS).length + 20);
  assert.equal(f.accounts.profile(dev.account.id).remaining, null);
  assert.equal(f.accounts.profile(dev.account.id).canInvite, true);
  assert.throws(() => f.accounts.createInvite(dev.account.id, { tier: 'admin' }), AccountError);
  assert.throws(() => f.accounts.createInvite(dev.account.id, { expiresAt: 'yesterday' }), AccountError);
  assert.throws(() => f.accounts.createInvite(dev.account.id, { expiresAt: new Date(f.time()).toISOString() }), AccountError);
});

test('invitation revocation is owner or developer only and refunds once, including redeemed invitations', async () => {
  const f = fixture();
  const dev = await developer(f);
  const beta = await invited(f, dev, 'beta');
  const other = await invited(f, dev, 'beta', '另一位#1002');
  const invitation = f.accounts.createInvite(beta.account.id);
  assert.throws(() => f.accounts.revokeInvite(other.account.id, invitation.id), error => error.status === 404);
  assert.equal(f.accounts.revokeInvite(beta.account.id, invitation.id).status, 'revoked');
  assert.equal(f.accounts.profile(beta.account.id).remaining, 2);
  f.accounts.revokeInvite(beta.account.id, invitation.id);
  assert.equal(f.accounts.profile(beta.account.id).issued, 0);
  assert.equal(f.accounts.profile(beta.account.id).remaining, 2);
  const second = f.accounts.createInvite(beta.account.id);
  assert.equal(f.accounts.profile(beta.account.id).remaining, 1);
  f.accounts.revokeInvite(dev.account.id, second.id);
  assert.equal(f.accounts.profile(beta.account.id).remaining, 2);
  f.accounts.createInvite(beta.account.id);
  f.accounts.createInvite(beta.account.id);
  assert.throws(() => f.accounts.createInvite(beta.account.id), error => error.code === 'INVITE_QUOTA');
  assert.equal(f.accounts.revokeInvite(dev.account.id, beta.invite.id).status, 'revoked');
  assert.equal(f.accounts.profile(beta.account.id).inviteTier, 'ordinary');
  assert.equal(f.accounts.profile(beta.account.id).inviteLimit, 0);
  assert.ok(f.accounts.authenticate(beta.token));
});

test('invitation listings include only issued invitations and track used, revoked and expired state', async () => {
  const f = fixture();
  const dev = await developer(f);
  const beta = await invited(f, dev, 'beta');
  const first = f.accounts.createInvite(beta.account.id);
  const second = f.accounts.createInvite(beta.account.id);
  await f.accounts.register({ name: '子玩家#789', password: PASSWORD, inviteCode: first.code });
  f.advance(7 * DAY);
  const list = f.accounts.listInvites(beta.account.id);
  assert.equal(list.length, 2);
  assert.equal(list.find(row => row.id === first.id).status, 'redeemed');
  assert.equal(list.find(row => row.id === first.id).redeemedBy, '子玩家#789');
  assert.equal(list.find(row => row.id === second.id).status, 'expired');
  assert.equal(f.accounts.profile(beta.account.id).remaining, 0);
  assert.equal(list.some(row => row.id === beta.invite.id), false);
});

test('legacy migration reserves matching BattleTags once but never authenticates an account without an invitation', async () => {
  const f = fixture();
  const result = await f.accounts.migrateLegacySessions([
    { name: '旧玩家#100', token: 'old-player-token' },
    { name: '旧玩家#100', token: 'old-judge-token' },
    { name: 'no-battletag', token: 'invalid' },
    { name: '没有凭据#100' },
  ]);
  assert.equal(result.migrated, 1);
  assert.equal(f.accounts.findByName('no-battletag'), null);
  assert.equal(f.accounts.findByName('没有凭据#100'), null);
  const old = f.accounts.findByName('旧玩家#100');
  assert.equal(old.passwordSetupRequired, true);
  assert.equal(old.inviteTier, 'ordinary');
  const token = historicalSession(f, old.id);
  assert.equal(f.accounts.authenticate(token), null);
  await rejectsStatus(f.accounts.adoptLegacy('旧玩家#100', { legacyToken: 'old-player-token' }), 401);
  await rejectsStatus(f.accounts.adoptLegacy('旧玩家#100', { legacyToken: 'old-judge-token' }), 401);
  await rejectsStatus(f.accounts.adoptLegacy('旧玩家#100', { legacyToken: 'attacker-token' }), 401);
  await rejectsStatus(f.accounts.adoptLegacy('不同名字#100', { legacyToken: 'old-player-token' }), 401);
  await rejectsStatus(f.accounts.adoptLegacy('旧玩家#100'), 401);
  assert.deepEqual(await new AccountStore(f.db).migrateLegacySessions([{ name: '伪造#999', token: 'attacker-token' }]), { migrated: 0 });
  assert.equal(f.accounts.findByName('伪造#999'), null);
  assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM account_legacy_tokens').all()).includes('old-player-token'), false);
});

test('registration claims an unbound legacy account using an invitation while preserving its ID and retiring old cookies', async () => {
  const f = fixture();
  await f.accounts.migrateLegacySessions([{ name: '旧玩家#100', token: 'old-player-token' }]);
  const old = f.accounts.findByName('旧玩家#100');
  const token = historicalSession(f, old.id);
  const invitation = f.accounts.bootstrapInvite();
  await rejectsStatus(f.accounts.register({ name: old.name, password: PASSWORD, inviteCode: 'invalid-code' }), 400);
  assert.equal(f.accounts.profile(old.id).passwordSetupRequired, true);
  const configured = await f.accounts.register({ name: old.name, password: PASSWORD, inviteCode: invitation.code });
  assert.equal(configured.account.id, old.id);
  assert.equal(configured.account.passwordSetupRequired, false);
  assert.equal(f.accounts.authenticate(token), null);
  assert.ok(f.accounts.authenticate(configured.token));
  assert.ok((await f.accounts.login({ name: old.name, password: PASSWORD })).token);
  await rejectsStatus(f.accounts.adoptLegacy(old.name, { legacyToken: 'old-player-token' }), 401);
  await f.accounts.bindLegacy(old.name, ['new-legacy-token']);
  await rejectsStatus(f.accounts.adoptLegacy(old.name, { legacyToken: 'new-legacy-token' }), 401);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 1);
});

test('logout retires legacy mappings instead of silently logging the old cookie back in', async () => {
  const f = fixture();
  await f.accounts.bindLegacy('旧玩家#100', ['old-player-token', 'old-judge-token']);
  const invitation = f.accounts.bootstrapInvite();
  await f.accounts.redeemInvite(f.accounts.findByName('旧玩家#100').id, invitation.code);
  const old = await f.accounts.adoptLegacy('旧玩家#100', { legacyToken: 'old-player-token' });
  f.accounts.logout(old.token);
  await rejectsStatus(f.accounts.adoptLegacy(old.account.name, { legacyToken: 'old-player-token' }), 401);
  await rejectsStatus(f.accounts.adoptLegacy(old.account.name, { legacyToken: 'old-judge-token' }), 401);
});

test('migration cannot bind a new legacy token to an already registered account by name', async () => {
  const f = fixture();
  const dev = await developer(f);
  await f.accounts.migrateLegacySessions([{ name: dev.account.name, token: 'forged-old-token' }]);
  await rejectsStatus(f.accounts.adoptLegacy(dev.account.name, { legacyToken: 'forged-old-token' }), 401);
  const before = f.db.prepare('SELECT COUNT(*) AS n FROM account_legacy_tokens').get().n;
  await f.accounts.bindLegacy(dev.account.name, ['another-forged-old-token']);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_legacy_tokens').get().n, before);
});

test('legacy token conflicts roll back the newly created account atomically', async () => {
  const f = fixture();
  await f.accounts.bindLegacy('旧玩家#100', ['known-token']);
  await rejectsStatus(f.accounts.bindLegacy('另一个人#100', ['known-token']), 409);
  assert.equal(f.accounts.findByName('另一个人#100'), null);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 1);
});

test('ordinary accounts may upgrade with a higher-tier invitation while preserving consumed quota and achievement history', async () => {
  const f = fixture();
  const dev = await developer(f);
  const player = await invited(f, dev);
  const beta = f.accounts.createInvite(dev.account.id, { tier: 'beta' });
  const betaProfile = await f.accounts.redeemInvite(player.account.id, beta.code);
  assert.equal(betaProfile.inviteTier, 'beta');
  assert.equal(betaProfile.remaining, 2);
  f.accounts.createInvite(player.account.id);
  f.accounts.createInvite(player.account.id);
  const sponsor = f.accounts.createInvite(dev.account.id, { tier: 'sponsor' });
  f.advance(1000);
  const sponsorProfile = await f.accounts.redeemInvite(player.account.id, sponsor.code);
  assert.equal(sponsorProfile.inviteLimit, 7);
  assert.equal(sponsorProfile.remaining, 5);
  assert.equal(sponsorProfile.issued, 2);
  assert.deepEqual(sponsorProfile.achievements.map(item => item.id), ['beta', 'sponsor']);
  await rejectsStatus(f.accounts.recover({ name: player.account.name, inviteCode: player.invite.code, password: SECOND_PASSWORD }), 403);
  await rejectsStatus(f.accounts.recover({ name: player.account.name, inviteCode: beta.code, password: SECOND_PASSWORD }), 403);
  assert.ok((await f.accounts.recover({ name: player.account.name, inviteCode: sponsor.code, password: SECOND_PASSWORD })).token);
});

test('existing identities and ordinary invitations stay unspent and cannot replenish a quota', async () => {
  const f = fixture();
  const dev = await developer(f);
  const sponsor = await invited(f, dev, 'sponsor');
  f.accounts.createInvite(sponsor.account.id);
  for (const tier of ['ordinary', 'sponsor']) {
    const invitation = f.accounts.createInvite(dev.account.id, { tier });
    await rejectsStatus(f.accounts.redeemInvite(sponsor.account.id, invitation.code), 409);
    assert.equal(f.accounts.listInvites(dev.account.id).find(row => row.id === invitation.id).status, 'active');
  }
  assert.equal(f.accounts.profile(sponsor.account.id).remaining, 4);
});

test('multiple identity achievements retain the strongest distribution permission and recovery invitation', async () => {
  const f = fixture(), dev = await developer(f), manager = await invited(f, dev, 'management');
  f.accounts.createInvite(manager.account.id);
  const sponsor = f.accounts.createInvite(dev.account.id, { tier: 'sponsor' });
  f.advance(1000);
  const profile = await f.accounts.redeemInvite(manager.account.id, sponsor.code);
  assert.equal(profile.inviteTier, 'management');
  assert.equal(profile.issued, 1);
  assert.equal(profile.inviteLimit, 13);
  assert.equal(profile.remaining, 12);
  assert.deepEqual(profile.achievements.map(item => item.id), ['management', 'sponsor']);
  assert.equal(f.accounts.listInvites(dev.account.id).find(item => item.id === sponsor.id).status, 'redeemed');
  await rejectsStatus(f.accounts.recover({ name: manager.account.name, inviteCode: sponsor.code, password: SECOND_PASSWORD }), 403);
  assert.ok((await f.accounts.recover({ name: manager.account.name, inviteCode: manager.invite.code, password: SECOND_PASSWORD })).token);
  const duplicate = f.accounts.createInvite(dev.account.id, { tier: 'sponsor' });
  await rejectsStatus(f.accounts.redeemInvite(manager.account.id, duplicate.code), 409);
  assert.equal(f.accounts.listInvites(dev.account.id).find(item => item.id === duplicate.id).status, 'active');
});

test('finite identity quotas stack once in every redemption order and enforce their combined issue limit after restart', async t => {
  const orders = [
    ['management', 'sponsor', 'beta'], ['management', 'beta', 'sponsor'],
    ['sponsor', 'management', 'beta'], ['sponsor', 'beta', 'management'],
    ['beta', 'management', 'sponsor'], ['beta', 'sponsor', 'management'],
  ];
  for (const order of orders) await t.test(order.join(' -> '), async () => {
    const f = fixture(), dev = await developer(f), member = await invited(f, dev, order[0]);
    let limit = 0, issued = 0;
    for (const [index, tier] of order.entries()) {
      if (index > 0) {
        const invitation = f.accounts.createInvite(dev.account.id, { tier });
        await f.accounts.redeemInvite(member.account.id, invitation.code);
      }
      limit += INVITE_TIERS[tier].limit;
      const profile = f.accounts.profile(member.account.id);
      assert.equal(profile.inviteLimit, limit);
      assert.equal(profile.issued, issued);
      assert.equal(profile.remaining, limit - issued);
      f.accounts.createInvite(member.account.id);
      issued += 1;
    }
    assert.equal(limit, 15);
    const profile = f.accounts.profile(member.account.id);
    assert.equal(profile.inviteTier, 'management');
    assert.deepEqual(new Set(profile.achievements.map(item => item.id)), new Set(order));
    for (const tier of order) {
      const duplicate = f.accounts.createInvite(dev.account.id, { tier });
      await rejectsStatus(f.accounts.redeemInvite(member.account.id, duplicate.code), 409);
      assert.equal(f.accounts.listInvites(dev.account.id).find(item => item.id === duplicate.id).status, 'active');
    }
    const restarted = new AccountStore(f.db, { now: f.time });
    assert.equal(restarted.profile(member.account.id).inviteLimit, 15);
    assert.equal(restarted.profile(member.account.id).remaining, 12);
    for (; issued < limit; issued += 1) restarted.createInvite(member.account.id);
    const exhausted = restarted.profile(member.account.id);
    assert.equal(exhausted.issued, 15);
    assert.equal(exhausted.remaining, 0);
    assert.equal(exhausted.canInvite, false);
    assert.throws(() => restarted.createInvite(member.account.id), { code: 'INVITE_QUOTA' });
    assert.throws(() => restarted.createInvite(member.account.id, { tier: 'beta' }), { code: 'INVITE_FORBIDDEN' });
  });
});

test('developer identity remains unlimited and retains all other identities whether acquired first or last', async t => {
  for (const order of [
    ['developer', 'management', 'sponsor', 'beta'],
    ['management', 'sponsor', 'beta', 'developer'],
  ]) await t.test(order.join(' -> '), async () => {
    const f = fixture(), dev = await developer(f), member = await invited(f, dev, order[0]);
    f.accounts.createInvite(member.account.id);
    for (const tier of order.slice(1)) {
      const invitation = f.accounts.createInvite(dev.account.id, { tier });
      await f.accounts.redeemInvite(member.account.id, invitation.code);
    }
    const restarted = new AccountStore(f.db, { now: f.time });
    for (let count = 0; count < 20; count += 1) restarted.createInvite(member.account.id);
    assert.equal(restarted.createInvite(member.account.id, { tier: 'management', expiresAt: null }).expiresAt, null);
    const profile = restarted.profile(member.account.id);
    assert.equal(profile.inviteTier, 'developer');
    assert.equal(profile.inviteLimit, null);
    assert.equal(profile.remaining, null);
    assert.equal(profile.issued, 22);
    assert.equal(profile.canInvite, true);
    assert.deepEqual(new Set(profile.achievements.map(item => item.id)), new Set(order));
    const duplicate = f.accounts.createInvite(dev.account.id, { tier: 'developer' });
    await rejectsStatus(restarted.redeemInvite(member.account.id, duplicate.code), 409);
    assert.equal(f.accounts.listInvites(dev.account.id).find(item => item.id === duplicate.id).status, 'active');
  });
});

test('older accounts without achievement records retain their quota and previous identity through upgrades', async () => {
  const f = fixture(), dev = await developer(f), member = await invited(f, dev, 'beta');
  f.db.prepare('DELETE FROM account_achievements WHERE account_id = ?').run(member.account.id);
  const restarted = new AccountStore(f.db, { now: f.time });
  assert.equal(restarted.profile(member.account.id).inviteLimit, 2);
  const duplicate = f.accounts.createInvite(dev.account.id, { tier: 'beta' });
  await rejectsStatus(restarted.redeemInvite(member.account.id, duplicate.code), 409);
  assert.equal(f.accounts.listInvites(dev.account.id).find(item => item.id === duplicate.id).status, 'active');
  restarted.createInvite(member.account.id);
  const sponsor = f.accounts.createInvite(dev.account.id, { tier: 'sponsor' });
  const profile = await restarted.redeemInvite(member.account.id, sponsor.code);
  assert.equal(profile.inviteLimit, 7);
  assert.equal(profile.remaining, 6);
  assert.equal(profile.issued, 1);
  assert.deepEqual(new Set(profile.achievements.map(item => item.id)), new Set(['beta', 'sponsor']));
  f.db.prepare('DELETE FROM account_achievements WHERE account_id = ? AND tier = ?').run(member.account.id, 'sponsor');
  const manager = f.accounts.createInvite(dev.account.id, { tier: 'management' });
  assert.equal((await restarted.redeemInvite(member.account.id, manager.code)).inviteLimit, 15);
  assert.equal(new AccountStore(f.db).profile(member.account.id).remaining, 14);
});

test('tutorial achievements never add invitation quota to finite or ordinary identities', async () => {
  const f = fixture(), dev = await developer(f);
  for (const tier of ['beta', 'ordinary']) {
    const member = await invited(f, dev, tier, `${tier}#2000`);
    f.accounts.grantTutorialAchievement(member.account.id, 'player');
    f.accounts.grantTutorialAchievement(member.account.id, 'judge');
    const profile = f.accounts.profile(member.account.id);
    assert.equal(profile.inviteLimit, INVITE_TIERS[tier].limit);
    assert.equal(profile.remaining, INVITE_TIERS[tier].limit);
    assert.equal(profile.canJudge, true);
    if (tier === 'ordinary') assert.throws(() => f.accounts.createInvite(member.account.id), { code: 'INVITE_QUOTA' });
  }
});

test('only the designated BattleTag can issue friendship invitations, using the issuer quota and ordinary expiry rules', async () => {
  const f = fixture(), dev = await developer(f);
  const issuer = await invited(f, dev, 'management', 'PinkYuDeer#5929');
  const manager = await invited(f, dev, 'management', '其他管理#5929');
  const differentCase = await invited(f, dev, 'management', 'pinkyudeer#5929');
  for (const account of [dev.account, manager.account, differentCase.account]) {
    assert.equal(account.canIssueFriendship, false);
    const issued = f.accounts.profile(account.id).issued;
    assert.throws(() => f.accounts.createInvite(account.id, { tier: 'friendship' }), { code: 'INVITE_FORBIDDEN' });
    assert.equal(f.accounts.profile(account.id).issued, issued);
  }
  assert.equal(issuer.account.canIssueFriendship, true);
  const invitation = f.accounts.createInvite(issuer.account.id, { tier: 'friendship', expiresAt: null });
  assert.equal(invitation.tier, 'friendship');
  assert.equal(invitation.label, '友情');
  assert.equal(Date.parse(invitation.expiresAt) - f.time(), 7 * DAY);
  const stored = f.db.prepare('SELECT tier,grant_tier FROM account_invites WHERE id = ?').get(invitation.id);
  assert.deepEqual({ ...stored }, { tier: 'ordinary', grant_tier: 'friendship' });
  assert.equal(f.accounts.listInvites(issuer.account.id).find(item => item.id === invitation.id).tier, 'friendship');
  assert.equal(f.accounts.profile(issuer.account.id).issued, 1);
  for (let count = 1; count < 8; count += 1) f.accounts.createInvite(issuer.account.id);
  assert.throws(() => f.accounts.createInvite(issuer.account.id, { tier: 'friendship' }), { code: 'INVITE_QUOTA' });
});

test('each distinct friendship invitation adds five ordinary invitations without achievements and survives restart', async () => {
  const f = fixture(), dev = await developer(f), issuer = await invited(f, dev, 'management', 'PinkYuDeer#5929');
  const friend = await invited(f, issuer, 'friendship', '友情玩家#1000');
  assert.equal(friend.account.inviteTier, 'ordinary');
  assert.equal(friend.account.inviteLimit, 5);
  assert.equal(friend.account.remaining, 5);
  assert.equal(friend.account.hasFriendshipInvite, true);
  assert.equal(friend.account.friendshipInviteCount, 1);
  assert.equal(friend.account.canIssueFriendship, false);
  assert.deepEqual(friend.account.achievements, []);
  assert.equal(friend.welcome, undefined);
  const restarted = new AccountStore(f.db, { now: f.time });
  assert.equal(restarted.profile(friend.account.id).inviteLimit, 5);
  assert.equal(restarted.authenticate(friend.token).hasFriendshipInvite, true);
  assert.throws(() => restarted.createInvite(friend.account.id, { tier: 'friendship' }), { code: 'INVITE_FORBIDDEN' });
  const childInvite = restarted.createInvite(friend.account.id);
  const child = await restarted.register({ name: '普通子玩家#1234', password: PASSWORD, inviteCode: childInvite.code });
  assert.equal(childInvite.tier, 'ordinary');
  assert.equal(child.account.inviteLimit, 0);
  assert.equal(child.account.hasFriendshipInvite, false);
  assert.equal(child.account.friendshipInviteCount, 0);
  for (let count = 1; count < 5; count += 1) restarted.createInvite(friend.account.id);
  assert.equal(restarted.profile(friend.account.id).remaining, 0);
  assert.throws(() => restarted.createInvite(friend.account.id), { code: 'INVITE_QUOTA' });
  const second = f.accounts.createInvite(issuer.account.id, { tier: 'friendship' });
  const added = await restarted.redeemInvite(friend.account.id, second.code);
  assert.equal(added.inviteLimit, 10);
  assert.equal(added.remaining, 5);
  assert.equal(added.issued, 5);
  assert.equal(added.friendshipInviteCount, 2);
  assert.equal(restarted.listInvites(issuer.account.id).find(item => item.id === second.id).status, 'redeemed');
  for (const code of [friend.invite.code, second.code]) await rejectsStatus(restarted.redeemInvite(friend.account.id, code), 400);
  const again = new AccountStore(f.db, { now: f.time });
  assert.equal(again.profile(friend.account.id).inviteLimit, 10);
  assert.equal(again.profile(friend.account.id).friendshipInviteCount, 2);
  for (let count = 0; count < 5; count += 1) again.createInvite(friend.account.id);
  assert.equal(again.profile(friend.account.id).remaining, 0);
  assert.throws(() => again.createInvite(friend.account.id), { code: 'INVITE_QUOTA' });
  await rejectsStatus(restarted.recover({ name: friend.account.name, inviteCode: second.code, password: SECOND_PASSWORD }), 403);
  assert.ok((await restarted.recover({ name: friend.account.name, inviteCode: friend.invite.code, password: SECOND_PASSWORD })).token);
  assert.deepEqual(restarted.profile(friend.account.id).achievements, []);
});

test('friendship quota stacks with all finite identities in either order without changing the current recovery invitation', async t => {
  for (const friendshipFirst of [true, false]) await t.test(friendshipFirst ? 'friendship first' : 'friendship last', async () => {
    const f = fixture(), dev = await developer(f), issuer = await invited(f, dev, 'management', 'PinkYuDeer#5929');
    const firstTier = friendshipFirst ? 'friendship' : 'management';
    const member = await invited(f, friendshipFirst ? issuer : dev, firstTier, '叠加友情#1234');
    f.accounts.createInvite(member.account.id);
    let recoveryCode = member.invite.code;
    const tiers = friendshipFirst ? ['beta', 'sponsor', 'management'] : ['beta', 'sponsor', 'friendship'];
    let friendshipCode = friendshipFirst ? member.invite.code : null;
    for (const tier of tiers) {
      const invitation = f.accounts.createInvite(tier === 'friendship' ? issuer.account.id : dev.account.id, { tier });
      const before = f.accounts.profile(member.account.id);
      await f.accounts.redeemInvite(member.account.id, invitation.code);
      if (tier === 'friendship') friendshipCode = invitation.code;
      else if (INVITE_TIERS[tier].limit > INVITE_TIERS[before.inviteTier].limit) recoveryCode = invitation.code;
    }
    const profile = new AccountStore(f.db, { now: f.time }).profile(member.account.id);
    assert.equal(profile.inviteLimit, 20);
    assert.equal(profile.remaining, 19);
    assert.equal(profile.issued, 1);
    assert.equal(profile.inviteTier, 'management');
    assert.equal(profile.hasFriendshipInvite, true);
    assert.equal(profile.friendshipInviteCount, 1);
    assert.deepEqual(new Set(profile.achievements.map(item => item.id)), new Set(['management', 'sponsor', 'beta']));
    await rejectsStatus(f.accounts.recover({ name: member.account.name, inviteCode: friendshipCode, password: SECOND_PASSWORD }), 403);
    assert.ok((await f.accounts.recover({ name: member.account.name, inviteCode: recoveryCode, password: SECOND_PASSWORD })).token);
    for (let count = 1; count < 20; count += 1) f.accounts.createInvite(member.account.id);
    assert.throws(() => f.accounts.createInvite(member.account.id), { code: 'INVITE_QUOTA' });
    const another = f.accounts.createInvite(issuer.account.id, { tier: 'friendship' });
    const augmented = await f.accounts.redeemInvite(member.account.id, another.code);
    assert.equal(augmented.inviteLimit, 25);
    assert.equal(augmented.remaining, 5);
    assert.equal(augmented.friendshipInviteCount, 2);
    assert.deepEqual(new Set(augmented.achievements.map(item => item.id)), new Set(['management', 'sponsor', 'beta']));
  });
});

test('friendship does not downgrade developer identity or add a visible achievement', async () => {
  const f = fixture(), dev = await developer(f), issuer = await invited(f, dev, 'developer', 'PinkYuDeer#5929');
  const invitation = f.accounts.createInvite(issuer.account.id, { tier: 'friendship', expiresAt: null });
  assert.equal(invitation.expiresAt, null);
  const profile = await f.accounts.redeemInvite(dev.account.id, invitation.code);
  assert.equal(profile.inviteTier, 'developer');
  assert.equal(profile.inviteLimit, null);
  assert.equal(profile.remaining, null);
  assert.equal(profile.hasFriendshipInvite, true);
  assert.equal(profile.friendshipInviteCount, 1);
  assert.deepEqual(profile.achievements.map(item => item.id), ['developer']);
  const another = f.accounts.createInvite(issuer.account.id, { tier: 'friendship' });
  const added = await f.accounts.redeemInvite(dev.account.id, another.code);
  assert.equal(added.inviteTier, 'developer');
  assert.equal(added.inviteLimit, null);
  assert.equal(added.remaining, null);
  assert.equal(added.friendshipInviteCount, 2);
  assert.deepEqual(added.achievements.map(item => item.id), ['developer']);
  await rejectsStatus(f.accounts.redeemInvite(dev.account.id, another.code), 400);
  assert.equal(f.accounts.profile(dev.account.id).friendshipInviteCount, 2);
  assert.ok((await f.accounts.recover({ name: dev.account.name, inviteCode: dev.invite.code, password: SECOND_PASSWORD })).token);
});

test('old invitation schemas automatically gain a friendship grant column and index without rebuilding tier constraints', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`CREATE TABLE account_invites (
    id TEXT PRIMARY KEY,code TEXT NOT NULL UNIQUE,code_digest TEXT NOT NULL UNIQUE,
    tier TEXT NOT NULL CHECK(tier IN ('management','sponsor','beta','ordinary','developer')),
    issuer_id TEXT REFERENCES accounts(id),expires_at TEXT,created_at TEXT NOT NULL,
    redeemed_by TEXT REFERENCES accounts(id),redeemed_at TEXT,revoked_at TEXT
  )`);
  const now = Date.parse('2026-10-12T12:00:00.000Z');
  const existingCode = randomBytes(15).toString('hex').toUpperCase();
  db.prepare('INSERT INTO account_invites(id,code,code_digest,tier,created_at) VALUES(?,?,?,?,?)')
    .run('existing-ordinary', existingCode, hash(existingCode), 'ordinary', new Date(now).toISOString());
  const accounts = new AccountStore(db, { now: () => now });
  db.exec('PRAGMA foreign_keys = ON');
  assert.equal(db.prepare('PRAGMA table_info(account_invites)').all().filter(column => column.name === 'grant_tier').length, 1);
  assert.equal(db.prepare('PRAGMA index_list(account_invites)').all().some(index => index.name === 'account_invites_grants_idx'), true);
  assert.equal(db.prepare('SELECT grant_tier FROM account_invites WHERE id = ?').get('existing-ordinary').grant_tier, null);
  const original = await accounts.register({ name: '原邀请码#1234', password: PASSWORD, inviteCode: existingCode });
  assert.equal(original.account.inviteLimit, 0);
  assert.equal(original.account.hasFriendshipInvite, false);
  const initial = accounts.bootstrapInvite();
  const issuer = await accounts.register({ name: 'PinkYuDeer#5929', password: PASSWORD, inviteCode: initial.code });
  const invitation = accounts.createInvite(issuer.account.id, { tier: 'friendship' });
  const friend = await accounts.register({ name: '旧库友情#1234', password: PASSWORD, inviteCode: invitation.code });
  assert.equal(friend.account.inviteLimit, 5);
  assert.equal(new AccountStore(db).profile(friend.account.id).inviteLimit, 5);
  assert.equal(accounts.listInvites(issuer.account.id).find(item => item.id === invitation.id).tier, 'friendship');
  assert.equal(db.prepare('PRAGMA table_info(account_invites)').all().filter(column => column.name === 'grant_tier').length, 1);
});

test('tutorial achievements persist independently from identities and only referee graduation authorizes refereeing', async () => {
  const f = fixture(), dev = await developer(f);
  assert.equal(dev.account.canJudge, false, 'developer identity does not replace tutorial graduation');
  const player = f.accounts.grantTutorialAchievement(dev.account.id, 'player');
  assert.equal(player.id, 'player_tutorial');
  assert.equal(player.title, '选手教程毕业认证');
  assert.equal(f.accounts.profile(dev.account.id).canJudge, false);
  f.advance(1000);
  const judge = f.accounts.grantTutorialAchievement(dev.account.id, 'judge');
  assert.equal(judge.title, '裁判教程毕业认证');
  assert.equal(f.accounts.profile(dev.account.id).canJudge, true);
  f.advance(1000);
  assert.deepEqual(f.accounts.grantTutorialAchievement(dev.account.id, 'judge'), judge);
  assert.equal(new AccountStore(f.db).profile(dev.account.id).achievements.length, 3);
  assert.equal(f.accounts.authenticate(dev.token).canJudge, true);
  assert.throws(() => f.accounts.grantTutorialAchievement(dev.account.id, 'auto'), { status: 400 });
  assert.throws(() => f.accounts.grantTutorialAchievement(dev.account.id, 'test'), { status: 400 });
  await f.accounts.bindLegacy('未认证#1234', ['legacy-test-token']);
  assert.throws(() => f.accounts.grantTutorialAchievement(f.accounts.findByName('未认证#1234').id, 'judge'), { status: 403 });
});

test('tutorial completion survives store recreation and grants certification once the real-game threshold is met', async () => {
  const f = fixture(), dev = await developer(f);
  f.accounts.recordTutorialCompletion(dev.account.id, 'judge');
  const completed = f.db.prepare('SELECT completed_at FROM account_tutorial_completions WHERE account_id=?').get(dev.account.id).completed_at;
  f.advance(1000);
  f.accounts.recordTutorialCompletion(dev.account.id, 'judge');
  assert.equal(f.db.prepare('SELECT completed_at FROM account_tutorial_completions WHERE account_id=?').get(dev.account.id).completed_at, completed);
  const restored = new AccountStore(f.db);
  assert.equal(restored.reconcileJudgeCertification(dev.account.id, 2), null);
  assert.equal(restored.profile(dev.account.id).canJudge, false);
  const award = restored.reconcileJudgeCertification(dev.account.id, 3);
  assert.equal(award.id, 'judge_tutorial');
  assert.equal(restored.profile(dev.account.id).canJudge, true);
  assert.deepEqual(restored.reconcileJudgeCertification(dev.account.id, 5), award);
  assert.throws(() => restored.recordTutorialCompletion(dev.account.id, 'auto'));
  const other = await f.accounts.register({name:'尚未通过#1234',password:PASSWORD,inviteCode:f.accounts.createInvite(dev.account.id).code});
  assert.equal(restored.reconcileJudgeCertification(other.account.id, 5), null);
  assert.equal(restored.profile(other.account.id).canJudge, false);
});

test('legacy accounts may bind their first ordinary recovery invitation or upgrade to developer', async () => {
  const f = fixture();
  await f.accounts.bindLegacy('旧玩家#100', ['old-player-token']);
  const old = f.accounts.findByName('旧玩家#100');
  const bootstrap = f.accounts.bootstrapInvite();
  const developerProfile = await f.accounts.redeemInvite(old.id, bootstrap.code);
  assert.equal(developerProfile.inviteTier, 'developer');
  assert.equal(developerProfile.canInvite, true);
  await f.accounts.bindLegacy('旧玩家#200', ['another-token']);
  const another = f.accounts.findByName('旧玩家#200');
  const ordinary = f.accounts.createInvite(old.id);
  assert.equal((await f.accounts.redeemInvite(another.id, ordinary.code)).recoveryInviteBound, true);
  const recovered = await f.accounts.recover({ name: another.name, inviteCode: ordinary.code, password: PASSWORD });
  assert.equal(recovered.account.passwordSetupRequired, false);
  await rejectsStatus(f.accounts.adoptLegacy(another.name, { legacyToken: 'another-token' }), 401);
});

test('simultaneous password changes cannot both overwrite the same authenticated password', async () => {
  const f = fixture();
  const dev = await developer(f);
  const results = await Promise.allSettled([
    f.accounts.changePassword(dev.account.id, { currentPassword: PASSWORD, password: SECOND_PASSWORD }),
    f.accounts.changePassword(dev.account.id, { currentPassword: PASSWORD, password: '第三个安全密码-99999' }),
  ]);
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(results.find(item => item.status === 'rejected').reason.code, 'PASSWORD_CHANGED');
  const session = results.find(item => item.status === 'fulfilled').value;
  assert.ok(f.accounts.authenticate(session.token));
});

test('local managed reset rotates both password hashes and invalidates all sessions without exposing a secret in public projections', async () => {
  const f = fixture();
  const dev = await developer(f);
  const player = await invited(f, dev);
  const second = await f.accounts.login({ name: player.account.name, password: PASSWORD });
  const previous = f.db.prepare('SELECT password_hash,management_password_hash FROM accounts WHERE id = ?').get(player.account.id);
  const reset = await f.accounts.resetManagedPassword(player.account.id);
  assert.equal(Buffer.from(reset.password, 'base64url').length, 32);
  assert.equal(f.accounts.authenticate(player.token), null);
  assert.equal(f.accounts.authenticate(second.token), null);
  await rejectsStatus(f.accounts.login({ name: player.account.name, password: PASSWORD }), 401);
  const signedIn = await f.accounts.login({ name: player.account.name, password: reset.password });
  assert.ok(f.accounts.authenticate(signedIn.token));
  const changed = f.db.prepare('SELECT password_hash,management_password_hash FROM accounts WHERE id = ?').get(player.account.id);
  assert.notEqual(changed.password_hash, previous.password_hash);
  assert.notEqual(changed.management_password_hash, previous.management_password_hash);
  assert.notEqual(changed.management_password_hash, changed.password_hash);
  assert.equal(JSON.stringify(changed).includes(reset.password), false);
  for (const data of [reset.account, signedIn.account, f.accounts.profile(player.account.id), f.accounts.listInvites(dev.account.id)]) {
    assert.equal(JSON.stringify(data).includes(reset.password), false);
    assert.equal(JSON.stringify(data).includes('management_password'), false);
  }
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_sessions WHERE account_id = ?').get(player.account.id).n, 1);
});

test('local managed reset removes legacy credentials and allows login using the generated password', async () => {
  const f = fixture();
  await f.accounts.bindLegacy('旧玩家#100', ['old-player-token']);
  const legacy = f.accounts.findByName('旧玩家#100');
  const reset = await f.accounts.resetManagedPassword(legacy.id);
  assert.equal(reset.account.passwordSetupRequired, false);
  await rejectsStatus(f.accounts.adoptLegacy(legacy.name, { legacyToken: 'old-player-token' }), 401);
  await rejectsStatus(f.accounts.login({ name: legacy.name, password: reset.password }), 403);
  const invitation = f.accounts.bootstrapInvite();
  await rejectsStatus(f.accounts.login({ name: legacy.name, password: reset.password, inviteCode: invitation.code }), 403);
  assert.ok((await f.accounts.register({ name: legacy.name, password: PASSWORD, inviteCode: invitation.code })).token);
});

test('an unbound account with a configured password must use invitation registration and retain its original ID', async () => {
  const f = fixture();
  await f.accounts.bindLegacy('旧玩家#100', ['old-player-token']);
  const old = f.accounts.findByName('旧玩家#100');
  const previous = await f.accounts.changePassword(old.id, { password: PASSWORD });
  assert.equal(f.accounts.authenticate(previous.token), null);
  const invitation = f.accounts.bootstrapInvite();
  await rejectsStatus(f.accounts.login({ name: old.name, password: PASSWORD }), 403);
  await rejectsStatus(f.accounts.login({ name: old.name, password: SECOND_PASSWORD, inviteCode: invitation.code }), 401);
  assert.equal(f.accounts.pendingBootstrapInvite().status, 'active');
  await rejectsStatus(f.accounts.login({ name: old.name, password: PASSWORD, inviteCode: invitation.code }), 403);
  assert.equal(f.accounts.pendingBootstrapInvite().status, 'active', 'login must never consume an invitation');
  await rejectsStatus(f.accounts.register({ name: old.name, password: SECOND_PASSWORD, inviteCode: 'invalid-code' }), 400);
  const authenticated = await f.accounts.register({ name: old.name, password: SECOND_PASSWORD, inviteCode: invitation.code });
  assert.equal(authenticated.account.id, old.id);
  assert.ok(f.accounts.authenticate(authenticated.token));
  assert.equal(f.accounts.authenticate(previous.token), null);
  assert.equal(authenticated.account.inviteTier, 'developer');
  assert.match(authenticated.welcome, /欢迎 网站开发者/);
  assert.equal(f.accounts.pendingBootstrapInvite(), null);
});

test('already bound legacy accounts cannot be reclaimed by another registration invitation', async () => {
  const f = fixture();
  const dev = await developer(f);
  await f.accounts.bindLegacy('旧玩家#100', ['old-player-token']);
  const original = f.accounts.createInvite(dev.account.id);
  const account = await f.accounts.register({ name: '旧玩家#100', password: PASSWORD, inviteCode: original.code });
  const attackerInvite = f.accounts.createInvite(dev.account.id);
  await rejectsStatus(f.accounts.register({ name: account.account.name, password: SECOND_PASSWORD, inviteCode: attackerInvite.code }), 409);
  assert.equal(f.accounts.listInvites(dev.account.id).find(row => row.id === attackerInvite.id).status, 'active');
  assert.ok(f.accounts.authenticate(account.token));
  assert.ok((await f.accounts.login({ name: account.account.name, password: PASSWORD })).token);
});

test('failed synchronous credential persistence rolls back managed reset and retains the old password and sessions', async () => {
  const f = fixture();
  const dev = await developer(f);
  const before = f.db.prepare('SELECT password_hash,management_password_hash FROM accounts WHERE id = ?').get(dev.account.id);
  await assert.rejects(f.accounts.resetManagedPassword(dev.account.id, { persistPassword() { throw new Error('disk write failed'); } }), /disk write failed/);
  assert.deepEqual(f.db.prepare('SELECT password_hash,management_password_hash FROM accounts WHERE id = ?').get(dev.account.id), before);
  assert.ok(f.accounts.authenticate(dev.token));
  assert.ok((await f.accounts.login({ name: dev.account.name, password: PASSWORD })).token);
  await assert.rejects(f.accounts.resetManagedPassword(dev.account.id, { persistPassword: async () => {} }), /synchronous/);
  assert.deepEqual(f.db.prepare('SELECT password_hash,management_password_hash FROM accounts WHERE id = ?').get(dev.account.id), before);
});

test('revoking a redeemed identity preserves every other grant, tutorial, account and session', async () => {
  const f = fixture(), dev = await developer(f), member = await invited(f, dev, 'management');
  const sponsor = f.accounts.createInvite(dev.account.id, { tier: 'sponsor' });
  const beta = f.accounts.createInvite(dev.account.id, { tier: 'beta' });
  await f.accounts.redeemInvite(member.account.id, sponsor.code);
  await f.accounts.redeemInvite(member.account.id, beta.code);
  f.accounts.grantTutorialAchievement(member.account.id, 'judge');
  f.accounts.recordDiscussionRewards([{ kind: 'topic_author', sourceId: 'accepted-topic', topicId: 'accepted-topic', title: '好动物', name: member.account.name }]);
  const child = await invited(f, member, 'ordinary', '仍在房间#222');
  const previous = f.db.prepare('SELECT password_hash,redeemed_invite_id FROM accounts WHERE id = ?').get(member.account.id);
  const developerBefore = f.accounts.profile(dev.account.id).issued;
  assert.equal(f.accounts.listInvites(dev.account.id).find(item => item.id === sponsor.id).canRevoke, true);
  f.accounts.revokeInvite(dev.account.id, sponsor.id);
  const profile = f.accounts.profile(member.account.id);
  assert.equal(profile.inviteTier, 'management');
  assert.equal(profile.inviteLimit, 11, '8 management + 2 beta + 1 topic reward');
  assert.equal(profile.issued, 1);
  assert.equal(profile.remaining, 10);
  assert.deepEqual(new Set(profile.achievements.map(item => item.id)), new Set(['management', 'beta', 'judge_tutorial', 'co_creator']));
  assert.equal(profile.canJudge, true);
  assert.deepEqual(f.db.prepare('SELECT password_hash,redeemed_invite_id FROM accounts WHERE id = ?').get(member.account.id), previous);
  assert.equal(f.accounts.profile(dev.account.id).issued, developerBefore - 1);
  assert.ok(f.accounts.authenticate(member.token));
  assert.ok(f.accounts.authenticate(child.token));
  assert.ok((await f.accounts.login({ name: member.account.name, password: PASSWORD })).token);
  f.accounts.revokeInvite(dev.account.id, member.invite.id);
  assert.equal(f.accounts.profile(member.account.id).inviteTier, 'beta');
  assert.equal(f.accounts.profile(member.account.id).inviteLimit, 3);
  assert.ok((await f.accounts.recover({ name: member.account.name, inviteCode: member.invite.code, password: SECOND_PASSWORD })).token);
  assert.equal(f.accounts.profile(child.account.id).recoveryInviteBound, true);
});

test('a revoked identity can be restored once with a new code without duplicating its quota', async () => {
  const f = fixture(), dev = await developer(f), member = await invited(f, dev, 'sponsor');
  f.accounts.revokeInvite(dev.account.id, member.invite.id);
  const replacement = f.accounts.createInvite(dev.account.id, { tier: 'sponsor' });
  const restored = await f.accounts.redeemInvite(member.account.id, replacement.code);
  assert.equal(restored.inviteLimit, 5);
  assert.equal(restored.achievements.filter(item => item.id === 'sponsor').length, 1);
  const duplicate = f.accounts.createInvite(dev.account.id, { tier: 'sponsor' });
  await rejectsStatus(f.accounts.redeemInvite(member.account.id, duplicate.code), 409);
  assert.equal(f.accounts.listInvites(dev.account.id).find(item => item.id === duplicate.id).status, 'active');
  f.accounts.revokeInvite(dev.account.id, member.invite.id);
  assert.equal(f.accounts.profile(member.account.id).inviteLimit, 5, 'repeated old revoke leaves replacement intact');
});

test('revoking a developer grant removes unlimited issuance while retaining finite identities', async () => {
  const f = fixture(), dev = await developer(f), member = await invited(f, dev, 'management');
  const upgrade = f.accounts.createInvite(dev.account.id, { tier: 'developer' });
  await f.accounts.redeemInvite(member.account.id, upgrade.code);
  assert.equal(f.accounts.profile(member.account.id).inviteLimit, null);
  f.accounts.revokeInvite(dev.account.id, upgrade.id);
  assert.equal(f.accounts.profile(member.account.id).inviteLimit, 8);
  assert.equal(f.accounts.authenticate(member.token).inviteTier, 'management');
  assert.throws(() => f.accounts.createInvite(member.account.id, { tier: 'developer' }), { code: 'INVITE_FORBIDDEN' });
  assert.throws(() => f.accounts.revokeInvite(member.account.id, dev.invite.id), { code: 'INVITE_NOT_FOUND' });
});

test('revoking one friendship code removes only its five quota and refunds its issuer exactly once', async () => {
  const f = fixture(), dev = await developer(f), issuer = await invited(f, dev, 'management', 'PinkYuDeer#5929');
  const member = await invited(f, issuer, 'friendship', '友情撤回#1234');
  const second = f.accounts.createInvite(issuer.account.id, { tier: 'friendship' });
  await f.accounts.redeemInvite(member.account.id, second.code);
  const child = await invited(f, member, 'ordinary', '独立子玩家#1234');
  const before = f.accounts.profile(issuer.account.id);
  f.accounts.revokeInvite(issuer.account.id, member.invite.id);
  f.accounts.revokeInvite(issuer.account.id, member.invite.id);
  const profile = new AccountStore(f.db, { now: f.time }).profile(member.account.id);
  assert.equal(profile.friendshipInviteCount, 1);
  assert.equal(profile.inviteLimit, 5);
  assert.equal(profile.remaining, 4);
  assert.deepEqual(profile.achievements, []);
  assert.equal(f.accounts.profile(issuer.account.id).remaining, before.remaining + 1);
  assert.equal(f.accounts.profile(issuer.account.id).issued, before.issued - 1);
  assert.ok(f.accounts.authenticate(member.token));
  assert.ok(f.accounts.authenticate(child.token));
  f.accounts.revokeInvite(issuer.account.id, second.id);
  assert.equal(f.accounts.profile(member.account.id).hasFriendshipInvite, false);
  assert.equal(f.accounts.profile(member.account.id).inviteLimit, 0);
  assert.throws(() => f.accounts.createInvite(member.account.id), { code: 'INVITE_QUOTA' });
});

test('revoking a redeemed ordinary invitation preserves login and password recovery and does not reuse its code', async () => {
  const f = fixture(), dev = await developer(f), issuer = await invited(f, dev, 'beta');
  const member = await invited(f, issuer, 'ordinary', '普通撤回#1234');
  f.accounts.revokeInvite(issuer.account.id, member.invite.id);
  assert.equal(f.accounts.profile(issuer.account.id).remaining, 2);
  assert.ok(f.accounts.authenticate(member.token));
  assert.ok((await f.accounts.login({ name: member.account.name, password: PASSWORD })).token);
  assert.ok((await f.accounts.recover({ name: member.account.name, inviteCode: member.invite.code, password: SECOND_PASSWORD })).token);
  await rejectsStatus(f.accounts.register({ name: '复用失效#1234', password: PASSWORD, inviteCode: member.invite.code }), 400);
});

test('historical revoked invitations automatically refund quota and no longer grant stale identities', async () => {
  const f = fixture(), dev = await developer(f), member = await invited(f, dev, 'beta');
  const first = f.accounts.createInvite(member.account.id);
  f.accounts.createInvite(member.account.id);
  f.db.prepare('UPDATE account_invites SET revoked_at = ? WHERE id = ?').run(new Date(f.time()).toISOString(), first.id);
  const restarted = new AccountStore(f.db, { now: f.time });
  assert.equal(restarted.profile(member.account.id).issued, 1);
  assert.equal(restarted.profile(member.account.id).remaining, 1);
  restarted.createInvite(member.account.id);
  assert.throws(() => restarted.createInvite(member.account.id), { code: 'INVITE_QUOTA' });
  f.db.prepare('UPDATE account_invites SET revoked_at = ? WHERE id = ?').run(new Date(f.time()).toISOString(), member.invite.id);
  assert.equal(restarted.profile(member.account.id).inviteTier, 'ordinary');
  assert.equal(restarted.profile(member.account.id).inviteLimit, 0);
  assert.deepEqual(restarted.profile(member.account.id).achievements, []);
  assert.ok(restarted.authenticate(member.token));
  const replacement = restarted.createInvite(dev.account.id, { tier: 'beta' });
  const restored = await restarted.redeemInvite(member.account.id, replacement.code);
  assert.equal(restored.inviteTier, 'beta');
  assert.equal(restored.inviteLimit, 2);
  assert.equal(restored.remaining, 0, 'restoring identity preserves previously issued invitations');
});

test('discussion rewards stack with invitations, expose source counts and remain idempotent after restart', async () => {
  const f = fixture(), dev = await developer(f), member = await invited(f, dev, 'beta');
  const rewards = [
    { kind: 'topic_author', sourceId: 'topic-1', topicId: 'topic-1', title: '新动物', name: member.account.name },
    { kind: 'topic_support', sourceId: 'topic-2', topicId: 'topic-2', title: '他人的动物', name: member.account.name },
    { kind: 'comment_author', sourceId: 'comment-1', topicId: 'topic-1', title: '新动物', name: member.account.name },
    { kind: 'comment_author', sourceId: 'comment-2', topicId: 'topic-1', title: '新动物', name: member.account.name },
  ];
  const awarded = f.accounts.recordDiscussionRewards(rewards);
  assert.deepEqual(awarded.map(item => item.amount), [1, 1, 1, 1]);
  assert.deepEqual(f.accounts.recordDiscussionRewards(rewards), []);
  const restarted = new AccountStore(f.db, { now: f.time });
  assert.deepEqual(restarted.recordDiscussionRewards(rewards), []);
  let profile = restarted.profile(member.account.id);
  assert.equal(profile.discussionRewardQuota, 1);
  assert.equal(profile.inviteLimit, 3);
  assert.deepEqual(profile.quotaSources, [
    { id: 'beta', label: '初创园长', amount: 2 },
    { id: 'topic_author', label: '发起的议题获采纳', count: 1, amount: 1 },
    { id: 'topic_support', label: '支持的议题获采纳', count: 1, amount: 0 },
    { id: 'comment_author', label: '留言获议题主采纳', count: 2, amount: 0 },
  ]);
  assert.deepEqual(profile.collaborationStats, { topicAdoptionCount: 1, commentAdoptionCount: 2, supportAdoptionCount: 1,
    planningAdoptionCount: 3, planningQuota: 0, planningProgress: 2,
    topicQuota: 1, supportQuota: 0, commentQuota: 0, supportProgress: 1, commentProgress: 2 });
  assert.deepEqual(profile.achievements.find(item => item.id === 'co_creator'), { id: 'co_creator', title: '共同创作者',
    earnedAt: new Date(f.time()).toISOString(), topicAdoptionCount: 1, commentAdoptionCount: 2 });
  for (let count = 0; count < 3; count += 1) restarted.createInvite(member.account.id);
  assert.equal(restarted.profile(member.account.id).remaining, 0);
  assert.throws(() => restarted.createInvite(member.account.id), { code: 'INVITE_QUOTA' });
  restarted.revokeInvite(dev.account.id, member.invite.id);
  profile = restarted.profile(member.account.id);
  assert.equal(profile.inviteTier, 'ordinary');
  assert.equal(profile.discussionRewardQuota, 1);
  assert.equal(profile.inviteLimit, 1);
  assert.deepEqual(profile.achievements.map(item => item.id), ['co_creator']);
});

test('historical self-support awards stay in the audit ledger but do not count toward support rewards', async () => {
  const f = fixture(), dev = await developer(f), member = await invited(f, dev);
  const reward = (kind, sourceId) => ({ kind, sourceId, topicId: sourceId, title: '历史议题', name: member.account.name });
  f.accounts.recordDiscussionRewards([
    reward('topic_author', 'own-topic'), reward('topic_support', 'own-topic'),
    reward('topic_support', 'other-topic-1'), reward('topic_support', 'other-topic-2'),
  ]);
  let profile = f.accounts.profile(member.account.id);
  assert.equal(profile.collaborationStats.supportAdoptionCount, 2);
  assert.equal(profile.collaborationStats.supportProgress, 2);
  assert.equal(profile.collaborationStats.planningProgress, 0);
  assert.equal(profile.discussionRewardQuota, 1, 'the authored topic grants one invitation');
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM account_invite_rewards WHERE account_id = ? AND kind = 'topic_support'").get(member.account.id).n, 3, 'the historical audit records are preserved');
  const restarted = new AccountStore(f.db, { now: f.time });
  restarted.recordDiscussionRewards([reward('topic_author', 'own-topic'), reward('topic_support', 'own-topic')]);
  assert.equal(restarted.profile(member.account.id).collaborationStats.supportAdoptionCount, 2);
  restarted.recordDiscussionRewards([reward('comment_author', 'own-comment')]);
  profile = restarted.profile(member.account.id);
  assert.equal(profile.collaborationStats.planningAdoptionCount, 3);
  assert.equal(profile.discussionRewardQuota, 1, 'two other-topic supports and one adopted comment do not combine');
});

test('ordinary accounts can issue reward quota while developers retain visible sources and unlimited issuance', async () => {
  const f = fixture(), dev = await developer(f), member = await invited(f, dev);
  f.accounts.recordDiscussionRewards([{ kind: 'topic_author', sourceId: 'topic-ordinary', topicId: 'topic-ordinary', title: '自建议题', name: member.account.name, amount: 999 }]);
  assert.equal(f.accounts.profile(member.account.id).inviteLimit, 1);
  assert.deepEqual(f.accounts.profile(member.account.id).achievements.map(item => item.id), ['co_creator']);
  f.accounts.createInvite(member.account.id);
  assert.throws(() => f.accounts.createInvite(member.account.id), { code: 'INVITE_QUOTA' });
  assert.throws(() => f.accounts.createInvite(member.account.id, { tier: 'beta' }), { code: 'INVITE_FORBIDDEN' });
  f.accounts.recordDiscussionRewards([{ kind: 'topic_support', sourceId: 'topic-developer', topicId: 'topic-developer', title: '支持议题', name: dev.account.name }]);
  const profile = f.accounts.profile(dev.account.id);
  assert.equal(profile.inviteLimit, null);
  assert.equal(profile.discussionRewardQuota, 0);
  assert.equal(profile.quotaSources.find(item => item.id === 'developer').amount, null);
  assert.equal(profile.quotaSources.find(item => item.id === 'topic_support').amount, 0);
  assert.equal(profile.quotaSources.find(item => item.id === 'topic_support').count, 1);
});

test('discussion rewards participate in caller transactions and roll back with failed adoption', async () => {
  const f = fixture(), dev = await developer(f), member = await invited(f, dev);
  const rewards = [{ kind: 'topic_author', sourceId: 'rollback-topic', topicId: 'rollback-topic', title: '失败采纳', name: member.account.name }];
  f.db.exec('BEGIN IMMEDIATE');
  assert.equal(f.accounts.recordDiscussionRewards(rewards).length, 1);
  assert.equal(f.accounts.profile(member.account.id).inviteLimit, 1);
  f.db.exec('ROLLBACK');
  assert.equal(f.accounts.profile(member.account.id).inviteLimit, 0);
  assert.equal(f.accounts.recordDiscussionRewards(rewards).length, 1);
});

test('missing-account rewards can be retried after registration without losing or duplicating grants', async () => {
  const f = fixture(), dev = await developer(f);
  const reward = { kind: 'topic_support', sourceId: 'legacy-topic', topicId: 'legacy-topic', title: '历史采纳', name: '迟到玩家#1234' };
  assert.deepEqual(f.accounts.recordDiscussionRewards([reward]), []);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_invite_rewards').get().count, 0);
  const member = await invited(f, dev, 'ordinary', reward.name);
  assert.equal(f.accounts.recordDiscussionRewards([reward]).length, 1);
  assert.deepEqual(f.accounts.recordDiscussionRewards([reward]), []);
  assert.equal(f.accounts.profile(member.account.id).inviteLimit, 0);
  assert.equal(f.accounts.profile(member.account.id).collaborationStats.planningAdoptionCount, 1);
  assert.throws(() => f.accounts.recordDiscussionRewards([{ ...reward, kind: 'invalid' }]), TypeError);
});

test('support, adopted comments and authored topics earn independent quotas at five, three and one events', async () => {
  const f = fixture(), dev = await developer(f), member = await invited(f, dev);
  const event = (kind, sourceId) => ({ kind, sourceId, topicId: 'planning-topic', title: '共同策划', name: member.account.name });
  f.accounts.recordDiscussionRewards([
    ...Array.from({ length: 4 }, (_, index) => event('topic_support', `support-${index + 1}`)),
    event('comment_author', 'comment-1'), event('comment_author', 'comment-2'),
  ]);
  let profile = f.accounts.profile(member.account.id);
  assert.equal(profile.inviteLimit, 0);
  assert.equal(profile.collaborationStats.supportProgress, 4);
  assert.equal(profile.collaborationStats.commentProgress, 2);
  assert.equal(profile.collaborationStats.planningProgress, 2);
  assert.throws(() => f.accounts.createInvite(member.account.id), { code: 'INVITE_QUOTA' });
  f.accounts.recordDiscussionRewards([event('topic_support', 'support-5'), event('comment_author', 'comment-3')]);
  profile = f.accounts.profile(member.account.id);
  assert.equal(profile.discussionRewardQuota, 2);
  assert.equal(profile.remaining, 2);
  assert.equal(profile.collaborationStats.supportAdoptionCount, 5);
  assert.equal(profile.collaborationStats.commentAdoptionCount, 3);
  assert.equal(profile.collaborationStats.supportQuota, 1);
  assert.equal(profile.collaborationStats.commentQuota, 1);
  assert.equal(profile.collaborationStats.supportProgress, 0);
  assert.equal(profile.collaborationStats.commentProgress, 0);
  assert.equal(profile.collaborationStats.planningAdoptionCount, 8);
  assert.equal(profile.collaborationStats.planningQuota, 2);
  f.accounts.recordDiscussionRewards([event('topic_author', 'own-topic')]);
  const firstCreator = f.accounts.profile(member.account.id).achievements.find(item => item.id === 'co_creator');
  assert.equal(f.accounts.profile(member.account.id).inviteLimit, 3);
  assert.equal(firstCreator.topicAdoptionCount, 1);
  assert.equal(firstCreator.commentAdoptionCount, 3);
  f.advance(DAY);
  f.accounts.recordDiscussionRewards([event('topic_author', 'own-topic'), event('topic_author', 'own-topic-2')]);
  profile = new AccountStore(f.db, { now: f.time }).profile(member.account.id);
  assert.equal(profile.discussionRewardQuota, 4);
  assert.equal(profile.achievements.find(item => item.id === 'co_creator').earnedAt, firstCreator.earnedAt);
  assert.equal(profile.achievements.find(item => item.id === 'co_creator').topicAdoptionCount, 2);
  assert.throws(() => f.accounts.recordDiscussionRewards([event('comment_support', 'comment-vote')]), TypeError);
});

test('startup migrates historical three-unit author rewards to one without changing invitations or multiplying on restart', async () => {
  const f = fixture(), dev = await developer(f), member = await invited(f, dev);
  const reward = { kind: 'topic_author', sourceId: 'historic-author', topicId: 'historic-author', title: '历史自建议题', name: member.account.name };
  f.accounts.recordDiscussionRewards([reward]);
  f.db.prepare("UPDATE account_invite_rewards SET amount = 3 WHERE account_id = ? AND kind = 'topic_author'").run(member.account.id);
  const issued = f.accounts.createInvite(dev.account.id);
  for (let index = 0; index < 2; index += 1) {
    const accounts = new AccountStore(f.db, { now: f.time });
    assert.equal(f.db.prepare("SELECT amount FROM account_invite_rewards WHERE account_id = ? AND kind = 'topic_author'").get(member.account.id).amount, 1);
    assert.equal(accounts.profile(member.account.id).discussionRewardQuota, 1);
    assert.equal(accounts.profile(member.account.id).collaborationStats.topicAdoptionCount, 1);
    assert.deepEqual(accounts.recordDiscussionRewards([reward]), []);
    assert.equal(accounts.listInvites(dev.account.id).find(item => item.id === issued.id).status, 'active');
    assert.ok(accounts.authenticate(member.token));
  }
});

test('revocation preserves legacy identities without grant records and other active grants of the same identity', async () => {
  const f = fixture(), dev = await developer(f), member = await invited(f, dev);
  f.db.prepare("UPDATE accounts SET invite_tier = 'beta' WHERE id = ?").run(member.account.id);
  const sponsor = f.accounts.createInvite(dev.account.id, { tier: 'sponsor' });
  await f.accounts.redeemInvite(member.account.id, sponsor.code);
  f.accounts.revokeInvite(dev.account.id, sponsor.id);
  assert.equal(f.accounts.profile(member.account.id).inviteTier, 'beta');
  assert.equal(f.accounts.profile(member.account.id).inviteLimit, 2);
  const manager = await invited(f, dev, 'management', '旧多重身份#1234');
  const historical = f.accounts.createInvite(dev.account.id, { tier: 'management' });
  f.db.prepare('UPDATE account_invites SET redeemed_by = ?,redeemed_at = ? WHERE id = ?')
    .run(manager.account.id, new Date(f.time()).toISOString(), historical.id);
  f.accounts.revokeInvite(dev.account.id, manager.invite.id);
  assert.equal(f.accounts.profile(manager.account.id).inviteLimit, 8);
  assert.equal(f.accounts.profile(manager.account.id).achievements.filter(item => item.id === 'management').length, 1);
  f.accounts.revokeInvite(dev.account.id, historical.id);
  assert.equal(f.accounts.profile(manager.account.id).inviteLimit, 0);
  assert.ok(f.accounts.authenticate(manager.token));
});

test('historical messenger grants retain the start of the current continuous ownership period across restarts', async t => {
  const f = fixture();
  t.after(() => f.db.close());
  const dev = await developer(f);
  const member = await invited(f, dev, 'zoo_promoter');
  const former = await invited(f, dev, 'zoo_promoter', '曾有宣发#1002');
  const issue = () => f.accounts.createInvite(dev.account.id, { tier: 'zoo_promoter' });
  const revoke = invite => f.accounts.revokeInvite(dev.account.id, invite.id);
  revoke(former.invite);
  revoke(member.invite);
  f.advance(1000);
  const newPeriod = issue();
  await f.accounts.redeemInvite(member.account.id, newPeriod.code);
  const earnedAt = new Date(f.time()).toISOString();
  f.advance(1000);
  await f.accounts.redeemInvite(member.account.id, issue().code);
  f.advance(1000);
  revoke(newPeriod);
  issue(); // Issued but never redeemed.
  f.db.exec("DELETE FROM account_achievements WHERE tier = 'zoo_promoter'");
  for (let run = 0; run < 2; run++) {
    const store = new AccountStore(f.db, { now: f.time });
    const owners = f.db.prepare("SELECT account_id,earned_at FROM account_achievements WHERE tier = 'zoo_promoter'").all();
    assert.deepEqual(owners.map(row => ({ ...row })), [{ account_id: member.account.id, earned_at: earnedAt }]);
    assert.equal(store.profile(member.account.id).remaining, 100);
    assert.equal(store.profile(former.account.id).remaining, 0);
  }
});
