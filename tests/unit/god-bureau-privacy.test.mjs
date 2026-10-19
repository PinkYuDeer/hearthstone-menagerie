import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';

const PASSWORD = 'God-Bureau-Privacy!2026';
const NOW = Date.UTC(2026, 9, 18, 12);
const PUBLIC = { hideStats: false, hideAchievements: false, hideGodBureau: false };
const ownerSettings = (hideGodBureau, other = {}) => ({ ...PUBLIC, ...other, hideGodBureau });
const newStore = db => new AccountStore(db, { now: () => NOW });
const service = (name, count, prefix = name) => Array.from({ length: count }, (_, index) => ({
  name, roomId: `${prefix}-${index}`, round: 1, role: index % 2 ? 'auxiliary' : 'god',
  earnedAt: new Date(NOW - (count - index) * 60000).toISOString(),
}));

async function populate(db, names) {
  db.exec('PRAGMA foreign_keys = ON');
  const accounts = newStore(db);
  const developer = await accounts.register({ name: '隐私测试开发者#1001', password: PASSWORD,
    inviteCode: accounts.bootstrapInvite().code });
  const users = [];
  for (const name of names) {
    const user = await accounts.register({ name, password: PASSWORD,
      inviteCode: accounts.createInvite(developer.account.id, { tier: 'ordinary' }).code });
    accounts.grantTutorialAchievement(user.account.id, 'judge');
    users.push(user);
  }
  return { accounts, users, developer };
}

async function fixture(t, names = ['隐身上帝#2001']) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { db, ...await populate(db, names) };
}

test('bureau visibility defaults public and legacy privacy updates preserve the saved bureau preference', async t => {
  const { accounts, users: [user, other] } = await fixture(t, ['隐身上帝#2001', '公开上帝#2002']);
  assert.deepEqual(user.account.privacy, PUBLIC);
  assert.equal(accounts.profile(user.account.id).privacy.hideGodBureau, false);
  assert.deepEqual(accounts.updatePrivacy(user.account.id, ownerSettings(true)).privacy, ownerSettings(true));
  assert.deepEqual(accounts.authenticate(user.token).privacy, ownerSettings(true));

  const updated = accounts.updatePrivacy(user.account.id, { hideStats: true, hideAchievements: true });
  assert.deepEqual(updated.privacy, { hideStats: true, hideAchievements: true, hideGodBureau: true });
  assert.deepEqual(accounts.profile(other.account.id).privacy, PUBLIC);
  assert.equal(accounts.godBureau().judges.some(judge => judge.name === user.account.name), false);

  accounts.updatePrivacy(user.account.id, ownerSettings(false, { hideStats: true, hideAchievements: true }));
  assert.deepEqual(accounts.profile(user.account.id).privacy, { hideStats: true, hideAchievements: true, hideGodBureau: false });
  assert.equal(accounts.godBureau().judges.some(judge => judge.name === user.account.name), true);
  accounts.updatePrivacy(user.account.id, { hideStats: false, hideAchievements: false });
  assert.deepEqual(accounts.profile(user.account.id).privacy, PUBLIC);
});

test('bureau visibility accepts only booleans and invalid updates leave all preferences unchanged', async t => {
  const { db, accounts, users: [user] } = await fixture(t);
  accounts.updatePrivacy(user.account.id, ownerSettings(true, { hideStats: true }));
  const before = db.prepare('SELECT * FROM accounts WHERE id = ?').get(user.account.id);
  for (const hideGodBureau of [undefined, null, 0, 1, 'false', 'true', [], {}]) {
    assert.throws(() => accounts.updatePrivacy(user.account.id, { ...PUBLIC, hideGodBureau }),
      { status: 400, code: 'PRIVACY_INVALID' });
    assert.deepEqual(db.prepare('SELECT * FROM accounts WHERE id = ?').get(user.account.id), before);
  }
  assert.throws(() => accounts.updatePrivacy('missing-account', ownerSettings(true)), { status: 401, code: 'AUTH_REQUIRED' });
  assert.throws(() => db.prepare('UPDATE accounts SET privacy_hide_god_bureau = 2 WHERE id = ?').run(user.account.id),
    /CHECK constraint failed/);
  assert.throws(() => db.prepare('UPDATE accounts SET privacy_hide_god_bureau = NULL WHERE id = ?').run(user.account.id),
    /NOT NULL constraint failed/);
});

