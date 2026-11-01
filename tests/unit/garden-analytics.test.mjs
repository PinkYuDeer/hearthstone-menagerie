import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { RefreshCoinStore } from '../../lib/refresh-coins.mjs';
import { GardenAnalyticsStore, canViewGardenAnalytics } from '../../lib/garden-analytics.mjs';
import { createAccountHttp } from '../../lib/account-http.mjs';
import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID } from '../../lib/skills.mjs';
import { animalStats } from '../../lib/animal-stats.mjs';

const DAY = 86400000;
const INITIAL_TIME = Date.parse('2026-10-21T08:00:00.000Z');

function fixture(t, { discussion = false, coinsEnabled = false } = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON');
  let time = INITIAL_TIME;
  const accounts = new AccountStore(db, { now: () => time });
  const coins = coinsEnabled ? new RefreshCoinStore(db, { now: () => time }) : null;
  db.exec('CREATE TABLE account_match_history(room_id TEXT PRIMARY KEY,state TEXT NOT NULL)');
  if (discussion) db.exec(`
    CREATE TABLE discussion_topics(id TEXT PRIMARY KEY,author_name TEXT,kind TEXT,status TEXT,created_at TEXT);
    CREATE TABLE discussion_comments(id TEXT PRIMARY KEY,author_name TEXT,created_at TEXT);
    CREATE TABLE discussion_votes(topic_id TEXT,voter_name TEXT,created_at TEXT);
    CREATE TABLE discussion_comment_votes(comment_id TEXT,voter_name TEXT,created_at TEXT);
    CREATE TABLE discussion_boosts(id TEXT PRIMARY KEY,author_name TEXT,created_at TEXT);
  `);
  const seed = (id, tier = 'ordinary', { registered = true, createdAt = '2026-01-01T00:00:00Z' } = {}) => {
    db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,invite_tier,redeemed_invite_id,created_at,updated_at)
      VALUES(?,?,'hash','secret',?,?,?,?)`).run(id, `${id}#1234`, tier, registered ? `invite-${id}` : null, createdAt, createdAt);
    accounts.lifecycle.claim({ id, name: `${id}#1234` }, createdAt, { registration: true });
    return { id, name: `${id}#1234`, inviteTier: tier, hasJudgeCertification: true, canJudge: true };
  };
  const identity = (actor, tier) => db.prepare('INSERT OR IGNORE INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)')
    .run(actor.id, tier, new Date(time).toISOString());
  const invite = (actor, tier, { revoked = false, grantTier = null, id = `grant-${actor.id}-${tier}` } = {}) => {
    db.prepare(`INSERT INTO account_invites(id,code,code_digest,tier,redeemed_by,created_at,revoked_at,grant_tier)
      VALUES(?,?,?,?,?,?,?,?)`).run(id, id, id, tier, actor.id, new Date(time).toISOString(), revoked ? new Date(time).toISOString() : null, grantTier);
    return id;
  };
  const activity = (actor, at) => db.prepare('INSERT OR REPLACE INTO account_website_activity(account_id,last_seen_at) VALUES(?,?)').run(actor.id, at);
  const archive = room => db.prepare('INSERT OR REPLACE INTO account_match_history VALUES(?,?)').run(room.id, JSON.stringify(room));
  const manager = seed('manager', 'management');
  const engine = { rooms: {} };
  const store = new GardenAnalyticsStore(db, { engine, refreshCoins: coins, now: () => time });
  const statistics = (days = 7, actor = manager) => store.statistics(actor, { days });
  const snapshots = () => ['account_refresh_coin_wallets', 'account_refresh_coin_ledger', 'account_refresh_coin_grants',
    'account_refresh_coin_codes', 'account_refresh_coin_redemptions'].map(table => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
  const http = () => createAccountHttp({ accounts: { authenticate: token => {
    const row = db.prepare('SELECT id FROM accounts WHERE id=? AND redeemed_invite_id IS NOT NULL').get(token);
    return row ? { ...accounts.profile(row.id), canJudge: true, hasJudgeCertification: true } : null;
  }, profile: (...args) => accounts.profile(...args),
    redeemInvite: (...args) => accounts.redeemInvite(...args),
    setAchievementVisibility: (...args) => accounts.setAchievementVisibility(...args),
    updatePrivacy: (...args) => accounts.updatePrivacy(...args),
    achievementSummary: (...args) => accounts.achievementSummary(...args),
  }, engine, refreshCoins: coins, gardenAnalytics: store, bodyJson: async request => request.payload,
  json: (response, status, body) => Object.assign(response, { status, body }) });
  const invoke = async (router, path, { actor = manager, method = 'GET', payload } = {}) => {
    const request = { url: path, method, payload, headers: { host: 'localhost', 'content-type': 'application/json',
      cookie: actor ? `zoo_account=${actor.id}` : '' } };
    const response = { headers: {}, setHeader(key, value) { this.headers[key.toLowerCase()] = value; } };
    request.account = await router.authenticate(request);
    await router.handle(request, response, new URL(path, 'http://localhost'));
    return { ...response, account: request.account };
  };
  return { db, accounts, coins, seed, identity, invite, activity, archive, manager, engine, store, statistics, snapshots, http, invoke,
    setTime: value => { time = typeof value === 'number' ? value : Date.parse(value); } };
}

const result = (playerId, extra = {}) => ({ playerId, roleId: 1, finalScore: 5, ...extra });
const round = (number, at, results = [result('p1')], extra = {}) => ({ number, confirmedAt: at, results, ...extra });
const room = (id, rounds = [], extra = {}) => ({ id, phase: 'finished', roundNumber: rounds.at(-1)?.number ?? 1,
  createdAt: '2026-10-01T00:00:00Z', players: [{ id: 'p1', name: '选手甲#4567' }], rounds, ...extra });

