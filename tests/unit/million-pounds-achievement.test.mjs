import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccountStore } from '../../lib/accounts.mjs';
import { GAMEPLAY_ACHIEVEMENTS, gameplayAchievements, gameplayAchievementEvents } from '../../lib/gameplay-achievements.mjs';
import { migrateAccountIdentities } from '../../lib/migrations/account-identities.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';

const GOLDEN = 'golden_miner', MILLION = 'million_pounds';
const NAME = '矿工园长#1000';
const PASSWORD = 'Million-Pounds!2026';
const stamp = index => new Date(Date.UTC(2026, 9, 15 + index, 12)).toISOString();
const minerIds = achievements => achievements.filter(item => [GOLDEN, MILLION].includes(item.id)).map(item => item.id);

function completedRoom({ name = NAME, caps = [99], id = 'coin-room' } = {}) {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: index ? `陪赛园长${index}#1015` : name }));
  return { id, phase: 'finished', plannedRounds: caps.length, players,
    rounds: caps.map((coinCap, index) => ({ number: index + 1, confirmedAt: stamp(index),
      picks: Object.fromEntries(players.map(player => [player.id, 20])), skills: [],
      results: players.map((player, rank) => ({ playerId: player.id, rank: rank + 1, finalScore: 9 - rank, trace: [] })),
      achievementReports: [{ id: `cap-${index}`, playerId: 'p1', coinCap, status: 'approved' }],
    })) };
}

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'zoo-million-pounds-'));
  const filename = join(directory, 'accounts.sqlite');
  let db, accounts, notifications, failOnMillion = false;
  function open() {
    db = new DatabaseSync(filename);
    db.exec('PRAGMA foreign_keys = ON');
    accounts = new AccountStore(db, { onAchievement: event => {
      notifications.create({ recipientName: event.name, kind: 'system', title: event.achievement.title,
        body: event.achievement.description ?? '获得身份成就', url: '/profile#achievements',
        eventKey: event.eventKey, dedupePrefix: event.dedupePrefix });
      if (failOnMillion && event.achievement.id === MILLION) throw new Error('升级通知失败');
    } });
    notifications = new NotificationStore(db);
  }
  open();
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });
  const owner = await accounts.register({ name: NAME, password: PASSWORD, inviteCode: accounts.bootstrapInvite().code });
  return { owner, get db() { return db; }, get accounts() { return accounts; },
    failOnMillion(value) { failOnMillion = value; },
    restart() { db.close(); open(); },
    notices(accountId = owner.account.id) {
      return notifications.list(accountId).items.filter(item => ['黄金矿工', '百万英镑'].includes(item.title));
    } };
}

function grant(f, room) {
  f.db.exec('BEGIN IMMEDIATE');
  try { const result = f.accounts.grantGameplayAchievements(gameplayAchievementEvents(room)); f.db.exec('COMMIT'); return result; }
  catch (error) { f.db.exec('ROLLBACK'); throw error; }
}
const eventCount = (f, id, accountId = f.owner.account.id) => f.db.prepare(
  'SELECT COUNT(*) AS count FROM account_achievement_events WHERE account_id = ? AND tier = ?').get(accountId, id).count;
const profileMiners = (f, accountId = f.owner.account.id) => f.accounts.profile(accountId).achievements.filter(item => [GOLDEN, MILLION].includes(item.id));

test('approved final caps 98, 99 and 100 apply the hidden upgrade threshold without changing settlements', () => {
  assert.equal(GAMEPLAY_ACHIEVEMENTS[MILLION].title, '百万英镑');
  assert.ok(GAMEPLAY_ACHIEVEMENTS[MILLION].description.includes('你是说...你把银行撬开了？'));
  for (const coinCap of [98, 99, 100]) {
    const room = completedRoom({ caps: [coinCap] }), before = structuredClone(room);
    const events = gameplayAchievementEvents(room);
    assert.deepEqual(minerIds(events), coinCap < 99 ? [GOLDEN] : [GOLDEN, MILLION]);
    assert.deepEqual(minerIds(gameplayAchievements(room)), minerIds(events));
    if (coinCap >= 99) assert.equal(events[0].eventKey, events[1].eventKey, 'both achievements share the immutable game event key');
    assert.deepEqual(room, before);
  }
});

test('demo, tutorials, unconfirmed or unapproved reports and malformed caps cannot unlock the upgrade', () => {
  for (const change of [
    room => { room.demo = true; },
    room => { room.tutorial = true; },
    room => { delete room.rounds[0].confirmedAt; },
    ...['pending', 'rejected', undefined].map(status => room => { room.rounds[0].achievementReports[0].status = status; }),
    ...['99', 99.5, NaN, Infinity].map(coinCap => room => { room.rounds[0].achievementReports[0].coinCap = coinCap; }),
    room => { room.rounds[0].achievementReports[0].playerId = 'absent-player'; },
    room => { delete room.rounds[0].achievementReports; },
  ]) {
    const room = completedRoom(); change(room);
    assert.deepEqual(gameplayAchievementEvents(room), []);
  }
});