test('hiding a judge immediately removes their search, tier, summary and pagination contribution and restoring is complete', async t => {
  const names = Array.from({ length: 21 }, (_, index) => `隐私裁判${String(index + 1).padStart(2, '0')}#3000`);
  const { accounts, users } = await fixture(t, names);
  accounts.grantGodService([...service(names[0], 5), ...service(names[1], 2)]);
  const full = accounts.godBureau();
  assert.deepEqual(full.summary, { qualifiedJudges: 21, totalTournaments: 7 });
  assert.deepEqual(full.pagination, { page: 1, pageSize: 20, totalItems: 21, totalPages: 2 });
  assert.equal(accounts.godBureau({ page: 2 }).judges.length, 1);
  assert.equal(full.judges[0].name, names[0]);

  accounts.updatePrivacy(users[0].account.id, ownerSettings(true));
  const hidden = accounts.godBureau({ page: 99 });
  assert.deepEqual(hidden.summary, { qualifiedJudges: 20, totalTournaments: 2 });
  assert.deepEqual(hidden.pagination, { page: 1, pageSize: 20, totalItems: 20, totalPages: 1 });
  assert.equal(hidden.judges.length, 20);
  assert.equal(hidden.judges[0].name, names[1]);
  assert.equal(JSON.stringify(hidden).includes(names[0]), false);
  assert.equal(JSON.stringify(hidden).includes('hideGodBureau'), false);
  for (const options of [{ search: names[0] }, { search: '隐私裁判01' }, { level: 'god_service_junior' },
    { search: names[0], sort: 'recent' }]) {
    const filtered = accounts.godBureau(options);
    assert.deepEqual(filtered.judges, []);
    assert.deepEqual(filtered.summary, hidden.summary);
    assert.deepEqual(filtered.pagination, { page: 1, pageSize: 20, totalItems: 0, totalPages: 1 });
  }
  assert.equal(accounts.godBureau({ sort: 'recent' }).judges.some(judge => judge.name === names[0]), false);
  const history = { rooms: [{ id: 'hidden-history', rounds: [{ number: 1,
    confirmedAt: new Date(NOW).toISOString(), godResult: { judgeName: names[0], finalScore: 0 },
    referees: [{ name: names[0], role: 'god' }], results: [{ name: names[0], finalScore: 3 }] }] }] };
  assert.equal(accounts.godBureau({}, history).judges.some(judge => judge.name === names[0]), false);
  assert.deepEqual(accounts.godBureau({}, history).summary, hidden.summary);

  accounts.updatePrivacy(users[0].account.id, ownerSettings(false));
  assert.deepEqual(accounts.godBureau(), full);
  assert.equal(accounts.godBureau({ search: names[0] }).judges[0].completedTournaments, 5);
  assert.equal(accounts.godBureau({ level: 'god_service_junior' }).judges[0].name, names[0]);
});

test('bureau hiding preserves public profiles, certification, achievements, service records and divine office settings', async t => {
  const { db, accounts, users: [user] } = await fixture(t);
  accounts.grantTutorialAchievement(user.account.id, 'player');
  accounts.grantGodService(service(user.account.name, 5));
  accounts.updateDivineOffice(user.account.id, { status: 'ready',
    weekly: Array.from({ length: 7 }, (_, index) => ({ day: index + 1,
      available: index ? [] : [{ start: '18:00', end: '20:00' }], quiet: [] })) });
  accounts.setAchievementVisibility(user.account.id, 'god_service_junior', true);
  const profileBefore = accounts.profile(user.account.id);
  const publicBefore = accounts.publicProfile(user.account.name);
  const statsBefore = accounts.achievementStats();
  const ledgerBefore = db.prepare('SELECT * FROM account_god_service ORDER BY room_id,round_number,name').all();
  const achievementPrivacyBefore = db.prepare('SELECT * FROM account_achievement_privacy WHERE account_id = ?').all(user.account.id);
  accounts.updatePrivacy(user.account.id, ownerSettings(true));
  const profileAfter = accounts.profile(user.account.id);
  assert.deepEqual(profileAfter, { ...profileBefore, privacy: { ...profileBefore.privacy, hideGodBureau: true } });
  assert.deepEqual(accounts.publicProfile(user.account.name), publicBefore);
  assert.equal(Object.hasOwn(accounts.publicProfile(user.account.name).privacy, 'hideGodBureau'), false);
  assert.deepEqual(accounts.achievementStats(), statsBefore);
  assert.deepEqual(db.prepare('SELECT * FROM account_god_service ORDER BY room_id,round_number,name').all(), ledgerBefore);
  assert.deepEqual(db.prepare('SELECT * FROM account_achievement_privacy WHERE account_id = ?').all(user.account.id), achievementPrivacyBefore);
  assert.equal(accounts.authenticate(user.token).canJudge, true);
  assert.deepEqual(accounts.godBureau().judges, []);
  accounts.updatePrivacy(user.account.id, ownerSettings(false));
  assert.deepEqual(accounts.profile(user.account.id), profileBefore);
  assert.deepEqual(accounts.godBureau().judges[0].divineOffice, profileBefore.divineOffice);
});

