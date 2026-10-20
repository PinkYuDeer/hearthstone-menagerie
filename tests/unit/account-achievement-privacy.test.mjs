import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { createAccountHttp } from '../../lib/account-http.mjs';

const PASSWORD = 'Achievement-Privacy-Test!2026';

async function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const accounts = new AccountStore(db);
  const developerInvite = accounts.bootstrapInvite();
  const developer = await accounts.register({ name: '隐藏测试开发者#1001', password: PASSWORD, inviteCode: developerInvite.code });
  const sponsorInvite = accounts.createInvite(developer.account.id, { tier: 'sponsor' });
  const user = await accounts.register({ name: '逐项隐藏测试#1002', password: PASSWORD, inviteCode: sponsorInvite.code });
  accounts.grantTutorialAchievement(user.account.id, 'player');
  accounts.recordDiscussionRewards([{ kind: 'topic_author', sourceId: 'privacy-achievement-topic', topicId: 'privacy-achievement-topic', title: '逐项隐藏', name: user.account.name }]);
  return { db, accounts, user };
}

test('explicit achievement visibility keeps tutorial certifications public while the owner keeps editable IDs', async t => {
  const { accounts, user } = await fixture(t);
  assert.equal(accounts.profile(user.account.id).privacy.hiddenAchievementIds, undefined);
  for (const id of ['sponsor', 'co_creator']) {
    const result = accounts.setAchievementVisibility(user.account.id, id, true);
    assert.ok(result.privacy.hiddenAchievementIds.includes(id));
  }
  const owner = accounts.profile(user.account.id);
  assert.deepEqual(owner.privacy.hiddenAchievementIds, ['co_creator', 'sponsor']);
  assert.deepEqual(owner.hiddenAchievementIds, owner.privacy.hiddenAchievementIds);
  assert.deepEqual(new Set(owner.achievements.map(item => item.id)), new Set(['sponsor', 'player_tutorial', 'co_creator']));
  const publicProfile = accounts.publicProfile(user.account.name);
  assert.deepEqual(publicProfile.achievements.map(item => item.id), ['player_tutorial']);
  assert.equal(Object.hasOwn(publicProfile, 'inviteLabel'), false, 'hidden strongest identity must not leak through the header label');

  accounts.updatePrivacy(user.account.id, { hideStats: false, hideAchievements: true });
  assert.deepEqual(accounts.publicProfile(user.account.name).achievements.map(item => item.id), ['player_tutorial']);
});

test('tutorial certifications reject hiding and ignore historical hidden records while allowing cleanup', async t => {
  const { db, accounts, user } = await fixture(t);
  accounts.grantTutorialAchievement(user.account.id, 'judge');
  const certifications = ['judge_tutorial', 'player_tutorial'];
  for (const id of certifications) {
    assert.throws(() => accounts.setAchievementVisibility(user.account.id, id, true), {
      status: 400, code: 'ACHIEVEMENT_ALWAYS_PUBLIC', message: '参赛证书须保持公开，不能隐藏',
    });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM account_achievement_privacy WHERE account_id = ? AND achievement_id = ?')
      .get(user.account.id, id).count, 0);
    db.prepare('INSERT INTO account_achievement_privacy(account_id,achievement_id,hidden_at) VALUES(?,?,?)')
      .run(user.account.id, id, '2026-01-01T00:00:00.000Z');
  }
  accounts.setAchievementVisibility(user.account.id, 'sponsor', true);
  const restarted = new AccountStore(db);
  for (const hideAchievements of [false, true]) {
    restarted.updatePrivacy(user.account.id, { hideStats: false, hideAchievements });
    const owner = restarted.profile(user.account.id);
    assert.deepEqual(owner.privacy.hiddenAchievementIds, ['sponsor']);
    assert.deepEqual(owner.hiddenAchievementIds, ['sponsor']);
    assert.equal(owner.canJudge, true);
    assert.deepEqual(restarted.achievementSummary(owner).medals.filter(item => certifications.includes(item.id)).map(item => item.id).sort(), certifications);
    const visibleIds = restarted.publicProfile(user.account.name).achievements.map(item => item.id);
    assert.deepEqual(visibleIds.filter(id => certifications.includes(id)).sort(), certifications);
    if (hideAchievements) assert.deepEqual(visibleIds.sort(), certifications);
  }
  for (const id of certifications) {
    assert.doesNotThrow(() => restarted.setAchievementVisibility(user.account.id, id, false));
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM account_achievement_privacy WHERE account_id = ? AND achievement_id = ?')
      .get(user.account.id, id).count, 0);
  }
  restarted.setAchievementVisibility(user.account.id, 'sponsor', false);
  assert.equal(restarted.profile(user.account.id).privacy.hiddenAchievementIds, undefined);
  assert.equal(restarted.profile(user.account.id).hiddenAchievementIds, undefined);
});

test('visibility validates earned IDs, supports idempotent unhide, and survives restart and old-table recreation', async t => {
  const { db, accounts, user } = await fixture(t);
  assert.throws(() => accounts.setAchievementVisibility(user.account.id, 'not-earned', true), { code: 'ACHIEVEMENT_NOT_EARNED' });
  assert.doesNotThrow(() => accounts.setAchievementVisibility(user.account.id, 'not-earned', false));
  accounts.setAchievementVisibility(user.account.id, 'sponsor', true);
  const restarted = new AccountStore(db);
  assert.deepEqual(restarted.profile(user.account.id).privacy.hiddenAchievementIds, ['sponsor']);
  assert.deepEqual(restarted.profile(user.account.id).hiddenAchievementIds, ['sponsor']);
  db.exec('DROP TABLE account_achievement_privacy');
  const recreated = new AccountStore(db);
  assert.deepEqual(recreated.profile(user.account.id).privacy.hiddenAchievementIds, undefined);
  assert.ok(recreated.publicProfile(user.account.name).achievements.some(item => item.id === 'sponsor'));
});

test('account HTTP visibility endpoint updates the authenticated account and rejects non-POST requests', async t => {
  const { accounts, user } = await fixture(t);
  let body = { achievementId: 'sponsor', hidden: true };
  let result;
  const headers = {};
  const http = createAccountHttp({
    accounts, engine: {}, staticDirectory: '.', bodyJson: async () => body,
    json: (response, status, payload) => { result = { status, payload }; },
  });
  const response = { setHeader: (key, value) => { headers[key] = value; } };
  const request = { method: 'POST', account: user.account, headers: { host: 'localhost', 'content-type': 'application/json' }, socket: { remoteAddress: '127.0.0.1' } };
  assert.equal(await http.handle(request, response, new URL('/api/account/achievements/visibility', 'http://localhost')), true);
  assert.equal(result.status, 200);
  assert.deepEqual(result.payload.account.privacy.hiddenAchievementIds, ['sponsor']);
  assert.equal(headers['Cache-Control'], 'private, no-store');
  for (const achievementId of ['player_tutorial', 'judge_tutorial']) {
    body = { achievementId, hidden: true };
    await assert.rejects(http.handle(request, response, new URL('/api/account/achievements/visibility', 'http://localhost')), {
      status: 400, code: 'ACHIEVEMENT_ALWAYS_PUBLIC', message: '参赛证书须保持公开，不能隐藏',
    });
    assert.deepEqual(accounts.profile(user.account.id).privacy.hiddenAchievementIds, ['sponsor']);
  }
  request.method = 'GET';
  await assert.rejects(http.handle(request, response, new URL('/api/account/achievements/visibility', 'http://localhost')), error => error.status === 405);
});

