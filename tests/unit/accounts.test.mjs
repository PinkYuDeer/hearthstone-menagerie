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

test('developers can issue every tier with custom expiry without quota exhaustion', async () => {
  const f = fixture();
  const dev = await developer(f);
  const expiresAt = new Date(f.time() + 14 * DAY).toISOString();
  for (const tier of Object.keys(INVITE_TIERS)) {
    assert.equal(f.accounts.createInvite(dev.account.id, { tier, expiresAt }).expiresAt, expiresAt);
  }
  for (let i = 0; i < 20; i += 1) f.accounts.createInvite(dev.account.id, { expiresAt: null });
  assert.equal(f.accounts.profile(dev.account.id).issued, 25);
  assert.equal(f.accounts.profile(dev.account.id).remaining, null);
  assert.equal(f.accounts.profile(dev.account.id).canInvite, true);
  assert.throws(() => f.accounts.createInvite(dev.account.id, { tier: 'admin' }), AccountError);
  assert.throws(() => f.accounts.createInvite(dev.account.id, { expiresAt: 'yesterday' }), AccountError);
  assert.throws(() => f.accounts.createInvite(dev.account.id, { expiresAt: new Date(f.time()).toISOString() }), AccountError);
});

test('invitation revocation is owner or developer only and never refunds quota', async () => {
  const f = fixture();
  const dev = await developer(f);
  const beta = await invited(f, dev, 'beta');
  const other = await invited(f, dev, 'beta', '另一位#1002');
  const invitation = f.accounts.createInvite(beta.account.id);
  assert.throws(() => f.accounts.revokeInvite(other.account.id, invitation.id), error => error.status === 404);
  assert.equal(f.accounts.revokeInvite(beta.account.id, invitation.id).status, 'revoked');
  assert.equal(f.accounts.profile(beta.account.id).remaining, 1);
  f.accounts.revokeInvite(beta.account.id, invitation.id);
  const second = f.accounts.createInvite(beta.account.id);
  assert.equal(f.accounts.profile(beta.account.id).remaining, 0);
  f.accounts.revokeInvite(dev.account.id, second.id);
  assert.throws(() => f.accounts.createInvite(beta.account.id), error => error.code === 'INVITE_QUOTA');
  assert.throws(() => f.accounts.revokeInvite(dev.account.id, beta.invite.id), error => error.code === 'INVITE_REDEEMED');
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
  assert.equal(sponsorProfile.remaining, 3);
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
  assert.equal(profile.remaining, 7);
  assert.deepEqual(profile.achievements.map(item => item.id), ['management', 'sponsor']);
  assert.equal(f.accounts.listInvites(dev.account.id).find(item => item.id === sponsor.id).status, 'redeemed');
  await rejectsStatus(f.accounts.recover({ name: manager.account.name, inviteCode: sponsor.code, password: SECOND_PASSWORD }), 403);
  assert.ok((await f.accounts.recover({ name: manager.account.name, inviteCode: manager.invite.code, password: SECOND_PASSWORD })).token);
  const duplicate = f.accounts.createInvite(dev.account.id, { tier: 'sponsor' });
  await rejectsStatus(f.accounts.redeemInvite(manager.account.id, duplicate.code), 409);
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
