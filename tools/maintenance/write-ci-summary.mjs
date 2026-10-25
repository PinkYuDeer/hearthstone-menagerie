import { appendFile, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const directory = process.env.ZOO_TEST_LOG_DIR;
if (!directory || !process.env.GITHUB_STEP_SUMMARY) throw new Error('CI log directory and GITHUB_STEP_SUMMARY are required.');
const names = (await readdir(directory)).filter(name => /^(?:all|smoke)-.*\.json$/.test(name)).sort();
if (!names.length) throw new Error('No runner evidence JSON was produced. This is not a passing test run.');
const report = JSON.parse(await readFile(join(directory, names.at(-1)), 'utf8'));
const skipped = report.results.filter(result => result.skipped).map(result => {
  const reasons = [...(result.output ?? '').matchAll(/# SKIP([^\n]*)/g)].map(match => match[1].trim() || 'Test platform/environment guard (see TAP).');
  return `- ${result.file}: ${result.skipped} skipped; ${[...new Set(reasons)].join('; ')}`;
});
const text = [
  `### ${report.mode}: ${process.platform} / Node ${process.version}`,
  `${report.totals.pass}/${report.totals.tests} tests passed; ${report.totals.skipped} skipped; ${report.totals.fail} failed; ${report.totals.cancelled} cancelled.`,
  `Files: ${JSON.stringify(report.files)}. Duration: ${report.durationMs} ms.`,
  '', 'Skipped tests remain unvalidated by this job. Windows-only cases and absent external services are listed separately in the uploaded TAP/JSON.',
  ...skipped, '',
].join('\n');
await appendFile(process.env.GITHUB_STEP_SUMMARY, text);
