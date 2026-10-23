[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$testRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
& node (Join-Path $PSScriptRoot 'environment-guard.mjs')
if ($LASTEXITCODE -ne 0) { throw '旧测试入口已停用，请使用正式内测工作区重启服务。' }
$testRunner = (Join-Path $PSScriptRoot 'run.mjs').Replace('\', '/')
$testWorker = (Join-Path $testRoot 'tools/zoo-platform/src/Zoo.Parser.Worker/bin/Release/net10.0/Zoo.Parser.Worker.dll').Replace('\', '/')
$normalOwners = @(Get-NetTCPConnection -State Listen -LocalPort 4173 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
$testOwners = @(Get-NetTCPConnection -State Listen -LocalPort 4175,4182 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
$verifiedRunners = @()
$verifiedWorkers = @()
foreach ($ownerId in $testOwners) {
    if ($normalOwners -contains $ownerId) { throw '测试端口与4173共用进程，未停止任何服务。' }
    $runner = Get-CimInstance Win32_Process -Filter "ProcessId = $ownerId"
    $runnerCommand = if ($runner) { $runner.CommandLine.Replace('\', '/') } else { '' }
    $knownRelativeInvocation = $runnerCommand -match '^"[^"\r\n]*/node\.exe"\s+tools/live-test/run\.mjs\s*$'
    if (-not $runner -or $runner.Name -ne 'node.exe' -or
        (-not $runnerCommand.Contains($testRunner, [StringComparison]::OrdinalIgnoreCase) -and -not $knownRelativeInvocation)) {
        throw "端口占用者不是本工作区测试服务，未停止任何服务：$ownerId"
    }
    $verifiedRunners += $ownerId
    foreach ($child in @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $ownerId")) {
        if ($child.Name -eq 'dotnet.exe' -and
            $child.CommandLine.Replace('\', '/').Contains($testWorker, [StringComparison]::OrdinalIgnoreCase)) {
            $verifiedWorkers += $child.ProcessId
        }
    }
}
foreach ($runnerId in $verifiedRunners) { Stop-Process -Id $runnerId -ErrorAction Stop }
foreach ($workerId in $verifiedWorkers) { Stop-Process -Id $workerId -ErrorAction SilentlyContinue }
foreach ($runnerId in $verifiedRunners) { Wait-Process -Id $runnerId -Timeout 10 -ErrorAction SilentlyContinue }
foreach ($workerId in $verifiedWorkers) { Wait-Process -Id $workerId -Timeout 10 -ErrorAction SilentlyContinue }
& (Join-Path $PSScriptRoot 'start.ps1')
if ($LASTEXITCODE -ne 0) { throw '测试服务启动失败。' }
$ready = $false
for ($attempt = 0; $attempt -lt 50; $attempt++) {
    try {
        $health = Invoke-WebRequest 'http://127.0.0.1:4182/healthz' -TimeoutSec 2
        $page = Invoke-WebRequest 'http://127.0.0.1:4175/live-dev.html' -TimeoutSec 2
        if ($health.StatusCode -eq 200 -and $page.StatusCode -eq 200) { $ready = $true; break }
    } catch { }
    Start-Sleep -Milliseconds 200
}
if (-not $ready) { throw '测试服务尚未就绪，请查看data/live-test/service-error.log。' }
$normalAfter = @(Get-NetTCPConnection -State Listen -LocalPort 4173 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
if (@(Compare-Object $normalOwners $normalAfter).Count -gt 0) { throw '4173进程状态发生变化，请核查。' }
Write-Output 'TEST_RESTART_READY http://127.0.0.1:4175/live-dev.html; normal website process unchanged.'