test('chair honor grants read-only analytics based on stored achievement and refreshes after revocation', async t => {
  const f = fixture(t), chair = f.seed('chair'), ordinary = f.seed('ordinary');
  const router = f.http();
  assert.equal(f.store.canView(chair),false);
  assert.equal(f.store.canView({...ordinary,achievements:[{id:'zoo_chair'}],canViewGardenAnalytics:true}),false);
  f.identity(chair,'zoo_chair');
  assert.equal(f.store.canView(chair),true,'prepared permission reads current honor rows');
  for (const path of ['/api/auth/me']) {
    assert.equal((await f.invoke(router,path,{actor:chair})).body.account.canViewGardenAnalytics,true);
  }
  for (const path of ['/api/account/analytics','/api/account/analytics/animals','/api/account/analytics/members']) {
    assert.equal((await f.invoke(router,path,{actor:chair})).status,200);
    await assert.rejects(f.invoke(router,path,{actor:ordinary}),{status:403});
  }
  assert.equal(f.accounts.profile(chair.id).canInvite,false);
  f.db.prepare("DELETE FROM account_achievements WHERE account_id=? AND tier='zoo_chair'").run(chair.id);
  assert.equal(f.store.canView(chair),false);
  await assert.rejects(f.invoke(router,'/api/account/analytics',{actor:chair}),{status:403});
  const unregistered = f.seed('unregistered-chair','ordinary',{registered:false});
  f.identity(unregistered,'zoo_chair');
  assert.equal(f.store.canView(unregistered),false);
});

test('current stored identities authorize combined roles, active grants and revocations without trusting profile flags', t => {
  const f = fixture(t), founder = f.seed('founder', 'founder'), ordinary = f.seed('ordinary');
  f.identity(founder, 'management');
  assert.equal(f.store.canView(founder), true, 'a stronger founder badge does not hide management');
  assert.equal(f.store.canView({ ...ordinary, inviteTier: 'developer', identities: ['management'], canViewGardenAnalytics: true }), false);
  assert.equal(f.store.canView(f.seed('unverified', 'management', { registered: false })), false);
  f.invite(ordinary, 'management');
  assert.equal(f.store.canView(ordinary), true, 'an active grant is itself an owned identity');
  const grant = f.invite(founder, 'management', { revoked: true });
  assert.equal(f.store.canView(founder), false, 'all grants revoked invalidates a historical management achievement');
  f.db.prepare('UPDATE account_invites SET revoked_at=NULL WHERE id=?').run(grant);
  assert.equal(f.store.canView(founder), true);
  const stats = f.statistics();
  assert.equal(stats.identities.find(identity => identity.id === 'management').accounts, 3);
  assert.equal(stats.identities.some(identity => ['founder', 'tavern_founder'].includes(identity.id)), false);
  f.db.prepare('UPDATE account_invites SET revoked_at=? WHERE id=?').run('2026-10-21', grant);
  assert.throws(() => f.statistics(7, founder), { status: 403 }, 'cached aggregate results do not cache access');
  assert.throws(() => f.statistics(7, null), { status: 401 });
});

test('empty data returns explicit zero aggregates and coverage without creating wallets or inventing DAU history', t => {
  const f = fixture(t), before = f.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n;
  const stats = f.statistics();
  assert.equal(stats.overview.registeredAccounts, 1);
  assert.equal(stats.overview.active24h, 0);
  assert.equal(stats.overview.newAccounts, 0);
  assert.equal(stats.coinEconomy, null);
  assert.equal(stats.trend.length, 7);
  assert.ok(stats.trend.every(item => item.newAccounts === 0 && item.checkIns === 0 && item.settledRounds === 0 && item.topics === 0 && item.comments === 0));
  assert.equal(stats.coverage.checkIns.available, false);
  assert.ok(stats.trend.every(item => !Object.hasOwn(item, 'activeAccounts') && !Object.hasOwn(item, 'dau')));
  assert.equal(stats.tournaments.settledRounds, 0);
  assert.equal(stats.discussions.participants, 0);
  assert.equal(stats.coverage.discussions.available, false);
  assert.equal(stats.coverage.activity.earliestLastSeenAt, null);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, before);
});

test('check-in trend counts unique verified accounts per Beijing day, independently of rolling visits and coin amounts', t => {
  const f = fixture(t), first = f.seed('first'), second = f.seed('second');
  const unverified = f.seed('unverified', 'ordinary', { registered: false });
  // A legacy-shaped table permits duplicate receipts to exercise deduplication.
  f.db.exec(`CREATE TABLE account_refresh_coin_ledger(account_id TEXT,kind TEXT,amount REAL,business_day TEXT,created_at TEXT)`);
  const insert = (actor, at, day, kind = 'check_in', amount = 1) => f.db.prepare('INSERT INTO account_refresh_coin_ledger VALUES(?,?,?,?,?)')
    .run(actor.id, kind, amount, day, at);
  insert(first, '2026-10-14T15:59:59.999Z', '2026-10-14');
  insert(first, '2026-10-14T16:00:00Z', '2026-10-15');
  insert(first, '2026-10-20T00:00:00+08:00', '2026-10-20', 'check_in', 5);
  insert(first, '2026-10-20T01:00:00+08:00', '2026-10-20');
  insert(second, '2026-10-20 08:00:00', '2026-10-20');
  insert(second, '2026-10-21T08:00:00.000Z', '2026-10-21');
  insert(unverified, '2026-10-21T00:00:00Z', '2026-10-21');
  insert(first, '2026-10-21T08:00:00.001Z', '2026-10-21');
  insert(first, 'invalid', '2026-10-21');
  insert(first, '2026-10-21T07:00:00Z', '2026-10-20');
  insert(first, '2026-10-21T07:00:00Z', '2026-10-21', 'developer_grant');
  insert(first, '2026-10-21T07:00:00Z', '2026-10-21', 'check_in', 0);
  f.activity(first, '2026-10-20T01:00:00Z');
  f.activity(second, '2026-10-21T08:00:00Z');
  const before = f.db.prepare('SELECT * FROM account_refresh_coin_ledger').all();
  const stats = f.statistics();
  assert.deepEqual(stats.trend.map(row => row.checkIns), [1, 0, 0, 0, 0, 2, 1]);
  assert.equal(stats.overview.active24h, 1, 'yesterday midnight is outside the current rolling 24h');
  assert.equal(stats.coverage.checkIns.available, true);
  assert.equal(f.statistics(30).trend.at(-2).checkIns, 2);
  assert.equal(f.statistics(90).trend.at(-1).checkIns, 1);
  assert.deepEqual(f.db.prepare('SELECT * FROM account_refresh_coin_ledger').all(), before);
});

