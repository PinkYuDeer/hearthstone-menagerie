/**
 * `npm run test:affected`: run only the test files whose loaded modules changed
 * since the last green run (see test-deps.mjs for the rules). `--dry-run` prints
 * the selection without running it.
 */
import { join } from 'node:path';
import { listTests, runTests } from './test-runner.mjs';
import { hashFile, nonCodeSnapshot, packagesHash, readRecord, repositoryRoot, selectAffected } from './test-deps.mjs';

const dryRun = process.argv.includes('--dry-run');
const tests = listTests();
const selection = selectAffected(readRecord(), { node: process.version, packages: packagesHash(), nonCode: nonCodeSnapshot(),
  tests, hash: path => hashFile(join(repositoryRoot, path)) });
const files = selection.all ? tests : selection.files;
console.log(JSON.stringify(selection.all ? { selection: 'all', reason: selection.reason, files: files.length }
  : { selection: 'affected', files: files.length, of: tests.length, reasons: selection.reasons }));
if (!dryRun && files.length)
  process.exitCode = await runTests(files, { suite: selection.all ? 'affected (all)' : 'affected', budget: 180_000, record: true, full: selection.all });
