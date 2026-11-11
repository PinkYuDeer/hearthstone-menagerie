import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { temporaryRoot } from '#server/paths.mjs';
import { convertRoomsDatabase, convertRoom, scoreSummary } from '#scripts/maintenance/convert-rooms-latest.mjs';

// Stage 10 task 3. Saved rooms in the old shape cannot be produced by today's commands,
// so this synthetic database is written by hand; it holds no real data.
const players = ['p1', 'p2'];
const trace = [{ playerId: 'p1', sourceId: 'p1', requestId: 's1', roleId: 12, delta: 1 }];
const oldRound = () => ({ number: 1, rulesVersion: '1013', picks: { p1: 12, p2: 3 }, bans: { p1: [5] },
  skills: [{ id: 's1', playerId: 'p1', roleId: 12, kind: 'use', status: 'approved', executionWorkflowVersion: 2,
    payload: { copiedRoleId: 9 }, judgeUpdates: [{ roleId: 12, effectiveRoleId: 9 }] }],
  skillTrace: structuredClone(trace), god: { borrowedRoleId: 4, boundPlayerId: 'p1' },
  results: [{ playerId: 'p1', rank: 1, baseScore: 9, skillScore: 1, adjustment: 2, finalScore: 12, trace: structuredClone(trace) },
    { playerId: 'p2', rank: 2, baseScore: 7, skillScore: 0, adjustment: 0, finalScore: 7, trace: [] }],
  godResult: { kind: 'god', playerId: 'g', roleId: 29, borrowedRoleId: 4, finalScore: 12, trace: structuredClone(trace) },
  ingestCombatLedger: { evaluations: ['archived stays'] }, confirmedAt: '2026-10-20T00:00:00.000Z' });
const finishedRoom = id => ({ id, phase: 'finished', workflowVersion: 2, roundNumber: 1, players: players.map(p => ({ id: p })),
  god: { id: 'g', name: 'God#1', roleId: 29 },
  settings: { skunkDamageMode: 'single', draftWorkflowVersion: 3, godWorkflowVersion: 2, pregameConfirmationVersion: 1,
    postgameConfirmationVersion: 1, animalRulesVersion: 1013, allowedAnimalRoleIds: [...Array(15).keys()].map(n => n + 1) },
  formalCompanion: { enabled: true, version: 1, ingest: { cursor: 3 } },
  rounds: [oldRound()], totals: { p1: 12, p2: 7, g: 12 },
  betaGameAttempts: [{ roundNumber: 1, attemptId: 'a1', current: { draftWorkflowVersion: 3, picks: { p1: 1 }, notices: [{ roleId: 10 }] } }],
  current: { ...oldRound(), draftWorkflowVersion: 3, autoWinnerId: 'p1', pufferfishEventId: 'x', notices: [{ roleId: 26 }],
    pickReady: { p1: { roundNumber: 1, roleId: 12 } }, animalRefreshes: [{ playerId: 'p1', fromRoleId: 2, toRoleId: 12 }],
    formalExecutionPenalties: [{ roleId: 10, sourceRoleIds: [10], suppressedByConflict: true }],
    skills: [{ id: 's1', playerId: 'p1', roleId: 12, executionStatus: 'done', effectiveRoleId: 12, lionSelection: 'x',
      collaboration: { waivedReason: 'old', acknowledgements: [] }, foxWindow: { targetIds: ['p2'], closedAt: null } }] } });
const unfinishedRoom = () => ({ ...finishedRoom('live-room'), phase: 'playing', rounds: [], totals: {} });

