import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Verify the actual publish output. Do not shrink by deleting arbitrary DLLs:
// the SDK's Windows RID selection and explicit Win32 packages define the set.
export async function verifyWindowsRuntime(appDirectory, { selfContained = null } = {}) {
  const directory = resolve(appDirectory);
  const configs = await Promise.all(['Zoo.Desktop', 'Zoo.Agent'].map(async name =>
    JSON.parse((await readFile(join(directory, name + '.runtimeconfig.json'), 'utf8')).replace(/^\uFEFF/, '')).runtimeOptions));
  const bundled = configs.every(config => config.tfm === 'net10.0' && !config.framework && !config.frameworks && config.includedFrameworks?.length === 1
    && config.includedFrameworks[0].name === 'Microsoft.NETCore.App' && /^10\.0\.\d+$/.test(config.includedFrameworks[0].version));
  if (selfContained !== null && selfContained !== bundled) throw new Error('Windows runtime deployment mode does not match the requested publication');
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
      if (!bundled && /^(?:coreclr|clrjit|clrgc(?:exp)?|hostfxr|hostpolicy|mscordaccore|mscordbi|System\.Private\.CoreLib)\.dll$/i.test(relative))
        throw new Error('Lightweight package unexpectedly bundles the .NET runtime: ' + relative);
      files++; bytes += (await stat(absolute)).size;
    }
  }
  await walk(directory);
  if (bundled) {
    if (configs[0].includedFrameworks[0].version !== configs[1].includedFrameworks[0].version)
      throw new Error('Both processes must bundle the same .NET runtime version');
    for (const name of ['coreclr.dll', 'clrjit.dll', 'hostfxr.dll', 'hostpolicy.dll', 'System.Private.CoreLib.dll']) {
      const file = await readFile(join(directory, name));
      if (!file.length) throw new Error('Bundled .NET runtime file is empty: ' + name);
      if (name === 'System.Private.CoreLib.dll') continue;
      const offset = file.length >= 64 ? file.readInt32LE(60) : -1;
      if (offset < 64 || offset > file.length - 6 || file.readUInt16LE(0) !== 0x5a4d
          || file.readUInt32LE(offset) !== 0x4550 || file.readUInt16LE(offset + 4) !== 0x8664)
        throw new Error('Bundled .NET runtime must be Windows x64: ' + name);
    }
  } else for (const config of configs) {
    if (config.tfm !== 'net10.0' || config.framework?.name !== 'Microsoft.NETCore.App'
        || config.framework?.version !== '10.0.0' || config.rollForward !== 'LatestPatch'
        || config.includedFrameworks || config.frameworks)
      throw new Error('Both processes must use the shared .NET 10 x64 runtime with patch roll-forward');
  }
  return { mode: bundled ? 'self-contained' : 'framework-dependent', rid: 'win-x64',
    requiredRuntime: bundled ? null : '.NET 10 x64', ...(bundled ? { bundledRuntime: configs[0].includedFrameworks[0].version } : {}), files, bytes };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(JSON.stringify(await verifyWindowsRuntime(process.argv[2],
    { selfContained: process.argv[3] == null ? null : process.argv[3] === 'true' }), null, 2));
