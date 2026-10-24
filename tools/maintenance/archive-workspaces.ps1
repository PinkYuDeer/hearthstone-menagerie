[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$NodePath,
    [string]$ExternalRoot = 'C:\zoo-work',
    [switch]$RegisterTask,
    [switch]$Apply
)
$ErrorActionPreference = 'Stop'
$taskUtf8 = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $taskUtf8
[Console]::OutputEncoding = $taskUtf8
$OutputEncoding = $taskUtf8
function Assert-TaskPath([string]$Value) {
    if ($Value -notmatch '^(?:[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+[\\/])' -or $Value -match '["\r\n\x00]' -or $Value.EndsWith('\')) {
        throw 'Use fully qualified paths without quotes or control characters.'
    }
}
Assert-TaskPath $NodePath
Assert-TaskPath $ExternalRoot
$taskNode = (Resolve-Path -LiteralPath $NodePath).Path
$taskWorkspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
if ($taskWorkspace.EndsWith('-正式内测')) { $taskWorkspace = $taskWorkspace.Substring(0, $taskWorkspace.Length - '-正式内测'.Length) }
$taskArchiver = Join-Path $PSScriptRoot 'archive-work-products.mjs'
& $taskNode (Join-Path $PSScriptRoot 'check-runtime.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Archive requires a supported Node 24 runtime.' }
$taskWorkspaces = @($taskWorkspace, ($taskWorkspace + '-正式内测'))
$taskLogRoot = Join-Path $ExternalRoot 'logs/archives'
if ($Apply -and -not $RegisterTask) { New-Item -ItemType Directory -Force -Path $taskLogRoot | Out-Null }
foreach ($taskTarget in $taskWorkspaces) {
    if (-not (Test-Path -LiteralPath (Join-Path $taskTarget 'AGENTS.md') -PathType Leaf)) { throw 'Archive workspace is unavailable.' }
    $taskArgs = @($taskArchiver, '--workspace', $taskTarget, '--external-root', $ExternalRoot, '--mode', 'archive', '--days', '30')
    if ($Apply -and -not $RegisterTask) {
        $taskArgs += @('--apply', '--remove-verified-source')
        $taskLog = Join-Path $taskLogRoot ((Get-Date -Format 'yyyyMMddTHHmmssfff') + '-' + (Split-Path $taskTarget -Leaf) + '.log')
        & $taskNode @taskArgs *> $taskLog
    } else {
        & $taskNode @taskArgs --dry-run
    }
    if ($LASTEXITCODE -ne 0) { throw ('Archive failed for ' + (Split-Path $taskTarget -Leaf)) }
}
if (-not $RegisterTask) { return }
$taskName = 'Zoo-Work-Archive'
$taskExisting = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($taskExisting -and $taskExisting.Description -notlike 'Zoo verified work archive v1;*') { throw 'Refusing to overwrite an unrelated task.' }
$taskScript = $PSCommandPath
Assert-TaskPath $taskScript
$taskPowerShell = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$taskArguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $taskScript + '" -NodePath "' + $taskNode + '" -ExternalRoot "' + $ExternalRoot + '" -Apply'
[pscustomobject]@{ Task = $taskName; Execute = $taskPowerShell; Arguments = $taskArguments; Schedule = 'Daily 05:10 local'; Apply = [bool]$Apply } | ConvertTo-Json
if (-not $Apply) { Write-Output 'DRY RUN: no task registered and no source removed.'; return }
$taskUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$taskAction = New-ScheduledTaskAction -Execute $taskPowerShell -Argument $taskArguments -WorkingDirectory $taskWorkspace
$taskTrigger = New-ScheduledTaskTrigger -Daily -At '05:10'
$taskPrincipal = New-ScheduledTaskPrincipal -UserId $taskUser -LogonType Interactive -RunLevel Limited
$taskSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 4) -Hidden
Register-ScheduledTask -TaskName $taskName -Description 'Zoo verified work archive v1; 30 day inactive work products; SHA/CRC verified ZIP before removal; external logs' -Action $taskAction -Trigger $taskTrigger -Principal $taskPrincipal -Settings $taskSettings -Force | Select-Object TaskName,State
