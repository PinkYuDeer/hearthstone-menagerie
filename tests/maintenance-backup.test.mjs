import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { defaultConfig, runBackup, verifySnapshot, readManifest, validateConfig, selectRetention, REPOSITORY } from '../tools/maintenance/backup-core.mjs';
import { prepareRestoreDrill, installReadOnlyPreviewGuard } from '../tools/maintenance/restore-drill.mjs';
// The retired beta database still exercises the optional PostgreSQL path.
const RETIRED_POSTGRES = { container: 'zoo-formal-beta-pg', database: 'zoo_formal_beta', user: 'postgres' };

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'zoo-backup-fixture-'));
  const source = join(root, 'source'), destination = join(root, 'backup');
  await mkdir(join(source, 'attachments'), { recursive: true });
  const sqlite = join(source, 'rooms.json.sqlite'), db = new DatabaseSync(sqlite);
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE accounts(id TEXT PRIMARY KEY, name TEXT); CREATE TABLE rooms(id TEXT PRIMARY KEY, state TEXT); CREATE TABLE sessions(token TEXT PRIMARY KEY, state TEXT); INSERT INTO accounts VALUES('a','fixture'); INSERT INTO rooms VALUES('r','{}');");
  t.after(async () => { db.close(); await rm(root, { recursive: true, force: true }); });
  const config = { ...defaultConfig(), destination, sources: [{ name: 'main', sqlite, attachments: join(source, 'attachments') }], postgres: false, protectedRoots: [source] };
  return { root, source, destination, sqlite, db, config };
}
test('online VACUUM INTO captures committed WAL, checks counts and publishes digest marker', async t => {
  const f = await fixture(t);
  f.db.exec("INSERT INTO accounts VALUES('b','committed-in-WAL');");
  const sourceBefore = await readFile(f.sqlite), walBefore = await readFile(`${f.sqlite}-wal`);
  const result = await runBackup(f.config);
  assert.equal(result.ok, true); assert.equal(result.postgres, false);
  const manifest = await verifySnapshot(result.snapshot);
  assert.equal(manifest.sources[0].database.counts.accounts, 2);
  assert.deepEqual(await readFile(f.sqlite), sourceBefore);
  assert.deepEqual(await readFile(`${f.sqlite}-wal`), walBefore);
  assert.deepEqual((await readdir(f.destination)).filter(name => name.startsWith('.partial')), []);
  await assert.rejects(stat(join(f.destination, '.backup.lock')), { code: 'ENOENT' });
});
test('defaults back up the live beta website and ingest databases, without the retired PostgreSQL', () => {
  const config = defaultConfig(), live = join(REPOSITORY, '..', '动物园里有什么-正式内测', 'data', 'formal-beta-v2', 'live-20261027');
  assert.equal(config.postgres, false);
  assert.deepEqual(config.sources.map(source => [source.name, resolve(source.sqlite)]), [
    ['main', resolve(REPOSITORY, 'data', 'rooms.json.sqlite')],
    ['formal-beta', resolve(live, 'website.sqlite')], ['formal-beta-ingest', resolve(live, 'ingest.sqlite')]]);
  assert.equal(config.sources[2].attachments, null);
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
  const f = await fixture(t), result = await runBackup(f.config, { dryRun: true });
  assert.equal(result.dryRun, true);
  await assert.rejects(stat(f.destination), { code: 'ENOENT' });
});
test('attachment bytes and pinned metadata are checked; absent formal attachments are supported', async t => {
  const f = await fixture(t);
  const roomId = '11111111-1111-4111-8111-111111111111', id = '22222222-2222-4222-8222-222222222222';
  await mkdir(join(f.source, 'attachments', roomId));
  await writeFile(join(f.source, 'attachments', roomId, `${id}.png`), 'fixture-image');
  await writeFile(join(f.source, 'attachments/metadata.json'), JSON.stringify({ version: 1, attachments: { [id]: { id, roomId, mimeType: 'image/png', size: 13 } } }));
  const result = await runBackup(f.config), manifest = await verifySnapshot(result.snapshot);
  assert.equal(manifest.sources[0].attachmentCheck.files, 1);
  assert.equal((await readFile(join(result.snapshot, 'attachments/main', roomId, `${id}.png`))).toString(), 'fixture-image');
  const missing = { ...f.config, destination: join(f.root, 'other-backup'), sources: [{ ...f.config.sources[0], attachments: join(f.source, 'nonexistent-attachments') }] };
  assert.equal((await runBackup(missing)).sources[0].attachments, 0);
});
test('failed PostgreSQL step preserves good backup, removes its own partial and redacts arbitrary errors', async t => {
  const f = await fixture(t), good = await runBackup(f.config);
  const secret = 'postgres://postgres:never-log-this-password@localhost/zoo';
  await assert.rejects(runBackup({ ...f.config, postgres: RETIRED_POSTGRES }, { postgresDumper: async () => { throw new Error(secret); } }));
  await verifySnapshot(good.snapshot);
  assert.equal((await readdir(join(f.destination, 'snapshots'))).length, 1);
  assert.deepEqual((await readdir(f.destination)).filter(name => name.startsWith('.partial-')), []);
  const log = await readFile(join(f.destination, 'backup-error.log'), 'utf8');
  assert.match(log, /postgres/); assert.doesNotMatch(log, /never-log-this-password|postgres:\/\//);
});

test('unchanged attachments reuse immutable backup bytes; changed source receives independent bytes', async t => {
  const f = await fixture(t), roomId = '11111111-1111-4111-8111-111111111111', id = '22222222-2222-4222-8222-222222222222';
  const sub = `${roomId}/${id}.png`; await mkdir(join(f.source, 'attachments', roomId));
  await writeFile(join(f.source, 'attachments', sub), 'old');
  await writeFile(join(f.source, 'attachments/metadata.json'), JSON.stringify({ version: 1, attachments: { [id]: { id, roomId, mimeType: 'image/png', size: 3 } } }));
  const first = await runBackup(f.config, { now: new Date('2026-10-23T12:00:00Z') });
  const second = await runBackup(f.config, { now: new Date('2026-10-24T12:00:00Z') });
  const reused = (await readManifest(second.snapshot)).sources[0].attachmentCheck;
  assert.equal(reused.reusedFiles, 1); assert.equal(reused.copiedFiles, 1);
  assert.equal((await stat(join(second.snapshot, 'attachments/main', sub))).nlink, 2);
  await writeFile(join(f.source, 'attachments', sub), 'new');
  const third = await runBackup(f.config, { now: new Date('2026-10-25T12:00:00Z') });
  assert.equal((await readManifest(third.snapshot)).sources[0].attachmentCheck.reusedFiles, 0);
  assert.equal(await readFile(join(first.snapshot, 'attachments/main', sub), 'utf8'), 'old');
  assert.equal(await readFile(join(third.snapshot, 'attachments/main', sub), 'utf8'), 'new');
  await verifySnapshot(first.snapshot); await verifySnapshot(second.snapshot); await verifySnapshot(third.snapshot);
});

test('restore HTTP guard rejects every match mutation before application handlers and permits isolated login', async t => {
  let calls = 0;
  const server = createServer((request, response) => { calls++; response.end('fixture'); });
  installReadOnlyPreviewGuard(server);
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  t.after(async () => { server.closeAllConnections(); await new Promise(ok => server.close(ok)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await fetch(origin + '/api/rooms/fixture/actions', { method })).status, 405);
  assert.equal(calls, 0);
  assert.equal((await fetch(origin + '/api/auth/login', { method: 'POST' })).status, 200);
  assert.equal((await fetch(origin + '/', { method: 'GET' })).status, 200);
  assert.equal(calls, 2);
});
test('preflight failures are logged outside repository; an existing lock is never removed', async t => {
  const f = await fixture(t);
  await assert.rejects(runBackup({ ...f.config, sources: [{ ...f.config.sources[0], sqlite: join(f.source, 'missing.sqlite') }] }), { code: 'ENOENT' });
  assert.match(await readFile(join(f.destination, 'backup-error.log'), 'utf8'), /preflight/);
  await writeFile(join(f.destination, '.backup.lock'), 'other process owns this');
  await assert.rejects(runBackup(f.config), { code: 'EEXIST' });
  assert.equal(await readFile(join(f.destination, '.backup.lock'), 'utf8'), 'other process owns this');
});
test('corrupt payload and missing completion marker are rejected', async t => {
  const f = await fixture(t), result = await runBackup(f.config);
  await writeFile(join(result.snapshot, 'sqlite/main.sqlite'), 'corrupted');
  await assert.rejects(verifySnapshot(result.snapshot), { code: 'BACKUP_DIGEST_MISMATCH' });
  await rm(join(result.snapshot, 'complete.json'));
  await assert.rejects(verifySnapshot(result.snapshot), { code: 'ENOENT' });
});
test('manifest traversal and unlisted files are rejected', async t => {
  const f = await fixture(t), result = await runBackup(f.config);
  await writeFile(join(result.snapshot, 'unexpected.txt'), 'extra');
  await assert.rejects(verifySnapshot(result.snapshot), { code: 'BACKUP_UNLISTED_FILE' });
  await rm(join(result.snapshot, 'unexpected.txt'));
  const manifest = await readManifest(result.snapshot); manifest.files[0].path = 'sqlite/../../outside.sqlite';
  const bytes = Buffer.from(JSON.stringify(manifest)); await writeFile(join(result.snapshot, 'manifest.json'), bytes);
  const marker = JSON.parse(await readFile(join(result.snapshot, 'complete.json'), 'utf8'));
  marker.manifestSha256 = createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(result.snapshot, 'complete.json'), JSON.stringify(marker));
  await assert.rejects(verifySnapshot(result.snapshot), { code: 'INVALID_MANIFEST_PATH' });
});
test('destinations overlapping code/data and credential-like PostgreSQL config are rejected', async t => {
  const f = await fixture(t);
  assert.throws(() => validateConfig({ ...f.config, destination: join(REPOSITORY, 'outputs/unsafe-backups') }), { code: 'DESTINATION_OVERLAPS_REPOSITORY' });
  assert.throws(() => validateConfig({ ...f.config, destination: join(f.source, 'unsafe-backups') }), { code: 'DESTINATION_OVERLAPS_REPOSITORY' });
  assert.throws(() => validateConfig({ ...f.config, destination: f.root }), { code: 'DESTINATION_OVERLAPS_REPOSITORY' });
  assert.throws(() => validateConfig({ ...f.config, postgres: { ...RETIRED_POSTGRES, password: 'no-secret-config' } }), { code: 'INVALID_POSTGRES_CONFIG' });
});
test('junction/symlink destination cannot redirect writes', async t => {
  const f = await fixture(t), link = join(f.root, 'backup-link'), target = join(f.root, 'link-target'); await mkdir(target);
  try { await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { if (['EPERM', 'EACCES'].includes(error.code)) { t.skip('Host disallows symlink fixtures'); return; } throw error; }
  await assert.rejects(runBackup({ ...f.config, destination: link }), { code: 'SYMLINK_PATH_REJECTED' });
  assert.deepEqual(await readdir(target), []);
});
test('a snapshots subdirectory junction cannot redirect backup publication', async t => {
  const f = await fixture(t), target = join(f.root, 'redirected-snapshots');
  await mkdir(f.destination); await mkdir(target);
  try { await symlink(target, join(f.destination, 'snapshots'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { if (['EPERM', 'EACCES'].includes(error.code)) { t.skip('Host disallows symlink fixtures'); return; } throw error; }
  await assert.rejects(runBackup(f.config, { dryRun: true }), { code: 'SYMLINK_PATH_REJECTED' });
  await assert.rejects(runBackup(f.config), { code: 'SYMLINK_PATH_REJECTED' });
  assert.deepEqual(await readdir(target), []);
});

test('retention keeps newest per day for 14 days plus newest per ISO week for 8 weeks', () => {
  const manifests = Array.from({ length: 90 }, (_, i) => ({ id: `day-${i}`, createdAt: new Date(Date.UTC(2026, 9, 24 - i, 12)).toISOString() }));
  manifests.push({ id: 'older-same-day', createdAt: '2026-10-24T11:00:00Z' });
  const kept = selectRetention(manifests);
  for (let i = 0; i < 14; i++) assert.ok(kept.has(`day-${i}`));
  assert.equal(kept.has('older-same-day'), false); assert.equal(kept.has('day-89'), false);
  assert.ok(kept.size >= 19 && kept.size <= 22);
  const year = selectRetention([{ id: 'new', createdAt: '2027-01-01T12:00:00Z' }, { id: 'old', createdAt: '2026-12-31T12:00:00Z' }], { daily: 1, weekly: 1 });
  assert.deepEqual([...year], ['new']);
});
test('corrupt snapshots neither consume healthy retention slots nor get removed as trusted backups', async t => {
  const f = await fixture(t), config = { ...f.config, retention: { daily: 2, weekly: 1 } };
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
  const f = await fixture(t), config = { ...f.config, retention: { daily: 1, weekly: 1 } };
  const older = await runBackup(config, { now: new Date('2026-10-23T12:00:00Z') });
  const foreign = join(f.destination, 'snapshots', 'foreign'); await mkdir(foreign); await writeFile(join(foreign, 'valuable.txt'), 'keep');
  const partial = join(f.destination, '.partial-foreign'); await mkdir(partial); await writeFile(join(partial, 'valuable.txt'), 'keep');
  const newer = await runBackup(config, { now: new Date('2026-10-24T12:00:00Z') });
  assert.equal(newer.removed.length, 1); await assert.rejects(stat(older.snapshot), { code: 'ENOENT' });
  assert.equal(await readFile(join(foreign, 'valuable.txt'), 'utf8'), 'keep');
  assert.equal(await readFile(join(partial, 'valuable.txt'), 'utf8'), 'keep');
});
test('restore drill makes independent backup and runtime copies outside source code/data', async t => {
  const f = await fixture(t), result = await runBackup(f.config);
  const repository = join(f.root, 'fixture-repository'); await mkdir(join(repository, 'lib'), { recursive: true }); await mkdir(join(repository, 'dist'));
  await writeFile(join(repository, 'server.mjs'), 'export const fixture = true;'); await writeFile(join(repository, 'dist/index.html'), '<html>fixture</html>');
  const report = await prepareRestoreDrill({ snapshot: result.snapshot, destination: join(f.root, 'restore'), repository });
  assert.equal(report.port, 4176); assert.equal(report.host, '127.0.0.1'); assert.equal(report.started, false);
  assert.equal(report.database.counts.accounts, 1);
  await writeFile(join(report.dataDirectory, 'rooms.json.sqlite'), 'runtime-only-change');
  await verifySnapshot(result.snapshot); await verifySnapshot(join(report.directory, 'backup'));
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM accounts').get().n, 1);
  await assert.rejects(prepareRestoreDrill({ snapshot: result.snapshot, destination: join(repository, 'restore'), repository }), { code: 'RESTORE_DESTINATION_OVERLAP' });
});
