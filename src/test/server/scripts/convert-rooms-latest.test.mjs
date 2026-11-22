import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { temporaryRoot } from '#server/paths.mjs';
import { convertRoomsDatabase, convertRoom, scoreSummary } from '#scripts/maintenance/convert-rooms-latest.mjs';
import { defineObligation } from '#server/engine/rules/kernel/obligations.mjs';
import { persistentRoom } from '#server/engine/room/records/persistence.mjs';
import { lobby, secondRound } from '#test/server/support/room.mjs';
import { stored } from '#test/server/support/room-builder.mjs';
import { observationDocuments } from '#test/server/support/engine.mjs';
import { seedObservationSources } from '#test/server/support/observation-fixtures.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';

// Stage 10 task 3. Rooms in the old stage-10 shape cannot be produced by today's commands,
// so the stage-10 step is checked on a synthetic room written by hand; it holds no real data.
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

// The database pipeline runs on rooms made by real commands: a second game in progress (its first
// game archived), plus a disbanded lobby in the history table that still carries the projection
// old servers saved with it.
async function database(t) {
  const root = join(temporaryRoot, 'tmp', 'convert-rooms-latest-test');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  t.after(async () => {
    if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(directory, { recursive: true, force: true });
  });
  const waiting = lobby(), playing = secondRound(['deer', 'weasel', 'mouse', 'fox', 'cat', 'rabbit', 'spider', 'mandarin-duck']);
  const path = join(directory, 'website.sqlite'), db = new DatabaseSync(path);
  db.exec(`CREATE TABLE rooms (id TEXT PRIMARY KEY, state TEXT NOT NULL);
    CREATE TABLE account_match_history (room_id TEXT PRIMARY KEY, state TEXT NOT NULL);
    CREATE TABLE accounts (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE discussion_topics (id TEXT PRIMARY KEY, animal_id INTEGER, title TEXT);`);
  seedObservationSources(createObservationRepository({ db }), [...observationDocuments(waiting.engine), ...observationDocuments(playing.engine)]);
  const insert = db.prepare('INSERT INTO rooms VALUES (?, ?)');
  insert.run(playing.roomId, JSON.stringify(persistentRoom(playing.stored().room)));
  const disbanded = persistentRoom(waiting.stored().room);
  disbanded.meta.phase = 'disbanded'; disbanded.current.rankings = []; disbanded.totals = {};
  db.prepare('INSERT INTO account_match_history VALUES (?, ?)').run('old-room', JSON.stringify({ ...disbanded, id: 'old-room' }));
  db.prepare('INSERT INTO accounts VALUES (?, ?)').run('a1', 'Player#1');
  db.prepare('INSERT INTO discussion_topics VALUES (?, ?, ?)').run('t1', 12, '臭鼬');
  db.close();
  return { path, playing: playing.roomId,
    backupRoot: join(directory, 'backups'), reportRoot: join(directory, 'reports') };
}
const read = path => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const all = sql => db.prepare(sql).all().map(row => ({ ...row }));
    return { rooms: all('SELECT * FROM rooms ORDER BY id'), history: all('SELECT * FROM account_match_history'),
      others: JSON.stringify([all('SELECT * FROM accounts'), all('SELECT * FROM discussion_topics')]) };
  } finally { db.close(); }
};
const room = (state, id) => JSON.parse(state.rooms.find(row => row.id === id).state);
const now = new Date('2026-11-11T08:00:00.000Z');

test('convert-rooms-latest: dry-run converts a temporary copy, reports the plan and writes nothing', async t => {
  const f = await database(t), before = read(f.path);
  const report = convertRoomsDatabase(f.path, { now, ...f });
  assert.equal(report.mode, 'dry-run'); assert.equal(report.changedRows, 2); assert.equal(report.snapshot, null);
  assert.deepEqual(report.scores.after, report.scores.before);
  assert.deepEqual(read(f.path), before);
  assert.equal(existsSync(f.backupRoot), false);
  assert.deepEqual(readdirSync(f.reportRoot).filter(name => name.endsWith('.sqlite')), [], 'the temporary copy is removed');
});

test('convert-rooms-latest: apply closes unfinished games, drops saved projections and keeps scores, accounts and community', async t => {
  const f = await database(t), before = read(f.path);
  const report = convertRoomsDatabase(f.path, { apply: true, now, ...f });
  const after = read(f.path);
  assert.ok(existsSync(report.snapshot));
  assert.deepEqual(read(report.snapshot), before, 'the snapshot is the database before conversion');
  assert.equal(after.others, before.others, 'accounts and community are not touched');
  assert.ok(report.scores.before.results > 0); assert.deepEqual(report.scores.after, report.scores.before);
  const closed = stored(room(after, f.playing)), original = stored(room(before, f.playing));
  assert.equal(closed.phase, 'finished'); assert.equal(closed.room.meta.closedIncomplete.at, now.toISOString());
  assert.deepEqual(closed.games, original.games, 'archived games and their scores are carried over unchanged');
  assert.deepEqual(closed.records, original.records);
  const history = JSON.parse(after.history[0].state);
  assert.deepEqual(Object.keys(history.current), ['records']); assert.equal(Object.hasOwn(history, 'totals'), false);
  assert.equal(stored(history).phase, 'disbanded');
});