test('successful daily check-in receipts feed the admin trend without provisioning or changing any wallets', t => {
  const f = fixture(t, { coinsEnabled: true }), actor = f.seed('checked');
  f.coins.checkIn(actor.id);
  f.coins.checkIn(actor.id);
  const before = f.snapshots(), stats = f.statistics();
  assert.equal(stats.trend.at(-1).checkIns, 1);
  assert.equal(stats.coverage.checkIns.available, true);
  assert.deepEqual(f.snapshots(), before);
});

test('Beijing natural dates and rolling last-seen windows include their exact boundaries but omit missing or future activity', t => {
  const f = fixture(t);
  f.seed('before', 'ordinary', { createdAt: '2026-10-14T15:59:59.999Z' });
  const boundary = f.seed('boundary', 'ordinary', { createdAt: '2026-10-14T16:00:00Z' });
  const local = f.seed('local', 'ordinary', { createdAt: '2026-10-21 00:00:00' });
  const older = f.seed('older'), older30 = f.seed('older30'), missing = f.seed('missing'), future = f.seed('future');
  f.activity(boundary, new Date(INITIAL_TIME - DAY).toISOString());
  f.activity(local, new Date(INITIAL_TIME - 7 * DAY).toISOString());
  f.activity(older, new Date(INITIAL_TIME - 7 * DAY - 1).toISOString());
  f.activity(older30, new Date(INITIAL_TIME - 30 * DAY).toISOString());
  f.activity(future, new Date(INITIAL_TIME + 1).toISOString());
  const stats = f.statistics();
  assert.deepEqual(stats.window, { days: 7, startDay: '2026-10-15', endDay: '2026-10-21',
    startAt: '2026-10-14T16:00:00.000Z', endAt: '2026-10-21T08:00:00.000Z' });
  assert.equal(stats.overview.newAccounts, 2);
  assert.equal(stats.trend[0].newAccounts, 1);
  assert.equal(stats.trend.at(-1).newAccounts, 1);
  assert.equal(stats.overview.active24h, 1);
  assert.equal(stats.overview.active7d, 2);
  assert.equal(stats.overview.active30d, 4);
  assert.equal(stats.overview.activeInWindow, 2);
  assert.equal(stats.coverage.activity.trackedAccounts, 4);
  assert.equal(f.statistics(30).trend.length, 30);
  assert.equal(f.statistics('90').trend.length, 90);
  for (const days of [0, 8, '', '07', '7.0', '7 ', null, true, [], {}]) assert.throws(() => f.statistics(days), { status: 400 });
  assert.equal(f.store.canView(missing), false);
});

test('historical and live room copies merge by room ID and round number; previews, tests and future settlements do not inflate totals', t => {
  const f = fixture(t), at = '2026-10-20T16:00:00Z';
  const first = round(1, '2026-10-14T15:59:59.999Z', [result('old')], { referees: [{ name: '旧裁判#1111' }] });
  const second = round(2, at, [result('p1'), result('p1')], { referees: [{ name: '裁判甲#1234' }, { name: '副裁判#1234' }] });
  f.archive(room('shared', [first], { players: [{ id: 'old', name: '旧选手#4321' }], judgeName: '不应回填的新裁判#9999' }));
  f.engine.rooms.shared = room('shared', [first, first, second], { formerPlayers: [{ id: 'old', name: '旧选手#4321' }],
    current: { ...second }, judgeName: '不应回填的新裁判#9999' });
  f.engine.rooms.demo = room('demo', [second], { demo: true });
  f.engine.rooms.test = room('test', [second], { liveTest: { retired: true } });
  f.engine.rooms.preview = room('preview', [], { phase: 'settlement', current: { results: [result('p1')] } });
  f.engine.rooms.legacy = room('legacy', [], { current: { skillResults: [result('p1')] } });
  f.engine.rooms.future = room('future', [round(1, '2026-10-22T00:00:00Z')]);
  f.engine.rooms.invalid = room('invalid', [{ number: 1, confirmedAt: at, results: [{ playerId: 'p1', finalScore: '5' }] }]);
  f.db.prepare('INSERT INTO account_match_history VALUES(?,?)').run('bad-json', '{');
  const stats = f.statistics();
  assert.equal(stats.tournaments.totalRooms, 5);
  assert.equal(stats.tournaments.ongoingRooms, 1);
  assert.equal(stats.tournaments.completedTournaments, 2);
  assert.equal(stats.tournaments.settledRounds, 3);
  assert.equal(stats.tournaments.playerSeats, 3);
  assert.equal(stats.tournaments.uniquePlayers, 2);
  assert.equal(stats.tournaments.uniqueReferees, 3, 'current room roster cannot invent an extra historical referee');
  assert.deepEqual(stats.tournaments.window, { createdRooms: 0, averageDailyRooms: 0,
    completedTournaments: 1, settledRounds: 1, playerSeats: 1, uniquePlayers: 1, uniqueReferees: 2 });
  assert.equal(stats.trend.find(item => item.day === '2026-10-21').settledRounds, 1);
  assert.equal(stats.coverage.rooms.excludedDemoOrTest, 2);
  assert.equal(stats.coverage.rooms.duplicateSnapshots, 1);
  assert.equal(stats.coverage.rooms.undatedSettledRounds, 1);
  assert.equal(stats.coverage.rooms.invalidSnapshots, 1);
  const payload = JSON.stringify(stats);
  for (const privateValue of ['旧选手#4321', '选手甲#4567', '副裁判#1234', 'shared', 'manager#1234']) assert.equal(payload.includes(privateValue), false);
});

test('a settled archive survives a newer live snapshot that no longer carries its rounds', t => {
  const f = fixture(t);
  f.archive(room('preserved', [round(1, '2026-10-14T16:00:00Z')]));
  f.engine.rooms.preserved = room('preserved', [], { phase: 'draw', roundNumber: 2, current: { results: [result('p1')] } });
  const stats = f.statistics();
  assert.equal(stats.tournaments.settledRounds, 1);
  assert.equal(stats.tournaments.window.settledRounds, 1);
  assert.equal(stats.tournaments.completedTournaments, 0);
  assert.equal(stats.trend[0].settledRounds, 1);
});

