import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore, INVITE_TIERS } from '../../lib/accounts.mjs';
import { NotificationStore } from '../../lib/notifications.mjs';
import { GOD_SERVICE_ACHIEVEMENTS, godBureauParticipation, godServiceEvents } from '../../lib/god-bureau.mjs';

const PASSWORD = 'God-Bureau-Tests!2026';
const OLD = '旧任上帝#1234', NEXT = '新任上帝#5678', AUXILIARY = '辅助裁判#9999';
const tiers = Object.values(GOD_SERVICE_ACHIEVEMENTS);
const honors = profile => profile.achievements.filter(achievement => Object.hasOwn(GOD_SERVICE_ACHIEVEMENTS, achievement.id));
const instant = number => new Date(Date.UTC(2026, 9, 1, 0, number)).toISOString();
const candidate = (name, round, roomId = 'service-room', offset = 0) => ({ name, roomId, round, earnedAt: instant(round + offset) });
const candidates = (name, count, roomId = 'service-room', offset = 0) => Array.from({ length: count }, (_, index) => candidate(name, index + 1, `${roomId}-${index + 1}`, offset));
const settled = (number, name, finalScore = 0, extra = {}) => ({ number, confirmedAt: instant(number),
  results: [], godResult: { finalScore, judgeName: name }, ...extra });

