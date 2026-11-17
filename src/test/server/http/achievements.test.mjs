import { buildRoom } from '#test/server/support/room-builder.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '#server/accounts/accounts.mjs';
import { RefreshCoinStore } from '#server/accounts/refresh-coins.mjs';
import { NotificationStore } from '#server/community/notifications.mjs';
import { GAMEPLAY_ACHIEVEMENTS } from '#server/achievements/gameplay-achievements.mjs';
import { COMMEMORATIVE_ACHIEVEMENTS } from '#server/achievements/commemorative-achievements.mjs';
import { GOD_SERVICE_ACHIEVEMENTS } from '#server/achievements/god-bureau.mjs';
import { achievementNotification, createAchievements } from '#server/http/achievements.mjs';

async function fixture(t, { coins = false } = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const now = () => Date.UTC(2026, 10, 11);
  const accounts = new AccountStore(db, { now, onAchievement: event => notifications.create(achievementNotification(event)) });
  const notifications = new NotificationStore(db, { now });
  const refreshCoins = coins ? new RefreshCoinStore(db, { now, notifications }) : null;
  const developer = (await accounts.register({ name: 'AchievementOwner#1001', password: 'Achievement-Test-2026!',
    inviteCode: accounts.bootstrapInvite().code })).account;
  async function register(name) {
    const invite = accounts.createInvite(developer.id, { tier: 'ordinary' });
    return (await accounts.register({ name, password: 'Achievement-Test-2026!', inviteCode: invite.code })).account;
  }
  const account = await register('AchievementPlayer#1001');
  const accountHistory = () => ({ rooms: {} });
  return { db, accounts, notifications, refreshCoins, developer, account, register,
    create: overrides => createAchievements({ accounts, db, accountHistory, refreshCoins, observe: room => room, ...overrides }) };
}

test('成就装配：通知保留来源目录说明、收件人和去重键，不执行发送副作用', () => {
  for (const definition of [GAMEPLAY_ACHIEVEMENTS.golden_miner,
    Object.values(COMMEMORATIVE_ACHIEVEMENTS)[0], Object.values(GOD_SERVICE_ACHIEVEMENTS)[0]]) {
    const event = { name: 'Notice#1001', achievement: definition, eventKey: `event:${definition.id}`, dedupePrefix: 'prefix:' };
    const notice = achievementNotification(event);
    assert.equal(notice.recipientName, event.name);
    assert.equal(notice.kind, 'system');
    assert.equal(notice.body, definition.description);
    assert.equal(notice.url, '/profile#achievements');
    assert.equal(notice.eventKey, event.eventKey);
    assert.equal(notice.dedupePrefix, event.dedupePrefix);
  }
});

test('成就装配：构造不自动回放，显式启动reconcile独立提交，异常回滚并保留原错误', async t => {
  const f = await fixture(t);
  let reads = 0;
  const calls = [];
  const failure = new Error('grant failed');
  const accounts = {
    grantGameplayAchievements: events => {
      assert.equal(f.db.isTransaction, true);
      assert.deepEqual(events, []);
      calls.push('gameplay');
    },
    grantCommemorativeAchievements: events => {
      assert.equal(f.db.isTransaction, true);
      assert.ok(events.length > 0);
      calls.push('commemorative');
    },
    grantGodService: () => {
      assert.equal(f.db.isTransaction, true);
      throw failure;
    },
  };
  const achievements = f.create({ accounts, accountHistory: () => { reads++; return { rooms: {} }; } });
  assert.equal(reads, 0);
  assert.deepEqual(calls, []);
  assert.equal(f.db.isTransaction, false);
  achievements.reconcileGameplayAchievements();
  achievements.reconcileCommemorativeAchievements();
  achievements.reconcileCommemorativeAchievements('NotInTheRoster#1001');
  assert.deepEqual(calls, ['gameplay', 'commemorative']);
  assert.throws(() => achievements.reconcileGodService(), error => error === failure);
  assert.equal(f.db.isTransaction, false);
});

