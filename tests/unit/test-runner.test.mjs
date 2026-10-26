import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { affectedTests, buildDependencyGraph, changedFiles, parseTestArguments, relativeImports, repositoryContext, selectChangedTests } from '../../tools/testing/test-selection.mjs';
import { readDurations, runScheduled, saveDurations, scheduleFiles, testConcurrency } from '../../tools/testing/test-scheduling.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const work = repositoryContext(root).workRoot;

async function fixture(t) {
  const parent = join(work, 'logs', 'optimization', 'round-20261026e', 'runner-unit');
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'fixture-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function put(rootDirectory, file, source) {
  await mkdir(dirname(join(rootDirectory, file)), { recursive: true });
  await writeFile(join(rootDirectory, file), source);
}

function git(directory, ...args) {
  return execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=Runner Fixture', '-c', 'user.email=runner@example.invalid', ...args], {
    cwd: directory, encoding: 'utf8', windowsHide: true,
  }).trim();
}

test('relative imports include multiline declarations, side effects, re-exports and literal dynamic imports', () => {
  const imports = relativeImports(`
    import {
      dependency
    } from '../../lib/a.mjs';
    import '../../lib/b.mjs';
    export { value } from '../../lib/c.mjs';
    export * from '../../lib/d.mjs';
    const lazy = import('../../lib/e.mjs');
    import test from 'node:test';
    const computed = import(variable);
  `, 'tests/unit/example.test.mjs');
  assert.deepEqual(imports, ['lib/a.mjs', 'lib/b.mjs', 'lib/c.mjs', 'lib/d.mjs', 'lib/e.mjs']);
});

test('dependency graph reaches transitive services, imported tools, cycles and deleted dependencies', async t => {
  const directory = await fixture(t);
  await put(directory, 'lib/leaf.mjs', 'export const leaf = 1;');
  await put(directory, 'lib/cycle.mjs', "import './middle.mjs';");
  await put(directory, 'lib/middle.mjs', "export * from './leaf.mjs'; import './cycle.mjs';");
  await put(directory, 'services/example/index.mjs', "import '../../lib/middle.mjs';");
  await put(directory, 'tools/helper.mjs', "import '../services/example/index.mjs';");
  await put(directory, 'tests/unit/transitive.test.mjs', "import '../../tools/helper.mjs';");
  await put(directory, 'tests/unit/deleted.test.mjs', "import '../../lib/deleted.mjs';");
  await put(directory, 'tests/unit/unrelated.test.mjs', "import test from 'node:test';");
  const graph = await buildDependencyGraph(directory);
  const tests = [...graph.keys()].filter(file => file.endsWith('.test.mjs'));
  assert.deepEqual(affectedTests(graph, ['lib/leaf.mjs'], tests), ['tests/unit/transitive.test.mjs']);
  assert.deepEqual(affectedTests(graph, ['lib/deleted.mjs'], tests), ['tests/unit/deleted.test.mjs']);
  assert.deepEqual(affectedTests(graph, ['tests/unit/unrelated.test.mjs'], tests), ['tests/unit/unrelated.test.mjs']);
});

test('changed includes three-dot committed changes, staged, unstaged, untracked and renamed old paths', async t => {
  const directory = await fixture(t);
  git(directory, 'init', '--quiet');
  for (const file of ['committed.mjs', 'staged.mjs', 'unstaged.mjs', 'renamed.mjs']) await put(directory, file, 'export const n = 1;');
  git(directory, 'add', '--', 'committed.mjs', 'staged.mjs', 'unstaged.mjs', 'renamed.mjs');
  git(directory, 'commit', '--quiet', '-m', 'fixture baseline');
  const base = git(directory, 'rev-parse', 'HEAD');
  await put(directory, 'committed.mjs', 'export const n = 2;');
  git(directory, 'add', '--', 'committed.mjs');
  git(directory, 'commit', '--quiet', '-m', 'fixture committed change');
  await put(directory, 'staged.mjs', 'export const n = 3;');
  git(directory, 'add', '--', 'staged.mjs');
  await put(directory, 'unstaged.mjs', 'export const n = 4;');
  await put(directory, 'new file.mjs', 'export const n = 5;');
  git(directory, 'mv', '--', 'renamed.mjs', 'moved.mjs');
  assert.deepEqual(changedFiles(directory, base), ['committed.mjs', 'moved.mjs', 'new file.mjs', 'renamed.mjs', 'staged.mjs', 'unstaged.mjs']);
  assert.ok(!changedFiles(directory).includes('committed.mjs'), 'default HEAD includes working tree changes only');
  assert.throws(() => changedFiles(directory, 'missing-base'), /Command failed/);
});

