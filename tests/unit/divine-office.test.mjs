import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '../../lib/accounts.mjs';
import { godBureauParticipation, godServiceEvents } from '../../lib/god-bureau.mjs';

const PASSWORD = 'Divine-Office-Tests!2026';
const DAY = 86400000, HOUR = 3600000;
const ORIGIN = Date.UTC(2026, 9, 1);
const OLD = '持证神明#1234', NEXT = '后任选手#5678', AUX = '辅助神明#9999';
const stamp = offset => new Date(ORIGIN + offset).toISOString();
const week = () => Array.from({ length: 7 }, (_, index) => ({ day: index + 1, available: [], quiet: [] }));
const errorStatus = status => error => error.status === status;

async function fixture(t, names = [OLD], options = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  t.after(() => db.close());
  let clock = ORIGIN;
  const now = () => clock;
  const accounts = new AccountStore(db, { now, ...options });
  const developer = await accounts.register({ name: '神职开发者#1010', password: PASSWORD,
    inviteCode: accounts.bootstrapInvite().code });
  const register = async name => accounts.register({ name, password: PASSWORD,
    inviteCode: accounts.createInvite(developer.account.id).code });
  const users = new Map();
  for (const name of names) users.set(name, await register(name));
  const certify = name => accounts.grantTutorialAchievement(users.get(name).account.id, 'judge');
  return { db, accounts, developer, users, register, certify, now, setTime: time => { clock = time; } };
}

test('certification creates a persistent unique rune license, zero-service directory rows and no extra powers', async t => {
  let calls = 0;
  const f = await fixture(t, [OLD, AUX], { divineLicenseRandom: size => {
    assert.equal(size, 4);
    return Buffer.alloc(4, calls++ < 2 ? 0 : 1);
  } });
  assert.equal(f.accounts.profile(f.users.get(OLD).account.id).divineOffice, null);
  f.certify(OLD);
  f.certify(AUX);
  assert.equal(calls, 3, 'a unique license collision retries');
  const first = f.accounts.profile(f.users.get(OLD).account.id).divineOffice;
  const second = f.accounts.profile(f.users.get(AUX).account.id).divineOffice;
  assert.match(first.license, /^GOD-[\u16a0-\u16ff]{4}$/u);
  assert.notEqual(first.license, second.license);
  assert.deepEqual(first, { license: first.license, status: 'roaming', preferredStatus: 'roaming', configuredAt: null, weekly: week() });
  const restarted = new AccountStore(f.db, { now: f.now });
  assert.deepEqual(restarted.profile(f.users.get(OLD).account.id).divineOffice, first);
  assert.equal(restarted.profile(f.users.get(OLD).account.id).inviteLimit, 0);
  assert.equal(Object.hasOwn(restarted.publicProfile(OLD), 'divineOffice'), false);
  const directory = restarted.godBureau({}, { rooms: {} });
  assert.equal(directory.summary.qualifiedJudges, 2);
  assert.equal(directory.summary.totalTournaments, 0);
  for (const judge of directory.judges) {
    assert.equal(judge.completedRounds, 0);
    assert.equal(judge.completedTournaments, 0);
    assert.equal(judge.totalParticipatedRounds, 0);
    assert.equal(judge.totalParticipatedTournaments, 0);
    assert.equal(judge.lastParticipationRole, null);
    assert.equal(judge.lastPlayedAt, null);
    assert.equal(judge.level, null);
    assert.equal(JSON.stringify(judge).includes('last_seen'), false);
  }
  f.db.prepare("DELETE FROM account_achievements WHERE account_id=? AND tier='judge_tutorial'").run(f.users.get(OLD).account.id);
  assert.equal(restarted.profile(f.users.get(OLD).account.id).divineOffice, null);
  assert.equal(restarted.godBureau().judges.length, 1);
  f.certify(OLD);
  assert.equal(restarted.profile(f.users.get(OLD).account.id).divineOffice.license, first.license);
});

