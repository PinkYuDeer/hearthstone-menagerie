import test from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { packageRuntime, requiredRuntimeFiles } from '../tools/zoo-platform/package-runtime.mjs';
import { verifyWindowsRuntime } from '../tools/zoo-platform/verify-windows-runtime.mjs';
import { selectedClrPath } from '../tools/zoo-platform/verify-windows-startup.mjs';
import { workPath } from '../tools/maintenance/work-root.mjs';

function image(machine = 0x8664) {
  const bytes = Buffer.alloc(72); bytes.writeUInt16LE(0x5a4d); bytes.writeUInt32LE(64, 60);
  bytes.writeUInt32LE(0x4550, 64); bytes.writeUInt16LE(machine, 68); return bytes;
}
async function put(path, value) { await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, value); }
async function fixture(t) {
  const root = workPath('tmp', 'optional-runtime-tests');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const appDirectory = join(directory, 'app'), runtimePackDirectory = join(directory, 'pack'), dotnetRoot = join(directory, 'dotnet');
  await mkdir(appDirectory);
  const runtimeOptions = { tfm: 'net10.0', framework: { name: 'Microsoft.NETCore.App', version: '10.0.0' }, rollForward: 'LatestPatch' };
  for (const name of ['Zoo.Agent', 'Zoo.Desktop'])
    await put(join(appDirectory, name + '.runtimeconfig.json'), JSON.stringify({ runtimeOptions }));
  const native = join(runtimePackDirectory, 'runtimes/win-x64/native');
  const managed = join(runtimePackDirectory, 'runtimes/win-x64/lib/net10.0');
  for (const name of ['coreclr.dll', 'clrjit.dll', 'hostpolicy.dll', 'hostfxr.dll']) await put(join(native, name), image());
  for (const name of requiredRuntimeFiles.filter(name => !['coreclr.dll', 'clrjit.dll', 'hostpolicy.dll'].includes(name)))
    await put(join(managed, name), name.endsWith('.json') ? '{}' : image());
  for (const name of ['LICENSE.TXT', 'THIRD-PARTY-NOTICES.TXT']) await put(join(runtimePackDirectory, name), name);
  await put(join(runtimePackDirectory, 'microsoft.netcore.app.runtime.win-x64.nuspec'),
    '<package><metadata><id>Microsoft.NETCore.App.Runtime.win-x64</id><version>10.0.10</version></metadata></package>');
  await put(join(dotnetRoot, 'dotnet.exe'), image());
  return { directory, appDirectory, runtimePackDirectory, dotnetRoot, version: '10.0.10', native, managed };
}

test('optional runtime pack creates the official host/shared layout and excludes SDK tools and symbols', async t => {
  const input = await fixture(t);
  for (const name of ['native.pdb', 'libother.so', 'libother.dylib', 'native.xml']) await put(join(input.native, name), 'excluded');
  await put(join(input.managed, 'System.Runtime.xml'), 'excluded');
  await put(join(input.runtimePackDirectory, 'tools/diagnostic.exe'), image());
  await put(join(input.runtimePackDirectory, 'runtimes/linux-x64/native/coreclr.so'), 'excluded');
  await put(join(input.appDirectory, 'business.dat'), 'preserved');
  const result = await packageRuntime(input);
  assert.deepEqual(JSON.parse(await readFile(join(input.appDirectory, 'runtime-layout.json'), 'utf8')),
    { minimumVersion: '10.0.0', bundledVersion: '10.0.10' });
  assert.equal(result.files, 11);
  const runtime = join(input.appDirectory, '.runtime');
  assert.ok((await lstat(join(runtime, 'host/fxr/10.0.10/hostfxr.dll'))).isFile());
  const shared = await readdir(join(runtime, 'shared/Microsoft.NETCore.App/10.0.10'));
  assert.deepEqual(shared.sort(), [...requiredRuntimeFiles].sort());
  assert.equal(await readFile(join(input.appDirectory, 'business.dat'), 'utf8'), 'preserved');
  const report = await verifyWindowsRuntime(input.appDirectory, { selfContained: false });
  assert.equal(report.mode, 'framework-dependent'); assert.equal(report.privateRuntime, true);
  assert.equal(report.minimumRuntime, '10.0.0'); assert.equal(report.bundledRuntime, '10.0.10');
  await assert.rejects(packageRuntime(input), /destination already exists/);
  await rm(runtime, { recursive: true });
  assert.equal((await verifyWindowsRuntime(input.appDirectory)).privateRuntime, false,
    'The signed optional declaration must also allow a global-runtime-only installation');
});

test('runtime pack rejects mismatched package identity, missing host assets, non-x64 native inputs and links before output', async t => {
  for (const change of [
    input => writeFile(join(input.dotnetRoot, 'dotnet.exe'), image(0x014c)),
    input => writeFile(join(input.native, 'hostfxr.dll'), image(0xaa64)),
    input => rm(join(input.managed, 'System.Private.CoreLib.dll')),
    input => writeFile(join(input.runtimePackDirectory, 'microsoft.netcore.app.runtime.win-x64.nuspec'), '<package><id>other</id><version>10.0.10</version></package>'),
    async input => { const directory = join(input.directory, 'linked-runtime'); await mkdir(directory); await rm(input.native, { recursive: true }); await symlink(directory, input.native, 'junction'); }
  ]) {
    const input = await fixture(t); await change(input);
    await assert.rejects(packageRuntime(input), /x64|incomplete|identity\/version|link/);
    await assert.rejects(lstat(join(input.appDirectory, '.runtime')), { code: 'ENOENT' });
  }
});

test('optional runtime verification rejects undeclared, incomplete, foreign-version and wrong-architecture bundles', async t => {
  for (const change of [
    input => rm(join(input.appDirectory, 'runtime-layout.json')),
    input => rm(join(input.appDirectory, '.runtime/host/fxr/10.0.10/hostfxr.dll')),
    input => put(join(input.appDirectory, '.runtime/shared/Microsoft.NETCore.App/10.0.11/coreclr.dll'), image()),
    input => put(join(input.appDirectory, '.runtime/dotnet.exe'), image(0xaa64)),
    async input => { await rm(join(input.appDirectory, '.runtime'), { recursive: true }); await put(join(input.appDirectory, '.runtime'), 'not a runtime directory'); },
    input => put(join(input.appDirectory, 'runtime-layout.json'), '{"minimumVersion":"9.0.0","bundledVersion":"10.0.10"}')
  ]) {
    const input = await fixture(t); await packageRuntime(input); await change(input);
    await assert.rejects(verifyWindowsRuntime(input.appDirectory), /missing runtime-layout|ENOENT|Unexpected optional|x64|Invalid optional/);
  }
});

test('startup evidence selects the actual CoreCLR rather than successful-looking probe text', () => {
  const selected = "CoreCLR path = 'C:\\Program Files\\dotnet\\shared\\Microsoft.NETCore.App\\10.0.10\\coreclr.dll'";
  assert.equal(selectedClrPath('Probing C:\\app\\.runtime\\coreclr.dll\n' + selected),
    'c:/program files/dotnet/shared/microsoft.netcore.app/10.0.10/coreclr.dll');
  assert.throws(() => selectedClrPath('Probing C:\\app\\.runtime\\coreclr.dll'), /exactly one selected/);
  assert.throws(() => selectedClrPath(selected + '\n' + selected), /exactly one selected/);
});
