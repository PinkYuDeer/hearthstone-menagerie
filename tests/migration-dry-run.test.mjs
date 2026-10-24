import test from 'node:test';
import assert from 'node:assert/strict';
import { migrationArguments } from '../lib/migration-arguments.mjs';
import { runIdentityMigration } from '../scripts/migrate-account-identities.mjs';
import { runHistoricalRulesMigration } from '../scripts/migrate-historical-rules-versions.mjs';
import { restoreJudgeTutorial } from '../scripts/restore-judge-tutorial.mjs';

test('formal migration arguments preserve explicit dry run and reject ambiguous apply', () => {
  assert.deepEqual(migrationArguments(['--db', 'fixture.sqlite', '--dry-run']), ['--db', 'fixture.sqlite']);
  assert.throws(() => migrationArguments(['--apply', '--dry-run']), /不能同时/);
});

test('formal migration tools reject dry run plus apply before opening any database', async () => {
  for (const run of [runIdentityMigration, runHistoricalRulesMigration, restoreJudgeTutorial]) {
    await assert.rejects(run(['--db', 'not-a-real-database.sqlite', '--apply', '--dry-run']), /不能同时/);
  }
});
