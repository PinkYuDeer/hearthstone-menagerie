import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore, INVITE_TIERS, TUTORIAL_ACHIEVEMENTS } from '../../lib/accounts.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';

const PASSWORD = 'Achievement-Notifications!2026';
const INITIAL_TIME = Date.parse('2026-10-12T12:00:00.000Z');

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  t.after(() => db.close());
  let time = INITIAL_TIME;
  let failNotification = false;
  let notifications;
  const events = [];
  const accounts = new AccountStore(db, {
    now: () => time,
    onAchievement: event => {
      events.push(event);
      notifications.create({ recipientName: event.name, kind: 'system',
        title: `获得成就：${event.achievement.title}`, body: `你已获得「${event.achievement.title}」。`,
        url: '/profile#achievements', eventKey: event.eventKey, dedupePrefix: event.dedupePrefix });
      if (failNotification) throw new Error('Achievement notification failed');
    },
  });
  notifications = new NotificationStore(db, { now: () => time });
  return { db, accounts, notifications, events, now: () => time, advance: () => { time += 1000; },
    failNotifications: value => { failNotification = value; } };
}

async function developer(f, name = '开发者#1012') {
  const invite = f.accounts.bootstrapInvite();
  return { ...await f.accounts.register({ name, password: PASSWORD, inviteCode: invite.code }), invite };
}

async function invited(f, issuer, tier = 'ordinary', name = '新成员#1001') {
  const invite = f.accounts.createInvite(issuer.account.id, { tier });
  return { ...await f.accounts.register({ name, password: PASSWORD, inviteCode: invite.code }), invite };
}

const reward = (name, kind = 'topic_author', sourceId = 'topic-1') => ({
  name, kind, sourceId, topicId: sourceId.startsWith('topic-') ? sourceId : 'topic-1', title: '小海豹',
});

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

test('registering an invitation identity notifies only its new account with an achievement link', async t => {
  const f = fixture(t), dev = await developer(f);
  assert.deepEqual(f.events[0], { accountId: dev.account.id, name: dev.account.name,
    achievement: { id: 'developer', title: INVITE_TIERS.developer.achievement,
      earnedAt: new Date(INITIAL_TIME).toISOString() }, eventKey: `achievement:developer:${dev.invite.id}`, dedupePrefix: undefined });
  for (const tier of ['management', 'sponsor', 'beta']) {
    f.advance();
    const member = await invited(f, dev, tier, `${tier}成员#1001`);
    const event = f.events.at(-1);
    assert.equal(event.accountId, member.account.id);
    assert.equal(event.name, member.account.name);
    assert.equal(event.achievement.id, tier);
    assert.equal(event.eventKey, `achievement:${tier}:${member.invite.id}`);
    assert.deepEqual(f.notifications.list(member.account.id).items.map(item => ({
      kind: item.kind, url: item.url, readAt: item.readAt, title: item.title,
    })), [{ kind: 'system', url: '/profile#achievements', readAt: null,
      title: `获得成就：${INVITE_TIERS[tier].achievement}` }]);
  }
  assert.equal(f.events.length, 4);
  assert.equal(f.notifications.list(dev.account.id).items.length, 1);
});

test('ordinary and friendship invitations grant no identity achievement notification', async t => {
  const f = fixture(t), dev = await developer(f, 'PinkYuDeer#5929');
  const ordinary = await invited(f, dev);
  const friend = await invited(f, dev, 'friendship', '友情成员#1002');
  const another = f.accounts.createInvite(dev.account.id, { tier: 'friendship' });
  await f.accounts.redeemInvite(friend.account.id, another.code);
  assert.equal(f.events.length, 1);
  for (const member of [ordinary, friend]) {
    assert.deepEqual(f.accounts.profile(member.account.id).achievements, []);
    assert.equal(f.notifications.summary(member.account.id).unreadCount, 0);
  }
});

