[CmdletBinding()]
param([string]$OutputDirectory, [switch]$PrepareOnly)
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
# Same rule as tools/maintenance/work-root.mjs: ZOO_WORK_ROOT, else <workspace parent>/zoo-work.
$workRoot = if ($env:ZOO_WORK_ROOT) { [IO.Path]::GetFullPath($env:ZOO_WORK_ROOT) }
    else { [IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $taskRoot) 'zoo-work')) }
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $workRoot ('tests\update-handoff-' + [Guid]::NewGuid().ToString('N')) }
$output = [IO.Path]::GetFullPath($OutputDirectory)
$prefix = $workRoot.TrimEnd('\') + '\'
if (-not $output.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $output)) {
    throw "交接验收必须使用 $prefix 下新的独立目录。"
}
$ancestor = $output
while ($ancestor) {
    if ((Test-Path -LiteralPath $ancestor) -and
        ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw '交接验收输出路径不能包含链接目录。'
    }
    $ancestor = Split-Path -Parent $ancestor
}
New-Item -ItemType Directory -Path $output | Out-Null
Set-Content -LiteralPath (Join-Path $output 'isolated-update-fixture') -Value 'account-free update lifecycle fixture'
$candidate = Join-Path $taskRoot 'data/live-test/update-candidate'
$installation = Join-Path $output 'installation'
New-Item -ItemType Directory -Path $installation | Out-Null
Copy-Item -LiteralPath (Join-Path $candidate 'app') -Destination $installation -Recurse
# Keep the exact legacy outer launcher: the new Desktop must use the signed
# worker, rather than accidentally passing because this file was repaired.
Copy-Item -LiteralPath (Join-Path $taskRoot 'tools/zoo-platform/artifacts/dist/Zoo.exe') -Destination $installation
$data = Join-Path $output 'fresh-agent-data'
New-Item -ItemType Directory -Path $data | Out-Null
Set-Content -LiteralPath (Join-Path $data 'preservation.fixture') -Value 'external data stays byte-for-byte'
@{dataDirectory=$data} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $installation 'Zoo.config.json') -Encoding utf8
$configHash = (Get-FileHash -LiteralPath (Join-Path $installation 'Zoo.config.json')).Hash
$dataHash = (Get-FileHash -LiteralPath (Join-Path $data 'preservation.fixture')).Hash
$launcherHash = (Get-FileHash -LiteralPath (Join-Path $installation 'Zoo.exe')).Hash
$target = Join-Path $output 'next-signed-package'
New-Item -ItemType Directory -Path $target | Out-Null
Copy-Item -LiteralPath (Join-Path $candidate 'app') -Destination $target -Recurse
$envelope = Get-Content -LiteralPath (Join-Path $candidate 'app/update-installed.json') -Raw | ConvertFrom-Json
$current = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($envelope.payload)) | ConvertFrom-Json
# Re-sign both isolated copies with a disposable fixture key. No operator key
# or production trust root participates in this lifecycle test.
$fixtureSigning = Join-Path $output 'fixture-signing'
& node (Join-Path $taskRoot 'tools/zoo-platform/publish-update.mjs') prepare --package $installation `
    --signing $fixtureSigning --repository (Join-Path $output 'unpublished-repository') `
    --server-url 'http://127.0.0.1:4175' --version $current.version *> (Join-Path $output 'fixture-baseline-signing.log')
if ($LASTEXITCODE -ne 0) { throw '隔离基线签名失败。' }
$fixtureEnvelope = Get-Content -LiteralPath (Join-Path $installation 'app/update-installed.json') -Raw | ConvertFrom-Json
$current = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($fixtureEnvelope.payload)) | ConvertFrom-Json
# A strictly newer signed build with the same executable bits isolates the
# cross-process handoff from unrelated application changes. No feed is changed.
& node (Join-Path $taskRoot 'tools/zoo-platform/publish-update.mjs') prepare --package $target --installed $installation `
    --signing $fixtureSigning --repository (Join-Path $output 'unpublished-repository') `
    --server-url 'http://127.0.0.1:4175' --version $current.version *> (Join-Path $output 'fixture-signing.log')