test('daily room average uses retained creations within Beijing natural dates, includes zero days and deduplicates archived copies', t => {
  const f = fixture(t);
  f.archive(room('shared', [], { phase: 'disbanded', createdAt: '2026-10-14T16:00:00Z' }));
  f.engine.rooms.shared = room('shared', [], { phase: 'lobby', createdAt: null });
  f.engine.rooms.local = room('local', [], { createdAt: '2026-10-21 00:00:00' });
  f.engine.rooms.asOf = room('asOf', [], { createdAt: '2026-10-21T08:00:00Z' });
  f.engine.rooms.before = room('before', [], { createdAt: '2026-10-14T15:59:59.999Z' });
  f.engine.rooms.future = room('future', [], { createdAt: '2026-10-21T08:00:00.001Z' });
  f.engine.rooms.unknown = room('unknown', [], { createdAt: 'invalid' });
  f.engine.rooms.demo = room('demo', [], { createdAt: '2026-10-21T00:00:00Z', demo: true });
  const seven = f.statistics();
  assert.equal(seven.tournaments.window.createdRooms, 3);
  assert.equal(seven.tournaments.window.averageDailyRooms, 3 / 7);
  assert.equal(seven.coverage.rooms.undatedRooms, 1);
  const thirty = f.statistics(30);
  assert.equal(thirty.tournaments.window.createdRooms, 4);
  assert.equal(thirty.tournaments.window.averageDailyRooms, 4 / 30);
  assert.equal(f.statistics(90).tournaments.window.averageDailyRooms, 4 / 90);
});

test('animal rankings count native presence per confirmed round, valid ban stages and deterministic ties across windows', t => {
  const f = fixture(t), at = '2026-10-20T00:00:00Z';
  const players = [{ id: 'p1', name: '选手甲#4567' }, { id: 'p2', name: '选手乙#4567' }];
  const first = round(1, '2026-10-14T16:00:00Z', [result('p1'), result('p2'), result('g', { kind: 'god', roleId: GOD_ROLE_ID })], {
    picks: { p1: { roleId: 2 }, p2: 7, g: 28, outsider: 28 },
    skills: [{ kind: 'copy', payload: { copiedRoleId: 1 } }], bans: { p1: ['3', 4, 4], p2: [{ roleId: 3 }, 'bad', 99] },
  });
  const second = round(2, at, [result('p1'), result('p2')], { picks: { p1: 2, p2: 1 }, bans: { p1: [4, 5] } });
  const third = round(3, at, [result('p1'), result('p1')], { bans: { p1: [0, 'bad'] } });
  const outside = round(4, '2026-10-14T15:59:59.999Z', [result('p1', { roleId: 28 })], { bans: { p1: [28] } });
  f.archive(room('ranked', [first, second, third, outside], { players, god: { id: 'g' } }));
  f.engine.rooms.ranked = room('ranked', [first, second, third, outside], { players, god: { id: 'g' } });
  f.engine.rooms.preview = room('preview', [], { phase: 'settlement', current: { ...first }, players });
  f.engine.rooms.test = room('test', [first], { isTest: true, players });
  f.engine.rooms.future = room('future', [round(1, '2026-10-21T08:00:00.001Z', [result('p1', { roleId: 28 })])]);
  const { animals } = f.statistics();
  assert.equal(animals.rounds, 3);
  assert.equal(animals.banRounds, 2);
  assert.deepEqual(animals.selection.top.map(item => [item.roleId, item.count, item.samples, item.rate]),
    [[1, 2, 3, 66.67], [2, 2, 3, 66.67], [7, 1, 3, 33.33]]);
  assert.deepEqual(animals.selection.bottom.map(item => [item.roleId, item.count, item.rate]), [[3, 0, 0], [4, 0, 0], [5, 0, 0]]);
  assert.deepEqual(animals.ban.top.map(item => [item.roleId, item.count, item.samples, item.rate]),
    [[4, 2, 2, 100], [3, 1, 2, 50], [5, 1, 2, 50]]);
  assert.deepEqual(animals.ban.bottom.map(item => item.roleId), [1, 2, 6]);
  assert.equal(f.statistics(30).animals.rounds, 4);
  assert.equal(f.statistics(30).animals.banRounds, 3);
});

test('animal perspective distinguishes no samples from measured zero rates and excludes undated legacy settlements', t => {
  const f = fixture(t);
  assert.deepEqual(f.statistics().animals, { rounds: 0, banRounds: 0, selection: { top: [], bottom: [] }, ban: { top: [], bottom: [] } });
  f.engine.rooms.draw = room('draw', [round(1, '2026-10-21T07:00:00Z', [result('p1', { roleId: 8 })])]);
  f.engine.rooms.legacy = room('legacy', [], { current: { skillResults: [result('p1')] } });
  f.setTime(INITIAL_TIME + 30000);
  const { animals } = f.statistics();
  assert.equal(animals.rounds, 1);
  assert.equal(animals.selection.top[0].name, '小猫');
  assert.equal(animals.selection.top[0].rate, 100);
  assert.equal(animals.selection.bottom[0].rate, 0);
  assert.deepEqual(animals.ban, { top: [], bottom: [] }, 'first-round draws cannot manufacture a ban denominator');
});

test('founder identities remain excluded from statistics while their management identity still authorizes access', t => {
  const f = fixture(t), founder = f.seed('founder', 'founder'), tavernFounder = f.seed('tavern-founder', 'tavern_founder');
  f.identity(founder, 'management');
  f.identity(tavernFounder, 'tavern_founder');
  assert.equal(f.store.canView(founder), true);
  assert.equal(f.store.canView(tavernFounder), false);
  const stats = f.statistics(7, founder);
  assert.equal(stats.overview.registeredAccounts, 3);
  assert.equal(stats.identities.find(item => item.id === 'management').accounts, 2);
  assert.equal(stats.identities.some(item => /创始人/.test(item.label)), false);
});

