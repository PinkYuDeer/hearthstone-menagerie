import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { link as hardlink, lstat, mkdir, mkdtemp, readFile, readdir, rmdir, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { importDaily, main, runUnifiedBackup } from '#scripts/maintenance/backup-daily.mjs';
import { temporaryPath } from '#server/paths.mjs';

await mkdir(temporaryPath('tmp'), { recursive: true });
const root = await mkdtemp(temporaryPath('tmp/backup-daily-fixture-')), snapshots = join(root, 'shared/snapshots'), daily = join(root, 'beta/data/backups/daily');
const digest = b => createHash('sha256').update(b).digest('hex');
const now = new Date('2026-11-05T04:30:00Z'); // New York Nov 4, after DST ends.
await mkdir(snapshots, { recursive: true });
async function snapshot(at) {
  const id = at.replace(/[-:.]/g, '') + '-' + randomUUID(), dir = join(snapshots, id);
  const payloads = { 'sqlite/main.sqlite': 'MAIN', 'sqlite/formal-beta.sqlite': `BETA ${at}`, 'sqlite/formal-beta-ingest.sqlite': `INGEST ${at}`,
    'attachments/main/private.txt': 'MAIN PRIVATE', 'attachments/formal-beta/room/item.png': 'BETA ATTACHMENT' };
  const files = [];
  for (const [path, data] of Object.entries(payloads)) { await mkdir(dirname(join(dir, path)), { recursive: true }); await writeFile(join(dir, path), data); files.push({ path, bytes: Buffer.byteLength(data), sha256: digest(data) }); }
  await mkdir(join(dir, 'attachments/formal-beta-ingest'), { recursive: true });
  const manifest = { owner: 'zoo-online-backup-v1', version: 1, id, createdAt: at, files,
    sources: ['main', 'formal-beta', 'formal-beta-ingest'].map(name => ({ name, sqlite: `sqlite/${name}.sqlite`, attachments: `attachments/${name}` })) };
  await seal(dir, manifest); return dir;
}
async function seal(dir, manifest) {
  const bytes = JSON.stringify(manifest) + '\n'; await writeFile(join(dir, 'manifest.json'), bytes);
  await writeFile(join(dir, 'complete.json'), JSON.stringify({ owner: manifest.owner, manifestSha256: digest(bytes) }));
}
async function inventory(dir, prefix = '', result = {}) {
  for (const item of await readdir(join(dir, prefix), { withFileTypes: true })) {
    const p = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) await inventory(dir, p, result); else result[p] = digest(await readFile(join(dir, p)));
  } return result;
}
async function rejected(fn, codes) { await assert.rejects(fn, e => codes.includes(e.code)); }
await snapshot('2026-10-28T18:00:00.000Z'); // Outside the final seven NY dates.
await snapshot('2026-10-29T03:59:59.000Z'); // Still Oct 28 in NY: outside.
await snapshot('2026-10-29T04:00:00.000Z'); // Exactly first retained NY day.
await snapshot('2026-10-30T12:00:00.000Z');
await snapshot('2026-11-01T05:30:00.000Z'); // First 01:30 around DST fold.
const latest = await snapshot('2026-11-01T06:30:00.000Z'); // Second 01:30 wins.
await snapshot('2026-11-05T04:00:00.000Z'); // NY Nov 4 retained.
const sameDayFuture = await snapshot('2026-11-05T04:45:00.000Z'); // NY Nov 4 but after now: excluded.
await snapshot('2026-11-05T05:00:00.000Z'); // NY Nov 5 future date excluded.
const before = await inventory(join(root, 'shared'));
let result = await importDaily({ snapshotRoot: snapshots, dailyRoot: daily, now, dryRun: true });
assert.deepEqual(result.dates, ['2026-10-29', '2026-10-30', '2026-11-01', '2026-11-04']);
await assert.rejects(lstat(daily), { code: 'ENOENT' });
result = await importDaily({ snapshotRoot: snapshots, dailyRoot: daily, now }); assert.equal(result.copied, 4);
const localFiles = await inventory(daily); assert.ok(Object.keys(localFiles).every(p => !p.includes('/main.') && !p.includes('/attachments/main/')));
assert.equal(Object.keys(localFiles).filter(p => p.endsWith('.sqlite')).length, 8);
const fold = JSON.parse(await readFile(join(daily, '2026-11-01/manifest.json'))); assert.equal(fold.sourceId, latest.split(/[\\/]/).at(-1));
const todayManifest = JSON.parse(await readFile(join(daily, '2026-11-04/manifest.json')));
assert.notEqual(todayManifest.sourceId, sameDayFuture.split(/[\\/]/).at(-1)); assert.equal(todayManifest.createdAt, '2026-11-05T04:00:00.000Z');
result = await importDaily({ snapshotRoot: snapshots, dailyRoot: daily, now }); assert.equal(result.unchanged, 4);
assert.deepEqual(await inventory(join(root, 'shared')), before);
await rejected(() => importDaily({ snapshotRoot: snapshots, dailyRoot: join(snapshots, 'bad'), now }), ['ROOTS_OVERLAP']);
const outside = join(root, 'outside.txt'); await writeFile(outside, 'DO NOT TOUCH');
const outsideDir = join(root, 'outside-dir'); await mkdir(outsideDir); await writeFile(join(outsideDir, 'sentinel'), 'DO NOT TOUCH');
const link = join(daily, '2026-10-29/link'); await symlink(outsideDir, link, process.platform === 'win32' ? 'junction' : 'dir');
await rejected(() => importDaily({ snapshotRoot: snapshots, dailyRoot: daily, now }), ['LINK_REJECTED']);
if (process.platform === 'win32') await rmdir(link); else await unlink(link);
const linkedCopy = join(root, 'hardlinked-copy'); await hardlink(join(daily, '2026-10-29/sqlite/formal-beta.sqlite'), linkedCopy);
await rejected(() => importDaily({ snapshotRoot: snapshots, dailyRoot: daily, now }), ['NON_REGULAR_FILE']); await unlink(linkedCopy);
const unknown = join(daily, '2026-10-29/unknown.txt'); await writeFile(unknown, 'DO NOT TOUCH');
await rejected(() => importDaily({ snapshotRoot: snapshots, dailyRoot: daily, now }), ['UNLISTED_CONTENT']);
assert.equal(await readFile(unknown, 'utf8'), 'DO NOT TOUCH'); await unlink(unknown);
const sourceManifest = JSON.parse(await readFile(join(latest, 'manifest.json'))), saved = structuredClone(sourceManifest);
sourceManifest.files[0].path = '../outside.txt'; await seal(latest, sourceManifest);
await rejected(() => importDaily({ snapshotRoot: snapshots, dailyRoot: daily, now }), ['UNSAFE_PATH']); await seal(latest, saved);
const marker = await readFile(join(latest, 'complete.json')); await writeFile(join(latest, 'complete.json'), '{}');
await rejected(() => importDaily({ snapshotRoot: snapshots, dailyRoot: daily, now }), ['COMPLETION_INVALID']); await writeFile(join(latest, 'complete.json'), marker);
const payload = join(latest, 'sqlite/formal-beta.sqlite'), good = await readFile(payload); await writeFile(payload, 'CORRUPT');
await rejected(() => importDaily({ snapshotRoot: snapshots, dailyRoot: daily, now }), ['PAYLOAD_DIGEST_MISMATCH']); await writeFile(payload, good);
const later = new Date('2026-11-07T17:00:00Z'); result = await importDaily({ snapshotRoot: snapshots, dailyRoot: daily, now: later });
assert.deepEqual(result.expiredDates, ['2026-10-29', '2026-10-30']);
assert.deepEqual(await inventory(join(root, 'shared')), before); assert.equal(await readFile(outside, 'utf8'), 'DO NOT TOUCH');
assert.equal(await readFile(join(outsideDir, 'sentinel'), 'utf8'), 'DO NOT TOUCH');
// Dependency injection exercises default sequencing without invoking a real backup.
let calls = [];
const logs = [];
const injected = { mirror: async ({ dryRun }) => { calls.push(dryRun ? 'dry-mirror' : 'mirror'); return { ok: true, dates: [] }; }, unified: async () => { calls.push('unified'); }, output: () => {}, logger: async value => logs.push(value) };
await main([], injected); assert.deepEqual(calls, ['mirror', 'unified', 'mirror']);
calls = []; await main(['--import-existing'], injected); assert.deepEqual(calls, ['mirror']);
calls = []; await main(['--dry-run'], injected); assert.deepEqual(calls, ['dry-mirror']);
calls = []; await rejected(() => main([], { ...injected, mirror: async () => { calls.push('failed-mirror'); throw Object.assign(new Error(), { code: 'TEST_FAILURE' }); } }), ['TEST_FAILURE']);
assert.deepEqual(calls, ['failed-mirror', 'unified', 'failed-mirror']);
assert.equal(logs.at(-1).ok, false); assert.equal(logs.at(-1).steps.length, 3);
calls = []; await rejected(() => main([], { ...injected, unified: async () => { calls.push('failed-unified'); throw Object.assign(new Error(), { code: 'TEST_FAILURE' }); } }), ['TEST_FAILURE']);
assert.deepEqual(calls, ['mirror', 'failed-unified', 'mirror']);
const lock = join(daily, '.daily.lock');
await writeFile(lock, JSON.stringify({ pid: process.pid, startedAt: '2026-11-01T00:00:00Z' }));
result = await importDaily({ snapshotRoot: snapshots, dailyRoot: daily, now: later });
assert.deepEqual(result.events, ['STALE_LOCK_TAKEN']);
await assert.rejects(lstat(lock), { code: 'ENOENT' });
await writeFile(lock, JSON.stringify({ pid: 2147483647, startedAt: later.toISOString() }));
result = await importDaily({ snapshotRoot: snapshots, dailyRoot: daily, now: later });
assert.deepEqual(result.events, ['STALE_LOCK_TAKEN']);
const active = JSON.stringify({ pid: process.pid, startedAt: later.toISOString() }); await writeFile(lock, active);
calls = [];
await rejected(() => main([], { ...injected, mirror: () => importDaily({ snapshotRoot: snapshots, dailyRoot: daily, now: later }) }), ['LOCK_HELD']);
assert.deepEqual(calls, ['unified']); assert.equal(await readFile(lock, 'utf8'), active);
assert.deepEqual(logs.at(-1).steps.map(s => s.code ?? 'OK'), ['LOCK_HELD', 'OK', 'LOCK_HELD']);
await unlink(lock);
const configFile = join(root, 'backup.json'); await writeFile(configFile, '{}');
await rejected(() => runUnifiedBackup({ configFile }), ['UNIFIED_ENTRY_MISSING']);
calls = [];
await rejected(() => main([], { ...injected, unified: () => runUnifiedBackup({ configFile }) }), ['UNIFIED_ENTRY_MISSING']);
assert.deepEqual(calls, ['mirror', 'mirror']);
assert.equal(logs.every(l => l.startedAt && l.endedAt && l.counts && l.steps.every(s => s.startedAt && s.endedAt)), true);
console.log(JSON.stringify({ ok: true, checks: 20, originalChecks: 15, fixtureRoot: root }));
