[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$DesktopPath,
    [Parameter(Mandatory)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$desktop = [IO.Path]::GetFullPath($DesktopPath)
$output = [IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Path $output -Force | Out-Null
$run = Join-Path $output ([Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $run | Out-Null
$state = Join-Path $run 'data'
$processes = [Collections.Generic.List[Diagnostics.Process]]::new()
function Start-Overlay([string]$Name, [int]$Duration) {
    $start = [Diagnostics.ProcessStartInfo]::new($desktop)
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    foreach ($argument in @('--overlay', '--smoke-ui', '--preview-scene', 'overlay-idle',
        '--data-dir', $state, '--preview-duration', [string]$Duration,
        '--preview-report', (Join-Path $run ($Name + '.json')))) {
        $start.ArgumentList.Add($argument)
    }
    $process = [Diagnostics.Process]::Start($start)
    $processes.Add($process)
    return $process
}
try {
    $contenders = @(for ($index = 0; $index -lt 8; $index++) { Start-Overlay ('concurrent-' + $index) 20 })
    $deadline = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Milliseconds 100
        $alive = @($contenders | Where-Object { -not $_.HasExited })
    } while ($alive.Count -gt 1 -and $deadline.ElapsedMilliseconds -lt 10000)
    if ($alive.Count -ne 1) { throw "Expected one overlay process, found $($alive.Count)." }
    foreach ($duplicate in $contenders | Where-Object HasExited) {
        if ($duplicate.ExitCode -ne 0) { throw 'A duplicate overlay failed instead of exiting cleanly.' }
    }
    if (-not $alive[0].WaitForExit(25000) -or $alive[0].ExitCode -ne 0) { throw 'The primary overlay did not close normally.' }
    $reports = @(Get-ChildItem -LiteralPath $run -Filter 'concurrent-*.json' -File)
    if ($reports.Count -ne 1 -or -not (Get-Content -LiteralPath $reports[0].FullName -Raw | ConvertFrom-Json).passed) {
        throw 'Expected exactly one successful real overlay UI report.'
    }
    $reopened = Start-Overlay 'reopened' 2
    if (-not $reopened.WaitForExit(15000) -or $reopened.ExitCode -ne 0 -or
        -not (Get-Content -LiteralPath (Join-Path $run 'reopened.json') -Raw | ConvertFrom-Json).passed) {
        throw 'The overlay could not reopen after closing.'
    }
    Write-Output 'PASS: eight simultaneous Desktop launches produced one overlay; duplicate processes exited cleanly; close and reopen passed.'
    Write-Output "UI evidence: $run"
}
finally {
    foreach ($process in $processes) {
        if (-not $process.HasExited) { $process.Kill(); [void]$process.WaitForExit(5000) }
        $process.Dispose()
    }
}