test('analytics forwards each selected natural-day window to the coin report without caching the wrong range', t => {
  const f = fixture(t), calls = [];
  f.store.refreshCoins = { statistics(actor, options) { calls.push([actor.id, options.days]); return { window: { days: options.days } }; } };
  for (const days of [7, 30, 90]) assert.equal(f.statistics(days).coinEconomy.window.days, days);
  assert.equal(f.statistics(7).coinEconomy.window.days, 7);
  assert.deepEqual(calls, [['manager', 7], ['manager', 30], ['manager', 90]]);
});

test('animal samples agree with the atlas when confirmed archives retain picks and bans but lost valid scores', t => {
  const f = fixture(t), at = '2026-10-21T07:00:00Z';
  f.engine.rooms.legacy = room('legacy', [
    round(1, at, [result('p1')], { picks: { p1: 1 }, bans: { p1: [3] } }),
    round(2, at, [{ playerId: 'p1', roleId: 2 }], { picks: { p1: 2 }, bans: { p1: [4] } }),
  ]);
  const stats = f.statistics(), atlas = animalStats(f.engine, 2).unversioned;
  assert.equal(stats.tournaments.window.settledRounds, 1);
  assert.equal(stats.animals.rounds, atlas.rounds);
  const animal = stats.animals.selection.top.find(item => item.roleId === 2);
  assert.equal(animal.rate, atlas.selectionRate);
  assert.equal(animal.count, atlas.selectedRounds);
  const ban = stats.animals.ban.top.find(item => item.roleId === 4);
  assert.equal(ban.rate, animalStats(f.engine, 4).unversioned.banRate);
});

test('coin statistics share the captured report time when the read crosses Beijing midnight', t => {
  const f = fixture(t, { coinsEnabled: true });
  f.coins.initializeRegistration(f.manager.id);
  const before = Date.parse('2026-10-21T15:59:59.999Z');
  f.setTime(before);
  f.coins.now = () => before + 1;
  const report = f.statistics();
  assert.deepEqual(report.coinEconomy.window, report.window);
  assert.equal(report.coinEconomy.asOf, report.asOf);
  assert.equal(report.window.endDay, '2026-10-21');
  f.setTime(before + 1);
  const after = f.statistics();
  assert.deepEqual(after.coinEconomy.window, after.window);
  assert.equal(after.window.endDay, '2026-10-22');
});

test('an incomplete live copy cannot erase archived scores while accepting its legacy animal-only samples', t => {
  const f = fixture(t), at = '2026-10-21T07:00:00Z';
  f.archive(room('partial', [round(1, at, [result('p1')], { picks: { p1: 1 } })]));
  f.engine.rooms.partial = room('partial', [round(1, at, [{ playerId: 'p1', roleId: 1 }], { picks: { p1: 1 } }),
    round(2, at, [{ playerId: 'p1', roleId: 2 }], { picks: { p1: 2 } })]);
  const report = f.statistics();
  assert.equal(report.tournaments.settledRounds, 1);
  assert.equal(report.tournaments.completedTournaments, 1);
  assert.equal(report.tournaments.playerSeats, 1);
  assert.equal(report.animals.rounds, 2);
  assert.deepEqual(report.animals.selection.top.slice(0, 2).map(item => [item.roleId, item.count]), [[1, 1], [2, 1]]);
});

test('ongoing room count excludes disbanded rooms and historical snapshots absent from the live server', t => {
  const f = fixture(t);
  f.archive(room('disbanded-lobby', [], {phase:'disbanded'}));
  f.archive(room('disbanded-match', [round(1,'2026-10-21T07:00:00Z')], {phase:'disbanded'}));
  f.archive(room('stale-snapshot', [], {phase:'playing'}));
  f.engine.rooms.lobby = room('lobby', [], {phase:'seating'});
  f.engine.rooms.finished = room('finished', [round(1,'2026-10-21T07:00:00Z')]);
  f.engine.rooms.removed = room('removed', [], {phase:'disbanded'});
  const stats = f.statistics();
  assert.equal(stats.tournaments.ongoingRooms,1);
  assert.equal(stats.tournaments.settledRounds,2,'archived settlements remain in historical totals');
});

test('discussion aggregates count retained rows and normalize participants without exposing names, body text or tokens', t => {
  const f = fixture(t, { discussion: true });
  f.db.prepare('INSERT INTO discussion_topics VALUES(?,?,?,?,?)').run('t1', '作者#1234', 'website', 'pending', '2026-10-14T15:59:59.999Z');
  f.db.prepare('INSERT INTO discussion_topics VALUES(?,?,?,?,?)').run('t2', '作者#1234', 'change', 'applied', '2026-10-14T16:00:00Z');
  f.db.prepare('INSERT INTO discussion_comments VALUES(?,?,?)').run('c1', 'e\u0301#1234', '2026-10-21 00:00:00');
  f.db.prepare('INSERT INTO discussion_votes VALUES(?,?,?)').run('t2', 'é#1234', '2026-10-21T07:00:00Z');
  f.db.prepare('INSERT INTO discussion_comment_votes VALUES(?,?,?)').run('c1', '投票者#1234', '2026-10-14T15:59:59Z');
  f.db.prepare('INSERT INTO discussion_boosts VALUES(?,?,?)').run('b1', '作者#1234', '2026-10-21T08:00:00Z');
  f.db.prepare('INSERT INTO discussion_comments VALUES(?,?,?)').run('future', '未来身份#1234', '2026-10-21T08:00:00.001Z');
  const stats = f.statistics();
  assert.deepEqual(stats.discussions.window, { topics: 1, comments: 1, topicVotes: 1, commentVotes: 0, boosts: 1, participants: 2 });
  assert.equal(stats.discussions.topics, 2);
  assert.equal(stats.discussions.participants, 3);
  assert.equal(stats.overview.discussionParticipants, 2);
  assert.deepEqual(stats.discussions.byKind, [{ kind: 'change', count: 1 }, { kind: 'website', count: 1 }]);
  assert.equal(stats.trend[0].topics, 1);
  assert.equal(stats.trend.at(-1).comments, 1);
  assert.equal(JSON.stringify(stats).includes('#1234'), false);
  assert.equal(stats.coverage.discussions.available, true);
});