test('directory participation can aggregate stable account owners across rename and exclude recycled-name history', () => {
  const history = { rooms: { fixture: { id: 'fixture', phase: 'finished', roundNumber: 3,
    players: [{ id: 'original-player', name: NEXT }, { id: 'replacement-player', name: OLD }],
    rounds: [
      { number: 1, confirmedAt: instant(1), picks: { 'original-player': 21 }, results: [{ playerId: 'original-player', name: OLD, finalScore: 7 }] },
      { number: 2, confirmedAt: instant(2), picks: { 'original-player': 21 }, results: [{ playerId: 'original-player', name: NEXT, finalScore: 3 }] },
      { number: 3, confirmedAt: instant(3), picks: { 'replacement-player': 21 }, results: [{ playerId: 'replacement-player', name: OLD, finalScore: -2 }] },
    ],
  } } };
  const totals = godBureauParticipation(history, { resolveOwner: (name, { at }) => name === NEXT ? 'original-account'
    : name === OLD ? at < instant(3) ? 'original-account' : 'replacement-account' : null });
  assert.equal(totals.get('original-account').totalParticipatedRounds, 2);
  assert.equal(totals.get('original-account').totalParticipatedTournaments, 1);
  assert.equal(totals.get('original-account').lastPlayedAt, instant(2));
  assert.equal(totals.get('replacement-account').totalParticipatedRounds, 1);
  assert.equal(totals.get('replacement-account').lastPlayedAt, instant(3));
  assert.equal(totals.has(OLD), false);
  assert.equal(godBureauParticipation(history).get(OLD).totalParticipatedRounds, 2, 'standalone legacy callers retain the name interface');
  assert.equal(godBureauParticipation(history, { resolveOwner: () => null }).size, 0, 'unresolved ownership cannot be assigned by matching current names');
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

async function fixture(t, names = [], { legacyEvents = [] } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  t.after(() => db.close());
  if (legacyEvents.length) {
    db.exec(`CREATE TABLE account_god_service (
      room_id TEXT NOT NULL,round_number INTEGER NOT NULL CHECK(round_number > 0),
      name TEXT NOT NULL,earned_at TEXT NOT NULL,PRIMARY KEY(room_id,round_number))`);
    const insert = db.prepare('INSERT INTO account_god_service VALUES(?,?,?,?)');
    for (const event of legacyEvents) insert.run(event.roomId, event.round, event.name, event.earnedAt);
  }
  let notifications, failureName = null;
  const delivered = [];
  const onAchievement = event => {
    delivered.push(event);
    notifications.create({ recipientName: event.name, kind: 'system', title: event.achievement.title,
      body: event.achievement.description || '获得成就。', url: '/profile#achievements',
      eventKey: event.eventKey, dedupePrefix: event.dedupePrefix });
    if (event.name === failureName) throw new Error('God notification failed');
  };
  const accounts = new AccountStore(db, { onAchievement });
  notifications = new NotificationStore(db);
  const developer = (await accounts.register({ name: '神明测试开发者#1001', password: PASSWORD,
    inviteCode: accounts.bootstrapInvite().code })).account;
  const register = async name => (await accounts.register({ name, password: PASSWORD,
    inviteCode: accounts.createInvite(developer.id, { tier: 'ordinary' }).code })).account;
  const users = new Map();
  for (const name of names) users.set(name, await register(name));
  const grant = items => transaction(db, () => accounts.grantGodService(items));
  const certify = user => transaction(db, () => accounts.grantTutorialAchievement(user.id, 'judge'));
  return { db, accounts, notifications, delivered, onAchievement, register, users, grant, certify,
    failFor: name => { failureName = name; } };
}

test('service honors have the four cumulative identity thresholds and grant no invitation tier', () => {
  assert.deepEqual(tiers.map(({ title, minTournaments, rarity }) => [title, minTournaments, rarity]), [
    ['见习上帝', 1, 'rare'], ['初级上帝', 5, 'uncommon'], ['资深上帝', 15, 'epic'], ['宗师上帝', 30, 'legendary'],
  ]);
  for (const tier of tiers) {
    assert.equal(tier.category, 'identity');
    assert.equal(Object.hasOwn(INVITE_TIERS, tier.id), false);
  }
});

test('extraction counts settled primary and auxiliary judges from immutable snapshots and ignores previews', () => {
  const room = { id: 'transfer', phase: 'settlement', roundNumber: 6, judgeName: NEXT,
    god: { name: NEXT }, judges: [{ name: OLD }, { name: NEXT }, { name: AUXILIARY }],
    rounds: [settled(1, ` ${OLD} `, 0, { referees: [{ name: ` ${OLD} `, role: 'god' },
      { name: AUXILIARY, role: 'auxiliary' }, { name: AUXILIARY, role: 'auxiliary' }] }),
      settled(2, NEXT, -3, { referees: [{ name: NEXT, role: 'god' }] }),
      settled(3, undefined, 0, { god: { judgeName: OLD }, referees: [{ name: OLD, role: 'god' }] }),
      settled(4, AUXILIARY, 100, { confirmedAt: null }), settled(5, NEXT, Infinity)],
    current: { godResult: { finalScore: 999, judgeName: AUXILIARY } } };
  const result = godServiceEvents({ rooms: { transfer: room } });
  assert.deepEqual(result.map(({ name, round, role }) => [name, round, role]).sort(),
    [[OLD, 1, 'god'], [AUXILIARY, 1, 'auxiliary'], [NEXT, 2, 'god'], [OLD, 3, 'god']].sort());
  assert.deepEqual(result.find(event => event.name === OLD), { name: OLD, roomId: 'transfer', round: 1, earnedAt: instant(1), role: 'god' });
  room.rounds.push(settled(6, NEXT, 0, { referees: [] }));
  assert.equal(godServiceEvents(room).some(event => event.round === 6), false, 'an empty immutable roster never falls back to live room membership');
});

test('legacy fallback counts known historical helpers but excludes judges who joined after settlement', () => {
  const room = { id: 'historical-help', rounds: [settled(1, OLD)], judges: [
    { name: OLD }, { name: AUXILIARY }, { name: NEXT, joinedAt: instant(2) }, { name: 'invalid tag' },
  ] };
  assert.deepEqual(godServiceEvents(room).map(({ name, role }) => [name, role]).sort(),
    [[OLD, 'god'], [AUXILIARY, 'auxiliary']].sort());
  room.rounds[0].godResult.judgeName = undefined;
  room.god = { name: NEXT };
  assert.equal(godServiceEvents(room).find(event => event.name === NEXT).role, 'god');
  delete room.god;
  room.judgeName = NEXT;
  assert.equal(godServiceEvents(room).find(event => event.name === NEXT).role, 'god');
});

test('finished current-only legacy settlements are counted once while an archive remains authoritative', () => {
  const room = { id: 'legacy', phase: 'finished', roundNumber: 2, createdAt: instant(0), updatedAt: instant(2),
    god: { name: OLD }, rounds: [settled(1, OLD)], current: { godResult: { finalScore: 0, judgeName: NEXT } } };
  assert.deepEqual(godServiceEvents({ rooms: { legacy: room } }).map(({ name, round, earnedAt }) => [name, round, earnedAt]),
    [[OLD, 1, instant(1)], [NEXT, 2, instant(2)]]);
  room.rounds.push(settled(2, OLD));
  assert.deepEqual(godServiceEvents({ rooms: { legacy: room } }).map(({ name, round }) => [name, round]), [[OLD, 1], [OLD, 2]]);
  room.phase = 'playing';
  room.rounds.pop();
  assert.equal(godServiceEvents([room]).length, 1);
});

test('tutorial, demo and test engines never count as real God service', () => {
  const room = { id: 'real', phase: 'finished', roundNumber: 1, rounds: [settled(1, OLD)] };
  for (const mode of ['judge', 'player', 'test', 'auto']) {
    const demo = { ...room, id: `demo-${mode}`, demo: { mode } };
    assert.deepEqual(godServiceEvents(demo), []);
    assert.deepEqual(godServiceEvents({ rooms: { real: room, demo } }).map(event => event.roomId), ['real']);
  }
  for (const tutorialExamples of [true, false]) {
    assert.deepEqual(godServiceEvents({ tutorialExamples, rooms: { real: room } }), []);
  }
  assert.deepEqual(godServiceEvents({ ...room, liveTest: { scenario: 'owl-6' } }), []);
  assert.deepEqual(godServiceEvents({ ...room, liveTest: { simulation: { mode: 'log_replay' } } }), []);
});

test('round ledger preserves unregistered exact full BattleTags and awards their later registration', async t => {
  const f = await fixture(t, ['旧任上帝#1235', 'oldjudge#1234']);
  assert.deepEqual(f.grant(candidates(OLD, 5)), []);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_god_service').get().count, 5);
  const registered = await f.register(OLD);
  assert.equal(honors(registered)[0].id, 'god_service_junior');
  assert.equal(honors(registered)[0].earnedAt, instant(5));
  assert.equal(f.notifications.list(registered.id).items.length, 1);
  assert.deepEqual(f.grant([]), [], 'stored rounds reconcile without requiring another history candidate');
  for (const user of f.users.values()) assert.deepEqual(honors(f.accounts.profile(user.id)), []);
  assert.deepEqual(f.grant([{ ...candidate('invalid tag', 1), roomId: 'invalid' }]), []);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_god_service').get().count, 5);
});

test('service matching normalizes Unicode while retaining BattleTag case and numeric suffix', async t => {
  const f = await fixture(t, ['Café#1234', 'café#1234', 'Café#1235']);
  const normalized = f.users.get('Café#1234');
  f.grant([candidate(' Cafe\u0301#1234 ', 1)]);
  assert.equal(honors(f.accounts.profile(normalized.id)).length, 1);
  assert.deepEqual(honors(f.accounts.profile(f.users.get('café#1234').id)), []);
  assert.deepEqual(honors(f.accounts.profile(f.users.get('Café#1235').id)), []);
  const directory = f.accounts.godBureau();
  f.certify(f.users.get('café#1234'));
  f.certify(f.users.get('Café#1235'));
  assert.deepEqual(f.accounts.godBureau().judges.map(judge => [judge.name, judge.completedTournaments]),
    [['Café#1235', 0], ['café#1234', 0]], 'all registered certificate holders appear, including zero service');
  assert.deepEqual(directory.judges, []);
});

test('progression stores every permanent threshold, displays the highest and uses the actual kth settlement time', async t => {
  const f = await fixture(t, [OLD]);
  const user = f.users.get(OLD);
  for (const count of [1, 5, 15, 30]) {
    const added = f.grant(candidates(OLD, count).reverse());
    assert.equal(added.length, 1);
    assert.equal(added[0].id, tiers.find(tier => tier.minTournaments === count).id);
    const profile = f.accounts.profile(user.id);
    assert.equal(honors(profile).length, 1);
    assert.equal(honors(profile)[0].earnedAt, instant(count));
    assert.equal(honors(profile)[0].title, tiers.find(tier => tier.minTournaments === count).title);
    assert.equal(f.accounts.achievementSummary(profile).gameplayAchievementTotal, 0);
  }
  const permanent = f.db.prepare("SELECT tier,earned_at FROM account_achievements WHERE account_id = ? AND tier LIKE 'god_service_%'").all(user.id);
  assert.equal(permanent.length, 4);
  assert.equal(f.notifications.list(user.id).items.length, 4);
  for (const tier of tiers) {
    assert.equal(permanent.find(item => item.tier === tier.id).earned_at, instant(tier.minTournaments));
    assert.equal(f.accounts.achievementStats().achievements.find(item => item.id === tier.id).unlockedPlayers, 1);
  }
});

test('many settled rounds in one tournament earn one participation and use the earliest qualifying settlement', async t => {
  const f = await fixture(t, [OLD]);
  const user = f.users.get(OLD);
  f.certify(user);
  const oneTournament = Array.from({ length: 30 }, (_, index) => candidate(OLD, index + 1));
  assert.equal(f.grant(oneTournament.reverse()).length, 1);
  assert.equal(honors(f.accounts.profile(user.id))[0].id, 'god_service_apprentice');
  assert.equal(honors(f.accounts.profile(user.id))[0].earnedAt, instant(1));
  const judge = f.accounts.godBureau().judges[0];
  assert.equal(judge.completedTournaments, 1);
  assert.equal(judge.completedRounds, 30);
  assert.equal(judge.lastServedAt, instant(30));
});

test('profile honor progress counts current distinct tournaments across primary and auxiliary attendance', async t => {
  const f = await fixture(t, [OLD, NEXT]);
  const user = f.users.get(OLD);
  f.grant([...candidates(OLD, 5),
    { ...candidate(OLD, 1, 'auxiliary-one'), role: 'auxiliary' },
    { ...candidate(OLD, 1, 'auxiliary-two'), role: 'auxiliary' },
    candidate(OLD, 2, 'auxiliary-one'),
    { ...candidate(OLD, 2, 'service-room-1'), role: 'auxiliary' },
    ...candidates(NEXT, 15)]);

  const profile = f.accounts.profile(user.id), honor = honors(profile)[0];
  assert.equal(honor.id, 'god_service_junior');
  assert.equal(honor.completedTournaments, 7, 'the actual total exceeds the five-tournament award threshold');
  assert.equal(profile.canJudge, false, 'permanent honor progress does not require a current certificate');
  assert.equal(honors(f.accounts.achievementSummary(profile))[0].completedTournaments, 7);
  assert.equal(f.accounts.achievementSummary(profile).medals.find(item => item.id === honor.id).completedTournaments, 7);
  assert.deepEqual(honors(f.accounts.publicProfile(OLD))[0], honor);

  assert.deepEqual(f.grant([candidate(OLD, 1, 'later-tournament', 30)]), [], 'an additional tournament need not unlock another grade');
  const updated = honors(f.accounts.profile(user.id))[0];
  assert.equal(updated.id, honor.id);
  assert.equal(updated.earnedAt, honor.earnedAt);
  assert.equal(updated.completedTournaments, 8, 'each profile read refreshes progress without changing the honor');
  assert.equal(honors(f.accounts.publicProfile(OLD))[0].completedTournaments, 8);
});

test('honor progress remains visible with private stats and bureau membership, and follows achievement privacy', async t => {
  const f = await fixture(t, [OLD]);
  const user = f.users.get(OLD);
  f.grant(candidates(OLD, 7));
  f.accounts.updatePrivacy(user.id, { hideStats: true, hideAchievements: false, hideGodBureau: true });
  assert.equal(honors(f.accounts.publicProfile(OLD))[0].completedTournaments, 7);
  assert.equal(honors(f.accounts.achievementSummary(f.accounts.publicProfile(OLD)))[0].completedTournaments, 7);

  f.accounts.setAchievementVisibility(user.id, 'god_service_junior', true);
  assert.deepEqual(honors(f.accounts.publicProfile(OLD)), []);
  assert.doesNotMatch(JSON.stringify(f.accounts.publicProfile(OLD)), /completedTournaments/);
  assert.equal(honors(f.accounts.profile(user.id))[0].completedTournaments, 7);
  f.accounts.setAchievementVisibility(user.id, 'god_service_junior', false);
  f.accounts.updatePrivacy(user.id, { hideStats: true, hideAchievements: true });
  assert.doesNotMatch(JSON.stringify(f.accounts.publicProfile(OLD)), /completedTournaments/);
  assert.equal(honors(f.accounts.profile(user.id))[0].completedTournaments, 7);
});

test('old single-owner schema migrates without data loss and old round grades correct once after complete auxiliary backfill', async t => {
  const oldRounds = Array.from({ length: 30 }, (_, index) => candidate(OLD, index + 1, 'old-room'));
  const f = await fixture(t, [OLD], { legacyEvents: oldRounds });
  const user = f.users.get(OLD);
  f.certify(user);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_god_service').get().count, 30);
  assert.deepEqual(f.db.prepare('PRAGMA table_info(account_god_service)').all().filter(column => column.pk)
    .sort((a, b) => a.pk - b.pk).map(column => column.name), ['room_id', 'round_number', 'name']);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM account_god_service WHERE role = 'god'").get().count, 30);
  for (const tier of tiers) f.db.prepare('INSERT OR REPLACE INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)')
    .run(user.id, tier.id, instant(tier.minTournaments));
  f.db.prepare("DELETE FROM account_notifications WHERE account_id = ? AND event_key LIKE 'achievement:god_service_%'").run(user.id);
  f.notifications.create({ recipientName: OLD, kind: 'system', title: '宗师上帝', body: '旧局数等级',
    eventKey: 'achievement:god_service_master:history' });
  const restored = new AccountStore(f.db, { onAchievement: f.onAchievement });
  assert.equal(honors(restored.profile(user.id))[0].id, 'god_service_master', 'constructor does not correct before full history import');
  assert.equal(f.db.prepare('SELECT value FROM account_meta WHERE key = ?').get('god_service_tournaments_v1'), undefined);
  f.delivered.length = 0;
  const backfill = candidates(OLD, 4, 'auxiliary-room', 30).map(event => ({ ...event, role: 'auxiliary' }));
  transaction(f.db, () => restored.grantGodService(backfill));
  assert.equal(honors(restored.profile(user.id))[0].id, 'god_service_junior');
  assert.equal(honors(restored.profile(user.id))[0].earnedAt, instant(34));
  assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM account_achievements WHERE account_id = ? AND tier IN ('god_service_senior','god_service_master')").get(user.id).count, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS count FROM account_notifications WHERE account_id = ? AND event_key = 'achievement:god_service_master:history'").get(user.id).count, 0);
  assert.deepEqual(f.delivered.map(event => event.achievement.id), ['god_service_junior']);
  const juniorNotice = f.db.prepare("SELECT body FROM account_notifications WHERE account_id = ? AND event_key = 'achievement:god_service_junior:history'").get(user.id);
  assert.match(juniorNotice.body, /5 场/u);
  assert.equal(restored.godBureau().judges[0].completedTournaments, 5);
  assert.equal(restored.godBureau().judges[0].auxiliaryTournaments, 4);
  f.delivered.length = 0;
  transaction(f.db, () => restored.grantGodService(backfill));
  const restarted = new AccountStore(f.db, { onAchievement: f.onAchievement });
  transaction(f.db, () => restarted.grantGodService(backfill));
  assert.deepEqual(f.delivered, []);
  const noticesBefore = f.db.prepare('SELECT COUNT(*) AS count FROM account_notifications WHERE account_id = ?').get(user.id).count;
  restarted.reconcileAchievementNotifications(user.id);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_notifications WHERE account_id = ?').get(user.id).count, noticesBefore);
  f.db.prepare('DELETE FROM account_god_service WHERE room_id <> ?').run('old-room');
  transaction(f.db, () => restarted.grantGodService([]));
  assert.equal(honors(restarted.profile(user.id))[0].id, 'god_service_junior', 'after the one-time unit correction future earned honors remain permanent');
  assert.equal(honors(restarted.profile(user.id))[0].completedTournaments, 1, 'current progress is not inflated to a permanent honor threshold');
  assert.equal(restarted.godBureau().judges[0].level.id, 'god_service_junior');
});

