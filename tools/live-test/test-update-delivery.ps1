[CmdletBinding()]
param([string]$OutputDirectory = 'outputs/locked-hand-2026-10-20/update-delivery')
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$installedRoot = Join-Path $taskRoot 'tools/zoo-platform/artifacts/dist'
$candidateRoot = Join-Path $taskRoot 'data/live-test/update-candidate'
$outputRoot = [IO.Path]::GetFullPath((Join-Path $taskRoot $OutputDirectory))
$outputPrefix = [IO.Path]::GetFullPath((Join-Path $taskRoot 'outputs')).TrimEnd('\') + '\'
if (-not $outputRoot.StartsWith($outputPrefix, [StringComparison]::OrdinalIgnoreCase) -or
    (Test-Path -LiteralPath $outputRoot)) { throw '验收输出必须是outputs下新的独立目录。' }
New-Item -ItemType Directory -Path $outputRoot | Out-Null
$clone = Join-Path $outputRoot 'installed'
New-Item -ItemType Directory -Path $clone | Out-Null
# Copy the old signed application only. No user's data or saved login is copied.
Copy-Item -LiteralPath (Join-Path $installedRoot 'app') -Destination $clone -Recurse
Copy-Item -LiteralPath (Join-Path $installedRoot 'Zoo.exe') -Destination $clone
[ordered]@{dataDirectory = (Join-Path $outputRoot 'unused-agent-data')} | ConvertTo-Json |
    Set-Content -LiteralPath (Join-Path $clone 'Zoo.config.json') -Encoding utf8
$before = (Get-FileHash -LiteralPath (Join-Path $clone 'app/update-installed.json') -Algorithm SHA256).Hash
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$driver = Join-Path $outputRoot 'CheckDelivery.exe'
& $compiler /nologo /target:exe /platform:x64 /reference:System.Runtime.Serialization.dll "/out:$driver" `
    (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/UpdateCore.cs') `
    (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/UpdateStaging.cs') `
    (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/UpdateTransport.cs') `
    (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/RuntimePrerequisite.cs') `
    (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/RuntimeDeployment.cs') `
    (Join-Path $taskRoot 'tools/zoo-platform/tests/Zoo.Update.Tests/InstallerDriver.cs')
if ($LASTEXITCODE -ne 0) { throw '更新验收宿主编译失败。' }
# Check + Prepare are the same engine invoked by the existing program's buttons.
# Never invoke ApplyAndLaunch here: installing the real user's app awaits their click.
$deliveryOutput = & $driver $clone prepare
if ($LASTEXITCODE -ne 0) { throw ($deliveryOutput -join "`n") }
if ((Get-FileHash -LiteralPath (Join-Path $clone 'app/update-installed.json') -Algorithm SHA256).Hash -ne $before) {
    throw '准备更新期间意外替换旧应用。'
}
$envelope = Get-Content -LiteralPath (Join-Path $candidateRoot 'app/update-installed.json') -Raw | ConvertFrom-Json
$manifest = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($envelope.payload)) | ConvertFrom-Json
$ready = Join-Path $clone '.update/ready/app'
foreach ($file in $manifest.files) {
    $target = Join-Path $ready $file.path
    if (-not (Test-Path -LiteralPath $target -PathType Leaf) -or
        (Get-Item -LiteralPath $target).Length -ne $file.bytes -or
        (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant() -ne $file.sha256) {
        throw "准备的更新文件与签名候选不同：$($file.path)"
    }
}
$report = [ordered]@{ passed = $true; version = $manifest.version; files = @($manifest.files).Count;
    delivery = @($deliveryOutput); oldApplicationUnchanged = $true; userInstallDeferred = $true;
    source = 'existing signed 0.1.1 clone + real loopback update HTTP + production UpdateEngine Check/Prepare' }
$report | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $outputRoot 'report.json') -Encoding utf8
$report | ConvertTo-Json -Depth 4
