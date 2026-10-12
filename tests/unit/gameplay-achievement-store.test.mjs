import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';

const trueId = 'true_five_virtues_rooster', fauxId = 'faux_five_virtues_rooster', divineId = 'divine_five_virtues_rooster';
async function fixture(t) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  let notifications, fail = false;
  const accounts = new AccountStore(db, { onAchievement: event => {
    notifications.create({ recipientName: event.name, kind: 'system', title: event.achievement.title,
      body: '已达成赛场成就', url: '/profile#achievements', eventKey: event.eventKey, dedupePrefix: event.dedupePrefix });
    if (fail) throw new Error('通知失败');
  } });
  notifications = new NotificationStore(db);
  const user = await accounts.register({ name: '五德鸡#1234', password: 'Rooster-Store!2026', inviteCode: accounts.bootstrapInvite().code });
  return { db, accounts, notifications, user, fail: value => { fail = value; } };
}
function grant(f, id, stamp = '2026-10-12T00:00:00Z') {
  f.db.exec('BEGIN IMMEDIATE');
  try {
    const added = f.accounts.grantGameplayAchievements([{ name: f.user.account.name, id, earnedAt: stamp }]);
    f.db.exec('COMMIT'); return added;
  } catch (error) { f.db.exec('ROLLBACK'); throw error; }
}
const roosterIds = f => f.accounts.profile(f.user.account.id).achievements.filter(item => item.id.includes('five_virtues_rooster')).map(item => item.id);

for (const first of [trueId, fauxId]) test(`earning ${first} then its counterpart upgrades the display without discarding prerequisite records`, async t => {
  const f = await fixture(t);
  assert.equal(grant(f, first).length, 1);
  assert.deepEqual(roosterIds(f), [first]);
  assert.deepEqual(grant(f, first), []);
  const second = first === trueId ? fauxId : trueId;
  const upgrade = grant(f, second, '2026-10-13T00:00:00Z');
  assert.equal(upgrade[0].id, divineId);
  assert.deepEqual(roosterIds(f), [divineId]);
  const publicAchievement = f.accounts.profile(f.user.account.id).achievements.find(item => item.id === divineId);
  assert.equal(publicAchievement.title, '神·五德鸡');
  assert.equal(publicAchievement.earnedAt, '2026-10-13T00:00:00.000Z');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_achievements WHERE account_id = ? AND tier LIKE ?').get(f.user.account.id, '%five_virtues_rooster').count, 3);
  assert.deepEqual(grant(f, second), []);
  f.accounts.reconcileAchievementNotifications();
  const notices = f.notifications.list(f.user.account.id).items.filter(item => item.title.includes('五德鸡'));
  assert.equal(notices.length, 2, 'one initial award and one upgrade, with no replay duplicates');
  const restored = new AccountStore(f.db).profile(f.user.account.id);
  assert.equal(restored.achievements.filter(item => item.id.includes('five_virtues_rooster')).length, 1);
  assert.equal(restored.canJudge, false, 'gameplay achievements grant no referee permission');
  assert.equal(restored.inviteLimit, null, 'original developer quota is unchanged');
});

test('failed award notifications roll back the new prerequisite and its upgrade together', async t => {
  const f = await fixture(t); grant(f, trueId);
  const count = f.notifications.list(f.user.account.id).items.length;
  f.fail(true);
  assert.throws(() => grant(f, fauxId), /通知失败/);
  assert.deepEqual(roosterIds(f), [trueId]);
  assert.equal(f.notifications.list(f.user.account.id).items.length, count);
  f.fail(false); assert.equal(grant(f, fauxId)[0].id, divineId);
});

test('trusted candidates cannot grant the upgrade directly or supply an invalid timestamp', async t => {
  const f = await fixture(t);
  assert.throws(() => grant(f, divineId), /类型无效/);
  assert.throws(() => grant(f, trueId, '无效日期'), /时间无效/);
  assert.deepEqual(roosterIds(f), []);
});

test('ordinary player achievement changes neither invitation quota nor permissions', async t => {
  const f = await fixture(t), invite = f.accounts.createInvite(f.user.account.id, {});
  const ordinary = await f.accounts.register({ name: '普通雄鸡#4567', password: 'Ordinary-Rooster!2026', inviteCode: invite.code });
  f.user = ordinary; grant(f, trueId);
  const profile = f.accounts.profile(ordinary.account.id);
  assert.equal(profile.canJudge, false); assert.equal(profile.canInvite, false); assert.equal(profile.inviteLimit, 0);
});

test('historical unmapped nicknames and unregistered players are skipped without stopping backfill', async t => {
  const f = await fixture(t);
  f.db.exec('BEGIN IMMEDIATE');
  const added = f.accounts.grantGameplayAchievements(['旧昵称', '未加入#4567', f.user.account.name].map(name => ({
    name, id: trueId, earnedAt: '2026-10-12T00:00:00Z',
  })));
  f.db.exec('COMMIT');
  assert.equal(added.length, 1); assert.deepEqual(roosterIds(f), [trueId]);
});

for (const [id, title] of [['unlucky_mandarin_ducks', '苦命鸳鸯'], ['flying_together_mandarin_ducks', '比翼双飞']]) {
  test(`${title} awards once independently of rooster upgrades and preserves the first unlock date`, async t => {
    const f = await fixture(t);
    grant(f, trueId); grant(f, fauxId);
    assert.equal(grant(f, id, '2026-10-13T10:00:00Z')[0].id, id);
    assert.deepEqual(roosterIds(f), [divineId]);
    assert.deepEqual(grant(f, id, '2026-10-14T10:00:00Z'), []);
    f.accounts.reconcileAchievementNotifications();
    const achievement = f.accounts.publicProfile(f.user.account.name).achievements.find(item => item.id === id);
    assert.equal(achievement.title, title);
    assert.equal(achievement.earnedAt, '2026-10-13T10:00:00.000Z');
    assert.equal(f.notifications.list(f.user.account.id).items.filter(item => item.title === title).length, 1);
  });

  test(`${title} grants no invitation quota or referee permission and failed notification rolls back`, async t => {
    const f = await fixture(t);
    const invite = f.accounts.createInvite(f.user.account.id, {});
    f.user = await f.accounts.register({ name:'苦命选手#4567', password:'Unlucky-Ducks!2026', inviteCode:invite.code });
    const before = f.notifications.list(f.user.account.id).items.length;
    f.fail(true); assert.throws(() => grant(f, id), /通知失败/);
    assert.equal(f.accounts.profile(f.user.account.id).achievements.some(item => item.id === id), false);
    assert.equal(f.notifications.list(f.user.account.id).items.length, before);
    f.fail(false); grant(f, id);
    const profile = f.accounts.profile(f.user.account.id);
    assert.equal(profile.canJudge, false); assert.equal(profile.canInvite, false); assert.equal(profile.inviteLimit, 0);
    assert.deepEqual(roosterIds(f), []);
  });
}
