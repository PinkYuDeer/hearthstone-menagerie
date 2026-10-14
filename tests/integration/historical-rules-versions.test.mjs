import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm, readFile, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { migrateHistoricalRulesVersions } from '../../lib/migrations/historical-rules-versions.mjs';

const execute = promisify(execFile);
const cli = resolve('scripts/migrate-historical-rules-versions.mjs');
const saved = (id = 'fixture', phase = 'finished') => ({
  id, phase, roundNumber: 1, createdAt: '2026-09-30T13:24:31.105Z',
  rounds: [{ number: 1, confirmedAt: '2026-10-12T16:01:38.730Z', results: [{ playerId: 'p1', roleId: 19, finalScore: 7.5 }] }],
  current: { picks: { p1: 19 } }, totals: { p1: 7.5 },
});
function database(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE rooms (id TEXT PRIMARY KEY,state TEXT NOT NULL); CREATE TABLE account_match_history (room_id TEXT PRIMARY KEY,state TEXT NOT NULL); CREATE TABLE sessions (token TEXT PRIMARY KEY,state TEXT NOT NULL)');
  db.prepare('INSERT INTO rooms VALUES (?,?)').run('fixture', JSON.stringify(saved()));
  db.prepare('INSERT INTO account_match_history VALUES (?,?)').run('archive', JSON.stringify(saved('archive', 'disbanded')));
  db.prepare('INSERT INTO account_match_history VALUES (?,?)').run('empty', JSON.stringify({ id: 'empty', phase: 'disbanded', rounds: [], current: { rankings: { p1: 1 } } }));
  db.prepare('INSERT INTO sessions VALUES (?,?)').run('fixture-private', JSON.stringify({ unrelated: true }));
  return db;
}
const rows = db => ['rooms', 'account_match_history', 'sessions'].map(table => db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all());
async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'zoo-rules-version-migration-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}
async function listener(t) {
  const server = createServer(socket => socket.end());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.listening ? new Promise(resolve => server.close(resolve)) : undefined);
  return server;
}
async function runCli(args) {
  const { stdout } = await execute(process.execPath, [cli, ...args], { windowsHide: true });
  return JSON.parse(stdout);
}

test('SQLite dry run rolls back, application includes disbanded archives and repeated migration is a no-op', () => {
  const db = database();
  try {
    const before = rows(db);
    const preview = migrateHistoricalRulesVersions(db, { dryRun: true });
    assert.equal(preview.changedRows, 2);
    assert.deepEqual(rows(db), before);
    const applied = migrateHistoricalRulesVersions(db);
    assert.equal(applied.changedRows, 2);
    const after = rows(db);
    const finished = JSON.parse(after[0][0].state);
    const archive = JSON.parse(after[1].find(item => item.room_id === 'archive').state);
    assert.equal(finished.rounds[0].rulesVersion, '1012');
    assert.equal(finished.current.rulesVersion, '1012');
    assert.equal(archive.rounds[0].rulesVersion, '1012');
    assert.equal(archive.current.rulesVersion, undefined);
    assert.equal(finished.rounds[0].results[0].finalScore, 7.5);
    assert.deepEqual(after[2], before[2]);
    assert.equal(after[1].find(item => item.room_id === 'empty').state, before[1].find(item => item.room_id === 'empty').state);
    assert.equal(migrateHistoricalRulesVersions(db).changedRows, 0);
    assert.deepEqual(rows(db), after);
  } finally { db.close(); }
});

test('a later archive write failure atomically rolls back earlier room updates', () => {
  const db = database();
  try {
    db.exec("CREATE TRIGGER reject_archive BEFORE UPDATE ON account_match_history BEGIN SELECT RAISE(ABORT,'fixture write rejected'); END");
    const before = rows(db);
    assert.throws(() => migrateHistoricalRulesVersions(db), /fixture write rejected/);
    assert.deepEqual(rows(db), before);
    db.exec('DROP TRIGGER reject_archive');
    assert.equal(migrateHistoricalRulesVersions(db).changedRows, 2, 'failed migration leaves no dangling transaction');
  } finally { db.close(); }
});

