import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { accountStats, accountAnimals, accountPlayerRounds } from '#server/accounts/account-stats.mjs';
import { animalStats } from '#server/engine/animal-stats.mjs';
import { createAnimalCatalogSeed, AnimalCatalogStore } from '#server/engine/animal-catalog.mjs';
import { godServiceEvents, godBureauParticipation } from '#server/achievements/god-bureau.mjs';
import { DiscussionStore } from '#server/community/discussions.mjs';
import { productionAnimalKeys, productionAnimalNames, productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { RULES_VERSION } from '#server/engine/rules/ruleset.mjs';
import { catalogAnimalId, CATALOG_ANIMAL_COUNT as ANIMAL_ROLE_COUNT } from '#server/engine/animal-catalog.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { buildRoom, stored } from '#test/server/support/room-builder.mjs';
import { gameStatistics } from '#server/engine/room/records/game-statistics.mjs';
import { historyIdentityKey, recordedSeatOwners } from '#server/accounts/history-participants.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const at = '2026-11-06T12:00:00.000Z';
const bases = [9, 7, 6, 5, 4, 3, 2, 1];
const copy = structuredClone;
const playerName = id => `Player${id}#1234`;

// Public read-only consumers receive synthetic confirmed archive DTOs. Scenario
// authors choices/copy grants; saved score/trace inputs are not recomputed here.
function history(origin = 'copy', roster = {}) {
  const choices = origin === 'native' ? ['turtle', 'hedgehog', 'parrot', 'cat', 'rabbit', 'fox', 'peacock', 'goshawk']
    : origin === 'symbiosis' ? ['cat', 'hedgehog', 'parrot', 'rabbit', 'fox', 'peacock', 'goshawk', 'weasel']
      : origin === 'god-copy' ? ['cat', 'hedgehog', 'turtle', 'rabbit', 'fox', 'peacock', 'goshawk', 'weasel']
        : ['parrot', 'hedgehog', 'turtle', 'cat', 'rabbit', 'fox', 'peacock', 'goshawk'];
  const b = scenario({ id: 'consumer-history', matchRound: 1, ruleSet: productionRuleSet() }).players(ids).rankings(ids);
  choices.forEach((key, i) => b.pick(ids[i], key));
  if (origin === 'copy') b.copy('A', 'C', { id: 'saved-copy', status: 'approved' });
  if (origin === 'symbiosis' || origin === 'god-copy') b.god(origin === 'symbiosis' ? 'turtle' : 'parrot', { owner: 'god-seat', bind: 'A' });
  if (origin === 'god-copy') b.copy('god', 'C', { id: 'saved-copy', status: 'approved' });
  const authored = copy(b.productRoom()), god = origin === 'symbiosis' || origin === 'god-copy';
  const trace = [{ playerId: 'A', sourceId: 'B', delta: 0, attemptedDelta: -1, turtleAdjusted: true, actorType: 'player', effectRound: 9 }];
  const round = { ...stored(authored).live, number: 1, confirmedAt: at,
    results: ids.map((playerId, index) => ({ playerId, rank: index + 1, baseScore: bases[index], skillScore: 0,
      adjustment: 0, penaltyScore: 0, finalScore: bases[index], trace: playerId === 'A' ? copy(trace) : [] })),
    skillTrace: trace, records: { ...stored(authored).records, decisions: { ...stored(authored).decisions,
      referees: [{ name: 'God#1234', role: 'god' }, { name: 'Auxiliary#1234', role: 'auxiliary' }] } },
    ...(god ? { godResult: { kind: 'god', playerId: 'god-seat', borrowedAnimalKey: stored(authored).draft.godAnimalKey,
      boundPlayerId: 'A', judgeName: 'God#1234', rank: 1, baseScore: 9, skillScore: 0, adjustment: 0, finalScore: 9, trace: copy(trace) } } : {}) };
  const room = buildRoom({ id: authored.id, phase: 'settlement', title: 'synthetic history', createdAt: at, game: 2, players: ids.map(id => ({ id, name: playerName(id) })), god: { id: 'god-seat', name: 'God#1234' }, games: [round], ...roster });
  freeze(room);
  return { rooms: { [room.id]: room }, results() { throw new Error('Confirmed archive must not read live result projection'); } };
}
const archivedRoom = engine => Object.values(engine.rooms)[0];
// Settlement freezes each game's statistics; a fixture that edits an archive freezes it again the same way.
const freeze = room => { for (const game of stored(room).games) game.statistics = gameStatistics(room, game); return room; };

test('consumer account/animal stats: native/copy/symbiosis ownership stays separate while saved totals and input remain frozen', () => {
  for (const origin of ['native', 'copy', 'symbiosis', 'god-copy']) {
    const engine = history(origin), room = archivedRoom(engine), before = copy(room), god = ['symbiosis', 'god-copy'].includes(origin);
    const account = accountStats(engine, playerName('A'));
    assert.equal(account.summary.totalScore, 9); assert.equal(account.summary.rounds, 1);
    assert.equal(account.matches[0].details[0].animal, productionAnimalNames()[origin === 'native' ? 'turtle' : origin === 'copy' ? 'parrot' : 'cat']);
    assert.equal(account.roleSummaries.player.skillImpact.samples, 1);
    assert.equal(account.roleSummaries.player.skillImpact.averageSelfPositive, god ? 0 : 1);
    assert.equal(account.roleSummaries.player.skillImpact.averageReceivedPositive, god ? 1 : 0);
    assert.equal(account.roleSummaries.player.skillImpact.averageReceivedNegative, -1);
    assert.equal(accountPlayerRounds(engine, playerName('A')), 1);
    assert.equal(accountAnimals(engine, playerName('A')).animals[0].uses, 1);
    const nativeKey = origin === 'native' ? 'turtle' : origin === 'copy' ? 'parrot' : 'cat';
    const bucket = animalStats(engine, nativeKey).versions[0];
    assert.equal(bucket.selections, 1); assert.equal(bucket.scoreSamples, 1);
    assert.equal(bucket.averageSelfPositive, god ? 0 : 1); assert.equal(bucket.averageFinalScore, 9);
    if (god) {
      const godAccount = accountStats(engine, 'God#1234');
      assert.equal(godAccount.roleSummaries.god.skillImpact.samples, 1);
      assert.equal(godAccount.roleSummaries.god.skillImpact.averageSelfPositive, 1);
      assert.equal(godAccount.summary.totalScore, 9);
    }
    assert.deepEqual(room, before);
  }
});

test('consumer stats: bad copy target or pregrant God protection stays unknown without losing recorded score samples', () => {
  for (const origin of ['copy', 'symbiosis', 'god-copy']) {
    const engine = history(origin), room = archivedRoom(engine), round = stored(room).games[0];
    if (origin === 'copy') round.records.declarations.uses.find(use => use.id === 'saved-copy').payload.targetId = 'D';
    else round.skillTrace[0].effectRound = 8;
    freeze(room);
    const before = copy(room), account = accountStats(engine, playerName('A'));
    assert.equal(account.summary.totalScore, 9);
    assert.equal(account.roleSummaries.player.skillImpact.samples, 0);
    assert.equal(account.roleSummaries.player.skillImpact.unknownSamples, 1);
    const nativeKey = origin === 'copy' ? 'parrot' : 'cat';
    const bucket = animalStats(engine, nativeKey).versions[0];
    assert.equal(bucket.totalScoreSamples, 1); assert.equal(bucket.scoreSamples, 0); assert.equal(bucket.unknownScoreSamples, 1);
    assert.deepEqual(room, before);
  }
});

test('consumer unbound God: archived scoped manual early terminal → known zero; conflicting proof → unknown, never live-derived score', () => {
  const engine = history('symbiosis'), room = archivedRoom(engine), round = stored(room).games[0];
  round.skillTrace = []; round.results[0].trace = [];
  round.god.boundPlayerId = null; round.godResult.boundPlayerId = null; round.godResult.trace = [];
  round.records.facts.eliminationRounds = { B: 10 };
  round.records.observations = { scope: { roomId: room.id, roomRound: 1, attemptId: 'saved-attempt', gameUuid: null }, attempt: { id: 'saved-attempt' } };
  round.records.facts.entries = [{ id: 'saved-terminal', kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 5 }, status: 'accepted',
    scope: { roomId: room.id, roomRound: 1, attemptId: 'saved-attempt', gameUuid: null }, history: [] }];
  stored(room).records.observations = { scope: { roomId: room.id, roomRound: 1, attemptId: 'LIVE', gameUuid: 'LIVE' }, attempt: { id: 'LIVE' } };
  room.observationInputs = { scope: { roomId: room.id, roomRound: 1, attemptId: 'LIVE', gameUuid: 'LIVE' }, formal: { roomRound: 1, gameUuid: 'LIVE' } };
  freeze(room);
  const before = copy(room), known = accountStats(engine, 'God#1234');
  assert.equal(known.roleSummaries.god.skillImpact.samples, 1);
  assert.equal(known.roleSummaries.god.skillImpact.averageSelfPositive, 0);
  assert.equal(known.summary.totalScore, 9); assert.deepEqual(room, before);
  round.records.facts.entries.push({ ...copy(round.records.facts.entries[0]), id: 'conflicting-terminal', value: { gameRound: 6 } });
  freeze(room);
  assert.equal(accountStats(engine, 'God#1234').roleSummaries.god.skillImpact.unknownSamples, 1);
});

