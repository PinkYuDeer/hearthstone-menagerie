[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$DesktopExecutable,
    [Parameter(Mandatory)][string]$AgentExecutable,
    [Parameter(Mandatory)][string]$DataDirectory,
    [Parameter(Mandatory)][string]$ReportPath,
    [string]$Name = 'candidate',
    [int]$WarmupSeconds = 8,
    [int]$SampleSeconds = 20,
    [switch]$GpuRendering,
    [switch]$MainWindow,
    [switch]$AgentOnly
)
$ErrorActionPreference = 'Stop'
function Start-MeasuredProcess([string]$Executable, [string[]]$ProcessArguments, [bool]$Background) {
    $start = [Diagnostics.ProcessStartInfo]::new([IO.Path]::GetFullPath($Executable))
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    if ($Background) { $start.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden }
    foreach ($argument in $ProcessArguments) { $start.ArgumentList.Add($argument) }
    return [Diagnostics.Process]::Start($start)
}
function Summary($Samples, [string]$Property) {
    $numbers = @($Samples | ForEach-Object { [double]$_.$Property } | Sort-Object)
    return [ordered]@{ median = [math]::Round($numbers[[int][math]::Floor($numbers.Count / 2)], 2); peak = [math]::Round($numbers[-1], 2) }
}
$dataPath = [IO.Path]::GetFullPath($DataDirectory)
$agent = $null
$desktop = $null
try {
    $agent = Start-MeasuredProcess $AgentExecutable @('--headless', '--data-dir', $dataPath) $true
    Start-Sleep -Seconds 2
    $uiArguments = @('--data-dir', $dataPath)
    if (-not $MainWindow) { $uiArguments += '--overlay' }
    if ($GpuRendering) { $uiArguments += '--gpu-rendering' }
    if (-not $AgentOnly) { $desktop = Start-MeasuredProcess $DesktopExecutable $uiArguments $false }
    Start-Sleep -Seconds $WarmupSeconds
    $agent.Refresh(); if ($null -ne $desktop) { $desktop.Refresh() }
    $agentCpu = $agent.TotalProcessorTime.TotalSeconds
    $desktopCpu = $(if ($null -ne $desktop) { $desktop.TotalProcessorTime.TotalSeconds } else { 0 })
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $agentSamples = @(); $desktopSamples = @()
    for ($i = 0; $i -lt $SampleSeconds; $i++) {
        Start-Sleep -Seconds 1
        $agent.Refresh(); if ($null -ne $desktop) { $desktop.Refresh() }
        $agentSamples += [ordered]@{ workingSetMiB = $agent.WorkingSet64 / 1MB; privateMiB = $agent.PrivateMemorySize64 / 1MB }
        $desktopSamples += $(if ($null -ne $desktop) { [ordered]@{ workingSetMiB = $desktop.WorkingSet64 / 1MB; privateMiB = $desktop.PrivateMemorySize64 / 1MB } } else { [ordered]@{ workingSetMiB = 0; privateMiB = 0 } })
    }
    $elapsed = $watch.Elapsed.TotalSeconds
    $agentCpu = 100 * ($agent.TotalProcessorTime.TotalSeconds - $agentCpu) / $elapsed
    $desktopCpu = $(if ($null -ne $desktop) { 100 * ($desktop.TotalProcessorTime.TotalSeconds - $desktopCpu) / $elapsed } else { 0 })
    $report = [ordered]@{
        name = $Name; measuredAt = [DateTimeOffset]::Now.ToString('O'); machine = [Environment]::MachineName
        logicalProcessors = [Environment]::ProcessorCount; os = [Runtime.InteropServices.RuntimeInformation]::OSDescription
        scenario = $(if ($AgentOnly) { 'unpaired idle Agent only; capture disabled' } elseif ($MainWindow) { 'visible main + unpaired idle Agent; capture disabled' } else { 'visible overlay + unpaired idle Agent; capture disabled' })
        desktopExecutable = $(if ($AgentOnly) { $null } else { [IO.Path]::GetFullPath($DesktopExecutable) }); desktopPid = $(if ($null -ne $desktop) { $desktop.Id } else { $null }); agentPid = $agent.Id
        warmupSeconds = $WarmupSeconds; elapsedSeconds = [math]::Round($elapsed, 2)
        cpuDefinition = 'sum of user+system process CPU seconds / wall seconds; 100% is one full core'
        agent = [ordered]@{ workingSetMiB = (Summary $agentSamples workingSetMiB); privateMiB = (Summary $agentSamples privateMiB); cpuPercentOneCore = [math]::Round($agentCpu, 3) }
        desktop = [ordered]@{ workingSetMiB = (Summary $desktopSamples workingSetMiB); privateMiB = (Summary $desktopSamples privateMiB); cpuPercentOneCore = [math]::Round($desktopCpu, 3) }
        combined = [ordered]@{
            workingSetMedianMiB = [math]::Round((Summary $agentSamples workingSetMiB).median + (Summary $desktopSamples workingSetMiB).median, 2)
            privateMedianMiB = [math]::Round((Summary $agentSamples privateMiB).median + (Summary $desktopSamples privateMiB).median, 2)
            cpuPercentOneCore = [math]::Round($agentCpu + $desktopCpu, 3)
        }
    }
    $destination = [IO.Path]::GetFullPath($ReportPath)
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination)) | Out-Null
    $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $destination -Encoding UTF8
    $report | ConvertTo-Json -Depth 6
}
finally {
    if ($null -ne $desktop -and -not $desktop.HasExited) {
        $desktop.CloseMainWindow() | Out-Null
        if (-not $desktop.WaitForExit(3000)) { $desktop.Kill(); $desktop.WaitForExit(3000) | Out-Null }
    }
    if ($null -ne $agent -and -not $agent.HasExited) {
        & $AgentExecutable --ipc shutdown --data-dir $dataPath | Out-Null
        if (-not $agent.WaitForExit(3000)) { throw 'Isolated measurement Agent did not shut down.' }
    }
}
