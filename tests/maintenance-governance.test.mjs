import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, link, lstat, mkdir, mkdtemp, readFile, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafePath, executePlan, inventory, planWorkProducts } from '../tools/maintenance/archive-work-products.mjs';
import { checkSourceLimits, numericAnimalReferences } from '../tools/maintenance/check-source-limits.mjs';
import { inspectRuntime, MIN_NODE_MAJOR } from '../tools/maintenance/check-runtime.mjs';
import { workPath } from '../tools/maintenance/work-root.mjs';

async function fixture(t) {
  const parent = process.platform === 'win32' ? workPath('tests') : join(tmpdir(), 'zoo-work', 'tests');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'governance-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const workspace = join(root, 'checkout'), externalRoot = join(root, 'external');
  await mkdir(workspace); await mkdir(externalRoot);
  await writeFile(join(workspace, 'AGENTS.md'), '# Isolated test');
  await writeFile(join(workspace, 'package.json'), '{}');
  const git = args => execFileSync('git', ['-C', workspace, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init', '--quiet']); git(['config', 'user.name', 'Governance Test']); git(['config', 'user.email', 'test@example.invalid']);
  git(['add', '.']); git(['commit', '--quiet', '-m', 'fixture']);
  return { root, workspace, externalRoot, git };
}

test('runtime preflight reports the actual executable and rejects a relative override', () => {
  const result = inspectRuntime(process.execPath);
  assert.equal(result.executable, process.execPath);
  assert.equal(result.supported, Number(process.versions.node.split('.')[0]) >= MIN_NODE_MAJOR);
  assert.throws(() => inspectRuntime('node'), /absolute/);
  if (process.platform === 'win32') {
    for (const path of ['C:zoo-work/node.exe', '\\zoo-work\\node.exe']) {
      assert.throws(() => inspectRuntime(path), /absolute/);
      assert.throws(() => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
        fileURLToPath(new URL('../启动赛事.ps1', import.meta.url)), '-CheckRuntime'], {
        env: { ...process.env, ZOO_NODE_PATH: path }, windowsHide: true, stdio: 'pipe', timeout: 10000,
      }));
    }
  }
});

test('source guard limits new files while preserving legacy baseline', async t => {
  const { workspace, git } = await fixture(t);
  await mkdir(join(workspace, 'lib'));
  await writeFile(join(workspace, 'lib/legacy.mjs'), `${'// old\n'.repeat(801)}const roleId = 22; if (roleId === 22) console.log('legacy');\n`);
  git(['add', '.']); git(['commit', '--quiet', '-m', 'legacy']);
  await writeFile(join(workspace, 'lib/new.mjs'), '// new\n'.repeat(801));
  const report = await checkSourceLimits({ root: workspace });
  assert.deepEqual(report.findings.map(item => item.rule), ['new-source-size']);
  await writeFile(join(workspace, 'lib/new.mjs'), `//${'a'.repeat(60 * 1024)}\n`);
  assert.deepEqual((await checkSourceLimits({ root: workspace })).findings.map(item => item.rule), ['new-source-size']);
  await writeFile(join(workspace, 'lib/new.mjs'), `const animalKey = 'peacock'; console.log(animalKey);\n`);
  assert.equal((await checkSourceLimits({ root: workspace })).findings.length, 0);
});

test('numeric animal guard identifies coercions, lists, both comparison directions and new occurrences', async t => {
  assert.equal(numericAnimalReferences('roleId===22; Number(p.roleId) !== 7; [8,9].includes(roleId); 27===animal.id; ownRole.id===7; roleId:22; roleId=7; switch(roleId){case 22:break;}').length, 8);
  const { workspace, git } = await fixture(t);
  await mkdir(join(workspace, 'lib'));
  await writeFile(join(workspace, 'lib/roles.mjs'), 'if(roleId===22)use();\n');
  git(['add', '.']); git(['commit', '--quiet', '-m', 'legacy-id']);
  await writeFile(join(workspace, 'lib/roles.mjs'), 'if (roleId === 22) use();\nif(roleId===22)other();\n');
  const report = await checkSourceLimits({ root: workspace });
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].rule, 'numeric-animal');
});

test('move planning inventories only ignored products and performs no mutation', async t => {
  const { workspace, externalRoot } = await fixture(t);
  await mkdir(join(workspace, 'work')); await mkdir(join(workspace, 'data'));
  await writeFile(join(workspace, 'work/proof.log'), 'keep exact proof');
  await writeFile(join(workspace, 'data/live.sqlite'), 'never select');
  const plan = await planWorkProducts({ workspace, externalRoot });
  assert.equal(plan.plans.length, 1);
  assert.equal(plan.plans[0].bytes, 16);
  assert.equal(await readFile(join(workspace, 'work/proof.log'), 'utf8'), 'keep exact proof');
  await assert.rejects(access(join(externalRoot, 'workspaces')), { code: 'ENOENT' });
});

