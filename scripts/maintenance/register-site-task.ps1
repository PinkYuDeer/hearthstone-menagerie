param(
  [Parameter(Mandatory = $true)][string]$Config,
  [ValidateSet('Zoo-Main-Site','Zoo-Beta-Site')][Parameter(Mandatory = $true)][string]$TaskName,
  [switch]$Apply
)
$ErrorActionPreference = 'Stop'
function Test-QualifiedTaskPath([string]$Value) {
  return $Value -match '^(?:[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+[\\/])' -and -not $Value.Contains('"')
}
if (-not (Test-QualifiedTaskPath $Config)) { throw 'Config must be a fully qualified path without quotes.' }
$taskConfigPath = (Resolve-Path -LiteralPath $Config).Path
$taskConfig = Get-Content -LiteralPath $taskConfigPath -Encoding UTF8 -Raw | ConvertFrom-Json
$taskExpectedSite = if ($TaskName -eq 'Zoo-Main-Site') { 'main' } else { 'beta' }
if ($taskConfig.site -ne $taskExpectedSite) { throw 'Task name and configured site differ.' }
. (Join-Path $PSScriptRoot '../companion/paths.ps1')
$taskSupervisorPath = Join-Path $zooPaths.scriptsRoot 'maintenance/supervise-site.mjs'
$taskLauncherPath = Join-Path $zooPaths.scriptsRoot 'maintenance/run-site-task.mjs'
if ([IO.Path]::GetFullPath($taskConfig.workspace) -ne [IO.Path]::GetFullPath($zooPaths.repositoryRoot)) { throw 'Run the registration script from the configured workspace.' }
foreach ($taskAbsolute in @($taskConfig.node, $taskConfig.workspace, $taskSupervisorPath, $taskLauncherPath)) {
  if (-not (Test-QualifiedTaskPath $taskAbsolute)) { throw 'Task paths must be fully qualified, without quotes.' }
}
if (-not (Test-Path -LiteralPath $taskLauncherPath -PathType Leaf)) { throw 'Site task launcher is missing.' }
& $taskConfig.node $taskSupervisorPath --config $taskConfigPath --check
if ($LASTEXITCODE -ne 0) { throw 'Supervisor configuration preflight failed.' }
$taskUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$taskArguments = '"' + $taskLauncherPath + '" --config "' + $taskConfigPath + '"'
$taskDescription = 'Zoo managed site supervisor v1; own child only; external rotating logs; ' + $taskExpectedSite
$taskExisting = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($taskExisting -and -not $taskExisting.Description.StartsWith('Zoo managed site supervisor v1;')) { throw 'Refusing to overwrite an unrelated task.' }
$taskRecovery = @{ RestartCount = 5; RestartIntervalSeconds = 60; ExecutionTimeLimitSeconds = 0; MultipleInstances = 'IgnoreNew' }
[pscustomobject]@{ TaskName = $TaskName; Node = $taskConfig.node; Arguments = $taskArguments; User = $taskUser; Trigger = 'At user logon'; Recovery = $taskRecovery; Apply = [bool]$Apply } | ConvertTo-Json
if (-not $Apply) { Write-Output 'DRY RUN: no task registered or service started.'; exit 0 }
$taskAction = New-ScheduledTaskAction -Execute $taskConfig.node -Argument $taskArguments -WorkingDirectory $taskConfig.workspace
$taskTrigger = New-ScheduledTaskTrigger -AtLogOn -User $taskUser
$taskPrincipal = New-ScheduledTaskPrincipal -UserId $taskUser -LogonType Interactive -RunLevel Limited
$taskSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount $taskRecovery.RestartCount -RestartInterval (New-TimeSpan -Seconds $taskRecovery.RestartIntervalSeconds) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Hidden
Register-ScheduledTask -TaskName $TaskName -Description $taskDescription -Action $taskAction -Trigger $taskTrigger -Principal $taskPrincipal -Settings $taskSettings -Force | Out-Null
$taskRegistered = Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
$taskActualSettings = $taskRegistered.Settings
if ($taskActualSettings.RestartCount -ne $taskRecovery.RestartCount -or
    [System.Xml.XmlConvert]::ToTimeSpan($taskActualSettings.RestartInterval).TotalSeconds -ne $taskRecovery.RestartIntervalSeconds -or
    [System.Xml.XmlConvert]::ToTimeSpan($taskActualSettings.ExecutionTimeLimit) -ne [TimeSpan]::Zero -or
    [int]$taskActualSettings.MultipleInstances -ne 2 -or -not $taskActualSettings.StartWhenAvailable) {
  throw 'Registered task recovery settings differ from the requested policy. Inspect the task before relying on automatic restart.'
}
$taskRegistered | Select-Object TaskName,State
Write-Output 'Verified recovery policy settings: native Windows restart is not guaranteed for every trigger; the Node launcher retries nonzero supervisor exits after 60 seconds, up to 5 times. No execution time limit; no overlapping instances.'
Write-Output 'Registered for user logon. The current service was not stopped or started.'
