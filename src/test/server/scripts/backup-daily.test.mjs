import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { temporaryRoot } from '#server/paths.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function snapshot(root, createdAt) {
  const id = createdAt.replace(/[-:.]/g, '') + '-' + randomUUID();
  const directory = join(root, id);
  await mkdir(join(directory, 'sqlite'), { recursive: true });
  const sources = ['formal-beta', 'formal-beta-ingest'].map(name => ({
    name, sqlite: `sqlite/${name}.sqlite`, attachments: `attachments/${name}`,
  }));
  // This boundary copies opaque backup bytes; no production database is used.
  const files = [];
  for (const source of sources) {
    const bytes = Buffer.from(`synthetic-backup-${source.name}`);
    await writeFile(join(directory, source.sqlite), bytes);
    files.push({ path: source.sqlite, bytes: bytes.length, sha256: hash(bytes) });
  }
  const owner = 'zoo-online-backup-v1';
  const manifest = Buffer.from(JSON.stringify({ owner, version: 1, id, createdAt, sources, files }));
  await writeFile(join(directory, 'manifest.json'), manifest);
  await writeFile(join(directory, 'complete.json'), JSON.stringify({ owner, manifestSha256: hash(manifest) }));
  return id;
}

async function fixture(t) {
  const parent = join(temporaryRoot, 'tmp', 'beta-backup-date');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'case-'));
  t.after(async () => {
    if (!resolve(root).startsWith(resolve(parent) + sep)) throw new Error('Backup test cleanup escaped its own root');
    await rm(root, { recursive: true, force: true });
  });
  const snapshots = join(root, 'snapshots'), daily = join(root, 'daily');
  await mkdir(snapshots);
  return { snapshots, daily };
}

function runMirror(f, zone, dates) {
  const script = `import { importDaily } from ${JSON.stringify(import.meta.resolve('#scripts/maintenance/backup-daily.mjs'))};
    const options = { snapshotRoot: process.argv[1], dailyRoot: process.argv[2] };
    const results = [];
    for (const date of JSON.parse(process.argv[3])) results.push(await importDaily({ ...options, now: new Date(date) }));
    console.log(JSON.stringify(results));`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, f.snapshots, f.daily, JSON.stringify(dates)], {
    env: { ...process.env, TZ: zone }, encoding: 'utf8', timeout: 10_000, windowsHide: true,
  });
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

for (const row of [
  { zone: 'Asia/Tokyo', createdAt: '2026-11-06T01:30:00.000Z', now: '2026-11-06T02:00:00.000Z', day: '2026-11-06' },
  { zone: 'America/Los_Angeles', createdAt: '2026-11-06T06:30:00.000Z', now: '2026-11-06T07:00:00.000Z', day: '2026-11-05' },
]) test(`O1 本机日期 ${row.zone}：午夜边界归档到本机当天，重放验证不复制`, async t => {
  const f = await fixture(t), id = await snapshot(f.snapshots, row.createdAt);
  const [first, replay] = runMirror(f, row.zone, [row.now, row.now]);
  assert.deepEqual(first.dates, [row.day]);
  assert.equal(first.copied, 1);
  assert.deepEqual(replay.dates, [row.day]);
  assert.equal(replay.copied, 0);
  assert.equal(replay.unchanged, 1);
  const manifest = JSON.parse(await readFile(join(f.daily, row.day, 'manifest.json'), 'utf8'));
  assert.equal(manifest.day, row.day);
  assert.equal(manifest.sourceId, id);
});

test('O1 本机七日历日跨夏令时：边界日保留、同日只选最新、未来不导入', async t => {
  const f = await fixture(t);
  for (const date of ['2026-10-30T08:00:00.000Z', '2026-10-31T08:00:00.000Z',
    '2026-11-06T07:00:00.000Z', '2026-11-07T09:00:00.000Z']) await snapshot(f.snapshots, date);
  const latestId = await snapshot(f.snapshots, '2026-11-06T08:00:00.000Z');
  const [before, after] = runMirror(f, 'America/New_York', ['2026-11-05T09:00:00.000Z', '2026-11-06T09:00:00.000Z']);
  assert.deepEqual(before.dates, ['2026-10-30', '2026-10-31']);
  assert.deepEqual(after.dates, ['2026-10-31', '2026-11-06']);
  assert.deepEqual(after.expiredDates, ['2026-10-30']);
  const saved = JSON.parse(await readFile(join(f.daily, '2026-11-06', 'manifest.json'), 'utf8'));
  assert.equal(saved.sourceId, latestId);
  await assert.rejects(readFile(join(f.daily, '2026-10-30', 'manifest.json')), { code: 'ENOENT' });
  await assert.rejects(readFile(join(f.daily, '2026-11-07', 'manifest.json')), { code: 'ENOENT' });
});