test('failed correction notification restores old grades, notices and migration state for a safe retry', async t => {
  const f = await fixture(t, [OLD]);
  const user = f.users.get(OLD);
  f.db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)')
    .run(user.id, 'god_service_master', instant(30));
  f.notifications.create({ recipientName: OLD, kind: 'system', title: '宗师上帝', body: '旧局数等级',
    eventKey: 'achievement:god_service_master:history' });
  f.failFor(OLD);
  assert.throws(() => f.grant([candidate(OLD, 1)]), /God notification failed/);
  assert.equal(honors(f.accounts.profile(user.id))[0].id, 'god_service_master');
  assert.equal(honors(f.accounts.profile(user.id))[0].completedTournaments, 0, 'a known zero total remains zero');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_god_service').get().count, 0);
  assert.equal(f.db.prepare('SELECT value FROM account_meta WHERE key = ?').get('god_service_tournaments_v1'), undefined);
  assert.equal(f.notifications.list(user.id).items[0].title, '宗师上帝');
  f.failFor(null);
  f.grant([candidate(OLD, 1)]);
  assert.equal(honors(f.accounts.profile(user.id))[0].id, 'god_service_apprentice');
  assert.equal(f.notifications.list(user.id).items.length, 1);
});

test('backlog announces only the highest honor and repeated startup or notification reconciliation produces no extra messages', async t => {
  const f = await fixture(t, [OLD]);
  const user = f.users.get(OLD);
  const allRounds = candidates(OLD, 30).reverse();
  assert.equal(f.grant(allRounds).length, 4);
  assert.equal(f.delivered.filter(event => event.name === OLD).length, 1);
  assert.equal(f.delivered.find(event => event.name === OLD).achievement.id, 'god_service_master');
  assert.deepEqual(f.grant(allRounds), []);
  assert.deepEqual(f.grant(allRounds.map(event => ({ ...event, earnedAt: instant(99) }))), []);
  const restored = new AccountStore(f.db, { onAchievement: f.onAchievement });
  assert.deepEqual(transaction(f.db, () => restored.grantGodService([])), []);
  f.notifications.markRead(user.id, { all: true });
  restored.reconcileAchievementNotifications(user.id);
  restored.reconcileAchievementNotifications(user.id);
  const messages = f.notifications.list(user.id).items;
  assert.equal(messages.length, 1);
  assert.ok(messages[0].readAt);
  assert.equal(f.notifications.summary(user.id).unreadCount, 0);
  assert.equal(honors(restored.profile(user.id))[0].earnedAt, instant(30));
});

