import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { temporaryRoot } from '#server/paths.mjs';
import { CHANGED_DURING_RUN, HOOK, readHookOutput, readRecord, repositoryRoot, selectAffected, writeRecord } from '#scripts/dev/test-deps.mjs';

async function scratch(t) {
  const root = join(temporaryRoot, 'tmp', 'test-deps-tool');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  t.after(async () => {
    if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(directory, { recursive: true, force: true });
  });
  return directory;
}

const current = (overrides = {}) => ({ node: 'v26.0.0', packages: 'p1', nonCode: { 'src/a.json': 'j1' },
  tests: ['t/a.test.mjs', 't/b.test.mjs'], hash: path => ({ 't/a.test.mjs': 'ta', 't/b.test.mjs': 'tb', 'm/x.mjs': 'x1', 'm/y.mjs': 'y1' })[path] ?? null,
  ...overrides });
const record = { version: 1, node: 'v26.0.0', packages: 'p1', nonCode: { 'src/a.json': 'j1' },
  tests: { 't/a.test.mjs': { 't/a.test.mjs': 'ta', 'm/x.mjs': 'x1' }, 't/b.test.mjs': { 't/b.test.mjs': 'tb', 'm/y.mjs': 'y1' } } };

test('test:affected selection: only tests whose loaded or read files changed; an added or removed non-code file selects all', () => {
  assert.deepEqual(selectAffected(record, current()), { all: false, files: [], reasons: {} });
  const changed = selectAffected(record, current({ hash: path => path === 'm/x.mjs' ? 'x2' : current().hash(path) }));
  assert.deepEqual(changed, { all: false, files: ['t/a.test.mjs'], reasons: { 't/a.test.mjs': 'changed m/x.mjs' } });
  // A deleted dependency counts as changed; a new test file is always selected.
  assert.deepEqual(selectAffected(record, current({ hash: path => path === 'm/y.mjs' ? null : current().hash(path) })).files, ['t/b.test.mjs']);
  assert.deepEqual(selectAffected(record, current({ tests: ['t/a.test.mjs', 't/c.test.mjs'] })),
    { all: false, files: ['t/c.test.mjs'], reasons: { 't/c.test.mjs': 'new test file' } });

  assert.equal(selectAffected(null, current()).all, true);
  assert.match(selectAffected(record, current({ node: 'v26.1.0' })).reason, /Node changed/);
  assert.match(selectAffected(record, current({ packages: 'p2' })).reason, /package/);
  // Adding or removing a non-code file selects all; editing one selects only the tests that read it.
  for (const nonCode of [{}, { 'src/a.json': 'j1', 'src/b.html': 'h1' }])
    assert.match(selectAffected(record, current({ nonCode })).reason, /non-code files added or removed/);
  const sample = { ...record, tests: { ...record.tests, 't/b.test.mjs': { ...record.tests['t/b.test.mjs'], 'src/a.json': 'j1' } } };
  assert.deepEqual(selectAffected(sample, current({ nonCode: { 'src/a.json': 'j2' },
    hash: path => path === 'src/a.json' ? 'j2' : current().hash(path) })).files, ['t/b.test.mjs']);
});

test('test:affected record: a full run replaces the record, a partial run replaces only the files it ran', async t => {
  const directory = await scratch(t), file = join(directory, 'deps.json');
  assert.equal(readRecord(file), null);
  await writeFile(file, '{"version":1,'); assert.equal(readRecord(file), null);
  writeRecord({ 't/a.test.mjs': { x: '1' }, 't/b.test.mjs': { y: '1' } }, { full: true, file, root: directory });
  writeRecord({ 't/a.test.mjs': { x: '2' } }, { full: false, file, root: directory });
  assert.deepEqual(readRecord(file).tests, { 't/a.test.mjs': { x: '2' }, 't/b.test.mjs': { y: '1' } });
  writeRecord({ 't/c.test.mjs': { z: '1' } }, { full: true, file, root: directory });
  assert.deepEqual(readRecord(file).tests, { 't/c.test.mjs': { z: '1' } });
  assert.equal(readRecord(file).node, process.version);
  // The non-code snapshot is the one taken when the run started, not the state after it.
  writeRecord({}, { full: true, nonCode: { 'src/a.json': 'at-start' }, file, root: directory });
  assert.deepEqual(readRecord(file).nonCode, { 'src/a.json': 'at-start' });
});

