import test from 'node:test';
import assert from 'node:assert/strict';
import { auditV2LegacyBoundary } from '../tools/maintenance/audit-v2-legacy-boundary.mjs';

test('v2 runner and entrypoints stay outside the legacy runtime boundary', async () => {
  const report = await auditV2LegacyBoundary();
  assert.equal(report.status, 'pass');
  assert.deepEqual(report.violations, []);
  assert.match(report.oldRunnerBoundary.runner, /run\.mjs$/);
  assert.ok(report.oldRunnerBoundary.imports.length >= 2);
});