async function database(t) {
  const root = join(temporaryRoot, 'tmp', 'convert-rooms-latest-test');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  t.after(async () => {
    if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(directory, { recursive: true, force: true });
  });
  const path = join(directory, 'website.sqlite'), db = new DatabaseSync(path);
  db.exec(`CREATE TABLE rooms (id TEXT PRIMARY KEY, state TEXT NOT NULL);
    CREATE TABLE account_match_history (room_id TEXT PRIMARY KEY, state TEXT NOT NULL);
    CREATE TABLE accounts (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE discussion_topics (id TEXT PRIMARY KEY, animal_id INTEGER, title TEXT);
    CREATE TABLE account_achievement_events (account_id TEXT, tier TEXT, event_key TEXT, earned_at TEXT);`);
  const insert = db.prepare('INSERT INTO rooms VALUES (?, ?)');
  insert.run('finished-room', JSON.stringify(finishedRoom('finished-room')));
  insert.run('live-room', JSON.stringify(unfinishedRoom()));
  db.prepare('INSERT INTO account_match_history VALUES (?, ?)').run('old-room', JSON.stringify({ ...finishedRoom('old-room'), phase: 'disbanded' }));
  db.prepare('INSERT INTO accounts VALUES (?, ?)').run('a1', 'Player#1');
  db.prepare('INSERT INTO discussion_topics VALUES (?, ?, ?)').run('t1', 12, '臭鼬');
  db.prepare('INSERT INTO account_achievement_events VALUES (?, ?, ?, ?)').run('a1', 'golden_miner', '["room","finished-room","round",1]', 'x');
  db.close();
  return { path, backupRoot: join(directory, 'backups'), reportRoot: join(directory, 'reports') };
}
const read = path => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const all = sql => db.prepare(sql).all().map(row => ({ ...row }));
    return { rooms: all('SELECT * FROM rooms ORDER BY id'), history: all('SELECT * FROM account_match_history'),
      others: JSON.stringify([all('SELECT * FROM accounts'), all('SELECT * FROM discussion_topics'), all('SELECT * FROM account_achievement_events')]) };
  } finally { db.close(); }
};
const room = (state, id) => JSON.parse(state.rooms.find(row => row.id === id).state);
const now = new Date('2026-11-11T08:00:00.000Z');

test('convert-rooms-latest: dry-run reports the planned changes and writes nothing', async t => {
  const f = await database(t), before = read(f.path);
  const report = convertRoomsDatabase(f.path, { now, ...f });
  assert.equal(report.mode, 'dry-run'); assert.equal(report.changedRows, 3); assert.equal(report.snapshot, null);
  assert.deepEqual(read(f.path), before);
  assert.equal(existsSync(f.backupRoot), false);
  assert.ok(report.tables[0].changes['identity.roleId'] > 0);
});

test('convert-rooms-latest: apply writes the latest shape, keeps scores, accounts and community, and snapshots first', async t => {
  const f = await database(t), before = read(f.path);
  const report = convertRoomsDatabase(f.path, { apply: true, now, ...f });
  const after = read(f.path), saved = room(after, 'finished-room');
  assert.ok(existsSync(report.snapshot));
  assert.deepEqual(read(report.snapshot), before, 'the snapshot is the database before conversion');
  assert.equal(after.others, before.others, 'accounts, community and achievements are not touched');
  // Identities.
  assert.deepEqual(saved.current.picks, { p1: 'skunk', p2: 'mouse' }); assert.deepEqual(saved.rounds[0].bans, { p1: ['turtle'] });
  assert.equal(saved.rounds[0].skills[0].animalKey, 'skunk'); assert.equal(saved.rounds[0].skills[0].payload.copiedAnimalKey, 'rabbit');
  assert.deepEqual(saved.rounds[0].skills[0].judgeUpdates[0], { animalKey: 'skunk', effectiveAnimalKey: 'rabbit' });
  assert.equal(saved.rounds[0].results[0].trace[0].animalKey, 'skunk'); assert.equal(saved.rounds[0].god.borrowedAnimalKey, 'deer');
  assert.equal(Object.hasOwn(saved.rounds[0].godResult, 'roleId'), false); assert.equal(Object.hasOwn(saved.god, 'roleId'), false);
  assert.deepEqual(saved.settings, { skunkDamageMode: 'single', allowedAnimalKeys: ['lion', 'elephant', 'mouse', 'deer', 'turtle',
    'weasel', 'parrot', 'cat', 'rabbit', 'fox', 'bear', 'skunk', 'viper', 'monkey', 'pangolin'] });
  assert.deepEqual(saved.current.pickReady.p1, { roundNumber: 1, animalKey: 'skunk' });
  assert.deepEqual(saved.current.animalRefreshes[0], { playerId: 'p1', fromAnimalKey: 'elephant', toAnimalKey: 'skunk' });
  assert.deepEqual(saved.current.formalExecutionPenalties[0], { animalKey: 'fox', sourceAnimalKeys: ['fox'] });
  assert.equal(saved.betaGameAttempts[0].current.picks.p1, 'lion'); assert.equal(saved.betaGameAttempts[0].current.notices[0].animalKey, 'fox');
  // Version switches and table B delete leaves.
  assert.equal(Object.hasOwn(saved, 'workflowVersion'), false); assert.equal(Object.hasOwn(saved.current, 'draftWorkflowVersion'), false);
  assert.equal(Object.hasOwn(saved.rounds[0].skills[0], 'executionWorkflowVersion'), false);
  assert.equal(saved.rounds[0].rulesVersion, '1013'); assert.deepEqual(saved.formalCompanion, { enabled: true, version: 1 });
  assert.deepEqual(saved.current.skills[0], { id: 's1', playerId: 'p1', animalKey: 'skunk', collaboration: { acknowledgements: [] }, foxWindow: { closedAt: null } });
  assert.equal(Object.hasOwn(saved.current, 'autoWinnerId'), false); assert.equal(Object.hasOwn(saved.current, 'pufferfishEventId'), false);
  assert.deepEqual(saved.rounds[0].ingestCombatLedger, { evaluations: ['archived stays'] }, 'archived old fields stay untouched');
  // Scores are carried over, never recalculated.
  const original = JSON.parse(before.rooms.find(row => row.id === 'finished-room').state);
  assert.deepEqual(scoreSummary(saved), scoreSummary(original));
  assert.deepEqual(saved.rounds[0].results.map(row => [row.finalScore, row.adjustment]), [[12, 2], [7, 0]]);
  assert.deepEqual(saved.totals, original.totals);
  assert.deepEqual(report.tables.map(table => table.score.finalScore), [31, 31]);
  // Unfinished rooms are closed as incomplete; their skill records are not converted.
  const closed = room(after, 'live-room');
  assert.equal(closed.phase, 'finished'); assert.equal(closed.closedIncomplete.at, now.toISOString());
  assert.deepEqual(closed.current.skills, unfinishedRoom().current.skills);
  assert.equal(JSON.parse(after.history[0].state).phase, 'disbanded');
});