test('historical backfill corrects milestone timestamps without duplicating or downgrading permanent honors', async t => {
  const f = await fixture(t, [OLD]);
  const user = f.users.get(OLD);
  f.grant(candidates(OLD, 5, 'later', 30));
  assert.equal(honors(f.accounts.profile(user.id))[0].earnedAt, instant(35));
  assert.deepEqual(f.grant(candidates(OLD, 5, 'earlier')), []);
  assert.equal(honors(f.accounts.profile(user.id))[0].earnedAt, instant(5));
  assert.equal(f.notifications.list(user.id).items.length, 1);
  assert.equal(f.db.prepare("SELECT earned_at FROM account_achievements WHERE account_id = ? AND tier = 'god_service_apprentice'").get(user.id).earned_at, instant(1));
});

test('attendance retains several judges per round and replay cannot change their settled timestamp or role', async t => {
  const f = await fixture(t, [OLD, NEXT, AUXILIARY]);
  f.grant([candidate(OLD, 1), { ...candidate(AUXILIARY, 1), role: 'auxiliary' }, candidate(NEXT, 2)]);
  assert.deepEqual(f.grant([{ ...candidate(OLD, 1), earnedAt: instant(99), role: 'auxiliary' },
    { ...candidate(AUXILIARY, 1), earnedAt: instant(99), role: 'god' }]), []);
  assert.deepEqual(f.db.prepare('SELECT round_number,name,role,earned_at FROM account_god_service ORDER BY round_number,name').all()
    .map(({ round_number, name, role, earned_at }) => [round_number, name, role, earned_at]).sort(),
  [[1, OLD, 'god', instant(1)], [1, AUXILIARY, 'auxiliary', instant(1)], [2, NEXT, 'god', instant(2)]].sort());
  assert.equal(honors(f.accounts.profile(f.users.get(OLD).id)).length, 1);
  assert.equal(honors(f.accounts.profile(f.users.get(NEXT).id)).length, 1);
  assert.equal(honors(f.accounts.profile(f.users.get(AUXILIARY).id))[0].id, 'god_service_apprentice');
});

