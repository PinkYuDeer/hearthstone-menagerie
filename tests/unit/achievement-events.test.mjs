import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore, INVITE_TIERS, TUTORIAL_ACHIEVEMENTS } from '../../lib/accounts.mjs';
import { GAMEPLAY_ACHIEVEMENTS } from '../../lib/gameplay-achievements.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';
import { COMMEMORATIVE_ACHIEVEMENTS } from '../../lib/commemorative-achievements.mjs';
import { GOD_SERVICE_ACHIEVEMENTS } from '../../lib/god-bureau.mjs';
import { ZOO_CHAIR_ACHIEVEMENTS } from '../../lib/zoo-chair-achievements.mjs';

const PASSWORD = 'Achievement-Events!2026';
const FIRST = '2026-10-12T12:00:00.000Z';
const SECOND = '2026-10-13T12:00:00.000Z';
const MONKEY = 'great_sage_monkey';

async function fixture(t) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  t.after(() => db.close());
  let notifications, fail = false;
  const accounts = new AccountStore(db, { onAchievement: event => {
    notifications.create({ recipientName: event.name, kind: 'system', title: event.achievement.title,
      body: '获得成就', url: '/profile#achievements', eventKey: event.eventKey, dedupePrefix: event.dedupePrefix });
    if (fail) throw new Error('通知失败');
  } });
  notifications = new NotificationStore(db);
  const developer = await accounts.register({ name: '事件开发者#1000', password: PASSWORD,
    inviteCode: accounts.bootstrapInvite().code });
  return { db, accounts, developer, notifications, fail: value => { fail = value; },
    async register(name, tier = 'ordinary') {
      const invite = accounts.createInvite(developer.account.id, { tier });
      return { ...await accounts.register({ name, password: PASSWORD, inviteCode: invite.code }), invite };
    } };
}

