import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat, symlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { scriptPath, sharedBackupsRoot, temporaryRoot } from '#server/paths.mjs';
import {
  defaultConfig, runBackup, verifySnapshot, readManifest, validateConfig, selectRetention, REPOSITORY, MAIN_REPOSITORY, FORMAL_REPOSITORY,
} from '#scripts/maintenance/backup-core.mjs';
import { main } from '#scripts/maintenance/backup.mjs';

// Ported from the main site's tests/maintenance-backup.test.mjs; every backup writes under a temporary root.
// The retired beta database still exercises the optional PostgreSQL path.
const RETIRED_POSTGRES = { container: 'zoo-formal-beta-pg', database: 'zoo_formal_beta', user: 'postgres' };
const ROOM_ID = '11111111-1111-4111-8111-111111111111';
const IMAGE_ID = '22222222-2222-4222-8222-222222222222';

async function fixture(t) {
  const parent = join(temporaryRoot, 'tmp', 'beta-backup-tool');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'case-'));
  const source = join(root, 'source');
  const destination = join(root, 'backup');
  await mkdir(join(source, 'attachments'), { recursive: true });
  const sqlite = join(source, 'website.sqlite');
  const db = new DatabaseSync(sqlite);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE accounts(id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE rooms(id TEXT PRIMARY KEY, state TEXT);
    CREATE TABLE sessions(token TEXT PRIMARY KEY, state TEXT);
    INSERT INTO accounts VALUES('a','fixture');
    INSERT INTO rooms VALUES('r','{}');`);
  t.after(async () => {
    db.close();
    await rm(root, { recursive: true, force: true });
  });
  const sources = [{ name: 'main', sqlite, attachments: join(source, 'attachments') }];
  const config = { ...defaultConfig(), destination, sources, postgres: false, protectedRoots: [source] };
  return { root, source, destination, sqlite, db, config };
}
async function writeAttachment(f, content) {
  await mkdir(join(f.source, 'attachments', ROOM_ID), { recursive: true });
  await writeFile(join(f.source, 'attachments', ROOM_ID, `${IMAGE_ID}.png`), content);
  const attachments = { [IMAGE_ID]: { id: IMAGE_ID, roomId: ROOM_ID, mimeType: 'image/png', size: Buffer.byteLength(content) } };
  await writeFile(join(f.source, 'attachments/metadata.json'), JSON.stringify({ version: 1, attachments }));
  return `${ROOM_ID}/${IMAGE_ID}.png`;
}
async function linkOrSkip(t, target, path) {
  try {
    await symlink(target, path, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch (error) {
    if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
    t.skip('Host disallows symlink fixtures');
    return false;
  }
}

test('online VACUUM INTO captures committed WAL, checks counts and publishes digest marker', async t => {
  const f = await fixture(t);
  f.db.exec("INSERT INTO accounts VALUES('b','committed-in-WAL');");
  const sourceBefore = await readFile(f.sqlite);
  const walBefore = await readFile(`${f.sqlite}-wal`);
  const result = await runBackup(f.config);
  assert.equal(result.ok, true);
  assert.equal(result.postgres, false);
  const manifest = await verifySnapshot(result.snapshot);
  assert.equal(manifest.sources[0].database.counts.accounts, 2);
  assert.deepEqual(await readFile(f.sqlite), sourceBefore);
  assert.deepEqual(await readFile(`${f.sqlite}-wal`), walBefore);
  assert.deepEqual((await readdir(f.destination)).filter(name => name.startsWith('.partial')), []);
  await assert.rejects(stat(join(f.destination, '.backup.lock')), { code: 'ENOENT' });
});
test('defaults back up both sites from their data/live folders, without the retired PostgreSQL', () => {
  const config = defaultConfig();
  const mainLive = join(MAIN_REPOSITORY, 'data', 'live');
  const betaLive = join(FORMAL_REPOSITORY, 'data', 'live');
  assert.equal(config.postgres, false);
  assert.equal(config.destination, sharedBackupsRoot);
  assert.deepEqual(config.sources.map(source => [source.name, resolve(source.sqlite), source.attachments && resolve(source.attachments)]), [
    ['main', resolve(mainLive, 'website.sqlite'), resolve(mainLive, 'attachments')],
    ['main-ingest', resolve(mainLive, 'ingest.sqlite'), null],
    ['formal-beta', resolve(betaLive, 'website.sqlite'), resolve(betaLive, 'attachments')],
    ['formal-beta-ingest', resolve(betaLive, 'ingest.sqlite'), null],
  ]);
  for (const root of [REPOSITORY, MAIN_REPOSITORY, FORMAL_REPOSITORY]) assert.ok(config.protectedRoots.includes(root));
});
test('a database-only source snapshots without an attachment directory', async t => {
  const f = await fixture(t);
  const result = await runBackup({ ...f.config, sources: [...f.config.sources, { name: 'ingest', sqlite: f.sqlite, attachments: null }] });
  const manifest = await verifySnapshot(result.snapshot);
  assert.deepEqual(manifest.sources.map(source => source.name), ['main', 'ingest']);
  assert.deepEqual(await readdir(join(result.snapshot, 'attachments', 'ingest')), []);
  assert.ok((await stat(join(result.snapshot, 'sqlite', 'ingest.sqlite'))).size > 0);
});
test('dry-run validates fixture without creating destination or touching source', async t => {
  const f = await fixture(t);
  const result = await runBackup(f.config, { dryRun: true });
  assert.equal(result.dryRun, true);
  await assert.rejects(stat(f.destination), { code: 'ENOENT' });
});
test('attachment bytes and pinned metadata are checked; absent formal attachments are supported', async t => {
  const f = await fixture(t);
  const sub = await writeAttachment(f, 'fixture-image');
  const result = await runBackup(f.config);
  const manifest = await verifySnapshot(result.snapshot);
  assert.equal(manifest.sources[0].attachmentCheck.files, 1);
  assert.equal((await readFile(join(result.snapshot, 'attachments/main', sub))).toString(), 'fixture-image');
  const absent = [{ ...f.config.sources[0], attachments: join(f.source, 'nonexistent-attachments') }];
  const missing = { ...f.config, destination: join(f.root, 'other-backup'), sources: absent };
  assert.equal((await runBackup(missing)).sources[0].attachments, 0);
});
test('failed PostgreSQL step preserves good backup, removes its own partial and redacts arbitrary errors', async t => {
  const f = await fixture(t);
  const good = await runBackup(f.config);
  const secret = 'postgres://postgres:never-log-this-password@localhost/zoo';
  const postgresDumper = async () => {
    throw new Error(secret);
  };
  await assert.rejects(runBackup({ ...f.config, postgres: RETIRED_POSTGRES }, { postgresDumper }));
  await verifySnapshot(good.snapshot);
  assert.equal((await readdir(join(f.destination, 'snapshots'))).length, 1);
  assert.deepEqual((await readdir(f.destination)).filter(name => name.startsWith('.partial-')), []);
  const log = await readFile(join(f.destination, 'backup-error.log'), 'utf8');
  assert.match(log, /postgres/);
  assert.doesNotMatch(log, /never-log-this-password|postgres:\/\//);
});
test('unchanged attachments reuse immutable backup bytes; changed source receives independent bytes', async t => {
  const f = await fixture(t);
  const sub = await writeAttachment(f, 'old');
  const first = await runBackup(f.config, { now: new Date('2026-10-23T12:00:00Z') });
  const second = await runBackup(f.config, { now: new Date('2026-10-24T12:00:00Z') });
  const reused = (await readManifest(second.snapshot)).sources[0].attachmentCheck;
  assert.equal(reused.reusedFiles, 1);
  assert.equal(reused.copiedFiles, 1);
  assert.equal((await stat(join(second.snapshot, 'attachments/main', sub))).nlink, 2);
  await writeFile(join(f.source, 'attachments', sub), 'new');
  const third = await runBackup(f.config, { now: new Date('2026-10-25T12:00:00Z') });
  assert.equal((await readManifest(third.snapshot)).sources[0].attachmentCheck.reusedFiles, 0);
  assert.equal(await readFile(join(first.snapshot, 'attachments/main', sub), 'utf8'), 'old');
  assert.equal(await readFile(join(third.snapshot, 'attachments/main', sub), 'utf8'), 'new');
  for (const snapshot of [first, second, third]) await verifySnapshot(snapshot.snapshot);
});
test('preflight failures are logged outside repository; an existing lock is never removed', async t => {
  const f = await fixture(t);
  const missing = [{ ...f.config.sources[0], sqlite: join(f.source, 'missing.sqlite') }];
  await assert.rejects(runBackup({ ...f.config, sources: missing }), { code: 'ENOENT' });
  assert.match(await readFile(join(f.destination, 'backup-error.log'), 'utf8'), /preflight/);
  await writeFile(join(f.destination, '.backup.lock'), 'other process owns this');
  await assert.rejects(runBackup(f.config), { code: 'EEXIST' });
  assert.equal(await readFile(join(f.destination, '.backup.lock'), 'utf8'), 'other process owns this');
});
test('corrupt payload and missing completion marker are rejected', async t => {
  const f = await fixture(t);
  const result = await runBackup(f.config);
  await writeFile(join(result.snapshot, 'sqlite/main.sqlite'), 'corrupted');
  await assert.rejects(verifySnapshot(result.snapshot), { code: 'BACKUP_DIGEST_MISMATCH' });
  await rm(join(result.snapshot, 'complete.json'));
  await assert.rejects(verifySnapshot(result.snapshot), { code: 'ENOENT' });
});
test('manifest traversal and unlisted files are rejected', async t => {
  const f = await fixture(t);
  const result = await runBackup(f.config);
  await writeFile(join(result.snapshot, 'unexpected.txt'), 'extra');
  await assert.rejects(verifySnapshot(result.snapshot), { code: 'BACKUP_UNLISTED_FILE' });
  await rm(join(result.snapshot, 'unexpected.txt'));
  const manifest = await readManifest(result.snapshot);
  manifest.files[0].path = 'sqlite/../../outside.sqlite';
  const bytes = Buffer.from(JSON.stringify(manifest));
  await writeFile(join(result.snapshot, 'manifest.json'), bytes);
  const marker = JSON.parse(await readFile(join(result.snapshot, 'complete.json'), 'utf8'));
  marker.manifestSha256 = createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(result.snapshot, 'complete.json'), JSON.stringify(marker));
  await assert.rejects(verifySnapshot(result.snapshot), { code: 'INVALID_MANIFEST_PATH' });
});
test('destinations overlapping code/data and credential-like PostgreSQL config are rejected', async t => {
  const f = await fixture(t);
  const overlap = { code: 'DESTINATION_OVERLAPS_REPOSITORY' };
  for (const root of [REPOSITORY, MAIN_REPOSITORY, FORMAL_REPOSITORY]) {
    assert.throws(() => validateConfig({ ...f.config, destination: join(root, 'data/unsafe-backups') }), overlap);
  }
  assert.throws(() => validateConfig({ ...f.config, destination: join(f.source, 'unsafe-backups') }), overlap);
  assert.throws(() => validateConfig({ ...f.config, destination: f.root }), overlap);
  const postgres = { ...RETIRED_POSTGRES, password: 'no-secret-config' };
  assert.throws(() => validateConfig({ ...f.config, postgres }), { code: 'INVALID_POSTGRES_CONFIG' });
});
test('junction/symlink destination cannot redirect writes', async t => {
  const f = await fixture(t);
  const link = join(f.root, 'backup-link');
  const target = join(f.root, 'link-target');
  await mkdir(target);
  if (!await linkOrSkip(t, target, link)) return;
  await assert.rejects(runBackup({ ...f.config, destination: link }), { code: 'SYMLINK_PATH_REJECTED' });
  assert.deepEqual(await readdir(target), []);
});
test('a snapshots subdirectory junction cannot redirect backup publication', async t => {
  const f = await fixture(t);
  const target = join(f.root, 'redirected-snapshots');
  await mkdir(f.destination);
  await mkdir(target);
  if (!await linkOrSkip(t, target, join(f.destination, 'snapshots'))) return;
  await assert.rejects(runBackup(f.config, { dryRun: true }), { code: 'SYMLINK_PATH_REJECTED' });
  await assert.rejects(runBackup(f.config), { code: 'SYMLINK_PATH_REJECTED' });
  assert.deepEqual(await readdir(target), []);
});
test('retention keeps newest per day for 14 days plus newest per ISO week for 8 weeks', () => {
  const at = i => new Date(Date.UTC(2026, 9, 24 - i, 12)).toISOString();
  const manifests = Array.from({ length: 90 }, (_, i) => ({ id: `day-${i}`, createdAt: at(i) }));
  manifests.push({ id: 'older-same-day', createdAt: '2026-10-24T11:00:00Z' });
  const kept = selectRetention(manifests);
  for (let i = 0; i < 14; i++) assert.ok(kept.has(`day-${i}`));
  assert.equal(kept.has('older-same-day'), false);
  assert.equal(kept.has('day-89'), false);
  assert.ok(kept.size >= 19 && kept.size <= 22);
  const turn = [{ id: 'new', createdAt: '2027-01-01T12:00:00Z' }, { id: 'old', createdAt: '2026-12-31T12:00:00Z' }];
  assert.deepEqual([...selectRetention(turn, { daily: 1, weekly: 1 })], ['new']);
});
test('corrupt snapshots neither consume healthy retention slots nor get removed as trusted backups', async t => {
  const f = await fixture(t);
  const config = { ...f.config, retention: { daily: 2, weekly: 1 } };
  const healthy = await runBackup(config, { now: new Date('2026-10-21T12:00:00Z') });
  const corrupt = await runBackup(config, { now: new Date('2026-10-22T12:00:00Z') });
  await writeFile(join(corrupt.snapshot, 'sqlite/main.sqlite'), 'corrupted');
  const latest = await runBackup(config, { now: new Date('2026-10-23T12:00:00Z') });
  assert.deepEqual(latest.removed, []);
  await verifySnapshot(healthy.snapshot);
  await verifySnapshot(latest.snapshot);
  await assert.rejects(verifySnapshot(corrupt.snapshot), { code: 'BACKUP_DIGEST_MISMATCH' });
});
test('retention only removes managed complete snapshots after successful publish', async t => {
  const f = await fixture(t);
  const config = { ...f.config, retention: { daily: 1, weekly: 1 } };
  const older = await runBackup(config, { now: new Date('2026-10-23T12:00:00Z') });
  const foreign = join(f.destination, 'snapshots', 'foreign');
  await mkdir(foreign);
  await writeFile(join(foreign, 'valuable.txt'), 'keep');
  const partial = join(f.destination, '.partial-foreign');
  await mkdir(partial);
  await writeFile(join(partial, 'valuable.txt'), 'keep');
  const newer = await runBackup(config, { now: new Date('2026-10-24T12:00:00Z') });
  assert.equal(newer.removed.length, 1);
  await assert.rejects(stat(older.snapshot), { code: 'ENOENT' });
  assert.equal(await readFile(join(foreign, 'valuable.txt'), 'utf8'), 'keep');
  assert.equal(await readFile(join(partial, 'valuable.txt'), 'utf8'), 'keep');
});
test('CLI rejects duplicate, unknown and value-less flags before any backup work', async () => {
  for (const args of [['--dry-run', '--dry-run'], ['--unknown', 'x'], ['--destination'], ['--config', '--dry-run']]) {
    await assert.rejects(main(args), error => ['DUPLICATE_ARGUMENT', 'INVALID_ARGUMENT'].includes(error.code));
  }
});
test('the daily task can spawn this entry with --destination and a --config file', async t => {
  const f = await fixture(t);
  const configFile = join(f.root, 'backup.json');
  const { sources, retention, protectedRoots } = f.config;
  await writeFile(configFile, JSON.stringify({ sources, retention, protectedRoots, postgres: false }));
  const entry = scriptPath('maintenance/backup.mjs');
  const run = args => spawnSync(process.execPath, [entry, ...args], {
    encoding: 'utf8', windowsHide: true, env: { ...process.env, ZOO_BACKUP_ROOT: join(f.root, 'default-root') },
  });
  const dry = run(['--destination', f.destination, '--config', configFile, '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).dryRun, true);
  await assert.rejects(stat(f.destination), { code: 'ENOENT' });
  const real = run(['--destination', f.destination, '--config', configFile]);
  assert.equal(real.status, 0, real.stderr);
  await verifySnapshot(JSON.parse(real.stdout).snapshot);
  const unknown = join(f.root, 'unknown.json');
  await writeFile(unknown, JSON.stringify({ unifiedEntry: entry }));
  const rejected = run(['--destination', f.destination, '--config', unknown]);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /^BACKUP_FAILED UNKNOWN_CONFIG_KEY;/);
  await assert.rejects(stat(join(f.root, 'default-root')), { code: 'ENOENT' });
});
