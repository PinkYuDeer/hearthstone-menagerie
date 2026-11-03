import { copyFile, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const minimumRuntimeVersion = '10.0.0';
const runtimeVersion = /^10\.0\.(?:0|[1-9]\d{0,5})$/;
export const requiredRuntimeFiles = ['coreclr.dll', 'clrjit.dll', 'hostpolicy.dll', 'System.Private.CoreLib.dll',
  'System.Runtime.dll', 'Microsoft.NETCore.App.deps.json', 'Microsoft.NETCore.App.runtimeconfig.json'];

export function requireWindowsX64Image(bytes, name) {
  const offset = bytes.length >= 64 ? bytes.readUInt32LE(60) : -1;
  if (offset < 64 || offset > bytes.length - 6 || bytes.readUInt16LE(0) !== 0x5a4d
      || bytes.readUInt32LE(offset) !== 0x4550 || bytes.readUInt16LE(offset + 4) !== 0x8664)
    throw new Error('Bundled .NET runtime must be Windows x64: ' + name);
}

export async function assertRuntimePathHasNoLinks(path) {
  let current = resolve(path);
  while (true) {
    try { if ((await lstat(current)).isSymbolicLink()) throw new Error('Runtime path contains a link: ' + current); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

export async function readRuntimeLayout(appDirectory) {
  const path = join(resolve(appDirectory), 'runtime-layout.json');
  await assertRuntimePathHasNoLinks(path);
  let bytes;
  try { bytes = await readFile(path, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  const value = JSON.parse(bytes.replace(/^\uFEFF/, ''));
  if (!value || value.minimumVersion !== minimumRuntimeVersion || !runtimeVersion.test(value.bundledVersion)
      || Object.keys(value).sort().join(',') !== 'bundledVersion,minimumVersion')
    throw new Error('Invalid optional .NET runtime declaration');
  return value;
}

// Consume the extracted official NuGet runtime pack, never an SDK installation
// tree. Its tools, reference metadata, symbols and non-Windows assets stay out.
export async function packageRuntime({ appDirectory, runtimePackDirectory, dotnetRoot, version }) {
  if (!appDirectory || !runtimePackDirectory || !dotnetRoot || !runtimeVersion.test(version))
    throw new Error('Expected app, runtime-pack, dotnet-root and a stable .NET 10.0 patch version');
  const app = resolve(appDirectory), pack = resolve(runtimePackDirectory), host = resolve(dotnetRoot);
  for (const path of [app, pack, host]) await assertRuntimePathHasNoLinks(path);
  if (!(await lstat(app)).isDirectory()) throw new Error('App staging directory is missing');
  const destination = join(app, '.runtime');
  for (const path of [destination, join(app, 'runtime-layout.json')]) {
    try { await lstat(path); throw new Error('Runtime package destination already exists: ' + path); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const nuspecPath = join(pack, 'microsoft.netcore.app.runtime.win-x64.nuspec');
  await assertRuntimePathHasNoLinks(nuspecPath);
  const nuspec = await readFile(nuspecPath, 'utf8');
  if (!/<id>Microsoft\.NETCore\.App\.Runtime\.win-x64<\/id>/i.test(nuspec)
      || nuspec.match(/<version>([^<]+)<\/version>/)?.[1] !== version)
    throw new Error('Runtime pack identity/version does not match Microsoft.NETCore.App.Runtime.win-x64 ' + version);
  const shared = 'shared/Microsoft.NETCore.App/' + version;
  const entries = [], names = new Set();
  async function collect(directory, pattern, native) {
    await assertRuntimePathHasNoLinks(directory);
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!pattern.test(entry.name)) continue;
      if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('Runtime pack asset is not a regular file: ' + entry.name);
      const name = entry.name.toLowerCase();
      if (names.has(name)) throw new Error('Duplicate runtime pack asset: ' + entry.name);
      names.add(name);
      const source = join(directory, entry.name), bytes = await readFile(source);
      if (!bytes.length) throw new Error('Runtime pack asset is empty: ' + entry.name);
      if (native) requireWindowsX64Image(bytes, entry.name);
      entries.push({ source, relative: name === 'hostfxr.dll' ? 'host/fxr/' + version + '/hostfxr.dll' : shared + '/' + entry.name });
    }
  }
  await collect(join(pack, 'runtimes/win-x64/native'), /\.(?:dll|exe)$/i, true);
  await collect(join(pack, 'runtimes/win-x64/lib/net10.0'), /\.(?:dll|json)$/i, false);
  for (const name of ['hostfxr.dll', ...requiredRuntimeFiles])
    if (!names.has(name.toLowerCase())) throw new Error('Runtime pack is incomplete: ' + name);
  for (const name of ['dotnet.exe', 'LICENSE.TXT', 'THIRD-PARTY-NOTICES.TXT']) {
    const source = join(name === 'dotnet.exe' ? host : pack, name);
    await assertRuntimePathHasNoLinks(source);
    if (!(await lstat(source)).isFile()) throw new Error('Runtime package input is not a regular file: ' + name);
    const bytes = await readFile(source);
    if (!bytes.length) throw new Error('Runtime package input is empty: ' + name);
    if (name === 'dotnet.exe') requireWindowsX64Image(bytes, name);
    entries.push({ source, relative: name });
  }
  const temporary = join(app, '.runtime-package-' + randomUUID());
  try {
    await mkdir(temporary);
    for (const { source, relative } of entries) {
      const target = join(temporary, relative);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(source, target);
    }
    await rename(temporary, destination);
    const layout = { minimumVersion: minimumRuntimeVersion, bundledVersion: version };
    await writeFile(join(app, 'runtime-layout.json'), JSON.stringify(layout) + '\n', { flag: 'wx' });
    return { ...layout, files: entries.length, runtimeDirectory: destination };
  } finally {
    // This unique directory was created by this call under the verified app.
    // Never remove the published .runtime or any application business files.
    await rm(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { app: { type: 'string' }, 'runtime-pack': { type: 'string' },
    'dotnet-root': { type: 'string' }, version: { type: 'string' } } });
  console.log(JSON.stringify(await packageRuntime({ appDirectory: values.app, runtimePackDirectory: values['runtime-pack'],
    dotnetRoot: values['dotnet-root'], version: values.version }), null, 2));
}
