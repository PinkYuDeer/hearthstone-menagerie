import test from 'node:test';
import assert from 'node:assert/strict';
import { smokeFiles } from '../../tools/testing/smoke-manifest.mjs';
import { scheduleSmokeFiles, smokeFileDeadlineMs, SMOKE_BUDGET_MS } from '../../tools/testing/smoke-schedule.mjs';

test('cost scheduling retains every complete core file exactly once without mutating the manifest', () => {
  const original = [...smokeFiles];
  const scheduled = scheduleSmokeFiles(smokeFiles);
  assert.deepEqual(smokeFiles, original);
  assert.deepEqual([...scheduled].sort(), [...original].sort());
  assert.equal(new Set(scheduled).size, original.length);
  assert.deepEqual(scheduleSmokeFiles(['new-a.test.mjs', 'new-b.test.mjs']), ['new-a.test.mjs', 'new-b.test.mjs']);
});

test('long HTTP files start first instead of waiting behind the short unit files', () => {
  const scheduled = scheduleSmokeFiles(smokeFiles);
  assert.deepEqual(new Set(scheduled.slice(0, 2)), new Set([
    'tests/integration/skill-visibility.test.mjs', 'tests/integration/account-auth.test.mjs',
  ]));
  assert.deepEqual(new Set(scheduled.slice(2, 5)), new Set([
    'tests/unit/accounts.test.mjs', 'tests/integration/short-room-links.test.mjs',
    'tests/integration/battletag-session.test.mjs',
  ]));
});

test('only the two long Windows HTTP files receive more time, within the original total budget', () => {
  assert.equal(SMOKE_BUDGET_MS, 55000);
  const extended = smokeFiles.filter(file => smokeFileDeadlineMs(file, 'win32') > 25000);
  assert.deepEqual(new Set(extended), new Set([
    'tests/integration/skill-visibility.test.mjs', 'tests/integration/account-auth.test.mjs',
  ]));
  for (const file of smokeFiles) {
    assert.equal(smokeFileDeadlineMs(file, 'linux'), 25000);
    assert.ok(smokeFileDeadlineMs(file, 'win32') < SMOKE_BUDGET_MS);
  }
});
