import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { availableParallelism } from 'node:os';
import { smokeFiles, smokeGroups } from './smoke-manifest.mjs';
import { smokeFileDeadlineMs, SMOKE_BUDGET_MS } from './smoke-schedule.mjs';
import { discoverTests, parseTestArguments, repositoryContext, selectChangedTests } from './test-selection.mjs';
import { readDurations, runScheduled, saveDurations, scheduleFiles, testConcurrency } from './test-scheduling.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { mode, base } = parseTestArguments(process.argv.slice(2));
const startedAt = new Date();
const concurrency = testConcurrency(availableParallelism(), process.env.ZOO_TEST_CONCURRENCY);
const context = repositoryContext(root);
const durationFile = join(context.workRoot, 'state', `test-durations-${context.site}.json`);
const fileTimeoutMs = mode === 'smoke' ? 25000 : 45000;
const budgetMs = mode === 'smoke' ? SMOKE_BUDGET_MS : 20 * 60 * 1000;
const logDirectory = resolve(process.env.ZOO_TEST_LOG_DIR ?? join(context.workRoot, 'logs', 'optimization', 'beta'));
// These files compile Windows/.NET programs or invoke maintenance backups.
// Their explicit integration deadlines must not be shortened to unit-test speed.
const longIntegrationFiles = new Set([
  'tests/companion-update-windows-e2e.test.mjs',
  'tests/companion-update-transport-e2e.test.mjs',
  'tests/integration/windows-launcher.test.mjs',
  'tests/unit/zoo-chair-achievements.test.mjs',
  'tests/unit/restore-judge-tutorial.test.mjs',
  'tests/unit/oracle-deployment.test.mjs',
]);
await mkdir(logDirectory, { recursive: true });
const stamp = startedAt.toISOString().replace(/[:.]/g, '-');
const prefix = join(logDirectory, `${mode}-${stamp}`);

const selection = mode === 'changed' ? await selectChangedTests(root, base, smokeFiles) : null;
const files = mode === 'smoke' ? smokeFiles : selection?.files ?? await discoverTests(root);
if (new Set(files).size !== files.length) throw new Error('Duplicate test files in manifest');
const groups = scheduleFiles(files, await readDurations(durationFile));
console.log(`${mode}: ${files.length} files; concurrency ${concurrency}; file deadline ${fileTimeoutMs} ms; total deadline ${budgetMs} ms`);
console.log(`Runtime: ${process.platform}; Node ${process.version}; ${availableParallelism()} available processors; duration-prioritized complete files`);
console.log(`  scheduling: ${groups.parallel.length} parallel; ${groups.serial.length} exclusive serial; durations ${durationFile}`);
if (selection) console.log(`  changed: base ${base}; ${selection.changed.length} paths; smoke fallback ${selection.fallback}`);
if (mode === 'smoke') for (const [name, paths] of Object.entries(smokeGroups)) console.log(`  ${name}: ${paths.length} files`);

const active = new Set();
let budgetExpired = false;
const results = [];

