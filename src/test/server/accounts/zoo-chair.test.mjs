import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore, INVITE_TIERS } from '#server/accounts/accounts.mjs';
import { NotificationStore } from '#server/community/notifications.mjs';
import { ZOO_CHAIR_ACHIEVEMENTS, ZOO_CHAIR_RECIPIENTS, grantZooChairAchievements } from '#server/achievements/zoo-chair-achievements.mjs';
import { runZooChairGrants } from '#scripts/maintenance/grant-zoo-chairs.mjs';
import { createServer } from '#server/server.mjs';

const NOW = Date.parse('2026-10-22T06:00:00Z');
const FIRST = '凤麒先生#5677', SECOND = 'VMABAW#5959';
const honor = account => account.achievements.find(item => item.id === 'zoo_chair');
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count;

function seedAccount(db, name, { registered = true, tier = 'ordinary' } = {}) {
  const id = randomUUID(), stamp = new Date(NOW).toISOString();
  db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,invite_tier,redeemed_invite_id,created_at,updated_at)
    VALUES(?,?,'test-hash','test-secret',?,?,?,?)`).run(id, name, tier, registered ? `test-invite-${id}` : null, stamp, stamp);
  const recycled = db.prepare('SELECT 1 FROM account_name_history WHERE name=? LIMIT 1').get(name);
  db.prepare('INSERT INTO account_name_history(account_id,name,claimed_at) VALUES(?,?,?)')
    .run(id, name, recycled ? stamp : '0001-01-01T00:00:00.000Z');
  return { id, name };
}

function fixture(t, names = [], path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  t.after(() => db.close());
  let time = NOW, notifications, failedRecipient = null;
  const onAchievement = event => {
    notifications.create({ recipientName: event.name, kind: 'system', title: `获得成就 · ${event.achievement.title}`,
      body: event.achievement.description || '已获得身份成就。', url: '/profile#achievements',
      eventKey: event.eventKey, dedupePrefix: event.dedupePrefix });
    if (event.name === failedRecipient) throw new Error('Chair notification failed');
  };
  const accounts = new AccountStore(db, { now: () => time, onAchievement });
  notifications = new NotificationStore(db, { now: () => time });
  const users = names.map(name => seedAccount(db, name));
  return { db, accounts, notifications, users, onAchievement,
    advance: () => { time += 86400000; }, failFor: name => { failedRecipient = name; } };
}

async function withTemporaryDirectory(work) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-chair-awards-'));
  try { return await work(directory); }
  finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(directory.includes('zoo-chair-awards-'));
    await rm(directory, { recursive: true, force: true });
  }
}

test('the identity registry freezes precisely the thirteen confirmed full BattleTags', () => {
  assert.deepEqual(ZOO_CHAIR_RECIPIENTS, [
    '凤麒先生#5677', 'VMABAW#5959', '四维#51547', 'PinkYuDeer#5929', '隐蔽之裤#566925',
    '大嘟丨落叶#5558', 'TheViolinGuy#5127', 'MMM#5212', '八重樱吹雪#51273', '目不转睛啊#5537',
    '念你一代宗师#51999',
    '灼眼的杀手#51183', '软又萌#5723',
  ]);
  assert.ok(Object.isFrozen(ZOO_CHAIR_RECIPIENTS));
  assert.equal(ZOO_CHAIR_ACHIEVEMENTS.zoo_chair.title, '动物园议长');
  assert.equal(ZOO_CHAIR_ACHIEVEMENTS.zoo_chair.category, 'identity');
  assert.equal(Object.hasOwn(INVITE_TIERS, 'zoo_chair'), false);
});

test('exact recipients receive one permanent honor and one notification across replay and store reconstruction', t => {
  const impostors = ['凤麒先生#5678', 'vmabaw#5959', 'MMM#5213', '未入选者#1234'];
  const f = fixture(t, [...ZOO_CHAIR_RECIPIENTS, ...impostors]);
  const beforeAccounts = f.db.prepare('SELECT * FROM accounts ORDER BY id').all();
  assert.equal(f.accounts.grantZooChairs().length, 13);
  f.advance();
  assert.deepEqual(f.accounts.grantZooChairs(), []);
  const restored = new AccountStore(f.db, { onAchievement: f.onAchievement });
  assert.deepEqual(restored.grantZooChairs(), []);
  assert.equal(count(f.db, 'account_achievements'), 13);
  assert.equal(count(f.db, 'account_notifications'), 13);
  assert.deepEqual(f.db.prepare('SELECT * FROM accounts ORDER BY id').all(), beforeAccounts);
  for (const user of f.users) {
    const award = honor(restored.profile(user.id));
    if (impostors.includes(user.name)) { assert.equal(award, undefined); continue; }
    assert.equal(award.title, '动物园议长');
    assert.equal(award.earnedAt, new Date(NOW).toISOString());
    const before = f.notifications.list(user.id).items;
    assert.equal(before.length, 1);
    assert.equal(before[0].body, ZOO_CHAIR_ACHIEVEMENTS.zoo_chair.description);
    assert.equal(before[0].url, '/profile#achievements');
    f.notifications.markRead(user.id, { all: true });
    restored.reconcileAchievementNotifications(user.id);
    assert.equal(f.notifications.summary(user.id).unreadCount, 0);
    assert.deepEqual(f.notifications.list(user.id).items.map(item => item.id), before.map(item => item.id));
  }
});

test('the honor adds no invitation allowance, publishing authority, management rights or judge certification', t => {
  const f = fixture(t, [FIRST]);
  const user = f.users[0];
  const rights = profile => ({ inviteTier: profile.inviteTier, inviteLimit: profile.inviteLimit,
    remaining: profile.remaining, canInvite: profile.canInvite, quotaSources: profile.quotaSources,
    canJudge: profile.canJudge, hasJudgeCertification: profile.hasJudgeCertification });
  const before = rights(f.accounts.profile(user.id));
  f.accounts.grantZooChairs();
  const profile = f.accounts.profile(user.id);
  assert.deepEqual(rights(profile), before);
  assert.equal(profile.inviteLimit, 0);
  assert.equal(f.notifications.canPublish(user.id), false);
  assert.throws(() => f.accounts.createInvite(user.id, { tier: 'management' }), { code: 'INVITE_FORBIDDEN' });
  assert.throws(() => f.accounts.listInvites(user.id, { scope: 'all' }), { code: 'INVITE_FORBIDDEN' });
  assert.equal(f.accounts.achievementSummary(profile).gameplayAchievementTotal, 0);
});

test('the honor uses identity summary ordering and respects individual and whole-profile privacy while statistics remain anonymous', t => {
  const f = fixture(t, [FIRST]), user = f.users[0];
  f.accounts.grantZooChairs();
  f.db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)').run(user.id, 'sponsor', new Date(NOW).toISOString());
  assert.deepEqual(f.accounts.achievementSummary(f.accounts.profile(user.id)).medals.map(item => item.id), ['zoo_chair', 'sponsor']);
  assert.equal(honor(f.accounts.publicProfile(user.name)).title, '动物园议长');
  f.accounts.setAchievementVisibility(user.id, 'zoo_chair', true);
  assert.equal(honor(f.accounts.publicProfile(user.name)), undefined);
  assert.ok(honor(f.accounts.profile(user.id)));
  assert.equal(f.accounts.achievementSummary(f.accounts.profile(user.id)).medals.some(item => item.id === 'zoo_chair'), false);
  f.accounts.setAchievementVisibility(user.id, 'zoo_chair', false);
  f.accounts.updatePrivacy(user.id, { hideStats: true, hideAchievements: true });
  assert.equal(honor(f.accounts.publicProfile(user.name)), undefined);
  assert.ok(honor(f.accounts.profile(user.id)));
  const stats = f.accounts.achievementStats().achievements.find(item => item.id === 'zoo_chair');
  assert.deepEqual(stats, { id: 'zoo_chair', unlockedPlayers: 1, percentage: 100 });
});

test('missing recipients stay eligible and reserved accounts are notified only after exact registration', async t => {
  const f = fixture(t), developer = seedAccount(f.db, '授荣开发者#1001', { tier: 'developer' });
  const reserved = seedAccount(f.db, FIRST, { registered: false });
  assert.equal(f.accounts.grantZooChairs().length, 1);
  assert.equal(f.notifications.summary(reserved.id).unreadCount, 0);
  const register = async name => f.accounts.register({ name, password: 'Chair-Test-Password-2026',
    inviteCode: f.accounts.createInvite(developer.id, { tier: 'ordinary' }).code });
  await register(FIRST);
  assert.deepEqual(f.accounts.grantZooChairs(FIRST), []);
  assert.equal(f.notifications.summary(reserved.id).unreadCount, 1);
  assert.equal(honor(f.accounts.profile(reserved.id)).earnedAt, new Date(NOW).toISOString());
  const late = await register(SECOND);
  assert.equal(f.accounts.grantZooChairs(SECOND).length, 1);
  assert.ok(honor(f.accounts.profile(late.account.id)));
  const lookalike = await register('vmabaw#5959');
  assert.deepEqual(f.accounts.grantZooChairs(lookalike.account.name), []);
  assert.equal(honor(f.accounts.profile(lookalike.account.id)), undefined);
});

test('notification failures and enclosing rollbacks atomically undo the complete honor batch', t => {
  const f = fixture(t, [FIRST, SECOND]);
  f.failFor(SECOND);
  assert.throws(() => f.accounts.grantZooChairs(), /Chair notification failed/);
  assert.equal(count(f.db, 'account_achievements'), 0);
  assert.equal(count(f.db, 'account_notifications'), 0);
  f.failFor(null);
  f.db.exec('BEGIN IMMEDIATE');
  assert.equal(f.accounts.grantZooChairs().length, 2);
  f.db.exec('ROLLBACK');
  assert.equal(count(f.db, 'account_achievements'), 0);
  assert.equal(count(f.db, 'account_notifications'), 0);
  assert.equal(f.accounts.grantZooChairs().length, 2);
});

test('the operator script previews without writes and applies only honors and notifications after a SQLite backup', async () => {
  await withTemporaryDirectory(async directory => {
    const path = join(directory, 'rooms.sqlite'), db = new DatabaseSync(path);
    try {
      new AccountStore(db);
      new NotificationStore(db);
      seedAccount(db, FIRST);
      seedAccount(db, SECOND);
      // A construction migration would recreate this unrelated table.
      db.exec('DROP TABLE account_website_visit_days');
      const schemaBefore = db.prepare('SELECT * FROM sqlite_schema ORDER BY type,name').all();
      const otherTables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT IN ('account_achievements','account_notifications','sqlite_sequence') ORDER BY name").all();
      const otherRows = () => otherTables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()]);
      const beforeRows = otherRows(), beforeFile = await readFile(path);
      const run = (...extra) => runZooChairGrants(['--db', path, ...extra], { print() {} });
      const preview = await run();
      assert.equal(preview.dryRun, true);
      assert.equal(preview.plannedAwards, 2);
      assert.equal(preview.plannedNotifications, 2);
      assert.deepEqual(await readFile(path), beforeFile);
      const applied = await run('--apply');
      assert.equal(applied.awardsAdded, 2);
      assert.equal(applied.notificationsCreated, 2);
      assert.deepEqual(otherRows(), beforeRows);
      assert.deepEqual(db.prepare('SELECT * FROM sqlite_schema ORDER BY type,name').all(), schemaBefore);
      const original = new DatabaseSync(join(applied.backupDirectory, 'before.sqlite'), { readOnly: true });
      try {
        assert.equal(count(original, 'account_achievements'), 0);
        assert.equal(count(original, 'account_notifications'), 0);
        assert.equal(count(original, 'accounts'), 2);
      } finally { original.close(); }
      const replay = await run('--apply');
      assert.equal(replay.awardsAdded, 0);
      assert.equal(replay.notificationsCreated, 0);
      assert.equal(count(db, 'account_achievements'), 2);
      assert.equal(count(db, 'account_notifications'), 2);
      await assert.rejects(runZooChairGrants(['--db', path, '--name', FIRST], { print() {} }), /grant-zoo-chairs/);
    } finally { db.close(); }
  });
});

test('server startup and HTTP registration reconcile the frozen recipients with the standard achievement notice', async () => {
  await withTemporaryDirectory(async directory => {
    const sqliteFile = join(directory, 'rooms.sqlite'), db = new DatabaseSync(sqliteFile);
    let existing;
    try {
      new AccountStore(db);
      existing = seedAccount(db, FIRST);
      seedAccount(db, '议长开发者#1001', { tier: 'developer' });
    } finally { db.close(); }
    const server = await createServer({ sqliteFile, dataFile: join(directory, 'rooms.json'), refreshCoinsEnabled: false, managementLoginFile: null });
    try {
      assert.ok(honor(server.accounts.profile(existing.id)));
      const notice = server.notificationStore.list(existing.id).items.find(item => item.title === '获得成就 · 动物园议长');
      assert.equal(notice.body, ZOO_CHAIR_ACHIEVEMENTS.zoo_chair.description);
      const developer = server.accounts.findByName('议长开发者#1001');
      const invitation = server.accounts.createInvite(developer.id, { tier: 'ordinary' });
      await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          name: SECOND, password: 'Chair-Test-Password-2026', inviteCode: invitation.code,
        }),
      });
      assert.equal(response.status, 201);
      const { account } = await response.json();
      assert.equal(honor(account).title, '动物园议长');
      assert.equal(server.notificationStore.list(account.id).items.filter(item => item.title === '获得成就 · 动物园议长').length, 1);
    } finally { await new Promise(resolveClose => server.close(resolveClose)); }
  });
});

test('operator preview and its shared grant path keep original honor ownership after rename without awarding recycled names', async () => {
  await withTemporaryDirectory(async directory => {
    const path = join(directory, 'rooms.sqlite'), db = new DatabaseSync(path);
    try {
      const accounts = new AccountStore(db);
      const notifications = new NotificationStore(db);
      const renamed = seedAccount(db, FIRST), deleted = seedAccount(db, SECOND);
      accounts.lifecycle.rename(renamed, '更名后的园长#1234', new Date(NOW + 1).toISOString());
      accounts.lifecycle.tombstone(deleted, false, new Date(NOW + 1).toISOString());
      const firstReplacement = seedAccount(db, FIRST), secondReplacement = seedAccount(db, SECOND);
      const run = (...extra) => runZooChairGrants(['--db', path, ...extra], { print() {} });
      const preview = await run('--dry-run');
      assert.equal(preview.plannedAwards, 1);
      assert.equal(preview.recipients.find(row => row.name === FIRST).accountId, renamed.id);
      assert.equal(preview.recipients.find(row => row.name === SECOND).accountId, null);
      const added = grantZooChairAchievements(db, { onAchievement: ({ accountId, name, achievement, eventKey, dedupePrefix }) =>
        notifications.create({ recipientAccountId: accountId, recipientName: name, kind: 'system', title: achievement.title,
          body: achievement.description, url: '/profile#achievements', eventKey, dedupePrefix }) });
      assert.equal(added.length, 1);
      assert.equal(honor(accounts.profile(renamed.id)).title, '动物园议长');
      for (const replacement of [firstReplacement, secondReplacement]) {
        assert.equal(honor(accounts.profile(replacement.id)), undefined);
        assert.equal(notifications.list(replacement.id).items.length, 0);
      }
      assert.equal(notifications.list(renamed.id).items.length, 1);
      assert.equal(db.prepare("SELECT 1 FROM account_achievements WHERE account_id=? AND tier='zoo_chair'").get(deleted.id), undefined);
    } finally { db.close(); }
  });
});
