import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore, INVITE_TIERS } from '../../lib/accounts.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';
import {
  COMMEMORATIVE_ACHIEVEMENTS,
  COMMEMORATIVE_CAMPAIGN_STATUS,
  commemorativeAchievementEvents,
} from '../../lib/commemorative-achievements.mjs';

const PLAYER_ID = 'beta_cup_20261017_player';
const JUDGE_ID = 'beta_cup_20261017_judge';
const PASSWORD = 'Commemorative-Test!2026';
const CHAMPION = '彩虹丨流星#5519';
const ASSISTANT = 'MMM#5212';
const preview = name => commemorativeAchievementEvents(name ?? null);
const mementos = profile => profile.achievements.filter(item => Object.hasOwn(COMMEMORATIVE_ACHIEVEMENTS, item.id));

async function fixture(t, names = []) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  t.after(() => db.close());
  let notifications, failedRecipient = null;
  const accounts = new AccountStore(db, {
    onAchievement: event => {
      notifications.create({ recipientName: event.name, kind: 'system', title: event.achievement.title,
        body: event.achievement.description || '已获得身份成就。', url: '/profile#achievements',
        eventKey: event.eventKey, dedupePrefix: event.dedupePrefix });
      if (event.name === failedRecipient) throw new Error('Commemorative notification failed');
    },
  });
  notifications = new NotificationStore(db);
  const developer = await accounts.register({ name: '纪念测试开发者#1001', password: PASSWORD,
    inviteCode: accounts.bootstrapInvite().code });
  async function register(name) {
    const invite = accounts.createInvite(developer.account.id, { tier: 'ordinary' });
    return (await accounts.register({ name, password: PASSWORD, inviteCode: invite.code })).account;
  }
  const users = new Map();
  for (const name of names) users.set(name, await register(name));
  return { db, accounts, notifications, users, register,
    failNotificationsFor: name => { failedRecipient = name; } };
}