test('old file databases migrate once with public defaults and bureau preferences survive connection restarts', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'zoo-god-bureau-privacy-'));
  const path = join(directory, 'accounts.sqlite');
  let db = new DatabaseSync(path);
  t.after(() => { db?.close(); rmSync(directory, { recursive: true, force: true }); });
  let { accounts, users: [user] } = await populate(db, ['迁移上帝#4001']);
  accounts.grantGodService(service(user.account.name, 5));
  accounts.setAchievementVisibility(user.account.id, 'god_service_junior', true);
  accounts.updatePrivacy(user.account.id, { hideStats: true, hideAchievements: true });
  const profileBefore = accounts.profile(user.account.id);
  const credentialsBefore = db.prepare('SELECT password_hash,management_password_hash,redeemed_invite_id FROM accounts WHERE id = ?').get(user.account.id);
  const invitesBefore = db.prepare('SELECT * FROM account_invites ORDER BY id').all();
  const serviceBefore = db.prepare('SELECT * FROM account_god_service ORDER BY room_id').all();
  db.exec('ALTER TABLE accounts DROP COLUMN privacy_hide_god_bureau');
  db.close();
  db = new DatabaseSync(path);
  accounts = newStore(db);
  assert.deepEqual(accounts.profile(user.account.id), profileBefore);
  assert.equal(accounts.authenticate(user.token).id, user.account.id);
  assert.deepEqual(db.prepare('SELECT password_hash,management_password_hash,redeemed_invite_id FROM accounts WHERE id = ?').get(user.account.id), credentialsBefore);
  assert.deepEqual(db.prepare('SELECT * FROM account_invites ORDER BY id').all(), invitesBefore);
  assert.deepEqual(db.prepare('SELECT * FROM account_god_service ORDER BY room_id').all(), serviceBefore);
  assert.equal(accounts.godBureau().judges[0].name, user.account.name);
  assert.equal(db.prepare('SELECT privacy_hide_god_bureau FROM accounts WHERE id = ?').get(user.account.id).privacy_hide_god_bureau, 0);
  accounts.updatePrivacy(user.account.id, ownerSettings(true, { hideStats: true, hideAchievements: true }));
  db.close();
  db = new DatabaseSync(path);
  accounts = newStore(db);
  assert.deepEqual(accounts.authenticate(user.token).privacy, { hideStats: true, hideAchievements: true, hideGodBureau: true,
    hiddenAchievementIds: ['god_service_junior'] });
  assert.deepEqual(accounts.godBureau().summary, { qualifiedJudges: 0, totalTournaments: 0 });
  assert.deepEqual(accounts.godBureau({ search: user.account.name }).judges, []);
  assert.equal(db.prepare('PRAGMA table_info(accounts)').all().filter(column => column.name === 'privacy_hide_god_bureau').length, 1);
  assert.deepEqual(newStore(db).profile(user.account.id), accounts.profile(user.account.id));
  accounts.updatePrivacy(user.account.id, ownerSettings(false, { hideStats: true, hideAchievements: true }));
  assert.deepEqual(accounts.profile(user.account.id), profileBefore);
  assert.deepEqual(accounts.godBureau().summary, { qualifiedJudges: 1, totalTournaments: 5 });
});