test('changed selection unions smoke with affected tests for server and testing-tool changes', async t => {
  const directory = await fixture(t);
  git(directory, 'init', '--quiet');
  await put(directory, 'baseline.txt', 'baseline');
  git(directory, 'add', '--', 'baseline.txt');
  git(directory, 'commit', '--quiet', '-m', 'fixture baseline');
  await put(directory, 'lib/leaf.mjs', 'export const leaf = 1;');
  await put(directory, 'tests/unit/leaf.test.mjs', "import '../../lib/leaf.mjs';");
  await put(directory, 'tests/unit/smoke.test.mjs', "import test from 'node:test';");
  const smoke = ['tests/unit/smoke.test.mjs'];
  const selected = await selectChangedTests(directory, 'HEAD', smoke);
  // New tests are selected directly, independent of their imports.
  assert.deepEqual(selected.files, ['tests/unit/leaf.test.mjs', 'tests/unit/smoke.test.mjs']);
  git(directory, 'add', '--', 'lib/leaf.mjs', 'tests/unit/leaf.test.mjs', 'tests/unit/smoke.test.mjs');
  git(directory, 'commit', '--quiet', '-m', 'fixture graph');
  await put(directory, 'lib/leaf.mjs', 'export const leaf = 2;');
  assert.deepEqual((await selectChangedTests(directory, 'HEAD', smoke)).files, ['tests/unit/leaf.test.mjs']);
  await put(directory, 'server.mjs', 'export {};');
  assert.deepEqual((await selectChangedTests(directory, 'HEAD', smoke)).files, ['tests/unit/leaf.test.mjs', 'tests/unit/smoke.test.mjs']);
  await rm(join(directory, 'server.mjs'));
  await put(directory, 'tools/testing/new-tool.mjs', 'export {};');
  assert.equal((await selectChangedTests(directory, 'HEAD', smoke)).fallback, true);
});

test('runner arguments and CPU headroom enforce the documented concurrency bounds', () => {
  assert.deepEqual(parseTestArguments(['changed', '--base', 'origin/master']), { mode: 'changed', base: 'origin/master' });
  assert.deepEqual(parseTestArguments([]), { mode: 'smoke', base: 'HEAD' });
  for (const args of [['changed', '--base'], ['all', '--base', 'HEAD'], ['unknown'], ['changed', '--base', '--bad']]) assert.throws(() => parseTestArguments(args));
  assert.equal(testConcurrency(32), 12);
  assert.equal(testConcurrency(8), 4);
  assert.equal(testConcurrency(2), 1);
  assert.equal(testConcurrency(32, '16'), 16);
  for (const value of ['0', '17', '1.5', 'invalid', '']) assert.throws(() => testConcurrency(32, value));
});

