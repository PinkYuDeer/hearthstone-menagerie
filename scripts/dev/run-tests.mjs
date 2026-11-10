import { listTests, runTests } from './test-runner.mjs';

// The full suite also refreshes the dependency record used by `npm run test:affected`.
const smoke = process.argv.includes('--smoke');
const files = listTests({ smoke });
if (!files.length) throw new Error('No tests selected');
process.exitCode = await runTests(files, { suite: smoke ? 'smoke' : 'full', budget: smoke ? 30_000 : 180_000,
  record: !smoke, full: !smoke });
