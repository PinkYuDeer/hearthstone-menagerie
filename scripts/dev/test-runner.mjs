/** Shared test runner for `npm test`, `npm run test:smoke` and `npm run test:affected`. */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { HOOK, nonCodeSnapshot, readHookOutput, repositoryRoot, writeRecord } from './test-deps.mjs';

const testRoot = join(repositoryRoot, 'src/test');

/** Test partitions (plan README §4.3): name, Chinese name, directory. Every test file belongs to exactly one. */
export const PARTITIONS = Object.freeze([
  ['animals', '动物', 'src/test/server/engine/rules/animals'],
  ['interactions', '交互', 'src/test/server/engine/rules/interactions'],
  ['kernel', '内核', 'src/test/server/engine/rules/kernel'],
  ['facts', '事实', 'src/test/server/engine/rules/facts'],
  ['room', '房间', 'src/test/server/engine/room'],
  ['http', '接口', 'src/test/server/http'],
  ['ingest', '采集', 'src/test/server/ingest'],
  ['accounts', '账号', 'src/test/server/accounts'],
  ['scripts', '脚本', 'src/test/server/scripts'],
  ['web', '页面', 'src/test/web'],
  ['companion', '伴侣', 'src/test/companion'],
  ['replay', '回放', 'src/test/server/replay'],
  ['smoke', '整局', 'src/test/server/smoke'],
].map(([name, label, directory]) => Object.freeze({ name, label, directory })));

export const partitionOf = file => PARTITIONS.find(row => file.startsWith(row.directory + '/'));

/** Repository-relative test files, sorted; `smoke` keeps only the smoke partition, `partition` one partition by name. */
export function listTests({ smoke = false, partition = null } = {}) {
  const only = partition && PARTITIONS.find(row => row.name === partition || row.label === partition);
  if (partition && !only) throw new Error(`Unknown test partition ${partition}; use one of ${PARTITIONS.map(row => row.name).join(', ')}`);
  const files = [];
  const visit = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`Test link is forbidden: ${path}`);
      if (entry.isDirectory()) visit(path);
      else if (entry.name.endsWith('.test.mjs') && (!smoke || relative(testRoot, path).split(/[\\/]/).includes('smoke')))
        files.push(relative(repositoryRoot, path).split(sep).join('/'));
    }
  };
  visit(testRoot);
  const outside = files.filter(file => !partitionOf(file));
  if (outside.length) throw new Error(`Test files outside every partition: ${outside.join(', ')}`);
  return files.filter(file => !only || partitionOf(file) === only).sort();
}

/**
 * Runs the files in one `node --test` process at `npm test` concurrency. With
 * `record`, each file process records the repository modules it loads; after a
 * fully green run the dependency record is written (`full` replaces it, otherwise
 * only the entries of these files are replaced). Resolves to the exit code.
 */
export function runTests(files, { suite, budget, record = false, full = false }) {
  const directory = record ? mkdtempSync(join(tmpdir(), 'zoo-test-deps-')) : null;
  const nonCode = record ? nonCodeSnapshot() : null;
  const start = performance.now();
  return new Promise(resolveRun => {
    const child = spawn(process.execPath, [...(record ? ['--import', HOOK] : []), '--test', '--test-concurrency',
      String(Math.min(16, availableParallelism())), ...files],
    { cwd: repositoryRoot, stdio: 'inherit', env: { ...process.env, ...(record ? { ZOO_TEST_DEPS_DIR: directory } : {}) } });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, budget);
    const finish = code => {
      clearTimeout(timer);
      const exit = timedOut ? 124 : code ?? 1;
      let recorded = null;
      if (record) {
        if (exit === 0) recorded = Object.keys(writeRecord(readHookOutput(directory), { full, nonCode }).tests).length;
        rmSync(directory, { recursive: true, force: true });
      }
      console.log(JSON.stringify({ suite, files: files.length, elapsedMs: Math.round(performance.now() - start), budgetMs: budget, timedOut,
        ...(record ? { dependencyRecord: exit === 0 ? `written (${recorded} test files)` : 'unchanged (run not green)' } : {}) }));
      resolveRun(exit);
    };
    child.on('error', error => { console.error(error); finish(1); });
    child.on('exit', finish);
  });
}