test('directory includes all certified accounts, counts tournaments, splits roles and exposes only business fields', async t => {
  const f = await fixture(t, [OLD, NEXT, AUXILIARY]);
  const old = f.users.get(OLD), next = f.users.get(NEXT), auxiliary = f.users.get(AUXILIARY);
  f.certify(old);
  f.certify(next);
  f.certify(auxiliary);
  f.grant(candidates(OLD, 5));
  f.grant([{ ...candidate(OLD, 1, 'other-room'), role: 'auxiliary' }, candidate(OLD, 2, 'other-room'),
    candidate(NEXT, 1, 'next-room')]);
  f.accounts.updatePrivacy(old.id, { hideStats: true, hideAchievements: true });
  f.accounts.setAchievementVisibility(old.id, 'god_service_junior', true);
  const directory = f.accounts.godBureau();
  assert.deepEqual(directory.summary, { qualifiedJudges: 3, totalTournaments: 7 });
  assert.deepEqual(directory.judges.map(judge => [judge.name, judge.completedRounds]), [[OLD, 7], [NEXT, 1], [AUXILIARY, 0]]);
  assert.equal(directory.judges[0].completedTournaments, 6);
  assert.equal(directory.judges[0].primaryTournaments, 6);
  assert.equal(directory.judges[0].auxiliaryTournaments, 1, 'one tournament can include both roles');
  assert.equal(directory.judges[0].lastServedAt, instant(5));
  assert.equal(directory.judges[0].lastPlayedAt, null, 'the service ledger alone cannot supply player participation');
  assert.deepEqual(directory.judges[0].level, directory.tiers[1]);
  assert.deepEqual(Object.keys(directory.judges[0]).sort(), ['auxiliaryTournaments', 'completedRounds', 'completedTournaments', 'divineOffice',
    'lastParticipatedAt', 'lastParticipationRole', 'lastPlayedAt', 'lastServedAt', 'level', 'name', 'primaryTournaments', 'totalParticipatedRounds', 'totalParticipatedTournaments']);
  assert.deepEqual(directory.pagination, { page: 1, pageSize: 20, totalItems: 3, totalPages: 1 });
  assert.equal(directory.judges[2].divineOffice.status, 'roaming');
  assert.equal(directory.judges[2].level, null);
  assert.equal(directory.judges[2].lastParticipatedAt, null);
  assert.equal(directory.judges[2].lastPlayedAt, null);
  assert.equal(JSON.stringify(directory).includes(old.id), false);
  assert.deepEqual(honors(f.accounts.publicProfile(OLD)), [], 'directory does not undo profile privacy');
  assert.equal(honors(f.accounts.profile(old.id)).length, 1);

  f.db.prepare("DELETE FROM account_achievements WHERE account_id = ? AND tier = 'judge_tutorial'").run(old.id);
  assert.equal(f.accounts.profile(old.id).canJudge, false);
  assert.equal(honors(f.accounts.profile(old.id))[0].id, 'god_service_junior');
  assert.deepEqual(f.accounts.godBureau().summary, { qualifiedJudges: 2, totalTournaments: 1 });
  assert.equal(f.accounts.godBureau().judges.some(judge => judge.name === OLD), false);
});

