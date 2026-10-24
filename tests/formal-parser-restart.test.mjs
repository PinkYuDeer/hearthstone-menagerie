import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../tools/formal-beta/config.mjs';

const execute = promisify(execFile);
const quote = value => "'" + value.replaceAll("'", "''") + "'";
const windows = { skip: process.platform !== 'win32' };
async function powershell(script) {
  const { stdout } = await execute('pwsh', ['-NoProfile', '-Command', "$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n" + script],
    { windowsHide: true, timeout: 90000, maxBuffer: 1024 * 1024 });
  const line = stdout.split(/\r?\n/).find(row => row.startsWith('RESULT '));
  assert.ok(line, stdout);
  return JSON.parse(line.slice(7));
}
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'formal-parser-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = join(root, 'tools/zoo-platform/src/Zoo.Parser.Worker');
  const core = join(root, 'tools/battle-collector/src/Zoo.Collector.Core');
  const scripts = join(root, 'tools/formal-beta');
  await Promise.all([mkdir(project, { recursive: true }), mkdir(core, { recursive: true }), mkdir(scripts, { recursive: true })]);
  await writeFile(join(project, 'Zoo.Parser.Worker.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
    <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework></PropertyGroup>
    <ItemGroup><ProjectReference Include="../../../battle-collector/src/Zoo.Collector.Core/Zoo.Collector.Core.csproj" /></ItemGroup></Project>`);
  await writeFile(join(project, 'Program.cs'), 'System.Threading.Thread.Sleep(60000);');
  await writeFile(join(core, 'Zoo.Collector.Core.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>');
  await writeFile(join(core, 'Core.cs'), 'public class Core {}');
  await writeFile(join(scripts, 'run.mjs'), 'if (!process.argv.includes("--check")) process.exit(0);');
  // Startup dependencies are stubbed; these tests must never query or mutate
  // the host Docker engine, even when exercising the real lifecycle wrapper.
  await writeFile(join(scripts, 'startup-dependencies.mjs'), `
import { startupFailureSummary } from ${JSON.stringify(pathToFileURL(join(ROOT, 'tools/formal-beta/startup-dependencies.mjs')).href)};
if (process.argv[2] === '--describe-failure') console.log(startupFailureSummary({ code: process.argv[3] }));
else console.log('FORMAL_BETA_DEPENDENCIES_READY linux');`);
  return root;
}
const source = `
. ${quote(join(ROOT, 'tools/formal-beta/server-lifecycle.ps1'))}
`;
const previousRuntime = `
$target = Join-Path $workspace 'tools/zoo-platform/src/Zoo.Parser.Worker/bin/Release/net10.0'
New-Item -ItemType Directory -Path $target -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $target 'Zoo.Collector.Core.dll'), 'previous-core')
[IO.File]::WriteAllText((Join-Path $target 'Zoo.Parser.Worker.dll'), 'previous-worker')
[IO.File]::WriteAllText((Join-Path $target 'Zoo.Parser.Worker.deps.json'), '{}')
[IO.File]::WriteAllText((Join-Path $target 'Zoo.Parser.Worker.runtimeconfig.json'), '{"runtimeOptions":{"tfm":"net10.0"}}')
`;

test('isolated build succeeds with the old DLL exclusively locked; full runtime can install and roll back', windows, async t => {
  const root = await fixture(t);
  const report = await powershell(source + `
