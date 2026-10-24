[CmdletBinding()]
param(
    [string]$DesktopPath = (Join-Path $PSScriptRoot '../../src/Zoo.Desktop/bin/Release/net10.0/Zoo.Desktop.exe'),
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '../../../../outputs/companion-close-choice')
)
$ErrorActionPreference = 'Stop'
$desktop = [IO.Path]::GetFullPath($DesktopPath)
$output = [IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Path $output -Force | Out-Null
$run = Join-Path $output ([Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $run | Out-Null
$report = Join-Path $run 'close-choice.json'
$startInfo = [Diagnostics.ProcessStartInfo]::new($desktop)
$startInfo.UseShellExecute = $false
$startInfo.CreateNoWindow = $true
$startInfo.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
foreach ($argument in @('--smoke-ui','--preview-scene','loading','--data-dir',(Join-Path $run 'state'),'--smoke-close-choice-report',$report)) {
    $startInfo.ArgumentList.Add($argument)
}
$process = [Diagnostics.Process]::Start($startInfo)
try {
    if (-not $process.WaitForExit(15000)) { $process.Kill(); throw 'Isolated close-choice preview timed out.' }
    if ($process.ExitCode -ne 0) { throw 'Isolated close-choice preview failed.' }
} finally { $process.Dispose() }
$result = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
if ($result.error) { throw $result.error }
$expected = @('repeatedCloseKeepsOneDialog','dialogCloseCancelsWithoutRemembering','minimizeLeavesAgentAndTrayRunning',
    'saveFailureKeepsChoiceVisible','cancelButtonDoesNotRememberOrStop','rememberExitPersistsInProfile',
    'trayRestoreShowsMainWindow','rememberMinimizePersistsInProfile','rememberedMinimizeSkipsDialog',
    'exitWaitsForStopAndIgnoresRepeatedClose','stopFailureRestoresMainWindowAndTray','rememberedExitSkipsDialog',
    'explicitExitDismissesPendingDialog','updateRestartDoesNotAskAgain','dataMigrationDoesNotAskAgain',
    'OSShutdownDoesNotAskAgain','ApplicationShutdownDoesNotAskAgain')
foreach ($check in $expected) {
    if ($result.checks.$check -ne $true) { throw "Close-choice check failed: $check" }
}
if (-not (Test-Path -LiteralPath ([IO.Path]::ChangeExtension($report,'.png')))) { throw 'Dialog screenshot was not produced.' }
Write-Output "PASS $($expected.Count) close-choice UI checks. Report and screenshot: $run"
