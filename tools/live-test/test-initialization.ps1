[CmdletBinding()]
param([string]$OutputDirectory = 'outputs/locked-hand-2026-10-20/initialization-http')
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$output = [IO.Path]::GetFullPath((Join-Path $taskRoot $OutputDirectory))
$prefix = [IO.Path]::GetFullPath((Join-Path $taskRoot 'outputs')).TrimEnd('\') + '\'
if (-not $output.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $output)) {
    throw '初始化验收需要outputs下新的独立目录。'
}
$candidate = Join-Path $taskRoot 'data/live-test/update-candidate'
New-Item -ItemType Directory -Path $output | Out-Null
$fixture = Join-Path $output 'installation'
New-Item -ItemType Directory -Path $fixture | Out-Null
Copy-Item -LiteralPath (Join-Path $candidate 'app') -Destination $fixture -Recurse
Copy-Item -LiteralPath (Join-Path $candidate 'Zoo.exe') -Destination $fixture
@{dataDirectory = (Join-Path $output 'unused-data')} | ConvertTo-Json | Set-Content (Join-Path $fixture 'Zoo.config.json') -Encoding utf8
$results = @()
foreach ($scenario in @('login','update','failed')) {
    $data = Join-Path $output ('state-' + $scenario)
    if ($scenario -eq 'update') {
        # Current UI with the original signed 0.1.1 metadata exercises its
        # response to a real newer server release. No user account is copied.
        Copy-Item -LiteralPath (Join-Path $taskRoot 'tools/zoo-platform/artifacts/dist/app/update-installed.json') -Destination (Join-Path $fixture 'app/update-installed.json') -Force
    }
    if ($scenario -eq 'failed') {
        $deploymentFile = Join-Path $fixture 'app/deployment.json'
        $deployment = Get-Content -LiteralPath $deploymentFile -Raw | ConvertFrom-Json
        # Bind a free loopback port without accepting HTTP: the update check
        # must cancel within its eight-second request budget.
        $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
        $listener.Start()
        $deployment.serverUrl = 'http://127.0.0.1:' + $listener.LocalEndpoint.Port
        $deployment | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $deploymentFile -Encoding utf8
    }
    $report = Join-Path $output ($scenario + '.json')
    $start = [Diagnostics.ProcessStartInfo]::new((Join-Path $fixture 'app/Zoo.Desktop.exe'))
    $start.UseShellExecute = $false; $start.CreateNoWindow = $true; $start.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    foreach ($argument in @('--smoke-ui','--data-dir',$data,'--initialization-report',$report,'--expect-initialization',$scenario)) { $start.ArgumentList.Add($argument) }
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $process = [Diagnostics.Process]::Start($start)
    try {
        if (-not $process.WaitForExit(25000)) { $process.Kill(); throw "初始化验收超时：$scenario" }
        if ($process.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $report)) { throw "初始化验收失败：$scenario" }
        $result = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
        if (-not $result.passed) { throw ($result | ConvertTo-Json -Depth 4) }
        if ($scenario -eq 'failed' -and $watch.Elapsed.TotalSeconds -gt 18) { throw '启动版本请求未按时取消。' }
        $results += [pscustomobject]@{scenario=$scenario; passed=$true; seconds=[Math]::Round($watch.Elapsed.TotalSeconds,2)}
    }
    finally {
        $process.Dispose()
        if ($listener) { $listener.Stop(); $listener = $null }
        # Only this scenario's fresh, account-free Agent is stopped via IPC.
        foreach ($operation in @('stop','shutdown')) {
            & (Join-Path $fixture 'app/Zoo.Agent.exe') --data-dir $data --ipc $operation *> (Join-Path $output ($scenario + '-' + $operation + '.log'))
            if ($LASTEXITCODE -ne 0) { throw "隔离采集后台未确认退出：$scenario/$operation" }
        }
    }
}
$results | ConvertTo-Json | Set-Content (Join-Path $output 'report.json') -Encoding utf8
$results | Format-Table -AutoSize