test('consumer unknown role/history: invalid IDs preserve boundary results, missing versions stay unversioned', () => {
  const engine = history('native'), room = archivedRoom(engine), round = stored(room).games[0];
  delete round.records.draft.rulesVersion;
  assert.equal(animalStats(engine, 'turtle').unversioned.selections, 1);
  for (const value of [0, 1, 'unknown', 'god']) assert.throws(() => animalStats(engine, value), RangeError);
  round.records.draft.picks.A = 'unknown';
  const account = accountStats(engine, playerName('A'));
  assert.equal(account.matches[0].details[0].animalKey, null);
  assert.equal(account.matches[0].details[0].finalScore, 9);
  assert.deepEqual(accountStats(engine, '').summary, { tournaments: 0, rounds: 0, wins: 0, totalScore: 0, averageScore: 0 });
});

test('consumer God service: confirmed referee roster counts once, God result is never a player game', () => {
  const engine = history('symbiosis'), room = archivedRoom(engine), before = copy(room);
  const events = godServiceEvents(engine);
  assert.deepEqual(events.map(row => [row.name, row.role]), [['Auxiliary#1234', 'auxiliary'], ['God#1234', 'god']]);
  const participants = godBureauParticipation(engine);
  assert.equal(participants.get('God#1234').totalParticipatedRounds, 1);
  assert.equal(participants.get('God#1234').lastParticipationRole, 'god');
  assert.equal(participants.get(playerName('A')).lastParticipationRole, 'player');
  assert.equal(accountPlayerRounds(engine, 'God#1234'), 0);
  assert.deepEqual(room, before);
});