$workspace = ${quote(root)}
${previousRuntime}
$held = [IO.File]::Open((Join-Path $target 'Zoo.Collector.Core.dll'), 'Open', 'ReadWrite', 'None')
try {
  $build = New-FormalBetaParserBuild -WorkspaceRoot $workspace
  $oldBytes = $held.Length
  $isolated = (Get-Item -LiteralPath (Join-Path $build.Runtime 'Zoo.Collector.Core.dll')).Length -gt 100
  $hasReferenceObj = Test-Path -LiteralPath (Join-Path $build.Stage 'obj/Zoo.Collector.Core')
} finally { $held.Dispose() }
Install-FormalBetaParserBuild -Build $build -Target $target -WorkspaceRoot $workspace
$installed = (Get-Item -LiteralPath (Join-Path $target 'Zoo.Parser.Worker.dll')).Length -gt 100
Restore-FormalBetaParserBuild -Build $build -Target $target -WorkspaceRoot $workspace
$restored = [IO.File]::ReadAllText((Join-Path $target 'Zoo.Collector.Core.dll'))
Remove-FormalBetaBuildStage -Stage $build.Stage -WorkspaceRoot $workspace
@{oldBytes=$oldBytes;isolated=$isolated;referenceObj=$hasReferenceObj;installed=$installed;restored=$restored;stageExists=(Test-Path -LiteralPath $build.Stage)} | ConvertTo-Json -Compress | ForEach-Object { 'RESULT ' + $_ }
`);
  assert.deepEqual(report, { oldBytes: 13, isolated: true, referenceObj: true, installed: true, restored: 'previous-core', stageExists: false });
});

const lifecycleMocks = `
$global:events = [Collections.Generic.List[string]]::new()
$global:running = $true
$global:starts = 0
$global:runner = [pscustomobject]@{ ProcessId = 1234; CreationDate = [datetime]'2026-10-20'; CommandLine = 'node "fixture"' }
function Get-FormalBetaPortOwners { param([int[]]$Ports) if ($Ports -contains 4173) { 888 } }
function Get-FormalBetaServices {
  if ($global:running) { [pscustomobject]@{Runners=@($global:runner);Workers=@()} }
  else { [pscustomobject]@{Runners=@();Workers=@()} }
}
function Stop-FormalBetaServices { $global:events.Add('stop'); $global:running=$false }
`;

test('a build failure keeps the existing service and complete previous runtime untouched', windows, async t => {
  const root = await fixture(t);
  const report = await powershell(source + `
$workspace = ${quote(root)}
${previousRuntime}
${lifecycleMocks}
function New-FormalBetaParserBuild { throw 'injected-build-failure' }
function Start-FormalBetaService { $global:events.Add('start') }
try { Invoke-FormalBetaLifecycle -WorkspaceRoot $workspace -WebsitePort 4176 -PlatformPort 4183 -Restart } catch { $failure=$_.Exception.Message }
@{failure=$failure;running=$global:running;events=@($global:events);oldCore=[IO.File]::ReadAllText((Join-Path $target 'Zoo.Collector.Core.dll'))} | ConvertTo-Json -Compress | ForEach-Object { 'RESULT ' + $_ }
`);
  assert.deepEqual(report, { failure: 'injected-build-failure', running: true, events: [], oldCore: 'previous-core' });
});

test('a dependency failure is safely explained before building or stopping the existing service', windows, async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'tools/formal-beta/startup-dependencies.mjs'), `
import { startupFailureSummary } from ${JSON.stringify(pathToFileURL(join(ROOT, 'tools/formal-beta/startup-dependencies.mjs')).href)};
if (process.argv[2] === '--describe-failure') console.log(startupFailureSummary({ code: process.argv[3] }));
else { console.error('FORMAL_BETA_START_FAILED DOCKER_DAEMON_UNAVAILABLE postgres://user:fixture-secret@host'); process.exitCode = 1; }`);
  const report = await powershell(source + `
$workspace = ${quote(root)}
${previousRuntime}
${lifecycleMocks}
function New-FormalBetaParserBuild { $global:events.Add('build'); throw 'must-not-build' }
function Start-FormalBetaService { $global:events.Add('start') }
try { Invoke-FormalBetaLifecycle -WorkspaceRoot $workspace -WebsitePort 4176 -PlatformPort 4183 -Restart } catch { $failure=$_.Exception.Message }
@{failure=$failure;running=$global:running;events=@($global:events);oldCore=[IO.File]::ReadAllText((Join-Path $target 'Zoo.Collector.Core.dll'))} | ConvertTo-Json -Compress | ForEach-Object { 'RESULT ' + $_ }
`);
  assert.match(report.failure, /依赖预检失败.*DOCKER_DAEMON_UNAVAILABLE.*Linux 引擎.*现有服务未停止/);
  assert.doesNotMatch(report.failure, /fixture-secret|postgres:\/\//);
  assert.equal(report.running, true); assert.deepEqual(report.events, []); assert.equal(report.oldCore, 'previous-core');
});

test('a new service failure restores the complete previous runtime before recovering the old service', windows, async t => {
  const root = await fixture(t);
  const report = await powershell(source + `
