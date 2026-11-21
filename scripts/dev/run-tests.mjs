import { listTests, runTests } from './test-runner.mjs';

// The full suite also refreshes the dependency record used by `npm run test:affected`.
// `npm test -- <partition>` (name or Chinese name) runs one partition and refreshes only its record entries.
const smoke = process.argv.includes('--smoke'), partition = process.argv.slice(2).find(value => !value.startsWith('--')) ?? null;
const files = listTests({ smoke, partition });
if (!files.length) throw new Error('No tests selected');
const whole = !smoke && !partition;
process.exitCode = await runTests(files, { suite: smoke ? 'smoke' : partition ?? 'full', budget: smoke ? 30_000 : 600_000,
  record: !smoke, full: whole });