test('成就装配：裁判教程未满局数只记录pending，正式选手毕业与刷新币在同一事务', async t => {
  const f = await fixture(t, { coins: true });
  const achievements = f.create();
  const pending = achievements.graduateTutorial(f.account.id, 'judge');
  assert.equal(pending.pending, true);
  assert.equal(pending.completedPlayerRounds, 0);
  assert.equal(pending.version, f.accounts.currentTutorialVersions().judge);
  assert.equal(f.accounts.hasTutorialCompletion(f.account.id, 'judge'), true);
  assert.equal(f.accounts.profile(f.account.id).hasJudgeCertification, false);
  assert.equal(f.db.isTransaction, false);
  const noticeIds = new Set(f.notifications.list(f.account.id).items.map(item => item.id));
  const graduate = achievements.graduateTutorial(f.account.id, 'player');
  assert.equal(graduate.id, 'player_tutorial');
  assert.equal(graduate.version, f.accounts.currentTutorialVersions().player);
  assert.equal(graduate.completedAt, f.accounts.recordTutorialPass(f.account.id, 'player').completedAt);
  assert.ok(f.accounts.profile(f.account.id).achievements.some(item => item.id === graduate.id));
  const ledger = f.refreshCoins.wallet(f.account.id).ledger;
  assert.equal(ledger.filter(item => item.kind === 'tutorial_reward').length, 1);
  assert.equal(graduate.refreshCoinReward.amount, ledger.find(item => item.kind === 'tutorial_reward').amount);
  assert.ok(f.notifications.list(f.account.id).items.some(item => !noticeIds.has(item.id)
    && item.kind === 'system' && item.url === '/profile#achievements'));
});

test('成就装配：毕业奖励失败时完成记录、证书和通知共同回滚', async t => {
  const f = await fixture(t);
  const failure = new Error('reward failed');
  const notices = f.notifications.list(f.account.id);
  const achievements = f.create({ refreshCoins: { rewardPlayerTutorial: () => {
    assert.equal(f.db.isTransaction, true);
    throw failure;
  } } });
  assert.throws(() => achievements.graduateTutorial(f.account.id, 'player'), error => error === failure);
  assert.equal(f.db.isTransaction, false);
  assert.equal(f.accounts.hasTutorialCompletion(f.account.id, 'player'), false);
  assert.equal(f.accounts.profile(f.account.id).achievements.some(item => item.id === 'player_tutorial'), false);
  assert.deepEqual(f.notifications.list(f.account.id), notices);
});

test('成就装配：结算回调不另开事务，沿用persistExtra调用方事务并按原顺序回放资格', async t => {
  const f = await fixture(t);
  f.accounts.recordTutorialCompletion(f.account.id, 'judge');
  const second = await f.register('AchievementSecond#1001');
  f.accounts.recordTutorialCompletion(second.id, 'judge');
  const calls = [];
  let reads = 0;
  const accounts = {
    grantGameplayAchievements: () => { assert.equal(f.db.isTransaction, true); calls.push('gameplay'); },
    grantGodService: () => { assert.equal(f.db.isTransaction, true); calls.push('god'); },
    reconcileJudgeCertification: (id, completed) => {
      assert.equal(f.db.isTransaction, true);
      assert.equal(completed, 0);
      calls.push(id);
    },
  };
  const achievements = f.create({ accounts, accountHistory: () => { reads++; return { rooms: {} }; } });
  f.db.exec('BEGIN IMMEDIATE');
  try {
    achievements.grantRoomAchievements(buildRoom({ id: 'orchestration-only' }));
    assert.equal(f.db.isTransaction, true);
    assert.deepEqual(calls.slice(0, 2), ['gameplay', 'god']);
    assert.deepEqual(new Set(calls.slice(2)), new Set([f.account.id, second.id]));
    assert.equal(reads, 1, 'a reconciliation shares one lazy history read across pending accounts');
  } finally { f.db.exec('ROLLBACK'); }
});
