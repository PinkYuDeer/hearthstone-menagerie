import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore, INVITE_TIERS } from '../../lib/accounts.mjs';

const PASSWORD = '小酒馆创始人的安全密码-12345';
const NOW = Date.parse('2026-10-13T08:00:00Z');
const HISTORICAL_TOKEN = 'h'.repeat(43);
const hash = value => createHash('sha256').update(value).digest('hex');
const errorCode = code => error => error.code === code;

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const notifications = [];
  const store = new AccountStore(db, { now: () => NOW, onAchievement: event => notifications.push(event) });
  return { db, store, notifications };
}

async function developer(store) {
  return store.register({ name: '开发者#1100', password: PASSWORD, inviteCode: store.bootstrapInvite().code });
}

async function register(store, issuer, tier, name) {
  const invite = store.createInvite(issuer.account.id, { tier });
  return { ...await store.register({ name, password: PASSWORD, inviteCode: invite.code }), invite };
}

test('developer-issued tavern founder invitation grants its achievement and 99 ordinary invitations only', async t => {
  const { db, store, notifications } = fixture();
  t.after(() => db.close());
  const dev = await developer(store);
  const founder = await register(store, dev, 'tavern_founder', '小酒馆创始人#1101');
  assert.deepEqual(INVITE_TIERS.tavern_founder, { label: '萌友小酒馆创始人', limit: 99, achievement: '萌友小酒馆创始人' });
  assert.equal(founder.invite.tier, 'tavern_founder');
  assert.equal(founder.invite.label, '萌友小酒馆创始人');
  assert.equal(founder.account.inviteTier, 'tavern_founder');
  assert.equal(founder.account.inviteLimit, 99);
  assert.equal(founder.account.remaining, 99);
  assert.equal(founder.account.canJudge, false);
  assert.deepEqual(founder.account.achievements, [{ id: 'tavern_founder', title: '萌友小酒馆创始人', earnedAt: new Date(NOW).toISOString() }]);
  assert.match(founder.welcome, /萌友小酒馆创始人/);
  assert.equal(notifications.filter(event => event.accountId === founder.account.id && event.achievement.id === 'tavern_founder').length, 1);
  for (const tier of ['tavern_founder', 'founder', 'developer', 'management', 'sponsor', 'beta', 'friendship']) {
    assert.throws(() => store.createInvite(founder.account.id, { tier }), errorCode('INVITE_FORBIDDEN'));
  }
  assert.throws(() => store.listInvites(founder.account.id, { scope: 'all' }), errorCode('INVITE_FORBIDDEN'));
  const ordinary = store.createInvite(founder.account.id, { expiresAt: null });
  assert.equal(ordinary.tier, 'ordinary');
  assert.equal(Date.parse(ordinary.expiresAt), NOW + 7 * 86400000);
  assert.equal(store.authenticate(founder.token).inviteTier, 'tavern_founder');
});