test('CLI dry run, backup, legacy migration and rerun operate only on isolated files', async t => {
  const path = await directory(t);
  const dbPath = join(path, 'fixture.sqlite');
  const legacyPath = join(path, 'rooms.json');
  const db = database(dbPath);
  const originalRows = rows(db);
  db.close();
  const legacy = { version: 1, sessions: { fixture: { unrelated: true } }, rooms: { fixture: saved() } };
  const legacyRaw = JSON.stringify(legacy);
  await writeFile(legacyPath, legacyRaw);
  const originalFile = await readFile(dbPath);
  const preview = await runCli(['--db', dbPath, '--legacy', legacyPath]);
  assert.equal(preview.dryRun, true);
  assert.equal(preview.changedRows, 2);
  assert.equal(preview.legacyChanged, true);
  assert.deepEqual(await readFile(dbPath), originalFile);
  assert.equal(await readFile(legacyPath, 'utf8'), legacyRaw);
  assert.deepEqual((await readdir(path)).sort(), ['fixture.sqlite', 'rooms.json']);
  const probe = await listener(t);
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const applied = await runCli(['--db', dbPath, '--legacy', legacyPath, '--port', String(port), '--apply']);
  assert.equal(applied.dryRun, false);
  assert.equal(applied.changedRows, 2);
  assert.ok(applied.backupDirectory.startsWith(join(path, 'backups')));
  const backup = new DatabaseSync(join(applied.backupDirectory, 'fixture.sqlite'), { readOnly: true });
  try { assert.deepEqual(rows(backup), originalRows); } finally { backup.close(); }
  assert.equal(await readFile(join(applied.backupDirectory, 'legacy-rooms.json'), 'utf8'), legacyRaw);
  assert.deepEqual(JSON.parse(await readFile(join(applied.backupDirectory, 'migration-report.json'), 'utf8')), applied);
  const migratedLegacy = JSON.parse(await readFile(legacyPath, 'utf8'));
  assert.equal(migratedLegacy.rooms.fixture.rounds[0].rulesVersion, '1012');
  assert.deepEqual(migratedLegacy.sessions, legacy.sessions);
  const live = new DatabaseSync(dbPath, { readOnly: true });
  try { assert.equal(JSON.parse(live.prepare('SELECT state FROM rooms WHERE id=?').get('fixture').state).rounds[0].rulesVersion, '1012'); } finally { live.close(); }
  const beforeRerun = await readFile(legacyPath, 'utf8');
  const rerun = await runCli(['--db', dbPath, '--legacy', legacyPath, '--port', String(port), '--apply']);
  assert.equal(rerun.changedRows, 0);
  assert.equal(rerun.legacyChanged, false);
  assert.equal(rerun.backupDirectory, undefined);
  assert.equal((await readdir(join(path, 'backups'))).length, 1);
  assert.equal(await readFile(legacyPath, 'utf8'), beforeRerun);
});

test('CLI refuses to apply while a service is listening and leaves database and legacy bytes intact', async t => {
  const path = await directory(t);
  const dbPath = join(path, 'fixture.sqlite');
  const legacyPath = join(path, 'rooms.json');
  database(dbPath).close();
  await writeFile(legacyPath, JSON.stringify({ rooms: { fixture: saved() } }));
  const dbBefore = await readFile(dbPath);
  const legacyBefore = await readFile(legacyPath);
  const server = await listener(t);
  await assert.rejects(runCli(['--db', dbPath, '--legacy', legacyPath, '--port', String(server.address().port), '--apply']), /仍在运行/);
  assert.deepEqual(await readFile(dbPath), dbBefore);
  assert.deepEqual(await readFile(legacyPath), legacyBefore);
  assert.equal((await readdir(path)).includes('backups'), false);
});
