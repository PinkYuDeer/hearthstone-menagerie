[CmdletBinding()]
param(
    [string]$DesktopPath,
    [string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$workRootModule = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../../tools/maintenance/work-root.mjs'))
$workRoot = & 'C:\Program Files\nodejs\node.exe' --input-type=module -e "import { pathToFileURL } from 'node:url'; const { workRoot } = await import(pathToFileURL(process.argv[1])); console.log(workRoot());" $workRootModule
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($workRoot)) { throw '无法解析共享构建目录。' }
if (-not $DesktopPath) { $DesktopPath = Join-Path $workRoot 'builds/collector/app/Zoo.Desktop.exe' }
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $workRoot 'logs/desktop-lifecycle' }
$desktop = [IO.Path]::GetFullPath($DesktopPath)
$output = [IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Path $output -Force | Out-Null
function Invoke-IsolatedWindow([string[]]$Arguments) {
    $startInfo = [Diagnostics.ProcessStartInfo]::new($desktop)
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    foreach ($argument in $Arguments) { $startInfo.ArgumentList.Add($argument) }
    $process = [Diagnostics.Process]::Start($startInfo)
    try {
        if (-not $process.WaitForExit(15000)) { $process.Kill(); throw 'Isolated window did not exit.' }
        if ($process.ExitCode -ne 0) { throw 'Isolated window failed.' }
    } finally { $process.Dispose() }
}
$trayReport = Join-Path $output 'tray-lifecycle.json'
Invoke-IsolatedWindow @('--smoke-ui','--preview-scene','loading','--data-dir',(Join-Path $output 'state-tray'),'--smoke-tray-report',$trayReport)
$tray = Get-Content -LiteralPath $trayReport -Raw | ConvertFrom-Json
if (-not ($tray.closeRequestsSafeExit -and $tray.trayAvailableUntilShutdown -and $tray.restoreShowsMainWindow -and $tray.explicitShutdown -and $tray.windowHasWebsiteIcon)) {
    throw 'Tray lifecycle checks failed.'
}
$expectedExitChecks = @('windowAndTrayExitDisabledWhileStopping','restoreCannotEnableControlsWhileStopping',
    'concurrentExitCannotStartAnotherStop','failedStopRestoresControlsWithoutShutdown',
    'failedMigrationKeepsPreviouslyDisabledWindow','failedShutdownRestoresControls','successfulExitKeepsControlsDisabled',
    'completedExitCannotRestoreWindow','completedExitCannotStartAnotherStop')
foreach ($check in $expectedExitChecks) {
    if ($tray.exitSafety.$check -ne $true) { throw "Tray exit safety check failed: $check" }
}
$token = [Guid]::NewGuid().ToString('N')
$target = [IO.Path]::GetFullPath((Join-Path $output 'state-migration-ready')).TrimEnd('\')
Add-Type -Path ([IO.Path]::ChangeExtension($desktop,'.dll'))
$ready = [Zoo.Desktop.DataDirectoryMigration]::CreateRestartReadyEvent($token,$target)
try {
    $handshakeReport = Join-Path $output 'restart-window.json'
    Invoke-IsolatedWindow @('--smoke-ui','--preview-scene','loading','--data-dir',$target,'--data-directory-restart-token',$token,'--data-directory-restart-target',$target,'--preview-report',$handshakeReport)
    $handshake = Get-Content -LiteralPath $handshakeReport -Raw | ConvertFrom-Json
    if (-not $handshake.passed) { throw 'Actual window restart assertions failed.' }
    if (-not $ready.WaitOne(0)) { throw 'Actual main window did not acknowledge the selected migration target.' }
    [ordered]@{ trayPassed = $true; actualWindowRestartAcknowledged = $true; previewCannotStartAgent = -not (Test-Path -LiteralPath (Join-Path $target 'agent.lock')) } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output 'lifecycle.json') -Encoding utf8
} finally { $ready.Dispose() }
Write-Output 'LIFECYCLE_VERIFIED: close requests safe exit, tray remains until shutdown, actual replacement window acknowledges target.'