function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const grant = (f, candidates) => transaction(f.db, () => f.accounts.grantCommemorativeAchievements(candidates));
const ledgerCount = (f, table) => f.db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE tier IN (?,?)`)
  .get(PLAYER_ID, JUDGE_ID).count;

test('published campaign exposes award candidates for startup and registration reconciliation', () => {
  assert.equal(COMMEMORATIVE_CAMPAIGN_STATUS, 'published');
  assert.equal(commemorativeAchievementEvents().length, 20);
  assert.equal(commemorativeAchievementEvents(CHAMPION).length, 1);
});

test('campaign contains exactly sixteen players, four referees and six podium placements', () => {
  const events = preview();
  const players = ['目不转睛啊#5537', '被炸的鱼#5688', '木意#51658', '凤麒先生#5677',
    'Miss#56203', '彩虹丨流星#5519', 'zxy#53833', 'PinkYuDeer#5929',
    '哥枕肩#5187', '沉默的大鹏#55135', '天道啊啊啊#5541', '四维#51547',
    'sunflower#52273', '脆之弱#5617', '战神至尊#51387', '八重樱吹雪#51273'];
  const judges = ['念你一代宗师#51999', 'MMM#5212', 'TheViolinGuy#5127', '唛唛唛朴#5320'];
  assert.equal(events.length, 20);
  assert.equal(new Set(events.map(event => `${event.id}:${event.name}`)).size, 20);
  assert.deepEqual(events.filter(event => event.id === PLAYER_ID).map(event => event.name).sort(), players.sort());
  assert.deepEqual(events.filter(event => event.id === JUDGE_ID).map(event => event.name).sort(), judges.sort());
  assert.deepEqual(events.filter(event => event.placement).map(({ name, placement }) => [name, placement]).sort(), [
    ['彩虹丨流星#5519', 1], ['目不转睛啊#5537', 2], ['PinkYuDeer#5929', 3],
    ['脆之弱#5617', 1], ['sunflower#52273', 2], ['天道啊啊啊#5541', 3],
  ].sort());
  assert.ok(events.filter(event => event.id === JUDGE_ID).every(event => !Object.hasOwn(event, 'placement')));
  assert.deepEqual([...new Set(events.map(event => event.roomCode))].sort(), ['BAYC6V', 'L5QYYK']);
  assert.deepEqual(Object.keys(COMMEMORATIVE_ACHIEVEMENTS).sort(), [JUDGE_ID, PLAYER_ID]);
  for (const id of [PLAYER_ID, JUDGE_ID]) {
    assert.equal(COMMEMORATIVE_ACHIEVEMENTS[id].category, 'identity');
    assert.equal(Object.hasOwn(INVITE_TIERS, id), false, 'commemorative honors are not invitation tiers');
  }
});

test('recipient selection requires the full exact BattleTag, including its numeric suffix and case', () => {
  const selected = preview(ASSISTANT);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].id, JUDGE_ID);
  assert.equal(selected[0].name, ASSISTANT);
  for (const lookalike of ['MMM', 'MMM#5213', 'mmm#5212', '目不转睛啊#5538', '未参赛者#1234']) {
    assert.deepEqual(preview(lookalike), [], lookalike);
  }
});

test('awards and notifications remain single records across replay, read notifications and store reconstruction', async t => {
  const f = await fixture(t, [CHAMPION, ASSISTANT]);
  assert.equal(grant(f, preview()).length, 2);
  assert.deepEqual(grant(f, preview()), []);
  assert.deepEqual(grant(f, preview().map(event => ({ ...event, earnedAt: '2026-10-20T00:00:00Z' }))), []);
  assert.equal(ledgerCount(f, 'account_achievements'), 2);
  assert.equal(ledgerCount(f, 'account_achievement_events'), 2);
  const restored = new AccountStore(f.db);
  for (const user of f.users.values()) {
    const expected = preview(user.name)[0];
    const earned = mementos(restored.profile(user.id));
    assert.equal(earned.length, 1);
    assert.equal(earned[0].id, expected.id);
    assert.equal(earned[0].earnedAt, expected.earnedAt, 'replays preserve the historical award timestamp');
    const before = f.notifications.list(user.id).items;
    assert.equal(before.length, 1);
    assert.equal(before[0].url, '/profile#achievements');
    f.notifications.markRead(user.id, { all: true });
    f.accounts.reconcileAchievementNotifications(user.id);
    const after = f.notifications.list(user.id).items;
    assert.deepEqual(after.map(item => item.id), before.map(item => item.id));
    assert.ok(after[0].readAt);
    assert.equal(f.notifications.summary(user.id).unreadCount, 0);
  }
});

test('unregistered recipients are skipped and their later exact registration can receive the historical award', async t => {
  const exactName = '目不转睛啊#5537', otherName = '目不转睛啊#5538';
  const f = await fixture(t, [otherName]);
  assert.deepEqual(grant(f, preview()), []);
  assert.deepEqual(mementos(f.accounts.profile(f.users.get(otherName).id)), []);
  const newcomer = await f.register(exactName);
  assert.equal(grant(f, preview(newcomer.name)).length, 1);
  assert.equal(mementos(f.accounts.profile(newcomer.id))[0].placement, 2);
  assert.equal(f.notifications.summary(newcomer.id).unreadCount, 1);
  assert.deepEqual(mementos(f.accounts.profile(f.users.get(otherName).id)), []);
  assert.equal(f.notifications.summary(f.users.get(otherName).id).unreadCount, 0);
});

test('player and referee mementos add no invitation allowance, management authority or referee certification', async t => {
  const f = await fixture(t, [CHAMPION, ASSISTANT]);
  const rights = profile => ({ inviteTier: profile.inviteTier, inviteLimit: profile.inviteLimit,
    issued: profile.issued, remaining: profile.remaining, canInvite: profile.canInvite,
    canJudge: profile.canJudge, quotaSources: profile.quotaSources });
  const before = new Map([...f.users.values()].map(user => [user.id, rights(f.accounts.profile(user.id))]));
  grant(f, preview());
  for (const user of f.users.values()) {
    const profile = f.accounts.profile(user.id);
    assert.deepEqual(rights(profile), before.get(user.id));
    assert.equal(profile.canJudge, false);
    assert.equal(profile.inviteLimit, 0);
    assert.equal(f.notifications.canPublish(user.id), false);
    assert.equal(f.accounts.achievementSummary(profile).gameplayAchievementTotal, 0);
    assert.equal(f.accounts.achievementSummary(profile).medals.length, 1);
  }
  const stats = f.accounts.achievementStats();
  for (const id of [PLAYER_ID, JUDGE_ID]) assert.equal(stats.achievements.find(item => item.id === id).unlockedPlayers, 1);
});

test('a notification failure rolls back the whole batch, including earlier awards and event ledger rows', async t => {
  const f = await fixture(t, [CHAMPION, ASSISTANT]);
  f.failNotificationsFor(ASSISTANT);
  assert.throws(() => grant(f, [...preview(CHAMPION), ...preview(ASSISTANT)]), /Commemorative notification failed/);
  assert.equal(ledgerCount(f, 'account_achievements'), 0);
  assert.equal(ledgerCount(f, 'account_achievement_events'), 0);
  for (const user of f.users.values()) {
    assert.deepEqual(mementos(f.accounts.profile(user.id)), []);
    assert.equal(f.notifications.list(user.id).items.length, 0);
  }
  f.failNotificationsFor(null);
  assert.equal(grant(f, preview()).length, 2);
  for (const user of f.users.values()) assert.equal(f.notifications.summary(user.id).unreadCount, 1);
});

test('invalid award types, event identifiers and timestamps cannot leave partial award records', async t => {
  const f = await fixture(t, [CHAMPION]);
  const candidate = preview(CHAMPION)[0];
  for (const [change, error] of [
    [{ id: 'beta_cup_20261017_god' }, /类型无效/],
    [{ eventKey: undefined }, /事件标识无效/],
    [{ eventKey: ' ' }, /事件标识无效/],
    [{ eventKey: 'x'.repeat(1001) }, /事件标识无效/],
    [{ earnedAt: 'invalid date' }, /时间无效/],
  ]) assert.throws(() => grant(f, [{ ...candidate, ...change }]), error);
  assert.equal(ledgerCount(f, 'account_achievements'), 0);
  assert.equal(ledgerCount(f, 'account_achievement_events'), 0);
  assert.equal(f.notifications.summary(f.users.get(CHAMPION).id).unreadCount, 0);
});

test('podium metadata appears only with the earned award and follows both individual and whole-profile privacy', async t => {
  const f = await fixture(t, [CHAMPION, ASSISTANT]);
  const champion = f.users.get(CHAMPION), assistant = f.users.get(ASSISTANT);
  assert.deepEqual(mementos(f.accounts.publicProfile(CHAMPION)), []);
  grant(f, preview());
  const publicAward = mementos(f.accounts.publicProfile(CHAMPION))[0];
  assert.equal(publicAward.placement, 1);
  assert.equal(publicAward.title, COMMEMORATIVE_ACHIEVEMENTS[PLAYER_ID].title);
  for (const privateField of ['accountId', 'eventKey', 'roomId']) assert.equal(Object.hasOwn(publicAward, privateField), false);
  assert.equal(Object.hasOwn(mementos(f.accounts.publicProfile(ASSISTANT))[0], 'placement'), false);
  assert.equal(f.accounts.achievementSummary(f.accounts.publicProfile(CHAMPION)).medals[0].placement, 1);

  f.accounts.setAchievementVisibility(champion.id, PLAYER_ID, true);
  assert.deepEqual(mementos(f.accounts.publicProfile(CHAMPION)), []);
  assert.equal(f.accounts.achievementSummary(f.accounts.publicProfile(CHAMPION)).medals.length, 0);
  assert.equal(mementos(f.accounts.profile(champion.id))[0].placement, 1);
  assert.equal(f.accounts.achievementSummary(f.accounts.profile(champion.id)).medals.length, 0);
  f.accounts.setAchievementVisibility(champion.id, PLAYER_ID, false);
  assert.equal(mementos(f.accounts.publicProfile(CHAMPION))[0].placement, 1);

  for (const user of [champion, assistant]) {
    f.accounts.updatePrivacy(user.id, { hideStats: false, hideAchievements: true });
    assert.deepEqual(mementos(f.accounts.publicProfile(user.name)), []);
    assert.equal(f.accounts.achievementSummary(f.accounts.publicProfile(user.name)).medals.length, 0);
    assert.equal(mementos(f.accounts.profile(user.id)).length, 1);
  }
});