test('historical certification migrates lazily and existing sessions seed activity without resetting idle time', async t => {
  const f = await fixture(t, [OLD, AUX]);
  f.db.prepare("INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,'judge_tutorial',?)").run(f.users.get(OLD).account.id, stamp(0));
  f.db.prepare("INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,'judge_tutorial',?)").run(f.users.get(AUX).account.id, stamp(0));
  f.db.prepare('UPDATE account_sessions SET created_at=? WHERE account_id=?').run(stamp(12 * DAY), f.users.get(OLD).account.id);
  f.db.exec('DROP TABLE account_website_activity; DROP TABLE account_divine_offices');
  f.setTime(ORIGIN + 20 * DAY);
  const migrated = new AccountStore(f.db, { now: f.now });
  assert.equal(migrated.profile(f.users.get(OLD).account.id).divineOffice.status, 'roaming');
  assert.equal(migrated.profile(f.users.get(AUX).account.id).divineOffice.status, 'idle');
  assert.equal(f.db.prepare('SELECT last_seen_at FROM account_website_activity WHERE account_id=?').get(f.users.get(OLD).account.id).last_seen_at, stamp(12 * DAY));
  const license = migrated.profile(f.users.get(OLD).account.id).divineOffice.license;
  const changes = f.db.prepare('SELECT total_changes() AS count').get().count;
  migrated.profile(f.users.get(OLD).account.id);
  migrated.godBureau();
  assert.equal(f.db.prepare('SELECT total_changes() AS count').get().count, changes, 'profile and directory reads do not rewrite stored offices or activity');
  assert.equal(new AccountStore(f.db, { now: f.now }).profile(f.users.get(OLD).account.id).divineOffice.license, license);
});

test('legacy unconfigured ready offices migrate to roaming while explicit choices, licenses and timetables remain intact', async t => {
  const f = await fixture(t, [OLD, NEXT, AUX]);
  for (const name of [OLD, NEXT, AUX]) f.certify(name);
  const oldId = f.users.get(OLD).account.id;
  const readyId = f.users.get(NEXT).account.id;
  const roamingId = f.users.get(AUX).account.id;
  const configured = week();
  configured[0].available = [{ start: '19:00', end: '22:00' }];
  f.db.prepare("UPDATE account_divine_offices SET preferred_status='ready',weekly=? WHERE account_id=?")
    .run(JSON.stringify(configured), oldId);
  const ready = f.accounts.updateDivineOffice(readyId, { status: 'ready', weekly: configured });
  const roaming = f.accounts.updateDivineOffice(roamingId, { status: 'roaming', weekly: configured });
  const before = f.db.prepare('SELECT * FROM account_divine_offices WHERE account_id=?').get(oldId);
  assert.equal(f.accounts.profile(oldId).divineOffice.status, 'roaming', 'unconfigured legacy preference is defended before restart');
  assert.equal(f.accounts.profile(oldId).divineOffice.preferredStatus, 'roaming');
  assert.equal(f.db.prepare('SELECT preferred_status FROM account_divine_offices WHERE account_id=?').get(oldId).preferred_status, 'ready',
    'projection does not write');
  const migrated = new AccountStore(f.db, { now: f.now });
  const after = f.db.prepare('SELECT * FROM account_divine_offices WHERE account_id=?').get(oldId);
  assert.deepEqual({ ...after }, { ...before, preferred_status: 'roaming' });
  assert.deepEqual(migrated.profile(readyId).divineOffice, ready);
  assert.deepEqual(migrated.profile(roamingId).divineOffice, roaming);
  const rows = f.db.prepare('SELECT * FROM account_divine_offices ORDER BY account_id').all();
  new AccountStore(f.db, { now: f.now });
  assert.deepEqual(f.db.prepare('SELECT * FROM account_divine_offices ORDER BY account_id').all(), rows);
});

