import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const windowsOnly = { skip: process.platform !== 'win32' };

function fixture(t) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'zoo-cleanup-test-'));
  const root = path.join(temporary, 'workspace with spaces');
  const put = (relative, content = 'fixture') => {
    const destination = path.join(root, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, content);
    return destination;
  };
  for (const marker of ['AGENTS.md', 'package.json', 'dist/index.html', 'tools/zoo-platform/README.md']) put(marker);
  put('Cleanup-Old-Files.bat', fs.readFileSync(path.join(repository, 'Cleanup-Old-Files.bat')));
  put('tools/maintenance/clean-obsolete-files.ps1', fs.readFileSync(path.join(repository, 'tools/maintenance/clean-obsolete-files.ps1')));
  const run = (...args) => spawnSync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(root, 'tools/maintenance/clean-obsolete-files.ps1'), ...args,
  ], { encoding: 'utf8' });
  t.after(() => {
    assert.ok(temporary.startsWith(path.join(os.tmpdir(), 'zoo-cleanup-test-')));
    fs.rmSync(temporary, { recursive: true, force: true });
  });
  return { root, temporary, put, run };
}

test('cleanup BAT previews from another cwd and rejects unknown arguments', windowsOnly, (t) => {
  const { root, put } = fixture(t);
  const old = put('work/research-hsmod/.git/objects/old.pack');
  const bat = path.join(root, 'Cleanup-Old-Files.bat');
  const preview = spawnSync('cmd.exe', ['/d', '/s', '/c', `""${bat}" --dry-run"`], { encoding: 'utf8', cwd: os.tmpdir(), windowsVerbatimArguments: true });
  assert.equal(preview.status, 0, preview.stdout + preview.stderr);
  assert.match(preview.stdout, /DRY RUN/);
  assert.equal(fs.readFileSync(old, 'utf8'), 'fixture');
  assert.equal(fs.existsSync(path.join(root, 'outputs')), false);
  for (const args of ['--unknown', '--dry-run extra']) {
    const rejected = spawnSync('cmd.exe', ['/d', '/s', '/c', `""${bat}" ${args}"`], { encoding: 'utf8', windowsVerbatimArguments: true });
    assert.equal(rejected.status, 2, rejected.stdout + rejected.stderr);
  }
});

test('cleanup removes hidden readonly residue, keeps protected files and is repeatable', windowsOnly, (t) => {
  const { root, temporary, put, run } = fixture(t);
  const old = put('work/research-hsmod/.git/objects/old.pack');
  const attrs = spawnSync('attrib.exe', ['+r', '+h', old], { encoding: 'utf8' });
  assert.equal(attrs.status, 0, attrs.stderr);
  put('tools/battle-collector/src/Zoo.Collector.Core/obj/cache.txt');
  put('tools/live-test/Clean-Old-Artifacts.ps1', 'superseded');
  const kept = [
    'dist/index.html', 'tools/zoo-platform/artifacts/dist/app/companion.exe',
    'tools/zoo-platform/artifacts/release/keep.txt', 'data/accounts.sqlite',
    'tools/battle-collector/artifacts/identity-payload/HearthMirror.dll',
    'tools/battle-collector/artifacts/ui-verification/demo-logs/Power.log',
    'tools/zoo-platform/tests/Zoo.Agent.Tests/bin/diagnostics/spool.db',
    'outputs/plugin-free-identity-2026-10-22/application-check/current.exe',
    'work/research-hdt-user/HDT/HearthMirror.dll',
  ];
  for (const relative of kept) put(relative, `keep:${relative}`);
  const sibling = path.join(temporary, 'formal-beta');
  fs.mkdirSync(sibling);
  fs.writeFileSync(path.join(sibling, 'keep.txt'), 'keep');
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = run();
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
  assert.equal(fs.existsSync(path.join(root, 'work/research-hsmod')), false);
  for (const relative of kept) assert.equal(fs.readFileSync(path.join(root, relative), 'utf8'), `keep:${relative}`);
  assert.equal(fs.readFileSync(path.join(sibling, 'keep.txt'), 'utf8'), 'keep');
  const reports = fs.readdirSync(path.join(root, 'outputs/cleanup-2026-10-23'));
  assert.equal(reports.length, 2);
  for (const report of reports) {
    const data = JSON.parse(fs.readFileSync(path.join(root, 'outputs/cleanup-2026-10-23', report), 'utf8').replace(/^\uFEFF/, ''));
    assert.equal(data.Completed, true);
    assert.ok(data.Targets.every(({ Status }) => ['deleted', 'missing'].includes(Status)));
  }
});

test('cleanup preflight preserves all targets when a database is discovered', windowsOnly, (t) => {
  const { put, run } = fixture(t);
  const first = put('work/research-hsmod/.git/objects/old.pack');
  const database = put('tools/battle-collector/artifacts/windows-x64/runtime.sqlite');
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Possible user data/);
  assert.ok(fs.existsSync(first));
  assert.ok(fs.existsSync(database));
});

for (const location of ['inside-target', 'ancestor', 'reports']) {
  test(`cleanup rejects ${location} junctions without touching their destination`, windowsOnly, (t) => {
    const { root, temporary, put, run } = fixture(t);
    const first = put('work/research-hsmod/.git/objects/old.pack');
    const outside = path.join(temporary, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep');
    const link = path.join(root, {
      'inside-target': 'work/research-hsmod/redirect',
      ancestor: 'tools/battle-collector/artifacts',
      reports: 'outputs',
    }[location]);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(outside, link, 'junction');
    const result = run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /junction or symbolic link/);
    assert.ok(fs.existsSync(first));
    assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'keep');
  });
}

test('cleanup refuses a directory missing a workspace marker', windowsOnly, (t) => {
  const { root, put, run } = fixture(t);
  const first = put('work/research-hsmod/.git/objects/old.pack');
  fs.unlinkSync(path.join(root, 'AGENTS.md'));
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Workspace marker missing/);
  assert.ok(fs.existsSync(first));
});
