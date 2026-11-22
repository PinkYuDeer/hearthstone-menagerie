import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { repositoryRoot, temporaryRoot } from '#server/paths.mjs';

const artifacts = ['assets/animal-catalog.json', 'js/roles.js', 'js/animal-photos.js'];
const npm = join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const hash = value => createHash('sha256').update(value).digest('hex');

async function fixture(t) {
  const parent = join(temporaryRoot, 'tmp', 'deploy-catalog');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'case-'));
  t.after(async () => {
    if (!resolve(root).startsWith(resolve(parent) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(root, { recursive: true, force: true });
  });
  const put = async (name, text) => {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), text);
  };
  for (const name of ['scripts/release/deploy-server.mjs', 'scripts/server/deployment.mjs', 'src/main/server/paths.mjs']) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await copyFile(join(repositoryRoot, name), join(root, name));
  }
  const originalPackage = JSON.parse(await readFile(join(repositoryRoot, 'package.json'), 'utf8'));
  const pkg = { name: 'deploy-catalog-fixture', version: '1.0.0', private: true, type: 'module',
    scripts: { prestart: originalPackage.scripts.prestart, start: 'node scripts/server/fixture-start.mjs' },
    imports: { '#server/*': './src/main/server/*', '#scripts/*': './scripts/*' } };
  await put('package.json', JSON.stringify(pkg));
  await put('package-lock.json', JSON.stringify({ name: pkg.name, version: pkg.version, lockfileVersion: 3,
    requires: true, packages: { '': { name: pkg.name, version: pkg.version } } }));
  await put('src/main/server/catalog-fixture.mjs', "export default { name: 'candidate-one' };\n");
  // A deterministic public generator boundary, not a second catalog implementation.
  // The real generator's formatting/public fields are covered in its own module.
  await put('src/main/web/room/main.tsx', 'candidate-room-one');
  await put('scripts/release/room-web.mjs', `import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { webRoot } from '#server/paths.mjs';
const dir = process.argv[process.argv.indexOf('--outdir') + 1];
await mkdir(dir, { recursive: true });
await writeFile(join(dir, 'index.html'), await readFile(join(webRoot, 'room/main.tsx')), { flag: 'wx' });
`);
  await put('scripts/dev/rules/build-web-catalog.mjs', `import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { webRoot as defaultWebRoot } from '#server/paths.mjs';
import definition from '#server/catalog-fixture.mjs';
export async function buildWebCatalog({ webRoot = defaultWebRoot, write = true } = {}) {
  const data = { roles: [definition], photos: [], globals: { stageCwd: process.cwd() } };
  if (write) for (const name of ${JSON.stringify(artifacts)}) {
    const file = join(webRoot, name); await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(data), { flag: 'wx' });
  }
  return data;
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const index = process.argv.indexOf('--web-root');
  await buildWebCatalog(index < 0 ? {} : { webRoot: process.argv[index + 1] });
}
`);
  await put('src/main/server/runtime-v2.mjs', `import { readFile } from 'node:fs/promises';
import { webPath } from '#server/paths.mjs';
const data = JSON.parse(await readFile(webPath('assets/animal-catalog.json'), 'utf8'));
if (!data.roles[0]?.name) throw new Error('CATALOG_NOT_GENERATED');
`);
  await put('scripts/server/fixture-start.mjs', `import { readFile, writeFile } from 'node:fs/promises';
import { webPath, repoPath } from '#server/paths.mjs';
await writeFile(repoPath('start-observed.json'), await readFile(webPath('assets/animal-catalog.json')));
`);
  await put('.gitignore', 'run/\nnode_modules/\nstart-observed.json\n');
  const git = args => execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' }).trim();
  git(['init', '-q']);
  git(['config', 'user.name', 'Deployment Test']);
  git(['config', 'user.email', 'deployment-test@example.invalid']);
  const commit = () => {
    git(['add', '.']);
    git(['commit', '-qm', 'isolated deployment fixture']);
    return git(['rev-parse', 'HEAD']);
  };
  const deploy = (options = {}) => {
    const source = `const { deployServer } = await import(${JSON.stringify(pathToFileURL(join(root,
      'scripts/release/deploy-server.mjs')).href)}); console.log('RESULT:' + JSON.stringify(await deployServer(${JSON.stringify(options)})));`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], { cwd: root,
      env: { ...process.env, ZOO_RUNTIME_ROOT: root }, windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    return { ...result, data: result.status === 0
      ? JSON.parse(result.stdout.split(/\r?\n/).find(line => line.startsWith('RESULT:')).slice(7)) : null };
  };
  const mustDeploy = options => {
    const result = deploy(options);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.data;
  };
  return { root, put, git, commit, deploy, mustDeploy };
}

async function deployment(root, id) {
  const code = join(root, 'run/server', id);
  const manifest = JSON.parse(await readFile(join(code, 'deployment.json'), 'utf8'));
  return { code, manifest, catalog: JSON.parse(await readFile(join(code, 'src/main/web/assets/animal-catalog.json'), 'utf8')) };
}

