import test from 'node:test';
import assert from 'node:assert/strict';
import { migrationArguments } from '../lib/migration-arguments.mjs';
import { backfillGardenHistory } from '../scripts/backfill-garden-history.mjs';
import { runZooChairGrants } from '../scripts/grant-zoo-chairs.mjs';
import { runScoredMatchRecovery } from '../scripts/recover-scored-disbanded-matches.mjs';
import { runFlamingoRepair } from '../scripts/repair-xhfdp6-flamingo.mjs';
import { restoreJudgeTutorial } from '../scripts/restore-judge-tutorial.mjs';

test('explicit dry run preserves arguments and refuses ambiguous application', () => {
  assert.deepEqual(migrationArguments(['--db', 'fixture.sqlite', '--dry-run']), ['--db', 'fixture.sqlite']);
  assert.deepEqual(migrationArguments(['--db', 'fixture.sqlite', '--apply']), ['--db', 'fixture.sqlite', '--apply']);
  assert.throws(() => migrationArguments(['--apply', '--dry-run']), /不能同时/);
});

test('data repair entry points reject dry run plus apply before opening any database', async () => {
  for (const run of [backfillGardenHistory, runZooChairGrants, runScoredMatchRecovery, runFlamingoRepair, restoreJudgeTutorial]) {
    await assert.rejects(run(['--db', 'not-a-real-database.sqlite', '--apply', '--dry-run']), /不能同时/);
  }
});
