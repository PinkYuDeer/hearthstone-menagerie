import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SPONSORSHIP_KINDS, migrateSponsorshipKinds, sponsorshipKindsMigrationPlan } from '../../lib/sponsorship-kinds.mjs';
import { seedLegacySponsorships, legacySponsorshipSnapshot } from '../fixtures/sponsorship-legacy.mjs';

function fixture(t, kinds) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  seedLegacySponsorships(db, kinds);
  return db;
}
const schema = db => db.prepare("SELECT sql FROM sqlite_master WHERE name='account_sponsorships'").get().sql;

test('expanding support kinds preserves application claims, replies, receipts, notices, rowids and deleted sequence highwater', t => {
  const db = fixture(t), before = legacySponsorshipSnapshot(db);
  const objects = db.prepare("SELECT name,sql FROM sqlite_master WHERE tbl_name='account_sponsorships' AND sql IS NOT NULL AND type IN ('index','trigger') ORDER BY name").all();
  assert.equal(sponsorshipKindsMigrationPlan(db).expandKindConstraint, true);
  migrateSponsorshipKinds(db);
  assert.deepEqual(legacySponsorshipSnapshot(db), before);
  assert.deepEqual(db.prepare("SELECT name,sql FROM sqlite_master WHERE tbl_name='account_sponsorships' AND sql IS NOT NULL AND type IN ('index','trigger') ORDER BY name").all(), objects);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  const insert = db.prepare(`INSERT INTO account_sponsorships(id,account_id,request_id,kind,idea,budget,created_at) VALUES(?,'alice',?,?,'新想法','','2026-10-28')`);
  for (const [index, kind] of Object.keys(SPONSORSHIP_KINDS).entries()) {
    assert.equal(insert.run(`new-${index}`, `request-${index}`, kind).lastInsertRowid, 101 + index);
  }
  assert.throws(() => insert.run('bad', 'bad-request', 'unknown'), /CHECK constraint/);
  db.prepare('UPDATE account_sponsorships SET idea=? WHERE id=?').run('新想法', 'old-application');
  assert.equal(db.prepare('SELECT id FROM sponsor_audit').get().id, 'old-application');
  assert.equal(db.prepare('SELECT id FROM sponsor_child').get().id, 'old-application');
  const migratedSchema = schema(db), migratedRows = legacySponsorshipSnapshot(db);
  migrateSponsorshipKinds(db);
  assert.equal(schema(db), migratedSchema);
  assert.deepEqual(legacySponsorshipSnapshot(db), migratedRows);
  assert.equal(sponsorshipKindsMigrationPlan(db).expandKindConstraint, false);
});

test('migration restores an originally disabled foreign key setting', t => {
  const db = fixture(t);
  db.exec('PRAGMA foreign_keys=OFF');
  migrateSponsorshipKinds(db);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 0);
});

test('an empty legacy table without a sequence entry keeps the entire sequence ledger unchanged', t => {
  const db = fixture(t);
  db.exec("DELETE FROM sponsor_child; DELETE FROM account_sponsorships; DELETE FROM sqlite_sequence WHERE name='account_sponsorships';");
  const before = legacySponsorshipSnapshot(db), sequence = db.prepare('SELECT * FROM sqlite_sequence ORDER BY name').all();
  migrateSponsorshipKinds(db);
  assert.deepEqual(legacySponsorshipSnapshot(db), before);
  assert.deepEqual(db.prepare('SELECT * FROM sqlite_sequence ORDER BY name').all(), sequence);
  assert.equal(db.prepare("INSERT INTO account_sponsorships(id,account_id,request_id,kind,idea,budget,created_at) VALUES('first','alice','first-request','event_prizes','新想法','','2026-10-28')").run().lastInsertRowid, 1);
});

test('foreign key validation failure rolls back schema, records, related objects and sequence', t => {
  const db = fixture(t), before = legacySponsorshipSnapshot(db), oldSchema = schema(db);
  db.exec("PRAGMA foreign_keys=OFF; UPDATE account_sponsorships SET claimed_by='missing'; PRAGMA foreign_keys=ON;");
  const invalid = legacySponsorshipSnapshot(db);
  assert.throws(() => migrateSponsorshipKinds(db), /foreign key validation/);
  assert.equal(schema(db), oldSchema);
  assert.deepEqual(legacySponsorshipSnapshot(db), invalid);
  assert.equal(db.prepare("SELECT seq FROM sqlite_sequence WHERE name='account_sponsorships'").get().seq, 100);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='account_sponsorships_next'").get().n, 0);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.equal(before.account_sponsorships[0].claimed_by, 'manager');
});

test('unsupported category constraints fail without writing and active transactions stay intact', t => {
  const db = fixture(t, "'daily_rewards','tournament_rewards','other','unknown'"), before = legacySponsorshipSnapshot(db), oldSchema = schema(db);
  assert.throws(() => sponsorshipKindsMigrationPlan(db), /Unsupported sponsorship kind constraint/);
  assert.throws(() => migrateSponsorshipKinds(db), /Unsupported sponsorship kind constraint/);
  assert.equal(schema(db), oldSchema);
  assert.deepEqual(legacySponsorshipSnapshot(db), before);
  const legacy = fixture(t);
  legacy.exec('BEGIN');
  assert.throws(() => migrateSponsorshipKinds(legacy), /before opening a transaction/);
  assert.equal(legacy.isTransaction, true);
  assert.equal(legacy.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  legacy.exec('ROLLBACK');
});