test('convert-rooms-latest: a second run finds nothing to change', async t => {
  const f = await database(t);
  convertRoomsDatabase(f.path, { apply: true, now, ...f });
  const converted = read(f.path);
  const again = convertRoomsDatabase(f.path, { now: new Date('2026-11-12T00:00:00.000Z'), ...f });
  assert.equal(again.changedRows, 0); assert.deepEqual(again.tables.map(table => table.changedRows), [0, 0]);
  const applied = convertRoomsDatabase(f.path, { apply: true, now: new Date('2026-11-12T00:00:00.000Z'), ...f });
  assert.equal(applied.snapshot, null); assert.deepEqual(read(f.path), converted);
});

test('convert-rooms-latest: a failure part-way rolls the whole conversion back', async t => {
  const f = await database(t), before = read(f.path);
  assert.throws(() => convertRoomsDatabase(f.path, { apply: true, now, failAfterUpdates: 1, ...f }), /转换中途失败/);
  assert.deepEqual(read(f.path), before);
});

test('convert-rooms-latest: an unknown animal number or a conflicting old and new field stops the conversion', () => {
  assert.throws(() => convertRoom({ ...finishedRoom('x'), current: { picks: { p1: 40 } } }), /无法转换的动物编号/);
  assert.throws(() => convertRoom({ ...finishedRoom('x'), current: { skills: [{ roleId: 12, animalKey: 'cat' }] } }), /取值冲突/);
  const same = convertRoom({ ...finishedRoom('x'), current: { skills: [{ roleId: 12, animalKey: 'skunk' }] } });
  assert.deepEqual(same.room.current.skills, [{ animalKey: 'skunk' }]);
});

test('convert-rooms-latest: the known assistant referees of stage 08 are restored once by the conversion', () => {
  const input = { ...finishedRoom('075e8ee3-5c5e-4149-8711-2a5f50ee88df'), joinCode: 'L5QYYK', judgeName: 'God#1',
    judges: [{ id: 'j1', name: 'God#1', joinedAt: 'x' }] };
  input.rounds[0].godResult.judgeName = 'God#1';
  const first = convertRoom(input);
  assert.equal(first.changes.counts['referees.assistant'], 1);
  assert.deepEqual(first.room.rounds[0].referees.map(referee => [referee.name, referee.role]), [['God#1', 'god'], ['MMM#5212', 'auxiliary']]);
  assert.equal(convertRoom(first.room).changed, false);
});
