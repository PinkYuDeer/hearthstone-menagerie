[CmdletBinding()]
param(
    [string]$OutputDirectory = 'outputs/desktop-web-login-initialization-2026-10-21',
    [string]$SourceAppDirectory = (Join-Path $PSScriptRoot '../zoo-platform/src/Zoo.Desktop/bin/Debug/net10.0'),
    [string]$SignedMetadataDirectory = (Join-Path $PSScriptRoot '../zoo-platform/artifacts/dist/app')
)
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$output = [IO.Path]::GetFullPath((Join-Path $taskRoot $OutputDirectory))
$prefix = [IO.Path]::GetFullPath((Join-Path $taskRoot 'outputs')).TrimEnd('\') + '\'
if (-not $output.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $output)) {
    throw '初始化验收需要outputs下新的独立目录。'
}
$source = [IO.Path]::GetFullPath($SourceAppDirectory)
$metadata = [IO.Path]::GetFullPath($SignedMetadataDirectory)
New-Item -ItemType Directory -Path $output | Out-Null
$fixture = Join-Path $output 'installation'
New-Item -ItemType Directory -Path $fixture | Out-Null
Copy-Item -LiteralPath $source -Destination (Join-Path $fixture 'app') -Recurse
Copy-Item -LiteralPath (Join-Path $metadata 'deployment.json') -Destination (Join-Path $fixture 'app/deployment.json') -Force
Copy-Item -LiteralPath (Join-Path $metadata 'update-installed.json') -Destination (Join-Path $fixture 'app/update-installed.json') -Force
Copy-Item -LiteralPath (Join-Path (Split-Path -Parent $metadata) 'Zoo.exe') -Destination $fixture
@{dataDirectory = (Join-Path $output 'unused-data')} | ConvertTo-Json | Set-Content (Join-Path $fixture 'Zoo.config.json') -Encoding utf8
$results = @()
foreach ($scenario in @('login','update','failed')) {
    $data = Join-Path $output ('state-' + $scenario)
    if ($scenario -eq 'update') {
        # An older installed version must also request login before inspecting
        # a feed. No user account or saved authorization is copied.
        Copy-Item -LiteralPath (Join-Path $taskRoot 'tools/zoo-platform/artifacts/dist/app/update-installed.json') -Destination (Join-Path $fixture 'app/update-installed.json') -Force
    }
    $deploymentFile = Join-Path $fixture 'app/deployment.json'
    $deployment = Get-Content -LiteralPath $deploymentFile -Raw | ConvertFrom-Json
    # An isolated, silent service records even a TCP connection. Every logged-out
    # startup must reach login without contacting either manifest or blobs.
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $deployment.serverUrl = 'http://127.0.0.1:' + $listener.LocalEndpoint.Port
    $deployment | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $deploymentFile -Encoding utf8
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
        if ($listener.Pending()) { throw '未登录启动访问了更新服务。' }
        $results += [pscustomobject]@{scenario=$scenario; passed=$true; updateConnections=0; seconds=[Math]::Round($watch.Elapsed.TotalSeconds,2)}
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
