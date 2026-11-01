import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { createAccountHttp } from '../../lib/account-http.mjs';

const PASSWORD = 'Privacy-Unit-Test!2026';
const PUBLIC = { hideStats: false, hideAchievements: false, hideGodBureau: false };

async function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const accounts = new AccountStore(db);
  const invite = accounts.bootstrapInvite();
  const user = await accounts.register({ name: '隐私测试#1234', password: PASSWORD, inviteCode: invite.code });
  accounts.grantTutorialAchievement(user.account.id, 'judge');
  accounts.recordDiscussionRewards([{ kind: 'topic_author', sourceId: 'privacy-topic', topicId: 'privacy-topic', title: '隐私议题', name: user.account.name }]);
  return { db, accounts, user };
}

test('privacy defaults to public and hiding achievements keeps public certifications, owner data and judge permission intact', async t => {
  const { accounts, user } = await fixture(t);
  assert.deepEqual(user.account.privacy, PUBLIC);
  const hidden = accounts.updatePrivacy(user.account.id, { hideStats: true, hideAchievements: true });
  assert.deepEqual(hidden.privacy, { hideStats: true, hideAchievements: true, hideGodBureau: false });
  assert.ok(hidden.achievements.some(item => item.id === 'judge_tutorial'));
  assert.equal(hidden.canJudge, true);
  assert.equal(hidden.collaborationStats.topicAdoptionCount, 1);
  assert.deepEqual(accounts.authenticate(user.token).privacy, hidden.privacy);
  assert.deepEqual(accounts.publicProfile(user.account.name), {
    id: user.account.id, name: user.account.name, createdAt: user.account.createdAt, privacy: { hideStats: true, hideAchievements: true },
    tutorialVersions: hidden.tutorialVersions, tutorialCompletions: hidden.tutorialCompletions,
    judgeCertificate: hidden.judgeCertificate, hasJudgeCertification: true, canJudge: true,
    achievements: [hidden.achievements.find(item => item.id === 'judge_tutorial')],
  });
  accounts.updatePrivacy(user.account.id, PUBLIC);
  const visible = accounts.publicProfile(user.account.name);
  assert.ok(visible.achievements.some(item => item.id === 'co_creator'));
  assert.equal(visible.inviteLabel, '网站开发者');
  assert.ok(!Object.hasOwn(visible, 'collaborationStats'));
});

test('hidden achievements disclose only earned tutorial certifications and do not invent missing results', async t => {
  const { accounts, user } = await fixture(t);
  accounts.grantTutorialAchievement(user.account.id, 'player');
  accounts.updatePrivacy(user.account.id, { hideStats: false, hideAchievements: true });
  const profile = accounts.publicProfile(user.account.name);
  assert.deepEqual(profile.achievements.map(item => item.id).sort(), ['judge_tutorial', 'player_tutorial']);
  for (const achievement of profile.achievements) {
    assert.deepEqual(Object.keys(achievement).sort(), ['earnedAt', 'id', 'title']);
    assert.equal(achievement.earnedAt, accounts.profile(user.account.id).achievements.find(item => item.id === achievement.id).earnedAt);
  }
  assert.ok(!Object.hasOwn(profile, 'inviteLabel'));
  const invite = accounts.createInvite(user.account.id, { tier: 'sponsor' });
  const uncertified = await accounts.register({ name: '尚未认证#2345', password: PASSWORD, inviteCode: invite.code });
  accounts.updatePrivacy(uncertified.account.id, { hideStats: false, hideAchievements: true });
  assert.deepEqual(accounts.publicProfile(uncertified.account.name).achievements, []);
});

