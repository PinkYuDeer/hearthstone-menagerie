import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Verify the actual publish output. Do not shrink by deleting arbitrary DLLs:
// the SDK's Windows RID selection and explicit Win32 packages define the set.
export async function verifyWindowsRuntime(appDirectory) {
  const directory = resolve(appDirectory);
  let files = 0, bytes = 0;
  async function walk(path, prefix = '') {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const relative = prefix + entry.name, absolute = join(path, entry.name);
      if (entry.isSymbolicLink()) throw new Error('Windows package contains a link: ' + relative);
      if (entry.isDirectory()) { await walk(absolute, relative + '/'); continue; }
      if (!entry.isFile()) throw new Error('Windows package contains a non-file: ' + relative);
      if (/\.(?:pdb|so(?:\.\d+)*|dylib|wasm)$/i.test(relative)
          || /(?:^|\/)(?:linux[^/]*|osx[^/]*|android[^/]*|ios[^/]*|browser[^/]*|win-(?:x86|arm64))(?:\/|$)/i.test(relative)
          || /^(?:Avalonia\.(?:Desktop|X11|Native|FreeDesktop(?:\.AtSpi)?)|Tmds\.DBus(?:\.Protocol)?)\.dll$/i.test(relative))
        throw new Error('Windows-only package contains an unsupported platform or symbol: ' + relative);
      if (/^(?:coreclr|clrjit|clrgc(?:exp)?|hostfxr|hostpolicy|mscordaccore|mscordbi|System\.Private\.CoreLib)\.dll$/i.test(relative))
        throw new Error('Lightweight package unexpectedly bundles the .NET runtime: ' + relative);
      files++; bytes += (await stat(absolute)).size;
    }
  }
  await walk(directory);
  for (const name of ['Zoo.Desktop', 'Zoo.Agent']) {
    const config = JSON.parse((await readFile(join(directory, name + '.runtimeconfig.json'), 'utf8')).replace(/^\uFEFF/, '')).runtimeOptions;
    if (config.tfm !== 'net10.0' || config.framework?.name !== 'Microsoft.NETCore.App'
        || config.framework?.version !== '10.0.0' || config.rollForward !== 'LatestPatch'
        || config.includedFrameworks || config.frameworks)
      throw new Error(name + ' must use the shared .NET 10 x64 runtime with patch roll-forward');
  }
  return { mode: 'framework-dependent', rid: 'win-x64', requiredRuntime: '.NET 10 x64', files, bytes };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(JSON.stringify(await verifyWindowsRuntime(process.argv[2]), null, 2));