function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = work(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

function candidate(user, eventKey, { id = MONKEY, earnedAt = FIRST } = {}) {
  return { name: user.account.name, id, earnedAt, ...(eventKey !== undefined ? { eventKey } : {}) };
}
const badge = (f, user = f.developer, id = MONKEY) => f.accounts.profile(user.account.id).achievements.find(item => item.id === id);
const grant = (f, candidates) => transaction(f.db, () => f.accounts.grantGameplayAchievements(candidates));

test('distinct settlement events count repeats while replay, restart and notifications remain idempotent', async t => {
  const f = await fixture(t), user = f.developer;
  const first = candidate(user, 'room-1:round-1');
  assert.equal(grant(f, [first, first]).length, 1);
  assert.equal(badge(f).count, 1);
  assert.deepEqual(grant(f, [{ ...first, earnedAt: SECOND }]), []);
  assert.deepEqual(grant(f, [candidate(user, 'room-1:round-2', { earnedAt: SECOND })]), []);
  assert.equal(badge(f).count, 2);
  assert.equal(badge(f).earnedAt, FIRST);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_achievement_events').get().count, 2);
  assert.equal(f.notifications.list(user.account.id).items.filter(item => item.title === '齐天大圣').length, 1);
  f.accounts.reconcileAchievementNotifications();
  assert.equal(f.notifications.list(user.account.id).items.filter(item => item.title === '齐天大圣').length, 1);
  const restarted = new AccountStore(f.db);
  assert.equal(restarted.profile(user.account.id).achievements.find(item => item.id === MONKEY).count, 2);
  assert.equal(restarted.publicProfile(user.account.name).achievements.find(item => item.id === MONKEY).count, 2);
  f.accounts.updatePrivacy(user.account.id, { hideStats: false, hideAchievements: true });
  assert.equal(f.accounts.publicProfile(user.account.name).achievements.some(item => item.id === MONKEY), false);
  assert.equal(badge(f).count, 2, 'owner counts remain available when the public profile hides them');
});

test('legacy candidates and old unlock records keep a single fallback without double counting recovered events', async t => {
  const f = await fixture(t), user = f.developer;
  const legacy = candidate(user);
  grant(f, [legacy]);
  assert.deepEqual(grant(f, [{ ...legacy, earnedAt: SECOND }]), []);
  assert.equal(badge(f).count, 1);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_achievement_events').get().count, 0);
  f.db.exec('DROP TABLE account_achievement_events');
  const migrated = new AccountStore(f.db);
  assert.equal(migrated.profile(user.account.id).achievements.find(item => item.id === MONKEY).count, 1);
  transaction(f.db, () => migrated.grantGameplayAchievements([candidate(user, 'recovered:round-1')]));
  assert.equal(badge(f).count, 1, 'a recovered event replaces the fallback rather than adding to it');
  grant(f, [candidate(user, 'recovered:round-2', { earnedAt: SECOND }), legacy]);
  assert.equal(badge(f).count, 2);
  assert.equal(badge(f).earnedAt, FIRST);
});

test('all implemented gameplay definitions accept event awards, while composite and invalid events cannot grant', async t => {
  const f = await fixture(t);
  for (const id of Object.keys(GAMEPLAY_ACHIEVEMENTS).filter(id => id !== 'divine_five_virtues_rooster')) {
    grant(f, [candidate(f.developer, 'catalog-award', { id })]);
    assert.ok(f.db.prepare('SELECT 1 FROM account_achievements WHERE account_id = ? AND tier = ?').get(f.developer.account.id, id));
  }
  for (const eventKey of ['', '  ', null, 3, {}, 'x'.repeat(1001)]) {
    assert.throws(() => grant(f, [{ ...candidate(f.developer, 'invalid-event'), eventKey }]), /事件标识无效/);
  }
  for (const id of ['divine_five_virtues_rooster', 'unknown_achievement', 'toString']) {
    assert.throws(() => grant(f, [candidate(f.developer, 'invalid-type', { id })]), /类型无效/);
  }
});

test('notification failures and later invalid batch entries roll back event rows with unlocks and upgrades', async t => {
  const f = await fixture(t), user = f.developer;
  grant(f, [candidate(user, 'rooster:1', { id: 'true_five_virtues_rooster' })]);
  f.fail(true);
  assert.throws(() => grant(f, [candidate(user, 'rooster:2', { id: 'faux_five_virtues_rooster', earnedAt: SECOND })]), /通知失败/);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_achievement_events').get().count, 1);
  assert.equal(badge(f, user, 'faux_five_virtues_rooster'), undefined);
  assert.equal(badge(f, user, 'divine_five_virtues_rooster'), undefined);
  f.fail(false);
  grant(f, [candidate(user, 'monkey:1')]);
  assert.throws(() => grant(f, [candidate(user, 'monkey:2'), candidate(user, 'invalid', { id: 'invalid' })]), /类型无效/);
  assert.equal(badge(f).count, 1);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_achievement_events WHERE tier = ?').get(MONKEY).count, 1);
});

test('empty statistics cover gameplay, certifications, all identities and co-creator without private account fields', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const stats = new AccountStore(db).achievementStats();
  assert.equal(stats.totalPlayers, 0);
  const expected = [...Object.keys(GAMEPLAY_ACHIEVEMENTS), ...Object.values(TUTORIAL_ACHIEVEMENTS).map(item => item.id),
    ...Object.entries(INVITE_TIERS).filter(([, tier]) => tier.achievement).map(([id]) => id), 'co_creator',
    ...Object.keys(COMMEMORATIVE_ACHIEVEMENTS), ...Object.keys(GOD_SERVICE_ACHIEVEMENTS), ...Object.keys(ZOO_CHAIR_ACHIEVEMENTS)];
  assert.deepEqual(stats.achievements.map(item => item.id).sort(), expected.sort());
  assert.equal(new Set(stats.achievements.map(item => item.id)).size, stats.achievements.length);
  for (const item of stats.achievements) assert.deepEqual(item, { id: item.id, unlockedPlayers: 0, percentage: 0 });
});