function terminate(child) {
  // Killing only the node --test parent leaves its test worker (and any HTTP
  // listener) alive on Windows. Kill the owned process tree after a deadline.
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    killer.on('error', () => child.kill('SIGKILL'));
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

const budgetTimer = setTimeout(() => {
  budgetExpired = true;
  for (const item of active) { item.timeout = 'suite'; terminate(item.child); }
}, budgetMs);

async function runFile(file) {
  const start = performance.now();
  const startOffsetMs = Date.now() - startedAt.getTime();
  const longIntegration = mode !== 'smoke' && longIntegrationFiles.has(file);
  // These suites run many complete HTTP/action chains. Tournament's 27 cases
  // take about 45 seconds under parallel load, without any slow single case.
  const extendedRoomFlow = mode !== 'smoke' && ['tests/integration/presence.test.mjs', 'tests/integration/demo-views.test.mjs', 'tests/integration/tournament.test.mjs'].includes(file);
  const deadlineMs = longIntegration ? 180000 : extendedRoomFlow ? 90000 : mode === 'smoke' ? smokeFileDeadlineMs(file, process.platform) : fileTimeoutMs;
  const testTimeoutMs = longIntegration ? 90000 : mode === 'smoke' ? 20000 : 30000;
  const child = spawn(process.execPath, ['--test', '--test-concurrency=1', `--test-timeout=${testTimeoutMs}`, '--test-reporter=tap', file], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32',
    env: { ...process.env, ZOO_WORK_ROOT: context.workRoot },
  });
  const item = { child, timeout: null };
  active.add(item);
  let output = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const timer = setTimeout(() => { item.timeout = 'file'; terminate(child); }, deadlineMs);
  const exit = await new Promise(resolveExit => {
    child.once('error', error => { output += `\nSpawn error: ${error.stack}\n`; resolveExit({ code: null, signal: null }); });
    child.once('close', (code, signal) => resolveExit({ code, signal }));
  });
  clearTimeout(timer);
  active.delete(item);
  const durationMs = Math.round(performance.now() - start);
  const summaryNumber = name => Number(output.match(new RegExp(`^# ${name} (\\d+)$`, 'm'))?.[1] ?? 0);
  const failures = [...output.matchAll(/^not ok \d+ - (.+)\r?$/gm)].map(match => match[1]);
  const tests = summaryNumber('tests'), pass = summaryNumber('pass'), skipped = summaryNumber('skipped');
  const status = item.timeout ? 'timeout' : exit.code !== 0 ? 'fail' : tests > 0 && skipped === tests ? 'skipped' : 'pass';
  const result = { file, status, startOffsetMs, durationMs, deadlineMs, testTimeoutMs, ...exit, timeout: item.timeout, tests, pass, fail: summaryNumber('fail'), cancelled: summaryNumber('cancelled'), skipped, failures, output };
  results.push(result);
  console.log(`${status.toUpperCase()} ${file} (${durationMs} ms; ${result.pass}/${result.tests} passed${skipped ? `; ${skipped} skipped` : ''})${failures.length ? `\n  ${failures.join('\n  ')}` : ''}`);
}

const scheduled = await runScheduled(groups, concurrency, runFile, () => budgetExpired);
clearTimeout(budgetTimer);
for (const file of files.filter(file => !scheduled.has(file))) results.push({ file, status: 'not-run', timeout: 'suite', tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, failures: [], output: '' });
results.sort((a, b) => a.file.localeCompare(b.file));
const durationMs = Date.now() - startedAt.getTime();
const counts = Object.fromEntries(['pass', 'skipped', 'fail', 'timeout', 'not-run'].map(status => [status, results.filter(result => result.status === status).length]));
const totals = Object.fromEntries(['tests', 'pass', 'fail', 'cancelled', 'skipped'].map(name => [name, results.reduce((total, result) => total + result[name], 0)]));
const report = { mode, startedAt: startedAt.toISOString(), durationMs, platform: process.platform, nodeVersion: process.version, availableParallelism: availableParallelism(), concurrency, fileTimeoutMs, budgetMs, budgetExpired, durationFile, selection, groups, executionOrder: [...scheduled], files: counts, totals, results };
await writeFile(`${prefix}.json`, `${JSON.stringify(report, null, 2)}\n`);
await writeFile(`${prefix}.tap`, results.map(result => `# FILE ${result.file}\n# STATUS ${result.status}; DURATION ${result.durationMs ?? 0} ms\n${result.output}`).join('\n'));
await saveDurations(durationFile, context.site, results);
console.log(`\n${mode}: ${counts.pass}/${files.length} files passed; ${counts.skipped} fully skipped files; ${totals.pass}/${totals.tests} tests passed; ${totals.skipped} skipped tests; ${durationMs} ms`);
console.log(`Evidence: ${prefix}.json\n          ${prefix}.tap`);
process.exitCode = counts.fail || counts.timeout || counts['not-run'] ? 1 : 0;
