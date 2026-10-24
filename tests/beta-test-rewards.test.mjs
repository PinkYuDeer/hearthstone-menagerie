import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { accountAnimals, accountPlayerRounds, accountStats } from '../lib/account-stats.mjs';
import { animalStats } from '../lib/animal-stats.mjs';
import { gameplayAchievementEvents, gameplayAchievements } from '../lib/gameplay-achievements.mjs';
import { godBureauParticipation, godServiceEvents } from '../lib/god-bureau.mjs';
import { createServer } from '../server.mjs';

const PLAYER = '内测奖励选手#1021';
const GOD = '内测奖励上帝#1021';
const HELPER = '内测奖励辅助#1021';
const FORMER = '内测奖励旧席#1021';
const PASSWORD = 'Beta-Rewards-Test!2026';
const engineOf = (...rooms) => ({ rooms: Object.fromEntries(rooms.map(room => [room.id, room])) });

function settledRoom(id, { beta = false, rounds = 3 } = {}) {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, seat: index + 1,
    name: index === 0 ? PLAYER : `内测奖励陪练${index}#1021`, ...(beta ? { bot: true } : {}) }));
  const trace = ['文', '武', '勇', '仁'].flatMap(virtue => [
    { playerId: 'p1', sourceId: 'p1', requestId: 'rooster', roleId: 24, label: `雄鸡·五德·${virtue}`, delta: 1 },
    { playerId: 'p1', sourceId: 'p1', requestId: 'god-rooster', roleId: 24,
      label: `上帝共生 · 雄鸡·五德·${virtue}`, delta: 1, actorType: 'god', ownerId: 'god' },
  ]);
  const room = { id, title: id, phase: 'finished', createdAt: '2026-10-20T00:00:00.000Z',
    roundNumber: rounds, plannedRounds: rounds, players, formerPlayers: [{ id: 'former', name: FORMER }],
    god: { id: 'god', name: GOD }, judgeName: GOD, judges: [{ name: HELPER }],
    ...(beta ? { betaTest: { enabled: true, botPlayerIds: players.map(player => player.id) } } : {}),
    rounds: Array.from({ length: rounds }, (_, index) => ({ number: index + 1,
      confirmedAt: `2026-10-20T00:0${index + 1}:00.000Z`, rulesVersion: 'beta-rewards-fixture',
      picks: Object.fromEntries([...players.map((player, seat) => [player.id, seat === 0 ? 24 : 2]), ['former', 2]]),
      bans: { p2: [1] }, skills: [], battleReports: [], combatEvents: [], adjustments: {}, notes: {},
      rankings: players.map(player => player.id),
      referees: [{ name: GOD, role: 'god' }, { name: HELPER, role: 'auxiliary' }],
      god: { boundPlayerId: 'p1', borrowedRoleId: 24 },
      results: [...players.map((player, seat) => ({ playerId: player.id, rank: seat + 1,
        baseScore: 9 - seat, skillScore: seat === 0 ? 4 : 0, finalScore: seat === 0 ? 13 : 9 - seat,
        trace: seat === 0 ? structuredClone(trace) : [] })),
      { playerId: 'former', rank: 8, finalScore: 1, trace: [] }],
      godResult: { playerId: 'god', kind: 'god', judgeName: GOD, boundPlayerId: 'p1', borrowedRoleId: 24,
        rank: 1, baseScore: 9, skillScore: 4, finalScore: 13, trace: structuredClone(trace) },
    })),
  };
  room.current = structuredClone(room.rounds.at(-1));
  return room;
}

function assertSameStatistics(actual, expected) {
  for (const name of [PLAYER, GOD, HELPER, FORMER]) {
    assert.deepEqual(accountStats(actual, name, { page: 1, pageSize: 1 }), accountStats(expected, name, { page: 1, pageSize: 1 }), name);
    assert.deepEqual(accountAnimals(actual, name), accountAnimals(expected, name), name);
    assert.equal(accountPlayerRounds(actual, name), accountPlayerRounds(expected, name), name);
  }
  for (const role of [1, 2, 24]) assert.deepEqual(animalStats(actual, role), animalStats(expected, role));
  assert.deepEqual(godServiceEvents(actual), godServiceEvents(expected));
  assert.deepEqual(godBureauParticipation(actual), godBureauParticipation(expected));
}

test('ordinary settled fixtures still earn player and God achievements, service and certification prerequisites', () => {
  const room = settledRoom('ordinary'), history = engineOf(room);
  assert.equal(gameplayAchievementEvents(room).filter(event => event.name === PLAYER && event.id === 'true_five_virtues_rooster').length, 3);
  assert.equal(gameplayAchievementEvents(room).filter(event => event.name === GOD && event.id === 'faux_five_virtues_rooster').length, 3);
  assert.equal(accountPlayerRounds(history, PLAYER), 3);
  assert.equal(accountPlayerRounds(history, FORMER), 3);
  assert.equal(accountStats(history, PLAYER).summary.totalScore, 39);
  assert.equal(accountStats(history, GOD).roleSummaries.god.rounds, 3);
  assert.equal(accountAnimals(history, PLAYER).animals[0].uses, 3);
  assert.equal(animalStats(history, 24).versions[0].selections, 3);
  assert.equal(godServiceEvents(history).length, 6);
  assert.equal(godBureauParticipation(history).get(HELPER).totalParticipatedRounds, 3);
  const disabled = structuredClone(room);
  disabled.betaTest = { enabled: false };
  assertSameStatistics(engineOf(disabled), history);
  assert.deepEqual(gameplayAchievementEvents(disabled), gameplayAchievementEvents(room));
});

