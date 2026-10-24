[CmdletBinding()]
param(
    [string]$Destination = 'D:\zoo-backups',
    [string]$NodePath = (Get-Command node -ErrorAction Stop).Source,
    [string]$TaskName = 'Zoo-Daily-Backup',
    [string]$ConfigPath,
    [switch]$Install,
    [switch]$ReplaceExisting
)
$ErrorActionPreference = 'Stop'
$backupScript = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'backup.mjs'))
$backupDestination = [IO.Path]::GetFullPath($Destination)
$nodeExecutable = [IO.Path]::GetFullPath($NodePath)
if (!(Test-Path -LiteralPath $nodeExecutable -PathType Leaf)) { throw 'Node executable does not exist.' }
if ((Get-TimeZone).Id -ne 'Pacific Standard Time') {
    throw 'Host timezone differs from America/Los_Angeles. Resolve the schedule timezone before installing; host timezone was not changed.'
}
function Quote-TaskArgument([string]$Value) {
    if ($Value -match '["\r\n\x00]' -or $Value.EndsWith('\')) { throw 'Unsupported scheduled-task argument.' }
    return '"' + $Value + '"'
}
$actionArguments = (Quote-TaskArgument $backupScript) + ' --destination ' + (Quote-TaskArgument $backupDestination)
if ($ConfigPath) {
    $absoluteConfig = [IO.Path]::GetFullPath($ConfigPath)
    if (!(Test-Path -LiteralPath $absoluteConfig -PathType Leaf)) { throw 'Backup config does not exist.' }
    $actionArguments += ' --config ' + (Quote-TaskArgument $absoluteConfig)
}
# Let the Node tool perform its complete path/source guard before registering anything.
& $nodeExecutable $backupScript --destination $backupDestination @($(if ($ConfigPath) { '--config'; $absoluteConfig })) --dry-run
if ($LASTEXITCODE -ne 0) { throw 'Backup preflight failed; task was not installed.' }
$existingTask = Get-ScheduledTask -TaskName $TaskName -TaskPath '\' -ErrorAction SilentlyContinue
if ($existingTask) {
    if ($existingTask.Description -notlike 'zoo-online-backup-v1;*' -or $existingTask.Actions.Count -ne 1 -or $existingTask.Actions[0].Arguments -notlike ('*' + $backupScript + '*')) {
        throw 'An unrelated task already uses this name. No task was changed.'
    }
    if (!$ReplaceExisting) { throw 'A managed task already exists. Inspect it; use -ReplaceExisting explicitly to update it after export.' }
}
$currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
[pscustomobject]@{
    TaskName = $TaskName; Execute = $nodeExecutable; Arguments = $actionArguments
    Schedule = 'Daily 04:00 America/Los_Angeles (host Pacific Standard Time; DST follows host)'
    User = $currentUser; LogonType = 'Interactive'; Installing = [bool]$Install
    Availability = 'Requires signed-in user and Docker running; StartWhenAvailable catches missed runs. A powered-off or signed-out host cannot guarantee a 24-hour recovery point.'
} | Format-List
if (!$Install) { Write-Output 'Preview only. Add -Install to register this concrete task.'; return }
if ($existingTask) {
    $taskBackupFolder = Join-Path $backupDestination 'task-config-backups'
    New-Item -ItemType Directory -Path $taskBackupFolder -Force | Out-Null
    $taskBackupFile = Join-Path $taskBackupFolder ((Get-Date -Format 'yyyyMMddTHHmmssfff') + '-' + [Guid]::NewGuid().ToString('N') + '.xml')
    Export-ScheduledTask -TaskName $TaskName -TaskPath '\' | Set-Content -LiteralPath $taskBackupFile -Encoding utf8
    Write-Output ('Previous task exported: ' + $taskBackupFile)
}
$action = New-ScheduledTaskAction -Execute $nodeExecutable -Argument $actionArguments -WorkingDirectory ([IO.Path]::GetDirectoryName($backupScript))
$trigger = New-ScheduledTaskTrigger -Daily -At '04:00'
# An offset-free StartBoundary follows host local wall time across DST changes.
$trigger.StartBoundary = [DateTime]::Today.AddHours(4).ToString("yyyy-MM-dd'T'HH:mm:ss")
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited
$definition = New-ScheduledTask -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'zoo-online-backup-v1; daily SQLite VACUUM INTO, attachments, PostgreSQL custom archive; local 04:00'
Register-ScheduledTask -TaskName $TaskName -TaskPath '\' -InputObject $definition -Force:$ReplaceExisting | Select-Object TaskName,State
