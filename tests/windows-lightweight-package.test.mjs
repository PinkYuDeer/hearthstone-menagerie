import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyWindowsRuntime } from '../tools/zoo-platform/verify-windows-runtime.mjs';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-lightweight-package-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const runtimeOptions = { tfm: 'net10.0', framework: { name: 'Microsoft.NETCore.App', version: '10.0.0' }, rollForward: 'LatestPatch' };
  for (const name of ['Zoo.Desktop', 'Zoo.Agent'])
    await writeFile(join(directory, name + '.runtimeconfig.json'), JSON.stringify({ runtimeOptions }));
  return { directory, runtimeOptions };
}

test('Windows framework-dependent publication accepts the shared runtime and required Windows native dependencies', async t => {
  const { directory } = await fixture(t);
  for (const file of ['Avalonia.Win32.dll', 'Avalonia.Skia.dll', 'Avalonia.HarfBuzz.dll', 'libSkiaSharp.dll', 'libHarfBuzzSharp.dll', 'av_libglesv2.dll', 'e_sqlite3.dll'])
    await writeFile(join(directory, file), 'required Windows dependency');
  const report = await verifyWindowsRuntime(directory);
  assert.equal(report.mode, 'framework-dependent'); assert.equal(report.rid, 'win-x64');
  assert.equal(report.files, 9); assert.ok(report.bytes > 0);
});

test('publication rejects accidental bundled .NET runtime files', async t => {
  for (const name of ['coreclr.dll', 'hostfxr.dll', 'hostpolicy.dll', 'System.Private.CoreLib.dll']) {
    const { directory } = await fixture(t);
    await writeFile(join(directory, name), 'unwanted runtime');
    await assert.rejects(verifyWindowsRuntime(directory), /unexpectedly bundles the .NET runtime/);
  }
});

test('publication rejects non-Windows platform components, other architectures and debug symbols', async t => {
  for (const name of ['Avalonia.X11.dll', 'Avalonia.Native.dll', 'Tmds.DBus.Protocol.dll', 'libSkiaSharp.so', 'libHarfBuzzSharp.dylib', 'Zoo.Desktop.pdb', 'runtimes/win-arm64/native/e_sqlite3.dll']) {
    const { directory } = await fixture(t);
    const path = join(directory, name); await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, 'unwanted asset');
    await assert.rejects(verifyWindowsRuntime(directory), /unsupported platform or symbol/);
  }
});

test('both processes must declare the same shared runtime requirement as the root bootstrap', async t => {
  for (const change of [
    value => ({ ...value, includedFrameworks: [value.framework] }),
    value => ({ ...value, framework: { ...value.framework, version: '9.0.0' } }),
    value => ({ ...value, framework: { name: 'Microsoft.WindowsDesktop.App', version: '10.0.0' } }),
    value => ({ ...value, rollForward: 'Major' })
  ]) {
    const { directory, runtimeOptions } = await fixture(t);
    await writeFile(join(directory, 'Zoo.Agent.runtimeconfig.json'), JSON.stringify({ runtimeOptions: change(runtimeOptions) }));
    await assert.rejects(verifyWindowsRuntime(directory), /must use the shared .NET 10 x64 runtime/);
  }
});
