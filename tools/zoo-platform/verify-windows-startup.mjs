import { execFile } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

// Execute only this build's trusted staging output, before publication. A valid
// runtimeconfig and DLL inventory alone do not prove the apphost searches locally.
const [appDirectory, scratchDirectory] = process.argv.slice(2);
if (!appDirectory || !scratchDirectory) throw new Error('Expected app and scratch directories');
const app = resolve(appDirectory), scratch = resolve(scratchDirectory);
await mkdir(scratch, { recursive: true });
for (const name of ['Zoo.Agent', 'Zoo.Desktop']) {
  const trace = join(scratch, name + '-host.txt');
  const args = name === 'Zoo.Agent' ? ['--help'] : ['--smoke-ui', '--preview-scene', 'login',
    '--data-dir', join(scratch, 'desktop-data'), '--screenshot', join(scratch, 'login.png')];
  await promisify(execFile)(join(app, name + '.exe'), args, { windowsHide: true, timeout: 20000,
    env: { ...process.env, DOTNET_ROOT: join(scratch, 'missing-runtime'), DOTNET_ROOT_X64: join(scratch, 'missing-runtime'),
      DOTNET_MULTILEVEL_LOOKUP: '0', DOTNET_HOST_TRACE: '1', DOTNET_HOST_TRACEFILE: trace,
      COREHOST_TRACE: '1', COREHOST_TRACEFILE: trace } });
  const host = (await readFile(trace, 'utf8')).toLowerCase().replaceAll('\\', '/');
  if (!host.includes(app.toLowerCase().replaceAll('\\', '/') + '/coreclr.dll'))
    throw new Error(name + ' did not load the bundled CLR');
}
console.log('Desktop and Agent started with bundled CLR and invalid global runtime roots.');