test('consumer catalog/discussion: shipped catalog names/order stay intact, public animal boundaries share current role count', async () => {
  const seed = createAnimalCatalogSeed();
  assert.equal(seed.roles.length, ANIMAL_ROLE_COUNT);
  for (const key of productionAnimalKeys()) assert.equal(seed.roles.find(row => row.id === catalogAnimalId(key)).name, productionAnimalNames()[key]);
  const db = new DatabaseSync(':memory:');
  try {
    const catalog = new AnimalCatalogStore(db, seed), stored = [];
    for (const role of seed.roles) {
      const row = catalog.get(role.id); assert.equal(row.version, RULES_VERSION); stored.push(row.animal.id);
    }
    assert.deepEqual(stored, seed.roles.map(row => row.id));
    for (const value of [0, -1, ANIMAL_ROLE_COUNT + 1, 1.5, '1']) assert.equal(catalog.get(value), null);
    const discussions = new DiscussionStore(db, { now: () => Date.parse(at) });
    const actor = { token: 'synthetic-token', name: 'Author#1234', role: 'player' };
    const created = discussions.create(actor, { kind: 'change', title: '合成议题', body: '仅验证公开动物边界', animalId: ANIMAL_ROLE_COUNT });
    assert.equal(created.animalId, ANIMAL_ROLE_COUNT);
    assert.equal(discussions.list({ animalId: ANIMAL_ROLE_COUNT }).items[0].id, created.id);
    for (const value of [0, ANIMAL_ROLE_COUNT + 1, 1.5, '1']) assert.throws(() => discussions.list({ animalId: value }));
  } finally { db.close(); }
});

