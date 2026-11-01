import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore, INVITE_TIERS } from '../../lib/accounts.mjs';

const PASSWORD = '创始人的安全密码-12345';
const NOW = Date.parse('2026-10-12T08:00:00Z');
const HISTORICAL_TOKEN = 's'.repeat(43);
const hash = value => createHash('sha256').update(value).digest('hex');
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const store = new AccountStore(db, { now: () => NOW });
  return { db, store };
}
async function developer(store) {
  return store.register({ name: '开发者#1000', password: PASSWORD, inviteCode: store.bootstrapInvite().code });
}
async function register(store, issuer, tier, name) {
  const invite = store.createInvite(issuer.account.id, { tier });
  const result = await store.register({ name, password: PASSWORD, inviteCode: invite.code });
  return { ...result, invite };
}
const errorCode = code => error => error.code === code;

test('founder registration grants 500 ordinary invitations and its achievement without developer privileges', async t => {
  const { db, store } = fixture();
  t.after(() => db.close());
  const dev = await developer(store);
  const founder = await register(store, dev, 'founder', '创始人#1001');
  assert.equal(INVITE_TIERS.founder.label, '动物园玩法创始人');
  assert.equal(founder.account.inviteTier, 'founder');
  assert.equal(founder.account.inviteLimit, 500);
  assert.equal(founder.account.remaining, 500);
  assert.equal(founder.account.achievements.find(item => item.id === 'founder').title, '动物园玩法创始人');
  assert.match(founder.welcome, /动物园玩法创始人/);
  for (const tier of ['founder', 'developer', 'management', 'sponsor', 'beta', 'friendship']) {
    assert.throws(() => store.createInvite(founder.account.id, { tier }), errorCode('INVITE_FORBIDDEN'));
  }
  assert.throws(() => store.listInvites(founder.account.id, { scope: 'all' }), errorCode('INVITE_FORBIDDEN'));
  const ordinary = store.createInvite(founder.account.id, { expiresAt: null });
  assert.equal(ordinary.tier, 'ordinary');
  assert.equal(Date.parse(ordinary.expiresAt), NOW + 7 * 86400000);
  assert.throws(() => store.revokeInvite(founder.account.id, dev.account.redeemedInviteId ?? 'another-account-invite'), errorCode('INVITE_NOT_FOUND'));
  assert.equal(store.authenticate(founder.token).inviteTier, 'founder');
});