test('upgrade profiles show only Million Pounds while both ledgers count each qualifying game through replay and restart', async t => {
  const f = await fixture(t), room = completedRoom({ caps: [98, 99, 100] });
  grant(f, { ...room, rounds: room.rounds.slice(0, 1) });
  assert.deepEqual(profileMiners(f).map(item => [item.id, item.count]), [[GOLDEN, 1]]);
  grant(f, { ...room, rounds: room.rounds.slice(0, 2) });
  assert.deepEqual(profileMiners(f).map(item => [item.id, item.count]), [[MILLION, 1]]);
  assert.equal(eventCount(f, GOLDEN), 2);
  assert.equal(eventCount(f, MILLION), 1);
  grant(f, room);
  assert.deepEqual(profileMiners(f).map(item => [item.id, item.count]), [[MILLION, 2]]);
  assert.equal(profileMiners(f)[0].earnedAt, stamp(1));
  assert.equal(eventCount(f, GOLDEN), 3);
  assert.equal(eventCount(f, MILLION), 2);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_achievements WHERE tier IN (?,?)').get(GOLDEN, MILLION).count, 2);
  assert.deepEqual(f.notices().map(item => item.title).sort(), ['百万英镑', '黄金矿工'].sort());
  const noticeIds = f.notices().map(item => item.id);
  room.rounds[1].achievementReports.push({ ...room.rounds[1].achievementReports[0], id: 'duplicate-report' });
  assert.deepEqual(grant(f, room), []);
  f.restart();
  assert.deepEqual(grant(f, room), []);
  f.accounts.reconcileAchievementNotifications();
  assert.equal(eventCount(f, GOLDEN), 3);
  assert.equal(eventCount(f, MILLION), 2);
  assert.deepEqual(f.notices().map(item => item.id), noticeIds);
  assert.deepEqual(f.accounts.publicProfile(NAME).achievements.filter(item => [GOLDEN, MILLION].includes(item.id)), profileMiners(f));
});

test('first game at 99 grants and notifies both facts once, and upgrade failures roll back both awards', async t => {
  const f = await fixture(t), room = completedRoom();
  f.failOnMillion(true);
  assert.throws(() => grant(f, room), /升级通知失败/);
  assert.deepEqual(profileMiners(f), []);
  assert.equal(eventCount(f, GOLDEN), 0);
  assert.equal(eventCount(f, MILLION), 0);
  assert.deepEqual(f.notices(), []);
  f.failOnMillion(false);
  assert.deepEqual(grant(f, room).map(item => item.id), [GOLDEN, MILLION]);
  assert.deepEqual(profileMiners(f).map(item => [item.id, item.count]), [[MILLION, 1]]);
  assert.deepEqual(f.notices().map(item => item.title).sort(), ['百万英镑', '黄金矿工'].sort());
  assert.deepEqual(grant(f, room), []);
  assert.equal(f.notices().length, 2);
});

test('historical approved reports backfill after registration and participate in anonymous statistics despite profile privacy', async t => {
  const f = await fixture(t), name = '历史矿工#1001', room = completedRoom({ name, caps: [99, 100] });
  assert.deepEqual(grant(f, room), [], 'unregistered names are skipped until the account exists');
  const invite = f.accounts.createInvite(f.owner.account.id, {});
  const member = await f.accounts.register({ name, password: PASSWORD, inviteCode: invite.code });
  assert.equal(grant(f, room).length, 2);
  assert.equal(profileMiners(f, member.account.id)[0].count, 2);
  f.accounts.updatePrivacy(member.account.id, { hideStats: true, hideAchievements: true });
  assert.deepEqual(f.accounts.publicProfile(name).achievements, []);
  const stats = f.accounts.achievementStats();
  assert.equal(stats.totalPlayers, 2);
  for (const id of [GOLDEN, MILLION]) assert.deepEqual(stats.achievements.find(item => item.id === id), { id, unlockedPlayers: 1, percentage: 50 });
  f.restart();
  assert.deepEqual(grant(f, room), []);
  assert.equal(profileMiners(f, member.account.id)[0].count, 2);
  assert.equal(f.notices(member.account.id).length, 2);
});

test('account merges retain both achievement facts and union their stable per-game events', async t => {
  const f = await fixture(t), legacyName = '旧矿工#1001';
  const legacy = await f.accounts.bindLegacy(legacyName, ['legacy-million-token']);
  const source = completedRoom({ name: legacyName, caps: [99, 100] });
  const target = completedRoom({ caps: [99, 100] });
  target.rounds[1].number = 3;
  assert.equal(gameplayAchievementEvents(source)[0].eventKey, gameplayAchievementEvents(target)[0].eventKey);
  grant(f, source); grant(f, target);
  assert.equal(eventCount(f, MILLION, legacy.id), 2);
  assert.equal(eventCount(f, MILLION), 2);
  const mapping = { [legacyName]: NAME };
  assert.equal(migrateAccountIdentities(f.db, mapping, { dryRun: true }).accountsMerged, 1);
  assert.equal(eventCount(f, MILLION, legacy.id), 2);
  assert.equal(migrateAccountIdentities(f.db, mapping).accountsMerged, 1);
  for (const id of [GOLDEN, MILLION]) assert.equal(eventCount(f, id), 3);
  assert.deepEqual(profileMiners(f).map(item => [item.id, item.count]), [[MILLION, 3]]);
  source.players[0].name = NAME;
  assert.deepEqual(grant(f, source), []);
  assert.equal(eventCount(f, MILLION), 3);
  assert.equal(migrateAccountIdentities(f.db, mapping).changedRows, 0);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
});