test('new certificates explicitly use roaming even when an existing schema still defaults to ready', async t => {
  const f = await fixture(t, [OLD]);
  f.db.exec(`DROP TABLE account_divine_offices;
    CREATE TABLE account_divine_offices (
      account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      license TEXT NOT NULL UNIQUE,
      preferred_status TEXT NOT NULL DEFAULT 'ready' CHECK(preferred_status IN ('ready','roaming')),
      configured_at TEXT,weekly TEXT NOT NULL)`);
  const oldSchemaStore = new AccountStore(f.db, { now: f.now });
  oldSchemaStore.grantTutorialAchievement(f.users.get(OLD).account.id, 'judge');
  assert.equal(f.db.prepare('SELECT preferred_status FROM account_divine_offices WHERE account_id=?').get(f.users.get(OLD).account.id).preferred_status, 'roaming');
  assert.equal(oldSchemaStore.profile(f.users.get(OLD).account.id).divineOffice.status, 'roaming');
});

test('only invited certified owners can set complete validated schedules while quiet may overlap availability', async t => {
  const f = await fixture(t, [OLD, AUX]);
  const id = f.users.get(OLD).account.id;
  assert.throws(() => f.accounts.updateDivineOffice(id, { status: 'ready', weekly: week() }), errorStatus(403));
  f.certify(OLD);
  const configured = week();
  configured[0].available = [{ start: '18:00', end: '24:00' }, { start: '09:00', end: '12:00' }];
  configured[0].quiet = [{ start: '19:00', end: '20:00' }];
  f.setTime(ORIGIN + HOUR);
  const office = f.accounts.updateDivineOffice(id, { status: 'roaming', weekly: configured.reverse() });
  assert.equal(office.preferredStatus, 'roaming');
  assert.equal(office.status, 'roaming');
  assert.equal(office.configuredAt, stamp(HOUR));
  assert.deepEqual(office.weekly.map(day => day.day), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(office.weekly[0].available[0].start, '09:00');
  assert.equal(office.weekly[0].quiet[0].start, '19:00');
  configured[6].quiet.length = 0;
  assert.equal(f.accounts.profile(id).divineOffice.weekly[0].quiet.length, 1, 'caller mutations do not affect stored settings');
  const invalid = [null, [], {}, { status: 'idle', weekly: week() }, { status: 'ready', weekly: [] },
    { status: 'ready', weekly: week(), license: 'GOD-forged' }];
  for (const change of [day => { day.day = '1'; }, day => { day.day = 8; }, day => { day.extra = true; },
    day => { day.available = '09:00'; }, day => { day.available = [{ start: '24:00', end: '24:00' }]; },
    day => { day.available = [{ start: '9:00', end: '10:00' }]; },
    day => { day.available = [{ start: '12:00', end: '09:00' }]; },
    day => { day.available = [{ start: '09:00', end: '09:00' }]; },
    day => { day.available = [{ start: '09:00', end: '11:00' }, { start: '10:00', end: '12:00' }]; },
    day => { day.quiet = [{ start: '00:00', end: '00:30', other: true }]; }]) {
    const weekly = week(); change(weekly[0]); invalid.push({ status: 'ready', weekly });
  }
  const duplicateDay = week(); duplicateDay[1].day = 1; invalid.push({ status: 'ready', weekly: duplicateDay });
  const before = f.accounts.profile(id).divineOffice;
  for (const value of invalid) assert.throws(() => f.accounts.updateDivineOffice(id, value), errorStatus(400));
  assert.deepEqual(f.accounts.profile(id).divineOffice, before);
  f.db.prepare('UPDATE accounts SET redeemed_invite_id=NULL WHERE id=?').run(id);
  assert.throws(() => f.accounts.updateDivineOffice(id, { status: 'ready', weekly: week() }), errorStatus(403));
});

test('authenticated website activity writes at most hourly and the exact fifteen-day idle boundary retains preferred status', async t => {
  const f = await fixture(t);
  const user = f.users.get(OLD);
  f.certify(OLD);
  f.accounts.updateDivineOffice(user.account.id, { status: 'roaming', weekly: week() });
  const changes = f.db.prepare('SELECT total_changes() AS count').get().count;
  f.setTime(ORIGIN + HOUR - 1);
  assert.equal(f.accounts.authenticate(user.token).divineOffice.status, 'roaming');
  assert.equal(f.db.prepare('SELECT total_changes() AS count').get().count, changes);
  f.setTime(ORIGIN + HOUR);
  f.accounts.authenticate(user.token);
  assert.equal(f.db.prepare('SELECT total_changes() AS count').get().count, changes + 1);
  f.accounts.authenticate(user.token);
  assert.equal(f.db.prepare('SELECT total_changes() AS count').get().count, changes + 1);
  f.setTime(ORIGIN + HOUR + 15 * DAY - 1);
  assert.equal(f.accounts.profile(user.account.id).divineOffice.status, 'roaming');
  f.setTime(ORIGIN + HOUR + 15 * DAY);
  assert.equal(f.accounts.profile(user.account.id).divineOffice.status, 'idle');
  assert.equal(f.accounts.profile(user.account.id).divineOffice.preferredStatus, 'roaming');
  assert.equal(f.accounts.godBureau().judges[0].divineOffice.status, 'idle');
  const beforeIdleRead = f.db.prepare('SELECT total_changes() AS count').get().count;
  assert.equal(f.accounts.publicProfile(OLD).name, OLD);
  assert.equal(f.accounts.profile(user.account.id).divineOffice.status, 'idle', 'public and owner reads do not count as the owner visiting');
  assert.equal(f.db.prepare('SELECT total_changes() AS count').get().count, beforeIdleRead);
  assert.equal(f.accounts.authenticate('invalid token'), null);
  assert.equal(f.accounts.profile(user.account.id).divineOffice.status, 'idle');
  assert.equal(f.accounts.authenticate(user.token).divineOffice.status, 'roaming');
  f.setTime(ORIGIN + 17 * DAY);
  const login = await f.accounts.login({ name: OLD, password: PASSWORD });
  assert.equal(login.account.divineOffice.status, 'roaming');
  assert.equal(f.db.prepare('SELECT last_seen_at FROM account_website_activity WHERE account_id=?').get(user.account.id).last_seen_at, stamp(17 * DAY));
});

test('total participation deduplicates roles and rounds, retains former players, and excludes simulations or unconfirmed scores', async t => {
  const f = await fixture(t, [OLD, AUX, NEXT]);
  f.certify(OLD); f.certify(AUX); f.certify(NEXT);
  const settlement = (number, extra = {}) => ({ number, confirmedAt: stamp(number * HOUR),
    results: [{ playerId: 'old', roleId: 1, finalScore: 0 }], godResult: { playerId: 'god', judgeName: AUX, finalScore: 0 },
    referees: [{ name: AUX, role: 'god' }, { name: OLD, role: 'auxiliary' }], ...extra });
  const room = { id: 'mixed', players: [{ id: 'next', name: NEXT }], formerPlayers: [{ id: 'old', name: OLD }],
    rounds: [settlement(1), settlement(2, { referees: [{ name: OLD, role: 'god' }], godResult: { playerId: 'god', judgeName: OLD, finalScore: -1 } }),
      settlement(3, { confirmedAt: null })] };
  const playerOnly = { id: 'latest', players: [{ id: 'next', name: NEXT }], rounds: [settlement(1, {
    confirmedAt: stamp(5 * HOUR), referees: [], results: [{ playerId: 'next', name: OLD, finalScore: 1 },
      { playerId: 'next', name: OLD, finalScore: 1 }, { name: OLD, kind: 'god', finalScore: 99 }],
  })] };
  const history = { rooms: { room, playerOnly,
    demo: { ...room, id: 'demo', demo: { mode: 'judge' } },
    liveTest: { ...room, id: 'test', liveTest: {} }, tutorial: { ...room, id: 'tutorial', tutorial: true } } };
  f.db.exec('BEGIN');
  f.accounts.grantGodService(godServiceEvents(history));
  f.db.exec('COMMIT');
  const directory = f.accounts.godBureau({}, history);
  const old = directory.judges.find(judge => judge.name === OLD);
  assert.equal(old.completedTournaments, 1);
  assert.equal(old.completedRounds, 2);
  assert.equal(old.totalParticipatedTournaments, 2);
  assert.equal(old.totalParticipatedRounds, 3);
  assert.equal(old.lastParticipatedAt, stamp(5 * HOUR));
  assert.equal(old.lastParticipationRole, 'player');
  assert.equal(old.lastPlayedAt, stamp(5 * HOUR));
  assert.equal(old.lastServedAt, stamp(2 * HOUR));
  assert.equal(directory.judges.find(judge => judge.name === NEXT).totalParticipatedRounds, 0,
    'the immutable result name takes precedence over current seat ownership');
  const auxiliary = directory.judges.find(judge => judge.name === AUX);
  assert.equal(auxiliary.totalParticipatedRounds, 1);
  assert.equal(auxiliary.lastParticipationRole, 'god');
  assert.equal(auxiliary.lastPlayedAt, null);
  assert.deepEqual(godBureauParticipation({ ...history, tutorialExamples: false }), new Map());
});

test('participation preserves exact Unicode names, supports current-only legacy settlements and rejects invalid finite data', () => {
  const room = { id: 'legacy', phase: 'finished', roundNumber: 1, finishedAt: stamp(HOUR),
    players: [{ id: 'p', name: ' Cafe\u0301#1234 ' }, { id: 'other', name: 'café#1234' }],
    current: { results: [{ playerId: 'p', finalScore: 0 }, { playerId: 'p', finalScore: 0 },
      { playerId: 'other', finalScore: Infinity }], godResult: { judgeName: AUX, finalScore: 0 },
    referees: [{ name: AUX, role: 'god' }] } };
  const aggregate = godBureauParticipation(room);
  assert.equal(aggregate.size, 2);
  assert.deepEqual(aggregate.get('Café#1234'), { totalParticipatedTournaments: 1, totalParticipatedRounds: 1,
    lastParticipatedAt: stamp(HOUR), lastParticipationRole: 'player', lastPlayedAt: stamp(HOUR) });
  assert.equal(aggregate.has('café#1234'), false);
  room.current.confirmedAt = 'invalid';
  assert.equal(godBureauParticipation(room).size, 0);
});

test('ordinary player timestamps survive simultaneous referee roles and later service without duplicating totals', () => {
  const room = { id: 'overlapping-roles', rounds: [
    { number: 1, confirmedAt: stamp(HOUR), results: [{ name: OLD, playerId: 'player', finalScore: 0 }],
      godResult: { judgeName: AUX, finalScore: 0 },
      referees: [{ name: OLD, role: 'auxiliary' }, { name: AUX, role: 'auxiliary' }] },
    { number: 2, confirmedAt: stamp(4 * HOUR), results: [{ name: NEXT, playerId: 'next', finalScore: 1 }],
      godResult: { judgeName: OLD, finalScore: 0 }, referees: [{ name: OLD, role: 'god' }] },
  ] };
  const aggregate = godBureauParticipation(room);
  assert.deepEqual(aggregate.get(OLD), { totalParticipatedTournaments: 1, totalParticipatedRounds: 2,
    lastParticipatedAt: stamp(4 * HOUR), lastParticipationRole: 'god', lastPlayedAt: stamp(HOUR) });
  assert.equal(aggregate.get(AUX).lastParticipationRole, 'auxiliary');
  assert.equal(aggregate.get(AUX).lastPlayedAt, null);
  assert.equal(aggregate.get(NEXT).lastParticipationRole, 'player');
  assert.equal(aggregate.get(NEXT).lastPlayedAt, stamp(4 * HOUR));
});

test('player totals resolve historical seat and offline records without crediting inherited results to the new occupant', () => {
  const room = { id: 'historic-player', players: [{ id: 'replacement', name: NEXT, lineageIds: ['replacement', 'old-id'] }],
    seatHistory: { 1: { playerId: 'old-id', name: OLD } },
    offlineDepartures: { auxiliary: { playerSnapshot: { id: 'gone', name: AUX } } },
    rounds: [{ number: 1, confirmedAt: stamp(HOUR), results: [
      { playerId: 'old-id', finalScore: 0 }, { playerId: 'gone', finalScore: -1 },
      { playerId: 'replacement', finalScore: Infinity },
    ] }] };
  const aggregate = godBureauParticipation(room);
  assert.equal(aggregate.get(OLD).totalParticipatedRounds, 1);
  assert.equal(aggregate.get(AUX).totalParticipatedRounds, 1);
  assert.equal(aggregate.has(NEXT), false);
});