$workspace = ${quote(root)}
${previousRuntime}
${lifecycleMocks}
function Start-FormalBetaService {
  $global:starts++
  if ($global:starts -eq 1) {
    if ((Get-Item -LiteralPath (Join-Path $target 'Zoo.Parser.Worker.dll')).Length -lt 100) { throw 'new-runtime-not-installed' }
    $global:events.Add('new-start-failed')
    throw 'injected-start-failure'
  }
  if ([IO.File]::ReadAllText((Join-Path $target 'Zoo.Collector.Core.dll')) -ne 'previous-core') { throw 'old-runtime-not-restored' }
  $global:events.Add('old-start-restored'); $global:running=$true
}
try { Invoke-FormalBetaLifecycle -WorkspaceRoot $workspace -WebsitePort 4176 -PlatformPort 4183 -Restart } catch { $failure=$_.Exception.Message }
$stages=@(Get-ChildItem -LiteralPath (Join-Path $workspace 'data/formal-beta/parser-build') -Directory)
@{failure=$failure;running=$global:running;events=@($global:events);stages=$stages.Count;oldWorker=[IO.File]::ReadAllText((Join-Path $target 'Zoo.Parser.Worker.dll'))} | ConvertTo-Json -Compress | ForEach-Object { 'RESULT ' + $_ }
`);
  assert.deepEqual(report, { failure: 'injected-start-failure', running: true, events: ['stop', 'new-start-failed', 'old-start-restored'], stages: 0, oldWorker: 'previous-worker' });
});

test('a concurrent startup is rejected before building or stopping any service', windows, async t => {
  const root = await fixture(t);
  const report = await powershell(source + `
$workspace = ${quote(root)}
${lifecycleMocks}
$directory=Join-Path $workspace 'data/formal-beta'
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$held=[IO.File]::Open((Join-Path $directory 'server-start.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
function New-FormalBetaParserBuild { $global:events.Add('build'); throw 'must-not-build' }
try {
  try { Invoke-FormalBetaLifecycle -WorkspaceRoot $workspace -WebsitePort 4176 -PlatformPort 4183 -Restart } catch { $failure=$_.Exception.Message }
} finally { $held.Dispose() }
@{failure=$failure;events=@($global:events);running=$global:running} | ConvertTo-Json -Compress | ForEach-Object { 'RESULT ' + $_ }
`);
  assert.match(report.failure, /另一个启动或重启/); assert.deepEqual(report.events, []); assert.equal(report.running, true);
});

test('a failed real runner start cleans up its orphan parser without touching other processes', windows, async t => {
  const root = await fixture(t);
  // The child stays alive for a minute unless the verified cleanup reaps it.
  await writeFile(join(root, 'tools/formal-beta/run.mjs'), `import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';
const child=spawn('dotnet',[join(import.meta.dirname,'../../tools/zoo-platform/src/Zoo.Parser.Worker/bin/Release/net10.0/Zoo.Parser.Worker.dll')],{stdio:'ignore',windowsHide:true});
writeFileSync(join(import.meta.dirname,'child.json'),JSON.stringify({pid:child.pid}));
setTimeout(()=>process.exit(7),1200);`);
  const report = await powershell(source + `
$workspace = ${quote(root)}
$target=Join-Path $workspace 'tools/zoo-platform/src/Zoo.Parser.Worker/bin/Release/net10.0'
$build=New-FormalBetaParserBuild -WorkspaceRoot $workspace
Install-FormalBetaParserBuild -Build $build -Target $target -WorkspaceRoot $workspace
try { Start-FormalBetaService -WorkspaceRoot $workspace -WebsitePort 4176 -PlatformPort 4183 -WorkerPath (Join-Path $target 'Zoo.Parser.Worker.dll') } catch { $failure=$_.Exception.Message }
$child=Get-Content -LiteralPath (Join-Path $workspace 'tools/formal-beta/child.json') -Raw | ConvertFrom-Json
$remaining=@(Get-CimInstance Win32_Process -Filter "ProcessId = $($child.pid)")
if ($remaining.Count -gt 0) {
  # Failure cleanup for the test fixture only; keep the test from leaking a worker.
  $verified=@($remaining | Where-Object { (Get-FormalBetaInvocationPath -CommandLine $_.CommandLine -Executable dotnet) -eq (Join-Path $target 'Zoo.Parser.Worker.dll').Replace('\','/') })
  foreach($item in $verified){Stop-FormalBetaVerifiedProcess -Verified $item}
}
Remove-FormalBetaBuildStage -Stage $build.Stage -WorkspaceRoot $workspace
@{failed=($null -ne $failure);remaining=$remaining.Count} | ConvertTo-Json -Compress | ForEach-Object { 'RESULT ' + $_ }
`);
  assert.deepEqual(report, { failed: true, remaining: 0 });
});