test('部署图鉴：stage候选定义而非未提交worktree生成三产物，manifest包含实际哈希并按同commit复用', async t => {
  const f = await fixture(t);
  // Old tracked bundles must be omitted even while the source commit still has them.
  for (const name of artifacts) await f.put(`src/main/web/${name}`, 'stale tracked catalog');
  await f.put('scripts/dev/rules/replay-check.mjs', "import '#test/server/replay/fixtures/animal-scenarios.mjs';\n");
  await f.put('src/test/server/replay/fixtures/animal-scenarios.mjs', 'export const fixture = true;\n');
  const commit = f.commit();
  await f.put('src/main/server/catalog-fixture.mjs', "export default { name: 'uncommitted-worktree' };\n");
  await f.put('src/main/web/room/main.tsx', 'uncommitted-room');
  const first = f.mustDeploy();
  assert.equal(first.current, commit.slice(0, 12));
  const staged = await deployment(f.root, first.current);
  assert.equal(staged.catalog.roles[0].name, 'candidate-one');
  assert.equal(await readFile(join(staged.code, 'src/main/web/room-next/index.html'), 'utf8'), 'candidate-room-one');
  assert.ok(!staged.manifest.files.some(row => row.path.startsWith('src/main/web/room/')));
  assert.equal(dirname(staged.catalog.globals.stageCwd), join(f.root, 'run/server'));
  assert.equal(staged.manifest.files.some(row => row.path === 'scripts/dev/rules/replay-check.mjs'), false,
    'development replay tools with explicit test fixtures are not runtime artifacts');
  assert.equal(staged.manifest.files.some(row => row.path.startsWith('src/test/')), false);
  assert.ok(staged.manifest.files.some(row => row.path === 'scripts/dev/rules/build-web-catalog.mjs'));
  assert.ok(staged.catalog.globals.stageCwd.split(/[\\/]/).at(-1).startsWith('.stage-'));
  for (const name of artifacts) {
    const path = `src/main/web/${name}`;
    const row = staged.manifest.files.find(row => row.path === path);
    assert.ok(row, path);
    assert.equal(row.sha256, hash(await readFile(join(staged.code, path))));
  }
  const before = JSON.stringify(staged.manifest);
  const again = f.mustDeploy();
  assert.equal(again.current, first.current);
  assert.equal(JSON.stringify((await deployment(f.root, first.current)).manifest), before,
    'reuse verifies existing output and never regenerates wx catalog artifacts');
  assert.equal((await readdir(join(f.root, 'run/server'))).some(name => name.startsWith('.stage-')), false);
});

test('部署图鉴：rollback只验证旧manifest不重算；产物被改时拒绝切指针且锁被清理', async t => {
  const f = await fixture(t);
  const one = f.commit();
  const first = f.mustDeploy();
  const before = (await deployment(f.root, first.current)).manifest;
  await f.put('src/main/server/catalog-fixture.mjs', "export default { name: 'candidate-two' };\n");
  const two = f.commit();
  const second = f.mustDeploy();
  assert.equal(second.current, two.slice(0, 12));
  assert.equal(second.previous, one.slice(0, 12));
  assert.equal((await deployment(f.root, second.current)).catalog.roles[0].name, 'candidate-two');
  await f.put('scripts/dev/rules/build-web-catalog.mjs', "throw new Error('WORKTREE_GENERATOR_MUST_NOT_RUN');\n");
  const rolled = f.mustDeploy({ rollback: true });
  assert.equal(rolled.current, first.current);
  assert.deepEqual((await deployment(f.root, first.current)).manifest, before);
  const target = join(f.root, 'run/server', second.current, 'src/main/web/assets/animal-catalog.json');
  await writeFile(target, 'changed');
  const pointer = await readFile(join(f.root, 'run/server/current.json'), 'utf8');
  const failed = f.deploy({ rollback: true });
  assert.notEqual(failed.status, 0);
  assert.ok((failed.stderr + failed.stdout).includes('DEPLOYMENT_CONTENT_CHANGED'));
  assert.equal(await readFile(join(f.root, 'run/server/current.json'), 'utf8'), pointer);
  assert.equal((await readdir(join(f.root, 'run/server'))).includes('.deploy.lock'), false);
});

test('npm start：原prestart统一生成图鉴后才进入源码启动入口，不启动第二个服务', async t => {
  const f = await fixture(t);
  const result = spawnSync(process.execPath, [npm, 'start', '--ignore-scripts=false'], { cwd: f.root,
    env: { ...process.env, ZOO_RUNTIME_ROOT: f.root }, windowsHide: true, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const observed = JSON.parse(await readFile(join(f.root, 'start-observed.json'), 'utf8'));
  assert.equal(observed.roles[0].name, 'candidate-one');
  assert.equal(observed.globals.stageCwd, f.root);
  for (const name of artifacts) assert.equal(JSON.parse(await readFile(join(f.root, 'src/main/web', name), 'utf8'))
    .roles[0].name, 'candidate-one');
});