test('beta bots using account BattleTags never contribute rewards or stats in live or serialized histories', () => {
  for (const phase of ['playing', 'finished', 'disbanded']) {
    const room = settledRoom(`beta-${phase}`, { beta: true });
    room.phase = phase;
    for (const input of [room, JSON.parse(JSON.stringify(room))]) {
      const before = structuredClone(input);
      assert.deepEqual(gameplayAchievements(input), []);
      assert.deepEqual(gameplayAchievementEvents(input), []);
      assertSameStatistics(engineOf(input), engineOf());
      assert.deepEqual(godServiceEvents(input), []);
      assert.deepEqual(godServiceEvents([input]), []);
      assert.deepEqual(godBureauParticipation([input]), new Map());
      assert.deepEqual(input, before, 'filtering does not rewrite immutable settlements');
    }
  }
});

test('mixed formal and beta histories preserve every ordinary aggregate and pagination result', () => {
  const real = settledRoom('ordinary'), beta = settledRoom('beta', { beta: true });
  assertSameStatistics(engineOf(beta, real), engineOf(real));
  assert.deepEqual([beta, real].flatMap(gameplayAchievementEvents), gameplayAchievementEvents(real));
});

test('legacy final-current fallbacks also exclude beta rooms', () => {
  const room = settledRoom('beta-legacy-current', { beta: true });
  room.rounds = [];
  assertSameStatistics(engineOf(room), engineOf());
  assert.deepEqual(gameplayAchievementEvents(room), []);
  const ordinary = structuredClone(room);
  delete ordinary.betaTest;
  assert.equal(accountPlayerRounds(engineOf(ordinary), PLAYER), 1, 'fixture exercises the legacy fallback');
  assert.equal(animalStats(engineOf(ordinary), 24).versions[0].selections, 1);
  assert.equal(godServiceEvents(ordinary).length, 2);
});

test('startup replay ignores live and account_match_history beta rooms without certifying their borrowed accounts', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-beta-rewards-'));
  const options = { dataFile: join(directory, 'rooms.json'), mengConfig: null, managementLoginFile: null };
  let server;
  async function stop() {
    if (!server) return;
    await new Promise(resolveClose => server.close(resolveClose));
    server = null;
  }
  t.after(async () => {
    await stop();
    assert.equal(dirname(directory), resolve(tmpdir()));
    await rm(directory, { recursive: true, force: true });
  });
  server = await createServer(options);
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const player = (await server.accounts.register({ name: PLAYER, password: PASSWORD,
    inviteCode: invite.code })).account;
  const god = (await server.accounts.register({ name: GOD, password: PASSWORD,
    inviteCode: server.accounts.createInvite(player.id, { tier: 'ordinary' }).code })).account;
  const helper = (await server.accounts.register({ name: HELPER, password: PASSWORD,
    inviteCode: server.accounts.createInvite(player.id, { tier: 'ordinary' }).code })).account;
  server.accounts.recordTutorialPass(player.id, 'judge');
  const archive = settledRoom('beta-archived', { beta: true });
  archive.phase = 'disbanded';
  const live = settledRoom('beta-live', { beta: true });
  const formal = settledRoom('formal-archived', { rounds: 1 });
  const saveArchive = server.accounts.db.prepare('INSERT INTO account_match_history(room_id,state) VALUES(?,?)');
  for (const room of [archive, formal]) saveArchive.run(room.id, JSON.stringify(room));
  // Use a normal engine-created shell so persisted live-room normalization is
  // exercised as well as the archived-room startup reconciliation path.
  const owner = server.tournamentEngine.createSession({ name: GOD, role: 'judge' });
  const shellId = server.tournamentEngine.createRoom(owner.token, { title: 'Beta replay fixture', plannedRounds: 3 }).id;
  const shell = server.tournamentEngine.getPrivateRoom(shellId);
  const savedLive = { ...shell, ...live, current: { ...shell.current, ...live.current } };
  server.accounts.db.prepare('INSERT INTO rooms(id,state) VALUES(?,?)').run(savedLive.id, JSON.stringify(savedLive));
  await stop();

  for (let restart = 0; restart < 2; restart++) {
    server = await createServer(options);
    const db = server.accounts.db;
    assert.equal(server.tournamentEngine.getPrivateRoom(live.id).betaTest.enabled, true);
    const events = db.prepare('SELECT account_id,tier,event_key FROM account_achievement_events').all();
    assert.equal(events.filter(event => event.account_id === player.id && event.tier === 'true_five_virtues_rooster').length, 1);
    assert.equal(events.filter(event => event.account_id === god.id && event.tier === 'faux_five_virtues_rooster').length, 1);
    assert.ok(events.every(event => !event.event_key.includes('beta-')), 'no beta achievement event is persisted');
    assert.deepEqual([...new Set(db.prepare('SELECT room_id FROM account_god_service').all().map(row => row.room_id))], [formal.id]);
    assert.equal(server.accounts.profile(player.id).hasJudgeCertification, false, 'one real round plus six beta rounds is still only one prerequisite round');
    for (const account of [god, helper]) {
      const service = server.accounts.profile(account.id).achievements.find(item => item.id === 'god_service_apprentice');
      assert.equal(service.completedTournaments, 1, 'startup replay cannot inflate permanent service honors');
    }
    const archived = Object.fromEntries(db.prepare('SELECT room_id,state FROM account_match_history').all().map(row => [row.room_id, JSON.parse(row.state)]));
    assertSameStatistics({ rooms: { ...archived, ...server.tournamentEngine.rooms } }, engineOf(formal));
    await stop();
  }
});