test('account stats with a name-lease owner → a game counts only when its recorded name was held at the time of play', () => {
  const engine = history('native'), asked = [];
  const held = { owns: (name, at) => { asked.push(at); return name === playerName('A'); } };
  assert.equal(accountStats(engine, held).summary.rounds, 1);
  assert.equal(accountPlayerRounds(engine, held), 1);
  assert.ok(asked.length && asked.every(at => typeof at === 'string'), 'ownership is asked with the time of play');
  const released = { owns: () => false };
  assert.equal(accountStats(engine, released).summary.tournaments, 0);
  assert.equal(accountPlayerRounds(engine, released), 0);
});

// The main site's own table, as the main site's account-history-identities module creates it.
function mainSeatRecord(rows) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE account_history_participants (room_id TEXT NOT NULL, identity_key TEXT NOT NULL, account_id TEXT,
    role TEXT NOT NULL CHECK(role IN ('player','god','judge')), participant_id TEXT, round_number INTEGER NOT NULL CHECK(round_number >= 0),
    recorded_name TEXT NOT NULL, recorded_at TEXT, PRIMARY KEY(room_id,identity_key))`);
  const insert = db.prepare('INSERT INTO account_history_participants VALUES(?,?,?,?,?,?,?,?)');
  for (const row of rows) insert.run(row.roomId, historyIdentityKey(row), row.accountId, row.role, row.participantId ?? null, row.round ?? 0, row.name, at);
  return db;
}

test('a room the main site recorded → its seat owners decide; unrecorded seats and unrecorded rooms keep the name rule', () => {
  const departed = { playerId: 'Z', name: 'Departed#1234', seat: 3, playerSnapshot: { id: 'Z', name: 'Departed#1234', membership: 'left' } };
  const engine = history('native', { offlineDepartures: { Z: departed } }), roomId = archivedRoom(engine).id;
  const db = mainSeatRecord([
    // Seat A was recorded for account "renamed" even though its recorded name is PlayerA#1234; seat B is an unclaimed seat.
    { roomId, role: 'player', participantId: 'A', name: playerName('A'), accountId: 'renamed' },
    { roomId, role: 'player', participantId: 'B', name: playerName('B'), accountId: null },
    { roomId, role: 'player', participantId: 'Z', name: 'Departed#1234', accountId: 'departed' },
  ]);
  const owner = (id, name) => ({ id, recorded: recordedSeatOwners(db), owns: candidate => candidate === name });
  const cases = [
    // [account, its current name, rooms, rounds, role]
    [owner('renamed', 'Renamed#1234'), 1, 1, 'player'],
    [owner('nameholder', playerName('A')), 0, 0, null],
    [owner('claimant', playerName('B')), 0, 0, null],
    [owner('departed', 'Departed#1234'), 1, 0, 'player'],
    [owner('unrecorded', playerName('C')), 1, 1, 'player'],
  ];
  assert.deepEqual(cases.map(([account]) => { const stats = accountStats(engine, account);
    return [stats.summary.tournaments, stats.summary.rounds, stats.matches[0]?.role ?? null]; }), cases.map(row => row.slice(1)));
  assert.equal(accountPlayerRounds(engine, owner('renamed', 'Renamed#1234')), 1);
  const plain = mainSeatRecord([]);
  assert.equal(accountStats(engine, { id: 'nameholder', recorded: recordedSeatOwners(plain), owns: name => name === playerName('A') }).summary.rounds, 1,
    'a room without recorded seats keeps the name rule');
  db.close(); plain.close();
});

test('recorded God seat per round → the round goes to the recorded owner, not to whoever holds the God name now', () => {
  const engine = history('symbiosis'), roomId = archivedRoom(engine).id;
  const db = mainSeatRecord([{ roomId, role: 'god', participantId: 'god-seat', name: 'God#1234', round: 1, accountId: 'first-god' },
    { roomId, role: 'god', participantId: 'god-seat', name: 'God#1234', round: 0, accountId: 'first-god' }]);
  const owner = (id, name) => ({ id, recorded: recordedSeatOwners(db), owns: candidate => candidate === name });
  assert.deepEqual([accountStats(engine, owner('first-god', 'Elsewhere#1')).roleSummaries.god.rounds,
    accountStats(engine, owner('current-holder', 'God#1234')).roleSummaries.god.rounds], [1, 0]);
  db.close();
});
