[CmdletBinding()]
param(
    [string]$OutputDirectory = 'outputs/update-failure-2026-10-20/legacy-recovery',
    [string]$PreparedFixturePackage = ''
)
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$output = [IO.Path]::GetFullPath((Join-Path $taskRoot $OutputDirectory))
$prefix = [IO.Path]::GetFullPath((Join-Path $taskRoot 'outputs')).TrimEnd('\') + '\'
if (-not $output.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $output)) {
    throw '首次恢复验收必须使用outputs下新的独立目录。'
}
New-Item -ItemType Directory -Path $output | Out-Null
$original = Join-Path $taskRoot 'tools/zoo-platform/artifacts/dist'
$installation = Join-Path $output 'installation'
New-Item -ItemType Directory -Path $installation | Out-Null
Copy-Item -LiteralPath (Join-Path $original 'app') -Destination $installation -Recurse
Copy-Item -LiteralPath (Join-Path $original 'Zoo.exe') -Destination $installation
$data = Join-Path $output 'fresh-agent-data'
New-Item -ItemType Directory -Path $data | Out-Null
Set-Content -LiteralPath (Join-Path $data 'preservation.fixture') -Value 'external data stays byte-for-byte'
$fixtureConfig = @{dataDirectory=$data} | ConvertTo-Json
[IO.File]::WriteAllText((Join-Path $installation 'Zoo.config.json'), $fixtureConfig, [Text.UTF8Encoding]::new($false))
$before = @{}
foreach ($path in @((Join-Path $installation 'Zoo.exe'),(Join-Path $installation 'Zoo.config.json'),(Join-Path $data 'preservation.fixture'))) {
    $before[$path] = (Get-FileHash -LiteralPath $path).Hash
}
# Reproduce the failed installation's prepared release without any account data.
# Copy only public files listed in its signed manifest, never plugins/configs.
$oldMetadata = Join-Path $original '.update/ready/update.json'
$oldApp = Join-Path $original '.update/ready/app'
if ($PreparedFixturePackage) {
    $preparedFixture = [IO.Path]::GetFullPath((Join-Path $taskRoot $PreparedFixturePackage))
    if (-not $preparedFixture.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw '缓存候选测试源必须位于outputs内。'
    }
    $oldMetadata = Join-Path $preparedFixture 'app/update-installed.json'
    $oldApp = Join-Path $preparedFixture 'app'
    if (-not (Test-Path -LiteralPath $oldMetadata -PathType Leaf)) { throw '缓存候选测试源缺少签名清单。' }
}
$priorPreparedVersion = $null
if (Test-Path -LiteralPath $oldMetadata) {
    $envelope = Get-Content -LiteralPath $oldMetadata -Raw | ConvertFrom-Json
    $prepared = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($envelope.payload)) | ConvertFrom-Json
    $priorPreparedVersion = $prepared.version
    $ready = Join-Path $installation '.update/ready'
    New-Item -ItemType Directory -Path $ready -Force | Out-Null
    Copy-Item -LiteralPath $oldMetadata -Destination (Join-Path $ready 'update.json')
    foreach ($file in $prepared.files) {
        # The test source is read-only; the production driver verifies the
        # complete signature, path policy, sizes and hashes before any install.
        if ($file.path -notmatch '^[a-zA-Z0-9._/-]+$' -or $file.path.Contains('..')) { throw '准备清单路径不符合测试复制范围。' }
        $target = Join-Path $ready ('app/' + $file.path)
        New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $oldApp $file.path) -Destination $target
    }
}
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$driver = Join-Path $output 'Recovery.exe'
& $compiler /nologo /target:exe /platform:x64 /reference:System.Runtime.Serialization.dll "/out:$driver" `
    (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/UpdateCore.cs') `
    (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/UpdateStaging.cs') `
    (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/UpdateTransport.cs') `
    (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/RuntimePrerequisite.cs') `
    (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/RuntimeDeployment.cs') `
    (Join-Path $taskRoot 'tools/zoo-platform/tests/Zoo.Update.Tests/InstallerDriver.cs') *> (Join-Path $output 'compile.log')
if ($LASTEXITCODE -ne 0) { throw '首次恢复测试宿主编译失败。' }
try {
    # PowerShell's native pipeline waits for inherited stdout handles. The
    # repaired Desktop deliberately stays alive, so wait for the driver only.
    $repair = Start-Process -FilePath $driver -ArgumentList @(('"' + $installation + '"'), 'repair') `
        -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $output 'repair.log') `
        -RedirectStandardError (Join-Path $output 'repair-error.log')
    $null = $repair.Handle # Retain the exit code on Windows PowerShell 5.1.
    if (-not $repair.WaitForExit(60000)) { throw '首次恢复测试宿主未在期限内完成。' }
    if ($repair.ExitCode -ne 0) { throw (Get-Content -LiteralPath (Join-Path $output 'repair.log') -Raw) }
    Start-Sleep -Milliseconds 4500
    $newWindow = Get-Process Zoo.Desktop -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -eq (Join-Path $installation 'app/Zoo.Desktop.exe') }
    if (@($newWindow).Count -ne 1 -or $newWindow.MainWindowHandle -eq 0) { throw '首次恢复后未出现新版真实窗口。' }
    foreach ($path in $before.Keys) { if ((Get-FileHash -LiteralPath $path).Hash -ne $before[$path]) { throw '原入口、配置或外部标记发生变化。' } }
    $installedEnvelope = Get-Content -LiteralPath (Join-Path $installation 'app/update-installed.json') -Raw | ConvertFrom-Json
    $installed = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($installedEnvelope.payload)) | ConvertFrom-Json
    if ($installed.version -ne '0.1.3' -or 'Zoo.Update.exe' -notin $installed.files.path) { throw '未安装包含新更新器的修复发布。' }
    [ordered]@{passed=$true; version=$installed.version; build=$installed.build; priorPreparedVersion=$priorPreparedVersion;
        copiedPriorPreparedRelease=($null -ne $priorPreparedVersion);
        preparedFixturePackage=$PreparedFixturePackage;
        actualNewDesktopWindow=$true; legacyLauncherUnchanged=$true; configAndExternalMarkerPreserved=$true;
        source='exact legacy signed app; copy old ready only if present; production repair -> real fixed HTTP source -> signature/hash verification -> apply and desktop launch';
        userDataCopied=$false} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output 'report.json') -Encoding utf8
    Get-Content -LiteralPath (Join-Path $output 'report.json')
}
finally {
    foreach ($operation in @('stop','shutdown')) {
        try {
            & (Join-Path $installation 'app/Zoo.Agent.exe') --data-dir $data --ipc $operation *> (Join-Path $output "$operation.log")
        }
        catch { $_ | Out-File -LiteralPath (Join-Path $output "$operation.log") -Append }
    }
    $processes = Get-CimInstance Win32_Process -Filter "Name='Zoo.Desktop.exe' OR Name='Zoo.Agent.exe'" |
        Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($installation + '\',[StringComparison]::OrdinalIgnoreCase) }
    foreach ($process in $processes) { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue }
}
