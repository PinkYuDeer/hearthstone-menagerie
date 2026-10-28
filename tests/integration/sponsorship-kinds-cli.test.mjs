import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, readFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { workPath, repositoryRoot } from '../../tools/maintenance/work-root.mjs';
import { seedLegacySponsorships, legacySponsorshipSnapshot } from '../fixtures/sponsorship-legacy.mjs';

test('sponsorship CLI dry-run preserves bytes, apply snapshots all records, and restoring the snapshot recovers the old schema', async t => {
  const root = workPath('scratch', 'tests');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'sponsorship-kinds-cli-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'copy.sqlite'), db = new DatabaseSync(file);
  seedLegacySponsorships(db);
  const beforeRows = legacySponsorshipSnapshot(db), beforeSchema = db.prepare("SELECT sql FROM sqlite_master WHERE name='account_sponsorships'").get().sql;
  db.close();
  const script = join(repositoryRoot, 'tools/maintenance/migrate-sponsorship-kinds.mjs');
  const run = args => JSON.parse(execFileSync(process.execPath, [script, '--db', file, ...args], { cwd: directory, encoding: 'utf8', windowsHide: true, stdio:['ignore','pipe','pipe'] }));
  const digest = async () => createHash('sha256').update(await readFile(file)).digest('hex'), before = await digest();
  const plan = run(['--dry-run']);
  assert.equal(plan.dryRun, true);
  assert.equal(plan.plan.expandKindConstraint, true);
  assert.equal(plan.plan.rows, 1);
  assert.equal(await digest(), before);
  const applied = run(['--apply']);
  assert.equal(applied.dryRun, false);
  assert.deepEqual(applied.foreignKeys, []);
  assert.deepEqual(applied.integrity.map(row => row.quick_check), ['ok']);
  const migrated = new DatabaseSync(file);
  try {
    assert.deepEqual(legacySponsorshipSnapshot(migrated), beforeRows);
    assert.equal(migrated.prepare("SELECT seq FROM sqlite_sequence WHERE name='account_sponsorships'").get().seq, 100);
    migrated.prepare("UPDATE account_sponsorships SET kind='event_prizes' WHERE id='old-application'").run();
    assert.equal(migrated.prepare('SELECT id FROM sponsor_audit').get().id, 'old-application');
  } finally { migrated.close(); }
  assert.equal(run([]).plan.expandKindConstraint, false);
  const restoredFile = join(directory, 'restored.sqlite');
  await copyFile(applied.snapshot, restoredFile);
  const restored = new DatabaseSync(restoredFile);
  try {
    assert.equal(restored.prepare("SELECT sql FROM sqlite_master WHERE name='account_sponsorships'").get().sql, beforeSchema);
    assert.deepEqual(legacySponsorshipSnapshot(restored), beforeRows);
    assert.equal(restored.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(), []);
    assert.throws(() => restored.prepare("UPDATE account_sponsorships SET kind='event_prizes'").run(), /CHECK constraint/);
  } finally { restored.close(); }
  assert.throws(() => run(['--apply', '--dry-run']), /用法/);
});
