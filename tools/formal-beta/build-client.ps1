[CmdletBinding()]
param([switch]$SkipTests, [switch]$CheckOnly, [string]$SigningKeyFile)
$ErrorActionPreference = 'Stop'
$workspaceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$packagePath = Join-Path $workspaceRoot ('data/formal-beta/build-stage/client-' + [Guid]::NewGuid().ToString('N'))
$clientData = Join-Path $workspaceRoot 'data/formal-beta/workspace-client'
$workspaceOverride = Join-Path $workspaceRoot 'data/formal-beta/workspace-override/Zoo.config.json'
$signingKey = if ($SigningKeyFile) { [IO.Path]::GetFullPath($SigningKeyFile) }
    elseif ($env:ZOO_FORMAL_UPDATE_SIGNING_KEY) { [IO.Path]::GetFullPath($env:ZOO_FORMAL_UPDATE_SIGNING_KEY) }
    else { Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'ZooSigning/formal-beta/private-key.pem' }
$repositoryPath = Join-Path $workspaceRoot 'data/formal-beta/companion-updates'
$publicOrigin = 'https://test.pinkyudeer.asia'
$serverEntryTemplate = Join-Path $PSScriptRoot 'Start-Server.cmd'
if (-not (Test-Path -LiteralPath $serverEntryTemplate -PathType Leaf)) { throw '正式内测启动入口模板不存在。' }
& node (Join-Path $PSScriptRoot 'run.mjs') --check
if ($LASTEXITCODE -ne 0) { throw '正式内测配置校验失败。' }
if ($CheckOnly) {
    [ordered]@{ serverUrl = $publicOrigin; outputDirectory = $packagePath; signingKeyFile = $signingKey;
        updateRepository = $repositoryPath; updatePublication = $false; portableDefault = 'Recipient LocalApplicationData/Zoo/Sites/<canonical-origin-hash>/Agent';
        workspaceOverrideFile = $workspaceOverride; workspaceClientData = $clientData;
        workspaceServerEntryTemplate = $serverEntryTemplate; workspaceServerEntry = 'Start-Server.cmd' } | ConvertTo-Json
    return
}
if (-not (Test-Path -LiteralPath $signingKey -PathType Leaf)) { throw '原内测签名键不存在；请设置 ZOO_FORMAL_UPDATE_SIGNING_KEY 指向已迁移的 PEM 文件，不能重新生成。' }
# A fresh output also prevents an old trust root from being treated as this first package's installed manifest.
foreach ($configName in @('Zoo.config.json', 'workspace-test.json')) {
    $configFile = Join-Path $packagePath $configName
    if (Test-Path -LiteralPath $configFile -PathType Leaf) {
        $saved = Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
        $savedPath = if ([IO.Path]::IsPathRooted([string]$saved.dataDirectory)) { [IO.Path]::GetFullPath([string]$saved.dataDirectory) }
            else { [IO.Path]::GetFullPath((Join-Path $packagePath ([string]$saved.dataDirectory))) }
        if ($savedPath -ne [IO.Path]::GetFullPath($clientData)) { throw '已有内测候选未使用隔离数据目录；未替换任何程序。' }
    }
}
$pluginSource = Join-Path $workspaceRoot 'tools/game-bridge/artifacts/plugins'
if (-not (Test-Path -LiteralPath (Join-Path $pluginSource 'Zoo.GameBridge.dll') -PathType Leaf)) {
    & (Join-Path $workspaceRoot 'tools/game-bridge/build.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'GameBridge构建失败。' }
}
$buildOptions = @{ OutputDirectory = $packagePath; ServerUrl = $publicOrigin;
    DataDirectory = $clientData;
    UpdateRepositoryDirectory = $repositoryPath;
    PluginSourceDirectory = $pluginSource; SkipTests = $SkipTests; SkipUpdatePublication = $true }
$previousSigningKey = $env:ZOO_UPDATE_SIGNING_KEY
try {
    # Bind only this child build to the formal identity, even if the shell's
    # general variable names the main site's different trust root.
    $env:ZOO_UPDATE_SIGNING_KEY = $signingKey
    & (Join-Path $workspaceRoot 'tools/zoo-platform/publish-windows.ps1') @buildOptions
}
finally { $env:ZOO_UPDATE_SIGNING_KEY = $previousSigningKey }
if ($LASTEXITCODE -ne 0) { throw '正式内测伴侣构建失败。' }
# Root configuration and workspace server entry are outside the signed app
# payload. Remove build-machine config, install the formal entry template and
# refresh their distribution audit entries without changing signed app files.
$portableConfig = Join-Path $packagePath 'Zoo.config.json'
'{}' | Set-Content -LiteralPath $portableConfig -Encoding utf8
Copy-Item -LiteralPath $serverEntryTemplate -Destination (Join-Path $packagePath 'Start-Server.cmd') -Force
$manifestFile = Join-Path $packagePath 'app/release-manifest.json'
$manifest = Get-Content -LiteralPath $manifestFile -Raw | ConvertFrom-Json
foreach ($rootAsset in @('Zoo.config.json', 'Start-Server.cmd')) {
    $assetPath = Join-Path $packagePath $rootAsset
    $entries = @($manifest.files | Where-Object name -EQ $rootAsset)
    if ($entries.Count -gt 1 -or ($rootAsset -eq 'Zoo.config.json' -and $entries.Count -ne 1)) { throw "分发清单根文件条目无效：$rootAsset" }
    $fingerprint = [ordered]@{ name = $rootAsset; bytes = (Get-Item -LiteralPath $assetPath).Length;
        sha256 = (Get-FileHash -LiteralPath $assetPath -Algorithm SHA256).Hash.ToLowerInvariant() }
    if ($entries.Count -eq 1) { $entries[0].bytes = $fingerprint.bytes; $entries[0].sha256 = $fingerprint.sha256 }
    else { $manifest.files = @($manifest.files) + [pscustomobject]$fingerprint }
}
$manifest | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $manifestFile -Encoding utf8
New-Item -ItemType Directory -Path (Split-Path -Parent $workspaceOverride) -Force | Out-Null
[ordered]@{ dataDirectory = $clientData } | ConvertTo-Json | Set-Content -LiteralPath $workspaceOverride -Encoding utf8
$deployment = Get-Content -LiteralPath (Join-Path $packagePath 'app/deployment.json') -Raw | ConvertFrom-Json
if ($deployment.serverUrl -ne $publicOrigin) { throw '正式内测伴侣未固定到公开域名。' }
& node (Join-Path $PSScriptRoot 'verify-client.mjs') $packagePath
if ($LASTEXITCODE -ne 0) { throw '正式内测伴侣校验失败。' }
[ordered]@{ packageDirectory = $packagePath; finalDirectory = (Join-Path $workspaceRoot 'tools/zoo-platform/artifacts/dist');
    serverUrl = $publicOrigin; portableDefault = $true; workspaceOverrideFile = $workspaceOverride;
    workspaceClientDataDirectory = $clientData; preparedAt = [DateTimeOffset]::UtcNow.ToString('o') } |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $workspaceRoot 'data/formal-beta/build-candidate.json') -Encoding utf8
Write-Output "FORMAL_BETA_CLIENT_READY $packagePath"
Write-Output 'Prepared locally. No update feed published and no user application started.'