test('adding lower and higher identities notifies once per new identity and rejects duplicates', async t => {
  const f = fixture(t), dev = await developer(f), member = await invited(f, dev, 'management');
  for (const tier of ['beta', 'sponsor']) {
    const invitation = f.accounts.createInvite(dev.account.id, { tier });
    await f.accounts.redeemInvite(member.account.id, invitation.code);
    const duplicate = f.accounts.createInvite(dev.account.id, { tier });
    await assert.rejects(f.accounts.redeemInvite(member.account.id, duplicate.code), { status: 409 });
    assert.equal(f.accounts.listInvites(dev.account.id).find(item => item.id === duplicate.id).status, 'active');
  }
  const upgraded = f.accounts.createInvite(dev.account.id, { tier: 'developer' });
  await f.accounts.redeemInvite(member.account.id, upgraded.code);
  const memberEvents = f.events.filter(event => event.accountId === member.account.id);
  assert.deepEqual(memberEvents.map(event => event.achievement.id), ['management', 'beta', 'sponsor', 'developer']);
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 4);
  assert.equal(f.accounts.profile(member.account.id).inviteTier, 'developer');
});

test('regaining a revoked identity creates a fresh invitation-specific notification', async t => {
  const f = fixture(t), dev = await developer(f), member = await invited(f, dev, 'sponsor');
  f.accounts.revokeInvite(dev.account.id, member.invite.id);
  assert.equal(f.accounts.profile(member.account.id).achievements.length, 0);
  f.advance();
  const replacement = f.accounts.createInvite(dev.account.id, { tier: 'sponsor' });
  await f.accounts.redeemInvite(member.account.id, replacement.code);
  assert.deepEqual(f.events.filter(event => event.accountId === member.account.id).map(event => event.eventKey),
    [`achievement:sponsor:${member.invite.id}`, `achievement:sponsor:${replacement.id}`]);
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 2);
  assert.equal(f.accounts.profile(member.account.id).achievements.length, 1);
});

test('only the first authored adopted topic awards a co-creator achievement notification', async t => {
  const f = fixture(t), dev = await developer(f), member = await invited(f, dev);
  transaction(f.db, () => f.accounts.recordDiscussionRewards([
    reward(member.account.name, 'comment_author', 'comment-1'),
    reward(member.account.name, 'topic_support', 'topic-supported'),
  ]));
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 0);
  const first = reward(member.account.name);
  transaction(f.db, () => f.accounts.recordDiscussionRewards([first, first]));
  f.advance();
  transaction(f.db, () => f.accounts.recordDiscussionRewards([first, reward(member.account.name, 'topic_author', 'topic-2')]));
  const events = f.events.filter(event => event.accountId === member.account.id);
  assert.deepEqual(events, [{ accountId: member.account.id, name: member.account.name,
    achievement: { id: 'co_creator', title: '共同创作者', earnedAt: new Date(INITIAL_TIME).toISOString() },
    eventKey: 'achievement:co_creator', dedupePrefix: undefined }]);
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 1);
  assert.equal(f.accounts.profile(member.account.id).collaborationStats.topicAdoptionCount, 2);
});

test('an uninvited legacy co-creator receives its existing achievement upon first registration binding', async t => {
  const f = fixture(t), dev = await developer(f);
  const legacy = await f.accounts.bindLegacy('历史成员#1003', ['legacy-achievement-test-token']);
  transaction(f.db, () => f.accounts.recordDiscussionRewards([reward(legacy.name)]));
  assert.equal(f.events.some(event => event.accountId === legacy.id), false);
  assert.equal(f.notifications.summary(legacy.id).unreadCount, 0);
  f.advance();
  const member = await invited(f, dev, 'ordinary', legacy.name);
  assert.equal(member.account.id, legacy.id);
  const event = f.events.at(-1);
  assert.equal(event.accountId, legacy.id);
  assert.equal(event.achievement.id, 'co_creator');
  assert.equal(event.achievement.earnedAt, new Date(INITIAL_TIME).toISOString());
  assert.equal(event.eventKey, 'achievement:co_creator');
  assert.equal(f.notifications.summary(legacy.id).unreadCount, 1);
  transaction(f.db, () => f.accounts.recordDiscussionRewards([reward(legacy.name), reward(legacy.name, 'topic_author', 'topic-2')]));
  assert.equal(f.notifications.summary(legacy.id).unreadCount, 1);
});

test('each tutorial certification notifies on the first grant and preserves its first earned time', async t => {
  const f = fixture(t), dev = await developer(f), member = await invited(f, dev);
  for (const mode of ['player', 'judge']) {
    f.advance();
    const first = transaction(f.db, () => f.accounts.grantTutorialAchievement(member.account.id, mode));
    f.advance();
    assert.deepEqual(transaction(f.db, () => f.accounts.grantTutorialAchievement(member.account.id, mode)), first);
    const event = f.events.at(-1);
    assert.equal(event.eventKey, `tutorial:${TUTORIAL_ACHIEVEMENTS[mode].id}`);
    assert.deepEqual(event.achievement, first);
    assert.equal(event.accountId, member.account.id);
  }
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 2);
  assert.deepEqual(f.notifications.list(member.account.id).items.map(item => item.url),
    ['/profile#achievements', '/profile#achievements']);
  assert.equal(f.accounts.profile(member.account.id).canJudge, true);
});

