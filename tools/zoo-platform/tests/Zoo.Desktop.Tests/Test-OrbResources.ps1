[CmdletBinding()]
param(
    [string]$DesktopPath = (Join-Path $PSScriptRoot '../../src/Zoo.Desktop/bin/Release/net10.0/Zoo.Desktop.exe'),
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '../../../../outputs/formal-beta/ocean-orb-resources')
)
$ErrorActionPreference = 'Stop'
$output = [IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Path $output -Force | Out-Null
$reports = @()
foreach ($scene in @('overlay-idle', 'overlay-attention')) {
    $start = [Diagnostics.ProcessStartInfo]::new([IO.Path]::GetFullPath($DesktopPath))
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    foreach ($argument in @('--overlay', '--smoke-ui', '--preview-scene', $scene, '--preview-animate', '--preview-duration', '14',
        '--data-dir', (Join-Path $output ('state-' + $scene)), '--screenshot', (Join-Path $output ($scene + '.png')),
        '--preview-report', (Join-Path $output ($scene + '.json')))) { $start.ArgumentList.Add($argument) }
    $child = [Diagnostics.Process]::Start($start)
    try {
        Start-Sleep -Seconds 3
        $child.Refresh()
        $cpu = $child.TotalProcessorTime.TotalSeconds
        $watch = [Diagnostics.Stopwatch]::StartNew()
        $samples = @()
        for ($i = 0; $i -lt 8; $i++) {
            Start-Sleep -Seconds 1
            $child.Refresh()
            $samples += [ordered]@{ workingSetMiB = $child.WorkingSet64 / 1MB; privateMiB = $child.PrivateMemorySize64 / 1MB }
        }
        $percent = 100 * ($child.TotalProcessorTime.TotalSeconds - $cpu) / $watch.Elapsed.TotalSeconds
        if (-not $child.WaitForExit(6000) -or $child.ExitCode -ne 0) { throw 'Isolated animated preview did not finish.' }
        $report = Get-Content -LiteralPath (Join-Path $output ($scene + '.json')) -Raw | ConvertFrom-Json
        if (-not $report.passed) { throw "Animated UI checks failed: $scene" }
        $first = Get-FileHash -LiteralPath (Join-Path $output ($scene + '.first.png')) -Algorithm SHA256
        $last = Get-FileHash -LiteralPath (Join-Path $output ($scene + '.png')) -Algorithm SHA256
        if ($first.Hash -eq $last.Hash) { throw 'Animated preview did not change.' }
        $reports += [ordered]@{ scene = $scene; cpuPercentOneCore = [math]::Round($percent, 3);
            peakWorkingSetMiB = [math]::Round(($samples.workingSetMiB | Measure-Object -Maximum).Maximum, 2);
            peakPrivateMiB = [math]::Round(($samples.privateMiB | Measure-Object -Maximum).Maximum, 2);
            animatedFramesDiffer = $true; isolatedFromAccountAndAgent = $true }
    } finally {
        if (-not $child.HasExited) { $child.Kill(); $child.WaitForExit() }
        $child.Dispose()
    }
}
$reports | ConvertTo-Json | Tee-Object -FilePath (Join-Path $output 'resources.json')
