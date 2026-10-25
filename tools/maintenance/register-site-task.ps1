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
$taskSupervisorPath = Join-Path $taskConfig.workspace 'tools/maintenance/supervise-site.mjs'
foreach ($taskAbsolute in @($taskConfig.node, $taskConfig.workspace, $taskSupervisorPath)) {
  if (-not (Test-QualifiedTaskPath $taskAbsolute)) { throw 'Task paths must be fully qualified, without quotes.' }
}
& $taskConfig.node $taskSupervisorPath --config $taskConfigPath --check
if ($LASTEXITCODE -ne 0) { throw 'Supervisor configuration preflight failed.' }
$taskUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$taskArguments = '"' + $taskSupervisorPath + '" --config "' + $taskConfigPath + '"'
$taskDescription = 'Zoo managed site supervisor v1; own child only; external rotating logs; ' + $taskExpectedSite
$taskExisting = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($taskExisting -and -not $taskExisting.Description.StartsWith('Zoo managed site supervisor v1;')) { throw 'Refusing to overwrite an unrelated task.' }
[pscustomobject]@{ TaskName = $TaskName; Node = $taskConfig.node; Arguments = $taskArguments; User = $taskUser; Trigger = 'At user logon'; Apply = [bool]$Apply } | ConvertTo-Json
if (-not $Apply) { Write-Output 'DRY RUN: no task registered or service started.'; exit 0 }
$taskAction = New-ScheduledTaskAction -Execute $taskConfig.node -Argument $taskArguments -WorkingDirectory $taskConfig.workspace
$taskTrigger = New-ScheduledTaskTrigger -AtLogOn -User $taskUser
$taskPrincipal = New-ScheduledTaskPrincipal -UserId $taskUser -LogonType Interactive -RunLevel Limited
$taskSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Hidden
Register-ScheduledTask -TaskName $TaskName -Description $taskDescription -Action $taskAction -Trigger $taskTrigger -Principal $taskPrincipal -Settings $taskSettings -Force | Select-Object TaskName,State
Write-Output 'Registered for user logon. The current service was not stopped or started.'