test('move rejects tracked evidence, overlaps, collisions and links', async t => {
  const { workspace, externalRoot, git } = await fixture(t);
  await assert.rejects(planWorkProducts({ workspace, externalRoot: join(workspace, 'outside') }), /disjoint/);
  await mkdir(join(workspace, 'work'));
  await mkdir(join(externalRoot, 'workspaces/checkout/work'), { recursive: true });
  await assert.rejects(planWorkProducts({ workspace, externalRoot }), /already exists/);
  await rm(join(externalRoot, 'workspaces'), { recursive: true });
  await mkdir(join(workspace, 'outputs')); await writeFile(join(workspace, 'outputs/source.txt'), 'tracked');
  git(['add', '.']); git(['commit', '--quiet', '-m', 'tracked-output']);
  await assert.rejects(planWorkProducts({ workspace, externalRoot }), /tracked/);
  await assert.rejects(assertSafePath(join(dirname(workspace), 'elsewhere'), workspace), /outside/);
  const symlinkPath = join(externalRoot, 'link');
  await symlink(workspace, symlinkPath, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(assertSafePath(join(symlinkPath, 'AGENTS.md'), externalRoot), /link/);
  await writeFile(join(externalRoot, 'original.txt'), 'hard-link evidence');
  await link(join(externalRoot, 'original.txt'), join(externalRoot, 'hardlink.txt'));
  await assert.rejects(assertSafePath(join(externalRoot, 'hardlink.txt'), externalRoot), /link/);
});

test('move writes an evidence manifest, preserves content and can be restored by same-volume rename', async t => {
  const { workspace, externalRoot } = await fixture(t);
  await mkdir(join(workspace, 'outputs')); await writeFile(join(workspace, 'outputs/result.txt'), 'evidence');
  const report = await planWorkProducts({ workspace, externalRoot });
  const manifest = await executePlan(report);
  assert.equal(JSON.parse(await readFile(manifest, 'utf8')).completed, true);
  assert.equal(await readFile(join(report.plans[0].destination, 'result.txt'), 'utf8'), 'evidence');
  await assert.rejects(access(join(workspace, 'outputs')), { code: 'ENOENT' });
  await rename(report.plans[0].destination, report.plans[0].source);
  assert.equal(await readFile(join(workspace, 'outputs/result.txt'), 'utf8'), 'evidence');
  await assert.rejects(planWorkProducts({ workspace, externalRoot: workspace }), /disjoint/);
});

test('move rechecks every source before applying and refuses newly added files', async t => {
  const { workspace, externalRoot } = await fixture(t);
  await mkdir(join(workspace, 'work')); await writeFile(join(workspace, 'work/a.txt'), 'old');
  const report = await planWorkProducts({ workspace, externalRoot });
  await writeFile(join(workspace, 'work/b.txt'), 'new');
  await assert.rejects(executePlan(report), /changed/);
  assert.equal(await readFile(join(workspace, 'work/a.txt'), 'utf8'), 'old');
});

test('30 day archive requires newest descendant to be old; verified ZIP removal is explicit', async t => {
  const { workspace, externalRoot } = await fixture(t);
  const oldRoot = join(externalRoot, 'workspaces', 'checkout', 'work', 'old-evidence');
  await mkdir(oldRoot, { recursive: true });
  await writeFile(join(oldRoot, 'proof.txt'), 'exact retained evidence');
  let report = await planWorkProducts({ workspace, externalRoot, mode: 'archive' });
  assert.equal(report.plans.length, 0);
  const oldTime = new Date(Date.now() - 31 * 86400000);
  await utimes(join(oldRoot, 'proof.txt'), oldTime, oldTime); await utimes(oldRoot, oldTime, oldTime);
  report = await planWorkProducts({ workspace, externalRoot, mode: 'archive' });
  assert.equal(report.plans.length, 1);
  await executePlan(report);
  assert.equal(await readFile(join(oldRoot, 'proof.txt'), 'utf8'), 'exact retained evidence');
  assert.match(report.plans[0].archiveSha256, /^[0-9a-f]{64}$/);
  assert.equal(report.plans[0].status, 'verified-archive-source-retained');
  // Make a second unique archive name, then remove only after stream verification.
  report = await planWorkProducts({ workspace, externalRoot, mode: 'archive', now: Date.now() + 1000 });
  await executePlan(report, { removeVerifiedSource: true });
  assert.equal(report.plans[0].status, 'verified-archive-source-removed');
  await assert.rejects(lstat(oldRoot), { code: 'ENOENT' });
  assert.equal((await inventory(join(externalRoot, 'archives'), externalRoot)).filter(item => !item.directory).length, 2);
});

test('failed ZIP creation never deletes the source', async t => {
  const { workspace, externalRoot } = await fixture(t);
  const oldRoot = join(externalRoot, 'workspaces/checkout/outputs/old-evidence');
  await mkdir(oldRoot, { recursive: true }); await writeFile(join(oldRoot, 'proof.txt'), 'retain on failure');
  const oldTime = new Date(Date.now() - 31 * 86400000);
  await utimes(join(oldRoot, 'proof.txt'), oldTime, oldTime); await utimes(oldRoot, oldTime, oldTime);
  const report = await planWorkProducts({ workspace, externalRoot, mode: 'archive' });
  const oldPython = process.env.ZOO_ARCHIVE_PYTHON;
  process.env.ZOO_ARCHIVE_PYTHON = join(workspace, 'missing-python');
  try { await assert.rejects(executePlan(report, { removeVerifiedSource: true }), /ENOENT/); }
  finally { if (oldPython === undefined) delete process.env.ZOO_ARCHIVE_PYTHON; else process.env.ZOO_ARCHIVE_PYTHON = oldPython; }
  assert.equal(await readFile(join(oldRoot, 'proof.txt'), 'utf8'), 'retain on failure');
});