test('service honors never add invitation allowance, management authority, or judge certification', async t => {
  const f = await fixture(t, [OLD]);
  const user = f.users.get(OLD);
  const rights = profile => ({ inviteTier: profile.inviteTier, inviteLimit: profile.inviteLimit, issued: profile.issued,
    remaining: profile.remaining, canInvite: profile.canInvite, quotaSources: profile.quotaSources, canJudge: profile.canJudge });
  const before = rights(f.accounts.profile(user.id));
  f.grant(candidates(OLD, 30));
  assert.deepEqual(rights(f.accounts.profile(user.id)), before);
  assert.equal(f.notifications.canPublish(user.id), false);
  assert.deepEqual(f.accounts.godBureau().judges, []);
  f.accounts.setAchievementVisibility(user.id, 'god_service_master', true);
  assert.deepEqual(honors(f.accounts.publicProfile(OLD)), []);
  assert.equal(honors(f.accounts.profile(user.id))[0].id, 'god_service_master');
  f.accounts.setAchievementVisibility(user.id, 'god_service_master', false);
  assert.equal(honors(f.accounts.publicProfile(OLD))[0].id, 'god_service_master');
});

test('directory pagination, search, grade filters and sorting operate on actual participants with an unfiltered summary', async t => {
  const names = Array.from({ length: 23 }, (_, index) => `裁判${String(index + 1).padStart(2, '0')}#1000`);
  const f = await fixture(t, [...names, AUXILIARY]);
  for (const user of f.users.values()) f.certify(user);
  f.grant(names.flatMap((name, index) => candidates(name, index === 0 ? 5 : 1, `room-${index}`, index * 2)));
  const first = f.accounts.godBureau();
  assert.equal(first.judges.length, 20);
  assert.deepEqual(first.pagination, { page: 1, pageSize: 20, totalItems: 24, totalPages: 2 });
  assert.deepEqual(first.summary, { qualifiedJudges: 24, totalTournaments: 27 });
  assert.equal(first.judges[0].name, names[0]);
  const second = f.accounts.godBureau({ page: '2' });
  assert.equal(second.judges.length, 4);
  assert.equal(new Set([...first.judges, ...second.judges].map(judge => judge.name)).size, 24);
  assert.equal(f.accounts.godBureau({ page: 99 }).pagination.page, 2);
  const junior = f.accounts.godBureau({ level: 'god_service_junior' });
  assert.deepEqual(junior.judges.map(judge => judge.name), [names[0]]);
  assert.deepEqual(junior.summary, first.summary);
  assert.deepEqual(f.accounts.godBureau({ search: '裁判02#1000' }).judges.map(judge => judge.name), [names[1]]);
  assert.equal(f.accounts.godBureau({ sort: 'recent' }).judges[0].name, names.at(-1));
  assert.deepEqual(f.accounts.godBureau({ search: 'not present' }).pagination, { page: 1, pageSize: 20, totalItems: 0, totalPages: 1 });
  for (const options of [{ page: 0 }, { page: '1.0' }, { page: '1e2' }, { page: [] }, { page: Number.MAX_SAFE_INTEGER + 1 },
    { search: [] }, { search: 'a'.repeat(101) }, { search: 'bad\nsearch' }, { level: 'god_service_fake' }, { sort: 'rounds' }, { pageSize: 10 }]) {
    assert.throws(() => f.accounts.godBureau(options), error => error.status === 400);
  }
});

test('invalid settlement data and notification failure roll back all round and honor writes', async t => {
  const f = await fixture(t, [OLD, NEXT]);
  for (const invalid of [{ roomId: '' }, { round: 0 }, { round: 1.5 }, { earnedAt: 'invalid' }, { role: 'observer' }]) {
    assert.throws(() => f.grant([candidate(OLD, 1), { ...candidate(NEXT, 2), ...invalid }]), /上帝履历/);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_god_service').get().count, 0);
  }
  f.failFor(NEXT);
  assert.throws(() => f.grant([candidate(OLD, 1), candidate(NEXT, 2)]), /God notification failed/);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM account_god_service').get().count, 0);
  for (const user of f.users.values()) {
    assert.deepEqual(honors(f.accounts.profile(user.id)), []);
    assert.equal(f.notifications.list(user.id).items.length, 0);
  }
});
