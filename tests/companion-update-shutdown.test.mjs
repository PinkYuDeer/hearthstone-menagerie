import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { workPath } from '../tools/maintenance/work-root.mjs';

test('publisher resolves the installed data scope, requests graceful shutdown before fallback and bounds its helper',
  { skip: process.platform !== 'win32', timeout: 30000 }, async t => {
    const root = workPath('tmp', 'companion-update-shutdown');
    await mkdir(root, { recursive: true });
    const fixture = await mkdtemp(join(root, 'case-'));
    t.after(() => rm(fixture, { recursive: true, force: true }));
    const driver = join(fixture, 'check.ps1');
    await writeFile(driver, String.raw`param([string]$Publisher, [string]$Root)
$ErrorActionPreference = 'Stop'
$tokens=$null; $errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($Publisher,[ref]$tokens,[ref]$errors)
if ($errors.Count -gt 0) { throw 'Publisher syntax errors' }
foreach ($name in @('Request-PackageUpdateShutdown','Stop-PackageProcesses')) {
    $function=$ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name},$true)
    if (@($function).Count -ne 1) { throw ('Missing function '+$name) }
    . ([ScriptBlock]::Create($function[0].Extent.Text))
}
function Check([bool]$value,[string]$message) { if (-not $value) { throw $message } }
$package=Join-Path $Root 'package'
New-Item -ItemType Directory -Path (Join-Path $package 'app') -Force | Out-Null
Set-Content -LiteralPath (Join-Path $package 'app/Zoo.Agent.exe') -Value 'unexecuted fixture'
@{dataDirectory='../state with spaces'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $package 'Zoo.config.json')
$script:mode='success'; $script:calls=[Collections.Generic.List[object]]::new()
$script:live=@{90001='Zoo.Agent';90002='Zoo.Desktop';90003='unrelated'}
$script:stops=[Collections.Generic.List[int]]::new(); $script:events=[Collections.Generic.List[string]]::new()
function Invoke-UpdateShutdownProcess([string]$Agent,[string]$PackagePath,[string[]]$Arguments,[int]$TimeoutMs) {
    $script:calls.Add([pscustomobject]@{agent=$Agent;path=$PackagePath;arguments=$Arguments;timeout=$TimeoutMs})
    $script:events.Add('ipc')
    if ($script:mode -eq 'legacy' -and $Arguments[0] -eq '--request-shutdown-for-update') { return 1 }
    if ($script:mode -eq 'timeout') { return -1 }
    $script:live.Remove(90001)
    return 0
}
function Get-PackageLockers([string]$Path) { return @(90001,90002,90003) }
function Get-Process { param([int]$Id,[string]$ErrorAction)
    if ($script:live.ContainsKey($Id)) { return [pscustomobject]@{Id=$Id;ProcessName=$script:live[$Id]} }
}
function Stop-Process { param([int[]]$Id,[switch]$Force,[string]$ErrorAction)
    foreach ($value in $Id) { $script:stops.Add($value); $script:events.Add('kill'); $script:live.Remove($value) }
}
function Start-Sleep { param([int]$Milliseconds) }
Stop-PackageProcesses $package
Check ($script:events[0] -eq 'ipc') 'Processes were force-stopped before IPC'
Check ($script:stops.Count -eq 1 -and $script:stops[0] -eq 90002) 'Gracefully stopped Agent or unrelated process was killed'
Check $script:relaunchCompanion 'A running package was not marked for relaunch'
$call=$script:calls[0]
Check ($call.agent -eq (Join-Path $package 'app/Zoo.Agent.exe')) 'Wrong installed Agent selected'
Check ($call.arguments[0] -eq '--request-shutdown-for-update' -and $call.arguments[1] -eq '--data-dir' -and
    $call.arguments[2] -eq [IO.Path]::GetFullPath((Join-Path $package '../state with spaces'))) 'Root configured relative dataDirectory was not passed as a single absolute argument'
Check ($call.timeout -gt 0 -and $call.timeout -le 10000) 'Helper exceeded the ten-second shared deadline'
$script:mode='legacy'; $script:calls.Clear()
Request-PackageUpdateShutdown $package ([Diagnostics.Stopwatch]::StartNew())
Check ($script:calls.Count -eq 2 -and $script:calls[1].arguments[0] -eq '--ipc' -and
    $script:calls[1].arguments[1] -eq 'shutdownForUpdate') 'Older installed Agent did not get compatible update IPC'
Check ($script:calls[1].timeout -le $script:calls[0].timeout) 'Legacy retry reset the shared deadline'
$script:mode='timeout'; $script:calls.Clear()
Request-PackageUpdateShutdown $package ([Diagnostics.Stopwatch]::StartNew())
Check ($script:calls.Count -eq 1) 'Timed-out helper was retried with another deadline'
@{} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $package 'Zoo.config.json')
@{serverUrl='https://fixture.invalid'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $package 'app/deployment.json')
$script:mode='success'; $script:calls.Clear()
Request-PackageUpdateShutdown $package ([Diagnostics.Stopwatch]::StartNew())
Check ($script:calls[0].arguments[1] -eq '--fixed-server' -and $script:calls[0].arguments[2] -eq 'https://fixture.invalid') 'Deployment-scoped default data directory was lost'
Set-Content -LiteralPath (Join-Path $package 'Zoo.config.json') -Value '{broken'
$script:live=@{90001='Zoo.Agent';90002='Zoo.Desktop';90003='unrelated'}; $script:stops.Clear()
Stop-PackageProcesses $package
Check ($script:stops.Count -eq 2 -and $script:stops.Contains(90001) -and $script:stops.Contains(90002) -and
    -not $script:stops.Contains(90003)) 'Invalid configuration bypassed the bounded package-only fallback'
Write-Output 'UPDATE_SHUTDOWN_CONTRACT_PASSED'
`);
    const { stdout } = await promisify(execFile)('pwsh', ['-NoProfile', '-File', driver,
      '-Publisher', resolve('tools/zoo-platform/publish-windows.ps1'), '-Root', fixture],
    { windowsHide: true, timeout: 25000, maxBuffer: 1024 * 1024 });
    assert.match(stdout, /UPDATE_SHUTDOWN_CONTRACT_PASSED/);
  });