test('founder quota stops at 500, refunds revoked invitations once, and remains consumed across restart', async t => {
  const { db, store } = fixture();
  t.after(() => db.close());
  const dev = await developer(store);
  const founder = await register(store, dev, 'founder', '创始人#1002');
  let first;
  for (let index = 0; index < 500; index++) {
    const invitation = store.createInvite(founder.account.id);
    if (!first) first = invitation;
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

test('existing identities stack once with founder, and developer remains the highest identity', async t => {
  const { db, store } = fixture();
  t.after(() => db.close());
  const dev = await developer(store);
  const account = await register(store, dev, 'management', '兼任创始人#1003');
  store.createInvite(account.account.id);
  const founder = store.createInvite(dev.account.id, { tier: 'founder' });
  const profile = await store.redeemInvite(account.account.id, founder.code);
  assert.equal(profile.inviteTier, 'founder');
  assert.equal(profile.inviteLimit, 508);
  assert.equal(profile.remaining, 507);
  assert.deepEqual(new Set(profile.achievements.map(item => item.id)), new Set(['management', 'founder']));
  const duplicate = store.createInvite(dev.account.id, { tier: 'founder' });
  await assert.rejects(store.redeemInvite(account.account.id, duplicate.code), errorCode('INVITE_NOT_UPGRADE'));
  assert.equal(store.listInvites(dev.account.id).find(item => item.id === duplicate.id).status, 'active');
  const developerGrant = store.createInvite(dev.account.id, { tier: 'developer' });
  const upgraded = await store.redeemInvite(account.account.id, developerGrant.code);
  assert.equal(upgraded.inviteTier, 'developer');
  assert.equal(upgraded.inviteLimit, null);
});

test('revoking founder grant removes its quota and achievement while retaining account and other grants', async t => {
  const { db, store } = fixture();
  t.after(() => db.close());
  const dev = await developer(store);
  const account = await register(store, dev, 'beta', '撤回创始人#1004');
  const founder = store.createInvite(dev.account.id, { tier: 'founder' });
  await store.redeemInvite(account.account.id, founder.code);
  store.revokeInvite(dev.account.id, founder.id);
  const profile = store.profile(account.account.id);
  assert.equal(profile.inviteTier, 'beta');
  assert.equal(profile.inviteLimit, 2);
  assert.equal(profile.achievements.some(item => item.id === 'founder'), false);
  assert.ok(store.authenticate(account.token));
});

function oldDatabase({ friendship = true } = {}) {
  const db = new DatabaseSync(':memory:');
  const source = readFileSync(new URL('../../lib/accounts.mjs', import.meta.url), 'utf8');
  let schema = /db\.exec\(`(\s*CREATE TABLE IF NOT EXISTS accounts[\s\S]*?)`\);/.exec(source)[1]
    .replaceAll(",'founder'", '');
  if (!friendship) schema = schema.replace(/,\s*grant_tier TEXT CHECK\(grant_tier IS NULL OR grant_tier = 'friendship'\)/, '');
  db.exec(schema);
  db.exec(`PRAGMA foreign_keys = ON;
    ALTER TABLE accounts ADD COLUMN extra_profile TEXT NOT NULL DEFAULT 'preserved';
    ALTER TABLE account_invites ADD COLUMN extra_distribution TEXT NOT NULL DEFAULT 'retained';
    CREATE INDEX account_custom_name_idx ON accounts(name,extra_profile);
    CREATE INDEX invite_custom_tier_idx ON account_invites(tier,extra_distribution);
    CREATE TABLE account_audit(account_id TEXT REFERENCES accounts(id),note TEXT);
    CREATE TRIGGER account_custom_update AFTER UPDATE OF extra_profile ON accounts BEGIN
      INSERT INTO account_audit(account_id,note) VALUES(NEW.id,NEW.extra_profile);
    END;
    CREATE VIEW account_name_view AS SELECT id,name,extra_profile FROM accounts;
  `);
  const stamp = new Date(NOW).toISOString();
  const secret = `scrypt$${'a'.repeat(32)}$${'b'.repeat(64)}`;
  db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,invite_tier,
    redeemed_invite_id,created_at,updated_at,extra_profile) VALUES(?,?,?,?,?,?,?,?,?)`)
    .run('existing-id', '旧玩家#1234', secret, secret.replaceAll('b', 'c'), 'management', 'existing-invite', stamp, stamp, 'custom-value');
  db.prepare(`INSERT INTO account_invites(id,code,code_digest,tier,redeemed_by,created_at,redeemed_at,extra_distribution)
    VALUES(?,?,?,?,?,?,?,?)`).run('existing-invite', 'EXISTING-CODE', hash('EXISTING-CODE'), 'management', 'existing-id', stamp, stamp, 'custom-invite');
  db.prepare('INSERT INTO account_sessions VALUES(?,?,?,?)').run(hash(HISTORICAL_TOKEN), 'existing-id', stamp, new Date(NOW + 86400000).toISOString());
  db.prepare('INSERT INTO account_legacy_tokens VALUES(?,?)').run(hash('legacy-token'), 'existing-id');
  db.prepare('INSERT INTO account_achievements VALUES(?,?,?)').run('existing-id', 'management', stamp);
  db.prepare('INSERT INTO account_invite_rewards VALUES(?,?,?,?,?,?,?)').run('existing-id', 'topic_author', 'topic-id', 'topic-id', '旧议题', 3, stamp);
  db.prepare('INSERT INTO account_audit VALUES(?,?)').run('existing-id', 'existing-audit');
  return db;
}

for (const friendship of [true, false]) {
  test(`old ${friendship ? 'friendship' : 'pre-friendship'} schema migrates founder transactionally without losing data or references`, async t => {
    const db = oldDatabase({ friendship });
    t.after(() => db.close());
    const names = ['accounts', 'account_invites', 'account_sessions', 'account_legacy_tokens', 'account_achievements', 'account_invite_rewards', 'account_audit'];
    const before = Object.fromEntries(names.map(name => [name, db.prepare(`SELECT * FROM ${name}`).all()]));
    const store = new AccountStore(db, { now: () => NOW });
    for (const name of names) {
      const rows = db.prepare(`SELECT * FROM ${name}`).all();
      if (!friendship && name === 'account_invites') rows.forEach(row => { delete row.grant_tier; });
      if (name === 'accounts') before[name].forEach(row => Object.assign(row, {
        status: 'active', deleted_at: null, public_name: null, hide_signature: 0, identity_revision: 1,
      }));
      if (name === 'account_invite_rewards') before[name].forEach(row => { row.amount = 1; });
      assert.deepEqual(rows, before[name], name);
    }
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(store.authenticate(HISTORICAL_TOKEN).id, 'existing-id');
    assert.equal(db.prepare('SELECT extra_profile FROM account_name_view').get().extra_profile, 'custom-value');
    for (const name of ['account_custom_name_idx', 'invite_custom_tier_idx', 'account_custom_update']) {
      assert.ok(db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(name), name);
    }
    db.prepare('UPDATE accounts SET extra_profile = ? WHERE id = ?').run('updated-profile', 'existing-id');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_audit').get().n, 2);
    const dev = await developer(store);
    const invitation = store.createInvite(dev.account.id, { tier: 'founder' });
    const upgraded = await store.redeemInvite('existing-id', invitation.code);
    assert.equal(upgraded.inviteTier, 'founder');
    assert.equal(upgraded.inviteLimit, 509);
    new AccountStore(db, { now: () => NOW });
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  });
}

test('a failed table rebuild rolls back all originals and restores foreign-key enforcement', t => {
  const db = oldDatabase();
  t.after(() => db.close());
  db.exec('CREATE TABLE account_invites_founder_migration(sentinel TEXT)');
  const before = db.prepare("SELECT name,sql FROM sqlite_master WHERE type = 'table' AND name IN ('accounts','account_invites') ORDER BY name").all();
  assert.throws(() => new AccountStore(db), /already exists/);
  assert.deepEqual(db.prepare("SELECT name,sql FROM sqlite_master WHERE type = 'table' AND name IN ('accounts','account_invites') ORDER BY name").all(), before);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'accounts_founder_migration'").get(), undefined);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.equal(db.prepare('PRAGMA legacy_alter_table').get().legacy_alter_table, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_sessions').get().n, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.exec('DROP TABLE account_invites_founder_migration');
  assert.equal(new AccountStore(db, { now: () => NOW }).authenticate(HISTORICAL_TOKEN).id, 'existing-id');
});
