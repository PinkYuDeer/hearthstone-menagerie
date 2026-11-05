import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { assertRuntimePathHasNoLinks, requireWindowsX64Image } from "./package-runtime.mjs";
import { verifyWindowsRuntime } from "./verify-windows-runtime.mjs";

const execute = promisify(execFile);
const normalized = path => path.replace(/^\\\\\?\\/, '').replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();

// Failed probes can mention many CLR locations. Select the resolved CoreCLR
// path; the caller also requires that the application actually exits normally.
export function selectedClrPath(trace) {
  const paths = [...trace.matchAll(/CoreCLR path = ['"]([^'"\r\n]+)['"]/gi)].map(match => normalized(match[1]));
  if (paths.length !== 1 || !paths[0].endsWith('/coreclr.dll'))
    throw new Error('Host trace does not identify exactly one selected CLR');
  return paths[0];
}

async function globalRuntimes() {
  const roots = new Set();
  try {
    const { stdout } = await execute('reg.exe', ['query', 'HKLM\\SOFTWARE\\dotnet\\Setup\\InstalledVersions\\x64',
      '/v', 'InstallLocation', '/reg:64'], { windowsHide: true, timeout: 5000 });
    const location = stdout.match(/InstallLocation\s+REG_SZ\s+(.+)$/im)?.[1]?.trim();
    if (location) roots.add(resolve(location));
  } catch (error) {
    if (error.code !== 1) throw new Error('Cannot confirm the global x64 .NET installation', { cause: error });
  }
  if (process.env.ProgramFiles) roots.add(join(process.env.ProgramFiles, 'dotnet'));
  const runtimes = [];
  for (const root of roots) {
    try {
      requireWindowsX64Image(await readFile(join(root, 'dotnet.exe')), root + '/dotnet.exe');
      const { stdout } = await execute(join(root, 'dotnet.exe'), ['--list-runtimes'], { windowsHide: true, timeout: 5000 });
      for (const match of stdout.matchAll(/^Microsoft\.NETCore\.App (10\.0\.\d+) \[(.+)\]\s*$/gm)) {
        if (normalized(match[2]) !== normalized(join(root, 'shared/Microsoft.NETCore.App'))) continue;
        const clr = join(root, 'shared/Microsoft.NETCore.App', match[1], 'coreclr.dll');
        requireWindowsX64Image(await readFile(clr), clr);
        runtimes.push({ version: match[1], clr: normalized(clr) });
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Cannot confirm the global x64 .NET runtime at ' + root, { cause: error });
    }
  }
  if (!runtimes.length) throw new Error('No verified global .NET 10 x64 runtime; global fallback has not passed');
  return runtimes;
}

// Only trusted staging output is executed. Move the optional runtime alone to
// isolated scratch and restore it in finally, including on child/trace failure.
export async function verifyWindowsStartup(appDirectory, scratchDirectory) {
  if (process.platform !== 'win32') throw new Error('Actual Windows startup verification requires Windows');
  if (!appDirectory || !scratchDirectory) throw new Error('Expected app and scratch directories');
  const app = resolve(appDirectory), scratch = resolve(scratchDirectory);
  const appBoundary = normalized(app), scratchBoundary = normalized(scratch);
  if (scratchBoundary === appBoundary || scratchBoundary.startsWith(appBoundary + '/') || appBoundary.startsWith(scratchBoundary + '/'))
    throw new Error('Startup scratch must be separate from the application directory');
  await assertRuntimePathHasNoLinks(scratch);
  const layout = await verifyWindowsRuntime(app);
  const runDirectory = join(scratch, 'runtime-startup-' + randomUUID());
  await mkdir(runDirectory, { recursive: true });
  async function startBoth(phase, allowedClrs) {
    const results = [];
    for (const name of ['Zoo.Agent', 'Zoo.Desktop']) {
      const trace = join(runDirectory, name + '-' + phase + '-host.txt');
      const args = name === 'Zoo.Agent' ? ['--help'] : ['--smoke-ui', '--preview-scene', 'login',
        '--data-dir', join(runDirectory, phase + '-desktop-data'), '--screenshot', join(runDirectory, phase + '-login.png')];
      await execute(join(app, name + '.exe'), args, { windowsHide: true, timeout: 20000,
        env: { ...process.env, DOTNET_ROOT: join(runDirectory, 'missing-runtime'), DOTNET_ROOT_X64: join(runDirectory, 'missing-runtime'),
          DOTNET_MULTILEVEL_LOOKUP: '0', DOTNET_HOST_TRACE: '1', DOTNET_HOST_TRACEFILE: trace,
          COREHOST_TRACE: '1', COREHOST_TRACEFILE: trace } });
      const clr = selectedClrPath(await readFile(trace, 'utf8'));
      if (!allowedClrs.has(clr)) throw new Error(name + ' did not load the verified ' + phase + ' CLR: ' + clr);
      results.push({ process: name, clr });
    }
    return results;
  }
  if (layout.mode === 'self-contained')
    return { mode: layout.mode, private: await startBoth('bundled', new Set([normalized(join(app, 'coreclr.dll'))])) };
  const globals = await globalRuntimes();
  const globalPaths = new Set(globals.map(runtime => runtime.clr));
  const result = { mode: layout.mode };
  if (layout.privateRuntime) {
    result.private = await startBoth('private', new Set([normalized(join(app, '.runtime/shared/Microsoft.NETCore.App', layout.bundledRuntime, 'coreclr.dll'))]));
    const runtime = join(app, '.runtime'), isolated = join(runDirectory, 'isolated-runtime');
    try { await rename(runtime, isolated); }
    catch (error) { throw new Error('Cannot isolate .runtime; use startup scratch on the same volume as app', { cause: error }); }
    try { result.global = await startBoth('global', globalPaths); }
    finally {
      try { await rename(isolated, runtime); }
      catch (error) { throw new Error('Could not restore optional runtime; preserved at ' + isolated, { cause: error }); }
    }
  } else result.global = await startBoth('global', globalPaths);
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(JSON.stringify(await verifyWindowsStartup(...process.argv.slice(2)), null, 2));