test('public tutorial metadata excludes unearned pending passes even when other certificates are public', async t => {
  const { accounts, user } = await fixture(t);
  const invite = accounts.createInvite(user.account.id);
  const pending = await accounts.register({ name: '待核验学员#4567', password: PASSWORD, inviteCode: invite.code });
  for (const mode of ['player', 'judge']) accounts.recordTutorialPass(pending.account.id, mode);
  accounts.grantTutorialAchievement(pending.account.id, 'player');
  const owner = accounts.profile(pending.account.id);
  assert.equal(owner.tutorialCompletions.judge.version, 1);
  for (const hideAchievements of [false, true]) {
    accounts.updatePrivacy(pending.account.id, { hideStats: false, hideAchievements });
    const profile = accounts.publicProfile(pending.account.name);
    assert.deepEqual(profile.tutorialCompletions, { player: owner.tutorialCompletions.player });
    assert.equal(profile.hasJudgeCertification, false);
    assert.equal(profile.canJudge, false);
    for (const field of ['completedVersion', 'completedAt', 'versionGap', 'expiresAtVersion']) {
      assert.equal(profile.judgeCertificate[field], null, field);
    }
  }
});

test('privacy validates both boolean fields without changing existing settings or another account', async t => {
  const { accounts, user } = await fixture(t);
  for (const invalid of [undefined, null, true, [], {}, { hideStats: true },
    { hideStats: 'false', hideAchievements: false }, { hideStats: false, hideAchievements: 1 }]) {
    assert.throws(() => accounts.updatePrivacy(user.account.id, invalid), { status: 400, code: 'PRIVACY_INVALID' });
    assert.deepEqual(accounts.profile(user.account.id).privacy, PUBLIC);
  }
  assert.throws(() => accounts.updatePrivacy('unknown-account', PUBLIC), { status: 401, code: 'AUTH_REQUIRED' });
  assert.deepEqual(accounts.profile(user.account.id).privacy, PUBLIC);
});

test('old databases acquire public defaults without losing passwords, invitations, achievements or sessions', async t => {
  const { db, accounts, user } = await fixture(t);
  const before = db.prepare('SELECT password_hash,management_password_hash,redeemed_invite_id FROM accounts WHERE id = ?').get(user.account.id);
  const achievementCount = accounts.profile(user.account.id).achievements.length;
  db.exec('ALTER TABLE accounts DROP COLUMN privacy_hide_stats; ALTER TABLE accounts DROP COLUMN privacy_hide_achievements');
  const migrated = new AccountStore(db);
  assert.deepEqual(migrated.profile(user.account.id).privacy, PUBLIC);
  assert.deepEqual(db.prepare('SELECT password_hash,management_password_hash,redeemed_invite_id FROM accounts WHERE id = ?').get(user.account.id), before);
  assert.equal(migrated.profile(user.account.id).achievements.length, achievementCount);
  assert.equal(migrated.authenticate(user.token).id, user.account.id);
  migrated.updatePrivacy(user.account.id, { hideStats: true, hideAchievements: false });
  const restarted = new AccountStore(db);
  assert.deepEqual(restarted.profile(user.account.id).privacy, { hideStats: true, hideAchievements: false, hideGodBureau: false });
  assert.ok(restarted.publicProfile(user.account.name).achievements.length > 0);
  assert.throws(() => db.prepare('UPDATE accounts SET privacy_hide_stats = 2 WHERE id = ?').run(user.account.id), /CHECK constraint failed/);
});

test('hidden public statistics skip computation, including when viewing your own public URL', async () => {
  let statsCalls = 0, result;
  const profile = { name: '本人#1234', privacy: { hideStats: true, hideAchievements: false } };
  const http = createAccountHttp({
    accounts: { publicProfile: () => profile }, engine: {},
    stats() { statsCalls++; return { summary: { totalScore: 4 } }; },
    json(response, status, payload) { result = { status, payload }; },
  });
  const headers = {};
  const response = { setHeader(key, value) { headers[key] = value; } };
  const request = { method: 'GET', account: { name: profile.name }, headers: {} };
  const url = new URL('/api/profile/stats?name=' + encodeURIComponent(profile.name), 'http://localhost');
  assert.equal(await http.handle(request, response, url), true);
  assert.equal(statsCalls, 0);
  assert.deepEqual(result, { status: 200, payload: { hidden: true } });
  assert.equal(headers['Cache-Control'], 'private, no-store');
  profile.privacy.hideStats = false;
  await http.handle(request, response, url);
  assert.equal(statsCalls, 1);
  assert.deepEqual(result.payload, { summary: { totalScore: 4 } });
});