test('shared cache avoids repeated room scans across authorized users, isolates returned objects and expires within 30 seconds', t => {
  const f = fixture(t), other = f.seed('other', 'developer');
  const rooms = { one: room('one', [round(1, '2026-10-21T07:00:00Z')]) };
  let reads = 0;
  Object.defineProperty(f.engine, 'rooms', { get() { reads++; return rooms; } });
  const first = f.statistics();
  const afterFirst = reads;
  first.overview.settledRounds = 999;
  rooms.two = room('two', [round(1, '2026-10-21T07:00:00Z')]);
  assert.equal(f.statistics(7, other).overview.settledRounds, 1);
  assert.equal(reads, afterFirst);
  f.setTime(INITIAL_TIME + 29999);
  assert.equal(f.statistics().tournaments.settledRounds, 1);
  f.setTime(INITIAL_TIME + 30000);
  assert.equal(f.statistics().tournaments.settledRounds, 2);
  assert.ok(reads > afterFirst);
});

test('Beijing midnight invalidates a still-young cache and windows do not retain yesterday', t => {
  const f = fixture(t);
  f.setTime('2026-10-21T15:59:59Z');
  assert.equal(f.statistics().window.endDay, '2026-10-21');
  f.setTime('2026-10-21T16:00:00Z');
  const stats = f.statistics();
  assert.equal(stats.window.startDay, '2026-10-16');
  assert.equal(stats.window.endDay, '2026-10-22');
});

