[CmdletBinding()]
param([switch]$SkipTests, [switch]$PublishUpdate, [string]$SigningKeyFile)
$ErrorActionPreference = 'Stop'
$workspaceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$distPath = Join-Path $workspaceRoot 'tools/zoo-platform/artifacts/dist'
$candidatePath = Join-Path $workspaceRoot 'data/live-test/update-candidate'
$outputPath = if ($PublishUpdate) { $candidatePath } else { $distPath }
$cachePath = if ($PublishUpdate) { Join-Path $workspaceRoot 'outputs/live-test/update-candidate-data' }
    else { Join-Path $workspaceRoot 'data/live-test/workspace-client' }
$updateRepository = Join-Path $workspaceRoot 'data/live-test/companion-updates'
$signingKey = if ($SigningKeyFile) { [IO.Path]::GetFullPath($SigningKeyFile) }
    elseif ($env:ZOO_FORMAL_UPDATE_SIGNING_KEY) { [IO.Path]::GetFullPath($env:ZOO_FORMAL_UPDATE_SIGNING_KEY) }
    else { Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'ZooSigning/formal-beta/private-key.pem' }
if (-not (Test-Path -LiteralPath $signingKey -PathType Leaf)) { throw '原内测签名键不存在；请设置 ZOO_FORMAL_UPDATE_SIGNING_KEY 指向已迁移的 PEM 文件，不能重新生成。' }
if ($PublishUpdate) {
    $dataAncestor = [IO.Path]::GetFullPath($cachePath)
    while ($dataAncestor) {
        if ((Test-Path -LiteralPath $dataAncestor) -and
            ((Get-Item -LiteralPath $dataAncestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw '更新候选测试数据路径不能包含链接目录。'
        }
        $dataAncestor = Split-Path -Parent $dataAncestor
    }
    # The installed 0.1.1 stays in place for the user's in-app update. Reusing
    # its signed manifest also checks the signing key and keeps builds increasing.
    foreach ($required in @((Join-Path $distPath 'Zoo.exe'), (Join-Path $distPath 'app/update-installed.json'),
        $signingKey)) {
        if (-not (Test-Path -LiteralPath $required -PathType Leaf)) {
            throw '更新候选需要已有安装包及原更新签名键；未构建、替换或生成新签名键。'
        }
    }
    # The publisher preserves configuration on repeat builds. Refuse a stale
    # candidate that points at a real user's data instead of copying that state.
    foreach ($name in @('Zoo.config.json', 'workspace-test.json')) {
        $candidateConfig = Join-Path $candidatePath $name
        if (-not (Test-Path -LiteralPath $candidateConfig -PathType Leaf)) { continue }
        $saved = Get-Content -LiteralPath $candidateConfig -Raw | ConvertFrom-Json
        if ([string]::IsNullOrWhiteSpace([string]$saved.dataDirectory)) {
            throw '已有更新候选缺少隔离测试数据目录；未构建或替换任何程序。'
        }
        $savedDataPath = if ([IO.Path]::IsPathRooted([string]$saved.dataDirectory)) { [IO.Path]::GetFullPath([string]$saved.dataDirectory) }
            else { [IO.Path]::GetFullPath((Join-Path $candidatePath ([string]$saved.dataDirectory))) }
        if ($savedDataPath -ne [IO.Path]::GetFullPath($cachePath)) {
            throw '已有更新候选未使用隔离测试数据目录；未构建或替换任何程序。'
        }
    }
}
$pluginSource = Join-Path $workspaceRoot 'tools/game-bridge/artifacts/plugins/Zoo.GameBridge.dll'
if (-not (Test-Path -LiteralPath $pluginSource -PathType Leaf)) {
    & (Join-Path $workspaceRoot 'tools/game-bridge/build.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'GameBridge build failed' }
}
# Stage the plugin separately so the publisher can install the complete package
# in one directory swap without modifying files belonging to a running app.
$pluginStage = Join-Path ([IO.Path]::GetTempPath()) ('zoo-plugins-' + [Guid]::NewGuid().ToString('N'))
$previousSigningKey = $env:ZOO_UPDATE_SIGNING_KEY
try {
    $env:ZOO_UPDATE_SIGNING_KEY = $signingKey
    New-Item -ItemType Directory -Path $pluginStage -Force | Out-Null
    Copy-Item -LiteralPath $pluginSource -Destination (Join-Path $pluginStage 'Zoo.GameBridge.dll') -Force
    Copy-Item -LiteralPath (Join-Path $workspaceRoot 'tools/game-bridge/README.md') -Destination (Join-Path $pluginStage 'README.md') -Force
    $publishOptions = @{ OutputDirectory = $outputPath; ServerUrl = 'http://127.0.0.1:4175';
        DataDirectory = [IO.Path]::GetRelativePath($outputPath, $cachePath); PluginSourceDirectory = $pluginStage;
        UpdateRepositoryDirectory = $updateRepository;
        SkipTests = $SkipTests; SkipUpdatePublication = $true }
    if ($PublishUpdate) { $publishOptions.InstalledPackageDirectory = $distPath }
    & (Join-Path $workspaceRoot 'tools/zoo-platform/publish-windows.ps1') @publishOptions
}
finally {
    $env:ZOO_UPDATE_SIGNING_KEY = $previousSigningKey
    $pluginStageAbsolute = [IO.Path]::GetFullPath($pluginStage)
    $tempPrefix = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if (-not $pluginStageAbsolute.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase) -or
        (Split-Path -Leaf $pluginStageAbsolute) -notmatch '^zoo-plugins-[a-f0-9]{32}$') { throw '插件暂存目录校验失败，未执行清理。' }
    if (Test-Path -LiteralPath $pluginStageAbsolute -PathType Container) { Remove-Item -LiteralPath $pluginStageAbsolute -Recurse -Force }
}
if ($PublishUpdate) {
    Write-Output "Update candidate prepared: $candidatePath"
    Write-Output 'Installed client and both update feeds unchanged. Review the candidate before publishing it separately.'
}
else { Write-Output 'Workspace test build only. No archive or Downloads copy created.' }