test('notification failures roll back registration and invitation redemption atomically', async t => {
  const f = fixture(t), invite = f.accounts.bootstrapInvite();
  f.failNotifications(true);
  await assert.rejects(f.accounts.register({ name: '开发者#1012', password: PASSWORD, inviteCode: invite.code }),
    /Achievement notification failed/);
  assert.equal(f.accounts.findByName('开发者#1012'), null);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM account_notifications').get().n, 0);
  assert.equal(f.db.prepare('SELECT redeemed_by FROM account_invites WHERE id = ?').get(invite.id).redeemed_by, null);
  f.failNotifications(false);
  const dev = await f.accounts.register({ name: '开发者#1012', password: PASSWORD, inviteCode: invite.code });
  const member = await invited(f, dev);
  const sponsor = f.accounts.createInvite(dev.account.id, { tier: 'sponsor' });
  f.failNotifications(true);
  await assert.rejects(f.accounts.redeemInvite(member.account.id, sponsor.code), /Achievement notification failed/);
  assert.equal(f.accounts.profile(member.account.id).inviteTier, 'ordinary');
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 0);
  assert.equal(f.accounts.listInvites(dev.account.id).find(item => item.id === sponsor.id).status, 'active');
  f.failNotifications(false);
  await f.accounts.redeemInvite(member.account.id, sponsor.code);
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 1);
});

test('achievement notifications and rewards roll back with a failed enclosing adoption transaction', async t => {
  const f = fixture(t), dev = await developer(f), member = await invited(f, dev);
  f.failNotifications(true);
  assert.throws(() => transaction(f.db, () => f.accounts.recordDiscussionRewards([reward(member.account.name)])),
    /Achievement notification failed/);
  assert.equal(f.accounts.profile(member.account.id).collaborationStats.topicAdoptionCount, 0);
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 0);
  f.failNotifications(false);
  assert.throws(() => transaction(f.db, () => {
    f.accounts.recordDiscussionRewards([reward(member.account.name)]);
    assert.equal(f.notifications.summary(member.account.id).unreadCount, 1);
    throw new Error('Adoption save failed');
  }), /Adoption save failed/);
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 0);
  transaction(f.db, () => f.accounts.recordDiscussionRewards([reward(member.account.name)]));
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 1);
});

test('tutorial notification and achievement roll back together and can be retried successfully', async t => {
  const f = fixture(t), dev = await developer(f), member = await invited(f, dev);
  f.failNotifications(true);
  assert.throws(() => transaction(f.db, () => f.accounts.grantTutorialAchievement(member.account.id, 'judge')),
    /Achievement notification failed/);
  assert.equal(f.accounts.profile(member.account.id).canJudge, false);
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 0);
  f.failNotifications(false);
  transaction(f.db, () => f.accounts.grantTutorialAchievement(member.account.id, 'judge'));
  assert.equal(f.accounts.profile(member.account.id).canJudge, true);
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 1);
});

test('historical identity, tutorial and co-creator achievements backfill linked notifications once', async t => {
  const f = fixture(t), old = { ...f, accounts: new AccountStore(f.db, { now: f.now }) };
  const dev = await developer(old), member = await invited(old, dev, 'management');
  const sponsor = old.accounts.createInvite(dev.account.id, { tier: 'sponsor' });
  await old.accounts.redeemInvite(member.account.id, sponsor.code);
  old.accounts.grantTutorialAchievement(member.account.id, 'player');
  old.accounts.grantTutorialAchievement(member.account.id, 'judge');
  old.accounts.recordDiscussionRewards([reward(member.account.name)]);
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 0);
  f.accounts.reconcileAchievementNotifications();
  const events = f.events.filter(event => event.accountId === member.account.id);
  assert.deepEqual(new Set(events.map(event => event.achievement.id)),
    new Set(['management', 'sponsor', 'player_tutorial', 'judge_tutorial', 'co_creator']));
  for (const event of events) {
    assert.equal(event.name, member.account.name);
    assert.equal(event.achievement.earnedAt, new Date(INITIAL_TIME).toISOString());
    if (['management', 'sponsor'].includes(event.achievement.id)) {
      assert.equal(event.eventKey, `achievement:${event.achievement.id}:history`);
      assert.equal(event.dedupePrefix, `achievement:${event.achievement.id}:`);
    } else if (event.achievement.id.endsWith('_tutorial')) {
      assert.equal(event.eventKey, `tutorial:${event.achievement.id}`);
      assert.equal(event.dedupePrefix, event.eventKey);
    } else {
      assert.equal(event.eventKey, 'achievement:co_creator');
      assert.equal(event.dedupePrefix, event.eventKey);
    }
  }
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 5);
  assert.ok(f.notifications.list(member.account.id).items.every(item => item.kind === 'system'
    && item.url === '/profile#achievements'));
  f.accounts.reconcileAchievementNotifications();
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 5);
  assert.equal(f.notifications.summary(dev.account.id).unreadCount, 1);
});