test('legacy optional tables and columns stay readable, while missing access data cannot grant authority', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE accounts(id TEXT PRIMARY KEY,invite_tier TEXT,redeemed_invite_id TEXT);
    INSERT INTO accounts VALUES('old-manager','management','bound');
    CREATE TABLE discussion_topics(id TEXT PRIMARY KEY,author_name TEXT);
    INSERT INTO discussion_topics VALUES('old-topic','old-author');`);
  const store = new GardenAnalyticsStore(db, { now: () => INITIAL_TIME });
  const stats = store.statistics({ id: 'old-manager' });
  assert.equal(stats.overview.registeredAccounts, 1);
  assert.equal(stats.overview.active24h, 0);
  assert.equal(stats.coverage.activity.available, false);
  assert.equal(stats.coverage.rooms.available, false);
  assert.equal(stats.discussions.topics, 1);
  assert.equal(stats.discussions.window.topics, 0);
  assert.equal(stats.coinEconomy, null);
  assert.equal(canViewGardenAnalytics(db, { id: 'not-present', inviteTier: 'management' }), false);
});

test('analytics HTTP enforces authentication, live authority, method, expected account and allowed windows with no-store responses', async t => {
  const f = fixture(t), ordinary = f.seed('ordinary'), developer = f.seed('developer', 'developer');
  const router = f.http();
  const path = '/api/account/analytics?days=7&expectedAccountId=manager';
  const response = await f.invoke(router, path);
  assert.equal(response.status, 200);
  assert.equal(response.headers['cache-control'], 'private, no-store');
  assert.equal(response.account.canViewGardenAnalytics, true);
  assert.equal((await f.invoke(router, '/api/auth/me', { actor: ordinary })).body.account.canViewGardenAnalytics, false);
  assert.equal((await f.invoke(router, '/api/auth/me', { actor: developer })).body.account.canViewGardenAnalytics, true);
  await assert.rejects(f.invoke(router, path, { actor: null }), { status: 401 });
  await assert.rejects(f.invoke(router, '/api/account/analytics?days=7', { actor: ordinary }), { status: 403 });
  await assert.rejects(f.invoke(router, path, { actor: developer }), { status: 409, code: 'ACCOUNT_CHANGED' });
  for (const method of ['POST', 'PATCH', 'DELETE', 'HEAD']) await assert.rejects(f.invoke(router, path, { method, payload: {} }), { status: 405 });
  for (const days of ['0', '10', '07', '', '90.0']) await assert.rejects(f.invoke(router, `/api/account/analytics?days=${days}`), { status: 400 });
  assert.equal((await f.invoke(router, '/api/account/analytics?days=90', { actor: developer })).body.trend.length, 90);
  assert.equal((await f.invoke(router, '/api/account/analytics', { actor: developer })).body.window.days, 7);
  assert.equal(f.store.statistics(developer).window.days, 7);
  f.db.prepare("UPDATE accounts SET invite_tier='ordinary' WHERE id=?").run(f.manager.id);
  await assert.rejects(f.invoke(router, path), { status: 403 });
});

test('all-animal detail reuses native selection and attributed scoring, with unknown samples kept separate', t => {
  const f = fixture(t);
  const results = [result('p1', { roleId: 1, skillScore: 1 }), result('p2', { roleId: 2, skillScore: -2 })];
  f.archive(room('detail', [round(1, '2026-10-20T16:00:00Z', results, { picks: { p1: 1, p2: 2 }, bans: { p7: [3, 3] },
    skillTrace: [{ sourceId: 'p1', playerId: 'p1', roleId: 1, delta: 1 }, { sourceId: 'p1', playerId: 'p2', roleId: 1, delta: -2 }] }),
    round(2, '2026-10-21T00:00:00Z', results, { picks: { p1: 1, p2: 2 } })],
  { players: [{ id: 'p1', name: 'a#1234' }, { id: 'p2', name: 'b#1234' }] }));
  const report = f.store.animals(f.manager), first = report.animals.find(item => item.roleId === 1);
  assert.equal(report.animals.length, ANIMAL_ROLE_COUNT);
  assert.equal(first.selectionRate, 100);
  assert.equal(first.averageSelfDelta, 1);
  assert.equal(first.averageOpponentDelta, -2);
  assert.equal(first.averageOpponentCount, 1);
  assert.equal(first.scoreSamples, 1);
  assert.equal(first.unknownScoreSamples, 1, 'a missing historical trace is excluded from scoring averages');
  assert.equal(report.animals.find(item => item.roleId === 3).banRate, 100);
  assert.equal(report.animals.find(item => item.roleId === 3).averageSelfDelta, null);
  first.totalSelfDelta = 999;
  assert.equal(f.store.animals(f.manager).animals[0].totalSelfDelta, 1, 'cache data cannot be mutated by a caller');
});

test('member detail is paged, searchable and independently authorized without leaking all rows in the summary', async t => {
  const f = fixture(t), ordinary = f.seed('ordinary');
  for (let i = 0; i < 42; i++) f.seed('person' + i);
  const router = f.http();
  const summary = f.statistics();
  assert.equal(summary.engagement.registeredAccounts, 44);
  assert.equal(Object.hasOwn(summary, 'members'), false);
  const first = await f.invoke(router, '/api/account/analytics/members?expectedAccountId=manager');
  assert.equal(first.body.members.length, 20);
  assert.equal(first.body.pagination.total, 44);
  assert.equal((await f.invoke(router, '/api/account/analytics/members?page=3')).body.members.length, 4);
  assert.equal((await f.invoke(router, '/api/account/analytics/members?q=person41')).body.members[0].name, 'person41#1234');
  assert.equal((await f.invoke(router, '/api/account/analytics/members?filter=played')).body.pagination.total, 0);
  for (const suffix of ['/members', '/animals']) {
    await assert.rejects(f.invoke(router, '/api/account/analytics' + suffix, { actor: ordinary }), { status: 403 });
    await assert.rejects(f.invoke(router, '/api/account/analytics' + suffix + '?expectedAccountId=old'), { status: 409 });
    await assert.rejects(f.invoke(router, '/api/account/analytics' + suffix, { method: 'POST' }), { status: 405 });
  }
  for (const params of ['page=0', 'page=1.5', 'pageSize=10000', 'filter=unknown']) {
    await assert.rejects(f.invoke(router, '/api/account/analytics/members?' + params), { status: 400 });
  }
  f.db.prepare("UPDATE accounts SET invite_tier='ordinary' WHERE id=?").run(f.manager.id);
  assert.throws(() => f.store.members(f.manager), { status: 403 });
  assert.throws(() => f.store.animals(f.manager), { status: 403 });
});

test('analytics and coin statistics GET authentication never restores bankrupt wallets, including stale and rejected reads', async t => {
  const f = fixture(t, { coinsEnabled: true });
  f.coins.initializeRegistration(f.manager.id);
  f.coins.consume(f.manager.id, { amount: 3, idempotencyKey: 'spent-registration', reason: '测试' });
  f.coins.consume(f.manager.id, { idempotencyKey: 'spent-protection', reason: '测试' });
  f.setTime(INITIAL_TIME + DAY);
  const before = f.snapshots(), router = f.http();
  const report = await f.invoke(router, '/api/account/analytics?days=7&expectedAccountId=manager');
  assert.equal(report.status, 200);
  assert.deepEqual(report.body.coinEconomy, f.coins.statistics(f.manager, { days: 7 }));
  assert.equal(report.body.coinEconomy.supply.outstandingBalance, 0);
  assert.equal((await f.invoke(router, '/api/account/refresh-coins/statistics')).status, 200);
  assert.equal((await f.invoke(router, '/api/account/analytics/members')).status, 200);
  assert.equal((await f.invoke(router, '/api/account/analytics/animals')).status, 200);
  await assert.rejects(f.invoke(router, '/api/account/analytics?expectedAccountId=previous'), { status: 409 });
  await assert.rejects(f.invoke(router, '/api/account/analytics?days=10'), { status: 400 });
  assert.deepEqual(f.snapshots(), before);
  assert.ok(f.coins.restoreBankruptcyProtection(f.manager.id), 'a regular restoration would have issued a credit');
  assert.equal(f.coins.statistics(f.manager).supply.outstandingBalance, 1);
});

test('management can only read global coin statistics; grants, codes and distribution records remain developer-only', async t => {
  const f = fixture(t, { coinsEnabled: true }), developer = f.seed('developer', 'developer'), ordinary = f.seed('ordinary');
  const router = f.http();
  assert.equal((await f.invoke(router, '/api/account/refresh-coins/statistics')).status, 200);
  for (const path of ['/api/account/refresh-coins/grants', '/api/account/refresh-coins/codes', '/api/account/refresh-coins/distributions']) {
    await assert.rejects(f.invoke(router, path), { status: 403 });
  }
  const payload = { amount: 2, reason: '权限验证', idempotencyKey: 'manager-denied', expiresAt: '2026-11-01T00:00:00+08:00' };
  for (const path of ['/api/account/refresh-coins/grants', '/api/account/refresh-coins/codes']) {
    await assert.rejects(f.invoke(router, path, { method: 'POST', payload }), { status: 403 });
  }
  await assert.rejects(f.invoke(router, '/api/account/refresh-coins/statistics', { actor: ordinary }), { status: 403 });
  assert.equal((await f.invoke(router, '/api/account/refresh-coins/grants', { actor: developer, method: 'POST', payload })).status, 201);
  assert.equal((await f.invoke(router, '/api/account/refresh-coins/codes', { actor: developer, method: 'POST', payload })).status, 201);
  assert.equal((await f.invoke(router, '/api/account/refresh-coins/distributions', { actor: developer })).status, 200);
  f.invite(f.manager, 'management', { revoked: true });
  assert.throws(() => f.coins.statistics(f.manager), { status: 403 });
});

test('own account mutations preserve current analytics access and invitation redemption activates it immediately', async t => {
  const f = fixture(t), developer = f.seed('developer','developer'), ordinary = f.seed('ordinary');
  f.identity(f.manager,'management');
  const router = f.http();
  for (const path of ['/api/account/achievements/visibility','/api/account/achievements/visibility?achievementView=summary']) {
    const response = await f.invoke(router,path,{method:'POST',payload:{achievementId:'management',hidden:true}});
    assert.equal(response.body.account.canViewGardenAnalytics,true,'hiding a badge does not lose the management page');
  }
  const privacy = await f.invoke(router,'/api/account/privacy',{method:'POST',payload:{hideStats:true,hideAchievements:false}});
  assert.equal(privacy.body.account.canViewGardenAnalytics,true);
  const invite = f.accounts.createInvite(developer.id,{tier:'management'});
  const redeemed = await f.invoke(router,'/api/account/rewards/redeem',{actor:ordinary,method:'POST',payload:{code:invite.code,expectedAccountId:ordinary.id}});
  assert.equal(redeemed.body.account.canViewGardenAnalytics,true,'a newly redeemed management identity unlocks analytics without reloading');
  const legacy = f.seed('legacy-redeem'), second = f.accounts.createInvite(developer.id,{tier:'management'});
  assert.equal((await f.invoke(router,'/api/account/redeem',{actor:legacy,method:'POST',payload:{inviteCode:second.code}})).body.account.canViewGardenAnalytics,true);
  f.invite(f.manager,'management',{revoked:true});
  assert.equal((await f.invoke(router,'/api/account/privacy',{method:'POST',payload:{hideStats:false,hideAchievements:false}})).body.account.canViewGardenAnalytics,false,'capability is recomputed rather than copying a stale flag');
});


test('member identities respect combined grants, revoked identities and exclude founder filters', async t => {
  const f = fixture(t), combined = f.seed('combined','founder'), revoked = f.seed('revoked','sponsor');
  f.identity(combined,'management'); f.invite(combined,'sponsor');
  f.identity(revoked,'sponsor'); f.invite(revoked,'sponsor',{revoked:true});
  f.seed('founder-only','tavern_founder');
  f.invite(combined,'beta',{grantTier:'friendship'});
  const router = f.http();
  const sponsors = await f.invoke(router,'/api/account/analytics/members?identity=sponsor');
  assert.deepEqual(sponsors.body.members.map(row => row.id),['combined']);
  assert.deepEqual(new Set(sponsors.body.members[0].identities),new Set(['management','sponsor']));
  assert.equal((await f.invoke(router,'/api/account/analytics/members?identity=management')).body.pagination.total,2);
  assert.equal((await f.invoke(router,'/api/account/analytics/members?identity=sponsor&q=revoked')).body.pagination.total,0);
  assert.equal((await f.invoke(router,'/api/account/analytics/members?identity=beta')).body.pagination.total,0);
  assert.equal((await f.invoke(router,'/api/account/analytics/members')).body.pagination.total,4,'all includes founders without exposing them as an identity');
  for (const params of ['identity=founder','identity=tavern_founder','identity=toString','sort=unknown','direction=sideways']) {
    await assert.rejects(f.invoke(router,'/api/account/analytics/members?' + params),{status:400});
  }
});

test('member sorting is global before pagination and missing timestamps trail in both directions', async t => {
  const f = fixture(t);
  for (let i=0;i<25;i++) { const person=f.seed('sorted' + String(i).padStart(2,'0')); f.activity(person,new Date(INITIAL_TIME-i*3600000).toISOString()); }
  const router=f.http();
  const descending=(await f.invoke(router,'/api/account/analytics/members?identity=ordinary&sort=lastSeenAt&direction=desc')).body;
  assert.equal(descending.members[0].id,'sorted00'); assert.equal(descending.members[19].id,'sorted19');
  assert.equal((await f.invoke(router,'/api/account/analytics/members?identity=ordinary&sort=lastSeenAt&direction=desc&page=2')).body.members[0].id,'sorted20');
  const ascending=(await f.invoke(router,'/api/account/analytics/members?sort=lastSeenAt&direction=asc')).body;
  assert.equal(ascending.members[0].id,'sorted24');
  for (const direction of ['asc','desc']) {
    const end=(await f.invoke(router,'/api/account/analytics/members?sort=lastSeenAt&direction='+direction+'&page=2')).body.members.at(-1);
    assert.equal(end.id,'manager','no visit time always follows dated members');
  }
});

test('member numeric sorting supports play, visit and discussion dimensions with deterministic ties', t => {
  const f=fixture(t), a=f.seed('activeA'), b=f.seed('activeB');
  // Inject representative cached aggregates to exercise each public comparator without
  // repeating the separately covered attendance and discussion aggregation fixtures.
  f.store.members(f.manager);
  const members=f.store.memberCache.data.members;
  for (const member of members) {
    for (const field of ['playedRounds','playedTournaments','played7dRounds','visitDays','playDays']) member[field]=member.id===a.id?7:member.id===b.id?3:0;
    member.discussion={topics:member.id===a.id?8:2,comments:1,topicVotes:0,commentVotes:0,boosts:0,checkIns:member.id===b.id?9:0};
  }
  for (const sort of ['playedRounds','playedTournaments','played7dRounds','visitDays','playDays','discussion']) {
    assert.equal(f.store.members(f.manager,{sort}).members[0].id,a.id,sort);
    assert.equal(f.store.members(f.manager,{sort,direction:'asc'}).members.at(-1).id,a.id,sort);
  }
  assert.equal(f.store.members(f.manager,{sort:'checkIns'}).members[0].id,b.id);
  assert.deepEqual(f.store.members(f.manager,{sort:'checkIns',q:'active',filter:'played',identity:'ordinary'}).members.map(m=>m.id),[b.id,a.id]);
});


test('historical participation corrects visit inclusion and join trends without changing account creation', t=>{
  const f=fixture(t),person=f.seed('historical','ordinary',{createdAt:'2026-10-21T00:00:00Z'});
  const old=room('old',[round(1,'2026-09-27T10:00:00Z',[result('p')]),round(2,'2026-09-28T10:00:00Z',[result('p')])],{players:[{id:'p',accountId:person.id,name:person.name}]});
  f.archive(old);
  f.engine.rooms.old={...old,rounds:[old.rounds[1]]};
  const report=f.store.reconcileHistory();assert.equal(report.visitDaysAdded,2);
  assert.equal(f.db.prepare('SELECT created_at FROM accounts WHERE id=?').get(person.id).created_at,'2026-10-21T00:00:00Z');
  const stats=f.statistics();assert.equal(stats.engagement.multiDayPlayers,1);assert.ok(stats.engagement.multiDayVisitors>=stats.engagement.multiDayPlayers);
  assert.equal(stats.overview.newAccounts,0);assert.equal(stats.trend.find(row=>row.day==='2026-10-21').newAccounts,0);
  const member=f.store.members(f.manager,{q:'historical'}).members[0];assert.equal(member.playDays,2);assert.equal(member.visitDays,2);assert.equal(member.joinedAt,'2026-09-27T10:00:00.000Z');
  assert.equal(f.store.reconcileHistory().visitDaysAdded,0);
});