if ($LASTEXITCODE -ne 0) { throw '隔离目标签名失败。' }
$ready = Join-Path $installation '.update/ready'
New-Item -ItemType Directory -Path $ready -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $target 'app/update-installed.json') -Destination (Join-Path $ready 'update.json')
$nextEnvelope = Get-Content -LiteralPath (Join-Path $ready 'update.json') -Raw | ConvertFrom-Json
$next = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($nextEnvelope.payload)) | ConvertFrom-Json
foreach ($file in $next.files) {
    $destination = Join-Path $ready ('app/' + $file.path)
    New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $target ('app/' + $file.path)) -Destination $destination
}
if ($PrepareOnly) {
    [ordered]@{ fixturePrepared = $true; outputDirectory = $output; signingDirectory = $fixtureSigning;
        baselineBuild = $current.build; targetBuild = $next.build; desktopStarted = $false } | ConvertTo-Json
    return
}
$reportPath = Join-Path $output 'desktop-handoff.json'
$start = [Diagnostics.ProcessStartInfo]::new((Join-Path $installation 'app/Zoo.Desktop.exe'))
$start.UseShellExecute=$false; $start.CreateNoWindow=$true; $start.WindowStyle=[Diagnostics.ProcessWindowStyle]::Hidden
$start.RedirectStandardError=$true; $start.RedirectStandardOutput=$true
foreach ($argument in @('--smoke-ui','--data-dir',$data,'--smoke-update-report',$reportPath)) { $start.ArgumentList.Add($argument) }
$desktop = [Diagnostics.Process]::Start($start)
$errorRead = $desktop.StandardError.ReadToEndAsync()
$outputRead = $desktop.StandardOutput.ReadToEndAsync()
$succeeded = $false
try {
    if (-not $desktop.WaitForExit(25000) -or $desktop.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $reportPath)) { throw '真实桌面未完成更新退出交接。' }
    $deadline = [DateTime]::UtcNow.AddSeconds(25)
    do {
        $resultPath = Join-Path $installation '.update/result.json'
        if (Test-Path -LiteralPath $resultPath) {
            $result = Get-Content -LiteralPath $resultPath -Raw | ConvertFrom-Json
            if (-not $result.success) { throw ($result | ConvertTo-Json -Compress) }
            $succeeded = $true
            break
        }
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $succeeded) { throw '签名更新器未在期限内完成安装。' }
    $actualEnvelope = Get-Content -LiteralPath (Join-Path $installation 'app/update-installed.json') -Raw | ConvertFrom-Json
    $actual = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($actualEnvelope.payload)) | ConvertFrom-Json
    if ($actual.build -le $current.build -or (Test-Path -LiteralPath (Join-Path $installation '.update/transaction.json')) -or
        (Test-Path -LiteralPath (Join-Path $installation '.update/ready'))) { throw '安装未提交或版本未推进。' }
    $newDesktop = Get-Process Zoo.Desktop -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $installation 'app/Zoo.Desktop.exe') }
    if (@($newDesktop).Count -ne 1 -or $newDesktop.Id -eq $desktop.Id -or $newDesktop.MainWindowHandle -eq 0) { throw '新版真实窗口未出现。' }
    if ((Get-FileHash -LiteralPath (Join-Path $installation 'Zoo.exe')).Hash -ne $launcherHash -or
        (Get-FileHash -LiteralPath (Join-Path $installation 'Zoo.config.json')).Hash -ne $configHash -or
        (Get-FileHash -LiteralPath (Join-Path $data 'preservation.fixture')).Hash -ne $dataHash) { throw '启动入口、配置或外部测试数据发生改变。' }
    [ordered]@{passed=$true; version=$actual.version; build=$actual.build; oldDesktopExited=$true;
        signedWorkerOutsideApp=(Test-Path -LiteralPath (Join-Path $installation '.update/Zoo.Update.exe'));
        actualNewDesktopWindow=$true; configAndExternalDataPreserved=$true; legacyOuterLauncherUnchanged=$true;
        source='production DesktopTray/AgentExit/CompanionUpdateClient, real signed Framework worker, real desktop restart'} |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output 'report.json') -Encoding utf8
    Get-Content -LiteralPath (Join-Path $output 'report.json')
}
finally {
    # Only this fixture's processes and account-free data are touched.
    foreach ($operation in @('stop','shutdown')) {
        & (Join-Path $installation 'app/Zoo.Agent.exe') --data-dir $data --ipc $operation *> (Join-Path $output "$operation.log")
    }
    $fixtureProcesses = Get-CimInstance Win32_Process -Filter "Name='Zoo.Desktop.exe' OR Name='Zoo.Agent.exe' OR Name='Zoo.Update.exe'" |
        Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($installation + '\',[StringComparison]::OrdinalIgnoreCase) }
    foreach ($process in $fixtureProcesses) { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue }
    # The worker/new Desktop inherit redirected handles; read EOF only after
    # those fixture descendants are stopped, otherwise successful tests hang.
    if ($desktop.HasExited) {
        $errorRead.WaitAsync([TimeSpan]::FromSeconds(3)).GetAwaiter().GetResult() | Set-Content -LiteralPath (Join-Path $output 'desktop-stderr.log')
        $outputRead.WaitAsync([TimeSpan]::FromSeconds(3)).GetAwaiter().GetResult() | Set-Content -LiteralPath (Join-Path $output 'desktop-stdout.log')
    }
    $desktop.Dispose()
}