test('test:affected hook output: keeps the hash read during the run; processes that saw different content force reselection', async t => {
  const directory = await scratch(t);
  await writeFile(join(directory, 'one.json'), JSON.stringify({ test: 't/a.test.mjs', files: { 'm/x.mjs': 'x-read', 'm/y.mjs': 'y1' } }));
  await writeFile(join(directory, 'two.json'), JSON.stringify({ test: 't/a.test.mjs', files: { 'm/x.mjs': 'x-read', 'm/y.mjs': 'y2' } }));
  assert.deepEqual(readHookOutput(directory), { 't/a.test.mjs': { 'm/x.mjs': 'x-read', 'm/y.mjs': CHANGED_DURING_RUN } });
  const record = { version: 1, node: 'v', packages: 'p', nonCode: {}, tests: readHookOutput(directory) };
  assert.deepEqual(selectAffected(record, { node: 'v', packages: 'p', nonCode: {}, tests: ['t/a.test.mjs'],
    hash: path => ({ 'm/x.mjs': 'x-read', 'm/y.mjs': 'y2' })[path] }).files, ['t/a.test.mjs']);
});

test('test:affected hook: a test records modules it loads, code it reads as text and modules its child processes load', async t => {
  const directory = await scratch(t), output = join(directory, 'deps');
  await mkdir(output);
  const url = path => pathToFileURL(join(repositoryRoot, path)).href;
  const testFile = join(directory, 'probe.test.mjs');
  await writeFile(testFile, [
    "import test from 'node:test';",
    "import { spawnSync } from 'node:child_process';",
    "import { readFileSync } from 'node:fs';",
    "import { readFile } from 'node:fs/promises';",
    `import { whole } from ${JSON.stringify(url('src/main/server/engine/rules/shared/windows.mjs'))};`,
    `test('probe', async () => { whole(); await import(${JSON.stringify(url('src/main/server/engine/rules/contracts.mjs'))});`,
    `  readFileSync(${JSON.stringify(join(repositoryRoot, 'package.json'))});`,
    `  await readFile(new URL(${JSON.stringify(url('scripts/dev/run-affected.mjs'))}));`,
    `  const child = spawnSync(process.execPath, ['--input-type=module', '-e', 'await import(${JSON.stringify(url('src/main/server/engine/rules/archetypes.mjs'))})']);`,
    "  if (child.status !== 0) throw new Error(String(child.stderr)); });",
  ].join('\n'));
  // Run as `npm test` would, without the recording of the run this test is part of.
  const { NODE_TEST_CONTEXT: _context, ZOO_TEST_DEPS_TEST: _test, NODE_OPTIONS: _options, ...env } = process.env;
  const code = await new Promise(done => {
    const child = spawn(process.execPath, ['--import', HOOK, '--test', '--test-reporter=tap', testFile],
      { cwd: repositoryRoot, env: { ...env, ZOO_TEST_DEPS_DIR: output }, stdio: 'ignore' });
    child.on('close', done);
  });
  assert.equal(code, 0);
  // The per-file process and its child record; the runner process does not.
  assert.equal((await readdir(output)).length, 2);
  const [[key, files], ...others] = Object.entries(readHookOutput(output));
  assert.equal(others.length, 0);
  assert.ok(key.endsWith('probe.test.mjs'));
  const paths = Object.keys(files);
  for (const path of ['src/main/server/engine/rules/shared/windows.mjs', 'src/main/server/engine/rules/contracts.mjs',
    'scripts/dev/run-affected.mjs', 'src/main/server/engine/rules/archetypes.mjs'])
    assert.ok(paths.includes(path), `${path} recorded`);
  assert.ok(Object.values(files).every(hash => /^[0-9a-f]{64}$/.test(hash)));
  assert.ok(!paths.includes('package.json'), 'package manifests are tracked as a whole, not per test');
  assert.ok(paths.every(path => !path.includes('node_modules')));
});
