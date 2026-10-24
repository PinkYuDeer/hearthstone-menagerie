import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

test('target tunnel restart protocol recovers safely using temporary files and fake RPCs', { timeout: 45000 }, async t => {
  if (process.platform !== 'win32') return t.skip('The target controller uses the installed Windows Sakura launcher protocol');
  try { await access('C:/Program Files/SakuraFrpLauncher/SakuraLibrary.dll'); }
  catch { return t.skip('Sakura launcher protocol assemblies are not installed'); }
  const project = fileURLToPath(new URL('./formal-sakura-control/RestartProtocolTests.csproj', import.meta.url));
  const { stdout } = await promisify(execFile)('dotnet', ['run', '--project', project, '--configuration', 'Release', '--no-launch-profile'], {
    windowsHide: true, timeout: 40000, maxBuffer: 16384,
  });
  const result = JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
  assert.deepEqual(result, { tests: 9, passed: 9, status: 'ready' });
});