test('unlock percentages count registered people once, including private and registered legacy accounts', async t => {
  const f = await fixture(t);
  const privatePlayer = await f.register('匿名成就#1001', 'sponsor');
  const creator = await f.register('匿名创作#1002');
  const unbound = await f.accounts.bindLegacy('未注册历史#1003', ['achievement-unbound-token']);
  const boundLegacy = await f.accounts.bindLegacy('注册历史#1004', ['achievement-bound-token']);
  const registeredLegacy = await f.register(boundLegacy.name);
  assert.equal(f.db.prepare('SELECT is_legacy FROM accounts WHERE id = ?').get(registeredLegacy.account.id).is_legacy, 1);
  grant(f, [candidate(privatePlayer, 'private:1'), candidate(privatePlayer, 'private:2'), candidate(creator, 'creator:1'),
    { name: unbound.name, id: MONKEY, earnedAt: FIRST, eventKey: 'unbound:1' }]);
  f.accounts.grantTutorialAchievement(creator.account.id, 'judge');
  f.accounts.recordDiscussionRewards([
    { kind: 'topic_author', name: creator.account.name, sourceId: 'topic-1', topicId: 'topic-1', title: '采纳议题' },
    { kind: 'topic_author', name: creator.account.name, sourceId: 'topic-2', topicId: 'topic-2', title: '再次采纳' },
    { kind: 'topic_author', name: unbound.name, sourceId: 'topic-3', topicId: 'topic-3', title: '未注册采纳' },
  ]);
  f.accounts.updatePrivacy(privatePlayer.account.id, { hideStats: true, hideAchievements: true });
  f.accounts.updatePrivacy(creator.account.id, { hideStats: true, hideAchievements: true });
  const stats = f.accounts.achievementStats(), byId = new Map(stats.achievements.map(item => [item.id, item]));
  assert.equal(stats.totalPlayers, 4);
  assert.deepEqual(byId.get(MONKEY), { id: MONKEY, unlockedPlayers: 2, percentage: 50 });
  for (const id of ['sponsor', 'developer', 'judge_tutorial', 'co_creator']) {
    assert.deepEqual(byId.get(id), { id, unlockedPlayers: 1, percentage: 25 });
  }
  assert.equal(f.accounts.publicProfile(privatePlayer.account.name).achievements.length, 0);
  assert.deepEqual(Object.keys(stats).sort(), ['achievements', 'totalPlayers']);
  assert.ok(stats.achievements.every(item => Object.keys(item).sort().join(',') === 'id,percentage,unlockedPlayers'));
});

test('identity totals follow revoked and renewed grants without losing retained prerequisite unlocks', async t => {
  const f = await fixture(t), member = await f.register('身份统计#1001', 'sponsor');
  const read = id => f.accounts.achievementStats().achievements.find(item => item.id === id).unlockedPlayers;
  assert.equal(read('sponsor'), 1);
  f.accounts.revokeInvite(f.developer.account.id, member.invite.id);
  assert.equal(read('sponsor'), 0);
  f.db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)').run(member.account.id, 'sponsor', FIRST);
  assert.equal(read('sponsor'), 0, 'stale identity ledger rows with only revoked grants do not count');
  const renewed = f.accounts.createInvite(f.developer.account.id, { tier: 'sponsor' });
  await f.accounts.redeemInvite(member.account.id, renewed.code);
  assert.equal(read('sponsor'), 1);
  const founder = f.accounts.createInvite(f.developer.account.id, { tier: 'founder' });
  await f.accounts.redeemInvite(f.developer.account.id, founder.code);
  assert.equal(read('founder'), 1, 'catalog-hidden identity definitions participate in aggregates');
  assert.equal(read('developer'), 1);
  grant(f, [candidate(member, 'rooster:true', { id: 'true_five_virtues_rooster' }),
    candidate(member, 'rooster:faux', { id: 'faux_five_virtues_rooster', earnedAt: SECOND })]);
  for (const id of ['true_five_virtues_rooster', 'faux_five_virtues_rooster', 'divine_five_virtues_rooster']) assert.equal(read(id), 1);
  assert.equal(f.accounts.profile(member.account.id).achievements.some(item => item.id === 'true_five_virtues_rooster'), false);
});