test('unknown durations precede long known files and exclusive serial tasks never overlap the parallel pool', async () => {
  const serial = 'tests/maintenance-backup.test.mjs';
  const groups = scheduleFiles(['short', serial, 'long', 'unknown'], { short: { durationMs: 1 }, long: { durationMs: 100 }, [serial]: { durationMs: 10 } });
  assert.deepEqual(groups, { parallel: ['unknown', 'long', 'short'], serial: [serial] });
  let parallelActive = 0, serialActive = 0, peak = 0;
  const visited = await runScheduled(groups, 2, async file => {
    if (file === serial) { assert.equal(parallelActive, 0); serialActive++; }
    else { assert.equal(serialActive, 0); parallelActive++; peak = Math.max(peak, parallelActive); }
    await new Promise(done => setTimeout(done, 5));
    if (file === serial) serialActive--; else parallelActive--;
  });
  assert.equal(visited.size, 4);
  assert.equal(peak, 2);
  assert.equal((await runScheduled(groups, 2, () => assert.fail('stopped runner must not start a file'), () => true)).size, 0);
});

test('duration writes merge concurrent results atomically and retain previous measurements for unrun files', async t => {
  const directory = await fixture(t), filename = join(directory, 'state', 'test-durations-main.json');
  assert.deepEqual(await readDurations(filename), {});
  await Promise.all(Array.from({ length: 5 }, (_, index) => saveDurations(filename, 'main', [
    { file: `test-${index}`, durationMs: index + 1, status: index === 0 ? 'skipped' : 'pass' },
  ])));
  await saveDurations(filename, 'main', [{ file: 'test-0', status: 'not-run' }]);
  const result = JSON.parse(await readFile(filename, 'utf8'));
  assert.equal(result.site, 'main');
  assert.equal(Object.keys(result.files).length, 5);
  assert.equal(result.files['test-0'].durationMs, 1);
  assert.equal(result.files['test-0'].status, 'skipped');
});

test('linked worktrees resolve canonical zoo-work and isolate beta duration history', async t => {
  const directory = await fixture(t), primary = join(directory, '动物园里有什么-正式内测');
  await mkdir(primary);
  git(primary, 'init', '--quiet');
  await put(primary, 'baseline.txt', 'baseline');
  git(primary, 'add', '--', 'baseline.txt');
  git(primary, 'commit', '--quiet', '-m', 'fixture baseline');
  const linked = join(directory, 'zoo-work', 'workspaces', 'beta-e', 'wt');
  git(primary, 'worktree', 'add', '--quiet', '--detach', linked, 'HEAD');
  const context = repositoryContext(linked, {});
  assert.equal(context.primaryRoot, resolve(primary));
  assert.equal(context.site, 'beta');
  assert.equal(context.workRoot, join(directory, 'zoo-work'));
  assert.equal(repositoryContext(linked, { ZOO_WORK_ROOT: directory, ZOO_TEST_SITE: 'main' }).site, 'main');
  assert.equal(repositoryContext(linked, { ZOO_WORK_ROOT: directory }).workRoot, directory);
  assert.throws(() => repositoryContext(linked, { ZOO_TEST_SITE: 'invalid' }));
});

test('beta branches sharing the main common-dir retain separate duration history', async t => {
  const directory = await fixture(t), primary = join(directory, 'main');
  await mkdir(primary);
  git(primary, 'init', '--quiet');
  await put(primary, 'baseline.txt', 'baseline');
  git(primary, 'add', '--', 'baseline.txt');
  git(primary, 'commit', '--quiet', '-m', 'fixture baseline');
  const linked = join(directory, 'isolated');
  git(primary, 'worktree', 'add', '--quiet', '-b', 'codex/formal-room-companion-beta', linked, 'HEAD');
  assert.equal(repositoryContext(primary, {}).site, 'main');
  for (const branch of ['codex/formal-room-companion-beta', 'topic/ingest-v2', 'topic/beta-fixture', 'wip/beta-fixture']) {
    if (branch !== 'codex/formal-room-companion-beta') git(linked, 'switch', '--quiet', '-c', branch);
    const context = repositoryContext(linked, {});
    assert.equal(context.site, 'beta');
    assert.equal(context.primaryRoot, resolve(primary));
    assert.equal(context.workRoot, join(directory, 'zoo-work'));
  }
});
