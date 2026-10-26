import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const execute = promisify(execFile);
const script = fileURLToPath(new URL('../../tools/maintenance/register-site-task.ps1', import.meta.url));
const quote = value => "'" + value.replaceAll("'", "''") + "'";

async function run(t, { apply = true, dropRetry = false } = {}) {
  const parent = workPath('tests', 'site-task-registration');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'task-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const tools = join(root, 'tools/maintenance'); await mkdir(tools, { recursive: true });
  // Execute the exact source bytes inside the isolated fixture, independently of
  // the checkout path's Windows security-zone classification. Do not change policy.
  const fixtureScript = join(tools, 'register-site-task.ps1');
  await writeFile(fixtureScript, await readFile(script));
  // This subprocess preflight never starts the real supervisor or a site.
  await writeFile(join(tools, 'supervise-site.mjs'), "console.log(JSON.stringify({valid:true}));\n");
  await writeFile(join(tools, 'run-site-task.mjs'), '// Task launcher fixture\n');
  const config = join(root, 'config.json');
  await writeFile(config, JSON.stringify({ site: 'main', node: process.execPath, workspace: root }));
  const wrapper = join(root, 'task-test.ps1');
  await writeFile(wrapper, `\uFEFF
$ErrorActionPreference = 'Stop'
$global:taskMock = $null
$global:taskMockRegistered = $false
$global:taskMockSettingsCalls = 0
function Get-ScheduledTask { param($TaskName, $ErrorAction) return $global:taskMock }
function New-ScheduledTaskAction {
  param($Execute, $Argument, $WorkingDirectory)
  if ($Argument -notmatch 'run-site-task\\.mjs" --config "') { throw 'Expected Node task launcher action' }
  return @{}
}
function New-ScheduledTaskTrigger { param([switch]$AtLogOn, $User) return @{} }
function New-ScheduledTaskPrincipal { param($UserId, $LogonType, $RunLevel) return @{} }
function New-ScheduledTaskSettingsSet {
  param([switch]$StartWhenAvailable, [int]$RestartCount, [timespan]$RestartInterval,
    [timespan]$ExecutionTimeLimit, $MultipleInstances, [switch]$AllowStartIfOnBatteries,
    [switch]$DontStopIfGoingOnBatteries, [switch]$Hidden)
  $global:taskMockSettingsCalls++
  if ($MultipleInstances -ne 'IgnoreNew') { throw 'Unexpected overlap policy' }
  return [pscustomobject]@{ RestartCount=$RestartCount;
    RestartInterval=[System.Xml.XmlConvert]::ToString($RestartInterval);
    ExecutionTimeLimit=[System.Xml.XmlConvert]::ToString($ExecutionTimeLimit);
    MultipleInstances=2; StartWhenAvailable=[bool]$StartWhenAvailable }
}
function Register-ScheduledTask {
  param($TaskName, $Description, $Action, $Trigger, $Principal, $Settings, [switch]$Force)
  $global:taskMockRegistered = $true
  ${dropRetry ? '$Settings.RestartCount = 0' : ''}
  $global:taskMock = [pscustomobject]@{TaskName=$TaskName;State='Ready';Description=$Description;Settings=$Settings}
  return $global:taskMock
}
if ((Get-Command Register-ScheduledTask).CommandType -ne 'Function') { throw 'Refusing real task mutation in fixture' }
try {
  & ${quote(fixtureScript)} -Config ${quote(config)} -TaskName Zoo-Main-Site ${apply ? '-Apply' : ''}
} finally {
  $summary = @{ registered=$global:taskMockRegistered; settingsCalls=$global:taskMockSettingsCalls;
    settings=if($global:taskMock){$global:taskMock.Settings}else{$null} } | ConvertTo-Json -Compress
  Write-Output ('MOCK_SUMMARY ' + $summary)
}
`);
  try {
    const result = await execute('powershell.exe', ['-NoProfile', '-File', wrapper], { windowsHide: true, timeout: 15000 });
    return { ...result, code: 0 };
  } catch (error) {
    return { stdout: error.stdout ?? '', stderr: error.stderr ?? '', code: error.code };
  }
}
const summary = result => JSON.parse(result.stdout.split(/\r?\n/).find(line => line.startsWith('MOCK_SUMMARY ')).slice(13));

test('task registration dry run describes recovery without installing anything', { skip: process.platform !== 'win32' }, async t => {
  const result = await run(t, { apply: false });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /"RestartCount":\s*5/);
  assert.match(result.stdout, /"RestartIntervalSeconds":\s*60/);
  assert.deepEqual(summary(result), { registered: false, settingsCalls: 0, settings: null });
});

test('task registration installs and verifies restart policy without execution timeout or overlap', { skip: process.platform !== 'win32' }, async t => {
  const result = await run(t);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Verified recovery policy/);
  const actual = summary(result);
  assert.equal(actual.registered, true); assert.equal(actual.settingsCalls, 1);
  assert.deepEqual(actual.settings, { RestartCount: 5, RestartInterval: 'PT1M', ExecutionTimeLimit: 'PT0S', MultipleInstances: 2, StartWhenAvailable: true });
});

test('task registration fails when installed task silently drops automatic restart', { skip: process.platform !== 'win32' }, async t => {
  const result = await run(t, { dropRetry: true });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /Registered task recovery settings differ/);
  assert.equal(summary(result).registered, true);
  assert.equal(summary(result).settings.RestartCount, 0);
});