test('history reconciliation does not duplicate existing live achievement notifications, including read ones', async t => {
  const f = fixture(t), dev = await developer(f), member = await invited(f, dev, 'sponsor');
  transaction(f.db, () => f.accounts.grantTutorialAchievement(member.account.id, 'player'));
  transaction(f.db, () => f.accounts.recordDiscussionRewards([reward(member.account.name)]));
  const before = f.notifications.list(member.account.id).items;
  f.notifications.markRead(member.account.id, { all: true });
  f.accounts.reconcileAchievementNotifications();
  f.accounts.reconcileAchievementNotifications(member.account.id);
  assert.deepEqual(f.notifications.list(member.account.id).items.map(item => item.id), before.map(item => item.id));
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 0);
  assert.equal(f.notifications.summary(dev.account.id).unreadCount, 1);
});

test('account-specific reconciliation only backfills the requested account', async t => {
  const f = fixture(t), old = { ...f, accounts: new AccountStore(f.db, { now: f.now }) };
  const dev = await developer(old), member = await invited(old, dev, 'beta');
  const other = await invited(old, dev, 'management', '另一成员#1002');
  old.accounts.grantTutorialAchievement(member.account.id, 'player');
  old.accounts.grantTutorialAchievement(other.account.id, 'judge');
  f.accounts.reconcileAchievementNotifications(member.account.id);
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 2);
  assert.equal(f.notifications.summary(other.account.id).unreadCount, 0);
  assert.equal(f.notifications.summary(dev.account.id).unreadCount, 0);
  assert.ok(f.events.every(event => event.accountId === member.account.id));
});

test('reconciliation skips uninvited legacy accounts and revoked identities', async t => {
  const f = fixture(t), old = { ...f, accounts: new AccountStore(f.db, { now: f.now }) };
  const dev = await developer(old), member = await invited(old, dev, 'sponsor');
  old.accounts.grantTutorialAchievement(member.account.id, 'player');
  old.accounts.revokeInvite(dev.account.id, member.invite.id);
  const legacy = await old.accounts.bindLegacy('未邀请旧成员#1003', ['historical-uninvited-token']);
  old.accounts.recordDiscussionRewards([reward(legacy.name)]);
  f.db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)')
    .run(legacy.id, 'judge_tutorial', new Date(INITIAL_TIME).toISOString());
  f.accounts.reconcileAchievementNotifications();
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 1);
  assert.equal(f.notifications.summary(legacy.id).unreadCount, 0);
  assert.deepEqual(f.events.filter(event => event.accountId === member.account.id).map(event => event.achievement.id),
    ['player_tutorial']);
  assert.equal(f.events.some(event => event.accountId === legacy.id), false);
});

test('a historical backfill does not suppress a new achievement after identity revocation and reactivation', async t => {
  const f = fixture(t), old = { ...f, accounts: new AccountStore(f.db, { now: f.now }) };
  const dev = await developer(old), member = await invited(old, dev, 'sponsor');
  f.accounts.reconcileAchievementNotifications(member.account.id);
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 1);
  f.accounts.revokeInvite(dev.account.id, member.invite.id);
  const replacement = f.accounts.createInvite(dev.account.id, { tier: 'sponsor' });
  await f.accounts.redeemInvite(member.account.id, replacement.code);
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 2);
  f.accounts.reconcileAchievementNotifications(member.account.id);
  assert.equal(f.notifications.summary(member.account.id).unreadCount, 2);
});
