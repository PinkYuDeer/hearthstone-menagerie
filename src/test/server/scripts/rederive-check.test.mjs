import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
// The archive reader (scripts/dev/rules/archive-reconstruction.mjs) reconstructs 1013 archives only.
const ARCHIVED_VERSION = '1013';
import { databaseArgument, rederiveCheck } from '#scripts/dev/rules/rederive-check.mjs';
import { workRoot } from '#scripts/maintenance/work-root.mjs';
import { buildRoom } from '#test/server/support/room-builder.mjs';

function archivedRoom() {
  const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const keys = ['cat', 'rabbit', 'fox', 'weasel', 'peacock', 'goshawk', 'viper', 'parrot'];
  const baseScores = [9, 7, 6, 5, 4, 3, 2, 1];
  const players = ids.map((id, index) => ({ id, name: id, seat: index + 1 }));
  const picks = Object.fromEntries(ids.map((id, index) => [id, keys[index]]));
  const results = ids.map((playerId, index) => ({ playerId, rank: index + 1, baseScore: baseScores[index],
    skillScore: 0, adjustment: 0, penaltyScore: 0, finalScore: baseScores[index], trace: [] }));
  const game = { records: { observations: { scope: { roomId: 'synthetic', roomRound: 1, attemptId: null, gameUuid: null } }, receipts: createReceiptRecords(), decisions: createDecisionRecords(), declarations: createDeclarationRecords(), draft: { ...createDraftRecords({ rulesVersion: ARCHIVED_VERSION }), picks },
    facts: { ...createFactRecords(), physicalPlacements: ids,
      eliminationRounds: Object.fromEntries(ids.slice(1).map((id, index) => [id, 20 - index])) } }, number: 1, rankings: ids,
    god: {},
    results, confirmedAt: '2026-11-06T12:00:00.000Z' };
  const mismatch = { ...structuredClone(game), number: 2 };
  mismatch.results[0].finalScore++;
  mismatch.results[0].trace.push({ animalKey: 'fox', delta: 1 });
  const missing = { ...structuredClone(game), number: 3 };
  delete missing.records.facts.physicalPlacements;
  const unsupported = { ...structuredClone(game), number: 4 };
  unsupported.records.draft.rulesVersion = 'legacy';
  for (const archived of [mismatch, missing, unsupported]) archived.records.observations.scope.roomRound = archived.number;
  // The live game is the first archive itself: same records, binding and saved results.
  const { records, god, ...live } = game;
  return buildRoom({ id: 'synthetic', players, phase: 'ban', baseScores, discardedAttempts: [{ current: game }],
    games: [game, mismatch, missing, unsupported], ...records, binding: god, live, extra: { privateNote: 'not-in-audit-report' } });
}

async function fixture(t) {
  const parent = join(workRoot(), 'tmp', 'rule-engine');
  await mkdir(parent, { recursive: true });
  const dir = await mkdtemp(join(parent, 'rederive-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filename = 'synthetic # copy.sqlite';
  const path = join(dir, filename);
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode = WAL; CREATE TABLE rooms (id TEXT PRIMARY KEY, state TEXT NOT NULL)');
    const add = db.prepare('INSERT INTO rooms (id, state) VALUES (?, ?)');
    const room = archivedRoom();
    add.run(room.id, JSON.stringify(room));
    add.run('empty', JSON.stringify(buildRoom({ id: 'empty' })));
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally {
    db.close();
  }
  return { dir, filename, path };
}

test('frozen WAL-format copy reports each archived game without writing or returning full records', async t => {
  const { dir, filename, path } = await fixture(t);
  const before = await readFile(path);
  assert.deepEqual([...before.subarray(18, 20)], [2, 2]);
  assert.deepEqual(await readdir(dir), [filename]);
  const report = await rederiveCheck(path);
  assert.deepEqual(report.counts, { rooms: 2, archived: 4, matched: 1, mismatch: 1, 'not-comparable': 1, unsupported: 1 });
  assert.deepEqual(report.games.map(game => [game.archiveIndex, game.matchRound, game.status]),
    [[0, 1, 'matched'], [1, 2, 'mismatch'], [2, 3, 'not-comparable'], [3, 4, 'unsupported']]);
  assert.deepEqual(report.games[1].differences[0], { category: 'score', playerId: 'A', field: 'finalScore', saved: 10, computed: 9 });
  assert.equal(report.games[1].differences[1].category, 'trace');
  assert.equal(report.games[2].category, 'missing-archived-evidence');
  assert.equal(report.games[2].terminalReason, 'physical_terminal_missing');
  assert.equal(report.games[3].rulesVersion, 'legacy');
  assert.doesNotMatch(JSON.stringify(report), /not-in-audit-report|"record":|"input":|"output":/);
  assert.deepEqual(await readFile(path), before);
  assert.deepEqual(await readdir(dir), [filename]);
});

test('copy with uncheckpointed WAL is rejected without changing its sidecars', async t => {
  const { path } = await fixture(t);
  const writer = new DatabaseSync(path);
  try {
    writer.exec('PRAGMA wal_autocheckpoint = 0');
    writer.prepare('INSERT INTO rooms (id, state) VALUES (?, ?)').run('pending', '{"id":"pending"}');
    const logfile = `${path}-wal`;
    const before = await readFile(logfile);
    assert.ok(before.length > 0);
    await assert.rejects(rederiveCheck(path), /nonempty -wal sidecar/);
    assert.deepEqual(await readFile(logfile), before);
  } finally {
    writer.close();
  }
});

test('CLI takes exactly one explicit database argument', () => {
  assert.equal(databaseArgument(['--db', 'copy with spaces.sqlite']), 'copy with spaces.sqlite');
  const invalid = [[], ['copy.sqlite'], ['--db'], ['--db', '--help'], ['--db', ' '], ['--db', 'copy.sqlite', '--apply']];
  for (const args of invalid) assert.throws(() => databaseArgument(args), /Usage:/);
});