test('tavern founder quota rejects invitation 100, refunds once and retains consumed quota across restart', async t => {
  const { db, store } = fixture();
  t.after(() => db.close());
  const dev = await developer(store);
  const founder = await register(store, dev, 'tavern_founder', '小酒馆创始人#1102');
  let first;
  for (let index = 0; index < 99; index++) {
    const invitation = store.createInvite(founder.account.id);
    first ??= invitation;
  }
  assert.equal(store.profile(founder.account.id).remaining, 0);
  assert.throws(() => store.createInvite(founder.account.id), errorCode('INVITE_QUOTA'));
  store.revokeInvite(founder.account.id, first.id);
  store.revokeInvite(founder.account.id, first.id);
  assert.equal(store.profile(founder.account.id).remaining, 1);
  const restarted = new AccountStore(db, { now: () => NOW });
  assert.equal(restarted.profile(founder.account.id).remaining, 1);
  restarted.createInvite(founder.account.id);
  assert.throws(() => restarted.createInvite(founder.account.id), errorCode('INVITE_QUOTA'));
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('only developers can distribute tavern founder invitations', async t => {
  const { db, store } = fixture();
  t.after(() => db.close());
  const dev = await developer(store);
  for (const [index, tier] of ['ordinary', 'beta', 'sponsor', 'management', 'founder'].entries()) {
    const member = await register(store, dev, tier, `其他身份#${1200 + index}`);
    assert.throws(() => store.createInvite(member.account.id, { tier: 'tavern_founder' }), errorCode('INVITE_FORBIDDEN'));
  }
});

test('tavern founder stacks once with other identities while preserving the strongest identity', async t => {
  const { db, store } = fixture();
  t.after(() => db.close());
  const dev = await developer(store);
  const manager = await register(store, dev, 'management', '兼任创始人#1103');
  store.createInvite(manager.account.id);
  const invitation = store.createInvite(dev.account.id, { tier: 'tavern_founder' });
  const profile = await store.redeemInvite(manager.account.id, invitation.code);
  assert.equal(profile.inviteTier, 'tavern_founder');
  assert.equal(profile.inviteLimit, 107);
  assert.equal(profile.remaining, 106);
  assert.deepEqual(new Set(profile.achievements.map(item => item.id)), new Set(['management', 'tavern_founder']));
  const duplicate = store.createInvite(dev.account.id, { tier: 'tavern_founder' });
  await assert.rejects(store.redeemInvite(manager.account.id, duplicate.code), errorCode('INVITE_NOT_UPGRADE'));
  assert.equal(store.listInvites(dev.account.id).find(item => item.id === duplicate.id).status, 'active');
  assert.equal(store.profile(manager.account.id).inviteLimit, 107);
  const zooGrant = store.createInvite(dev.account.id, { tier: 'founder' });
  const zooProfile = await store.redeemInvite(manager.account.id, zooGrant.code);
  assert.equal(zooProfile.inviteTier, 'founder');
  assert.equal(zooProfile.inviteLimit, 607);
  const devGrant = store.createInvite(dev.account.id, { tier: 'developer' });
  const devProfile = await store.redeemInvite(manager.account.id, devGrant.code);
  assert.equal(devProfile.inviteTier, 'developer');
  assert.equal(devProfile.inviteLimit, null);
  const zooMember = await register(store, dev, 'founder', '先开天再开馆#1104');
  const additional = store.createInvite(dev.account.id, { tier: 'tavern_founder' });
  const reverseOrder = await store.redeemInvite(zooMember.account.id, additional.code);
  assert.equal(reverseOrder.inviteTier, 'founder');
  assert.equal(reverseOrder.inviteLimit, 599);
  const restarted = new AccountStore(db, { now: () => NOW });
  assert.equal(restarted.profile(zooMember.account.id).inviteLimit, 599);
  assert.equal(restarted.publicProfile(zooMember.account.name).achievements.find(item => item.id === 'tavern_founder').title, '萌友小酒馆创始人');
});

test('revoked tavern founder grants lose their quota and achievement and can be restored with a new invitation', async t => {
  const { db, store } = fixture();
  t.after(() => db.close());
  const dev = await developer(store);
  const player = await register(store, dev, 'beta', '撤回小酒馆创始人#1105');
  const grant = store.createInvite(dev.account.id, { tier: 'tavern_founder' });
  await store.redeemInvite(player.account.id, grant.code);
  store.createInvite(player.account.id);
  store.revokeInvite(dev.account.id, grant.id);
  store.revokeInvite(dev.account.id, grant.id);
  const profile = store.profile(player.account.id);
  assert.equal(profile.inviteTier, 'beta');
  assert.equal(profile.inviteLimit, 2);
  assert.equal(profile.remaining, 1);
  assert.equal(profile.achievements.some(item => item.id === 'tavern_founder'), false);
  assert.ok(store.authenticate(player.token));
  await assert.rejects(store.redeemInvite(player.account.id, grant.code), errorCode('INVITE_INVALID'));
  const replacement = store.createInvite(dev.account.id, { tier: 'tavern_founder' });
  const restored = await store.redeemInvite(player.account.id, replacement.code);
  assert.equal(restored.inviteLimit, 101);
  assert.equal(restored.remaining, 100);
  assert.equal(restored.achievements.filter(item => item.id === 'tavern_founder').length, 1);
  const restarted = new AccountStore(db, { now: () => NOW });
  assert.equal(restarted.profile(player.account.id).inviteLimit, 101);
});

function oldDatabase({ founder = true, friendship = true, oneTable = false } = {}) {
  const db = new DatabaseSync(':memory:');
  const source = readFileSync(new URL('../../lib/accounts.mjs', import.meta.url), 'utf8');
  let schema = /db\.exec\(`(\s*CREATE TABLE IF NOT EXISTS accounts[\s\S]*?)`\);/.exec(source)[1];
  if (oneTable) schema = schema.replace(",'zoo_promoter'", '');
  else schema = schema.replaceAll(",'zoo_promoter'", '').replaceAll(",'tavern_founder'", '');
  if (!founder) schema = schema.replaceAll(",'founder'", '');
  if (!friendship) schema = schema.replace(/,\s*grant_tier TEXT CHECK\(grant_tier IS NULL OR grant_tier = 'friendship'\)/, '');
  db.exec(schema);
  db.exec(`PRAGMA foreign_keys = ON;
    ALTER TABLE accounts ADD COLUMN extra_profile TEXT NOT NULL DEFAULT 'preserved';
    ALTER TABLE account_invites ADD COLUMN extra_distribution TEXT NOT NULL DEFAULT 'retained';
    CREATE INDEX account_custom_name_idx ON accounts(name,extra_profile);
    CREATE INDEX invite_custom_tier_idx ON account_invites(tier,extra_distribution);
    CREATE TABLE account_audit(account_id TEXT REFERENCES accounts(id),invite_id TEXT REFERENCES account_invites(id),note TEXT);
    CREATE TRIGGER account_custom_update AFTER UPDATE OF extra_profile ON accounts BEGIN
      INSERT INTO account_audit(account_id,note) VALUES(NEW.id,NEW.extra_profile);
    END;
    CREATE VIEW account_name_view AS SELECT id,name,extra_profile FROM accounts;
    CREATE VIEW invitation_view AS SELECT id,tier,extra_distribution FROM account_invites;
  `);
  const stamp = new Date(NOW).toISOString();
  const secret = `scrypt$${'a'.repeat(32)}$${'b'.repeat(64)}`;
  const tier = founder ? 'founder' : 'management';
  db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,invite_tier,
    redeemed_invite_id,created_at,updated_at,extra_profile) VALUES(?,?,?,?,?,?,?,?,?)`)
    .run('existing-id', '旧玩家#1234', secret, secret.replaceAll('b', 'c'), tier, 'existing-invite', stamp, stamp, 'custom-value');
  db.prepare(`INSERT INTO account_invites(id,code,code_digest,tier,redeemed_by,created_at,redeemed_at,extra_distribution)
    VALUES(?,?,?,?,?,?,?,?)`).run('existing-invite', 'EXISTING-CODE', hash('EXISTING-CODE'), tier, 'existing-id', stamp, stamp, 'custom-invite');
  db.prepare('INSERT INTO account_sessions VALUES(?,?,?,?)').run(hash(HISTORICAL_TOKEN), 'existing-id', stamp, new Date(NOW + 86400000).toISOString());
  db.prepare('INSERT INTO account_legacy_tokens VALUES(?,?)').run(hash('legacy-token'), 'existing-id');
  db.prepare('INSERT INTO account_achievements VALUES(?,?,?)').run('existing-id', tier, stamp);
  db.prepare('INSERT INTO account_invite_rewards VALUES(?,?,?,?,?,?,?)').run('existing-id', 'topic_author', 'topic-id', 'topic-id', '旧议题', 1, stamp);
  db.prepare('INSERT INTO account_audit VALUES(?,?,?)').run('existing-id', 'existing-invite', 'existing-audit');
  return db;
}

for (const [label, options] of [
  ['founder-era', { founder: true }],
  ['pre-founder', { founder: false }],
  ['pre-friendship', { founder: false, friendship: false }],
  ['only one outdated table', { founder: true, oneTable: true }],
]) {
  test(`${label} schema migrates missing tiers without changing data, credentials, sessions or schema extensions`, async t => {
    const db = oldDatabase(options);
    t.after(() => db.close());
    const names = ['accounts', 'account_invites', 'account_sessions', 'account_legacy_tokens', 'account_achievements', 'account_invite_rewards', 'account_audit'];
    const before = Object.fromEntries(names.map(name => [name, db.prepare(`SELECT * FROM ${name}`).all()]));
    const store = new AccountStore(db, { now: () => NOW });
    for (const name of names) {
      const rows = db.prepare(`SELECT * FROM ${name}`).all();
      if (options.friendship === false && name === 'account_invites') rows.forEach(row => { delete row.grant_tier; });
      if (name === 'accounts') before[name].forEach(row => Object.assign(row, {
        status: 'active', deleted_at: null, public_name: null, hide_signature: 0, identity_revision: 1,
      }));
      assert.deepEqual(rows, before[name], name);
    }
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.equal(db.prepare('PRAGMA legacy_alter_table').get().legacy_alter_table, 0);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(store.authenticate(HISTORICAL_TOKEN).id, 'existing-id');
    assert.equal(db.prepare('SELECT extra_profile FROM account_name_view').get().extra_profile, 'custom-value');
    assert.equal(db.prepare('SELECT extra_distribution FROM invitation_view').get().extra_distribution, 'custom-invite');
    for (const name of ['account_custom_name_idx', 'invite_custom_tier_idx', 'account_custom_update']) {
      assert.ok(db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(name), name);
    }
    db.prepare('UPDATE accounts SET extra_profile = ? WHERE id = ?').run('updated-profile', 'existing-id');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_audit').get().n, 2);
    const dev = await developer(store);
    const invitation = store.createInvite(dev.account.id, { tier: 'tavern_founder' });
    const upgraded = await store.redeemInvite('existing-id', invitation.code);
    assert.equal(upgraded.inviteTier, options.founder ? 'founder' : 'tavern_founder');
    assert.equal(upgraded.inviteLimit, options.founder ? 600 : 108);
    const promotion = store.createInvite(dev.account.id, { tier: 'zoo_promoter' });
    assert.equal((await store.redeemInvite('existing-id', promotion.code)).inviteLimit, upgraded.inviteLimit + 100);
    const schemas = db.prepare("SELECT name,sql FROM sqlite_master WHERE type = 'table' AND name IN ('accounts','account_invites') ORDER BY name").all();
    new AccountStore(db, { now: () => NOW });
    assert.deepEqual(db.prepare("SELECT name,sql FROM sqlite_master WHERE type = 'table' AND name IN ('accounts','account_invites') ORDER BY name").all(), schemas);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  });
}

test('failed founder-era tier migration rolls back both tables, retains credentials and restores PRAGMA settings', t => {
  const db = oldDatabase();
  t.after(() => db.close());
  db.exec('CREATE TABLE account_invites_founder_migration(sentinel TEXT)');
  const schemas = db.prepare("SELECT name,sql FROM sqlite_master WHERE type = 'table' AND name IN ('accounts','account_invites') ORDER BY name").all();
  const accounts = db.prepare('SELECT * FROM accounts').all();
  const invitations = db.prepare('SELECT * FROM account_invites').all();
  assert.throws(() => new AccountStore(db), /already exists/);
  assert.deepEqual(db.prepare("SELECT name,sql FROM sqlite_master WHERE type = 'table' AND name IN ('accounts','account_invites') ORDER BY name").all(), schemas);
  assert.deepEqual(db.prepare('SELECT * FROM accounts').all(), accounts);
  assert.deepEqual(db.prepare('SELECT * FROM account_invites').all(), invitations);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'accounts_founder_migration'").get(), undefined);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.equal(db.prepare('PRAGMA legacy_alter_table').get().legacy_alter_table, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_sessions').get().n, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.exec('DROP TABLE account_invites_founder_migration');
  assert.equal(new AccountStore(db, { now: () => NOW }).authenticate(HISTORICAL_TOKEN).id, 'existing-id');
});