test('convert-rooms-latest: a second run finds nothing to change and takes no snapshot', async t => {
  const f = await database(t);
  convertRoomsDatabase(f.path, { apply: true, now, ...f });
  const converted = read(f.path);
  const again = convertRoomsDatabase(f.path, { now: new Date('2026-11-12T00:00:00.000Z'), ...f });
  assert.equal(again.changedRows, 0);
  const applied = convertRoomsDatabase(f.path, { apply: true, now: new Date('2026-11-12T00:00:00.000Z'), ...f });
  assert.equal(applied.snapshot, null); assert.deepEqual(read(f.path), converted);
});

test('convert-rooms-latest: a failure part-way rolls the whole conversion back', async t => {
  const f = await database(t), before = read(f.path);
  assert.throws(() => convertRoomsDatabase(f.path, { apply: true, now, failAfterUpdates: 0, ...f }), /转换中途失败/);
  assert.deepEqual(read(f.path), before);
});

test('convert-rooms-latest: the stage-10 step rewrites old animal numbers, version switches and live leaves of an old room', () => {
  const { room: saved, changes } = convertRoom(finishedRoom('finished-room'), { now });
  assert.ok(changes.counts['identity.roleId'] > 0);
  assert.deepEqual(saved.current.picks, { p1: 'skunk', p2: 'mouse' }); assert.deepEqual(saved.rounds[0].bans, { p1: ['turtle'] });
  assert.equal(saved.rounds[0].skills[0].animalKey, 'skunk'); assert.equal(saved.rounds[0].skills[0].payload.copiedAnimalKey, 'rabbit');
  assert.equal(saved.rounds[0].god.borrowedAnimalKey, 'deer'); assert.equal(Object.hasOwn(saved.god, 'roleId'), false);
  // The God seat number moved as animals were added (29 in 1013, lark's number today): it is dropped, never read as an animal.
  assert.equal(Object.hasOwn(saved.rounds[0].godResult, 'roleId'), false); assert.equal(Object.hasOwn(saved.rounds[0].godResult, 'animalKey'), false);
  assert.equal(Object.hasOwn(saved, 'workflowVersion'), false); assert.equal(Object.hasOwn(saved.current, 'autoWinnerId'), false);
  assert.deepEqual(scoreSummary(saved), scoreSummary(finishedRoom('finished-room')));
  const closed = convertRoom({ ...finishedRoom('live-room'), phase: 'playing', rounds: [], totals: {} }, { now }).room;
  assert.equal(closed.phase, 'finished'); assert.equal(closed.closedIncomplete.at, now.toISOString());
  const latest = { id: 'latest', meta: { phase: 'playing' }, roster: { players: [] }, games: [], current: { records: {} } };
  assert.equal(convertRoom(latest).changed, false, 'a row already in the record shape has no stage-10 step');
  const entry = { type: 'bind_formal_fox_opponent', note: 'bind_formal_fox_opponent' };
  const current = { records: { decisions: { ruleHistory: [entry] } } };
  const converted = convertRoom({ ...latest, current, games: [current] }).room;
  for (const game of [converted.current, ...converted.games]) {
    assert.deepEqual(game.records.decisions.ruleHistory[0], { type: 'bind_fox_opponent', note: entry.note });
  }
  const anchored = { ...latest, games: [{ skillTrace: [{ sources: [{ legacyRequestId: 'u1', delta: 1 }] }] }] };
  const renamed = convertRoom(anchored);
  assert.deepEqual(renamed.room.games[0].skillTrace[0].sources[0], { anchorUseId: 'u1', delta: 1 });
  assert.equal(renamed.changes.counts['field.legacyRequestId'], 1);
  const define = id => defineObligation({ instanceId: 'i1', kind: 'acknowledge', audience: ['p1'], content: { source: { [id]: 'u1' } } });
  const signed = { ...latest, games: [{ records: { obligations: { k: { history: [{ definition: structuredClone(define('legacyRequestId')) }],
    receipts: [{ digest: define('legacyRequestId').digest }] } } } }] };
  const row = convertRoom(signed).room.games[0].records.obligations.k;
  assert.deepEqual(row.history[0].definition, structuredClone(define('anchorUseId')), 'the digest is recomputed for the new name');
  assert.equal(row.receipts[0].digest, define('anchorUseId').digest, 'stored copies of the digest follow it');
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
