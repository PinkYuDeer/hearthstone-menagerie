[CmdletBinding()]
param(
    [string]$OutputDirectory = (Join-Path $PSScriptRoot 'artifacts/dist'),
    [string]$ServerUrl = 'http://127.0.0.1:4175',
    [string]$DataDirectory,
    [string]$InstalledPackageDirectory,
    [string]$UpdateRepositoryDirectory,
    [string]$UpdateSigningDirectory,
    [string]$PluginSourceDirectory,
    [string]$CertificateThumbprint,
    [string]$SignToolPath,
    [switch]$SkipTests,
    [switch]$SkipUpdatePublication
)
$ErrorActionPreference = 'Stop'
$env:MSBuildEnableWorkloadResolver = 'false'
$releasePath = [IO.Path]::GetFullPath($OutputDirectory).TrimEnd([IO.Path]::DirectorySeparatorChar)
$packageParent = Split-Path -Parent $releasePath
$workspaceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..')).TrimEnd([IO.Path]::DirectorySeparatorChar)
$installedPath = if ($InstalledPackageDirectory) { [IO.Path]::GetFullPath($InstalledPackageDirectory) } else { $releasePath }
[xml]$desktopProject = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'src/Zoo.Desktop/Zoo.Desktop.csproj') -Raw
$versionNode = $desktopProject.SelectSingleNode('/Project/PropertyGroup/Version')
if (-not $versionNode -or $versionNode.InnerText -notmatch '^\d{1,6}\.\d{1,6}\.\d{1,6}$') {
    throw '桌面项目必须包含明确的三段版本号。'
}
$releaseVersion = $versionNode.InnerText

function Assert-ChildPath([string]$Path, [string]$Parent) {
    $absolute = [IO.Path]::GetFullPath($Path)
    $prefix = [IO.Path]::GetFullPath($Parent).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    if (-not $absolute.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw "操作路径不在预期目录内：$absolute"
    }
    return $absolute
}
function Assert-NoReparsePoints([string]$Path) {
    $current = [IO.Path]::GetFullPath($Path)
    while ($current) {
        if (Test-Path -LiteralPath $current) {
            $entry = Get-Item -LiteralPath $current -Force
            if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "分发路径不能包含链接目录：$current" }
        }
        $current = Split-Path -Parent $current
    }
    if (Test-Path -LiteralPath $Path -PathType Container) {
        $linked = Get-ChildItem -LiteralPath $Path -Force -Recurse | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint } | Select-Object -First 1
        if ($linked) { throw "分发目录不能包含链接：$($linked.FullName)" }
    }
}
function Invoke-Dotnet([string[]]$Arguments) {
    & dotnet @Arguments
    if ($LASTEXITCODE -ne 0) { throw "dotnet failed: $LASTEXITCODE" }
}
function Invoke-UpdateTool([string[]]$Arguments) {
    if ($UpdateRepositoryDirectory) { $Arguments += @('--repository', $UpdateRepositoryDirectory) }
    if ($UpdateSigningDirectory) { $Arguments += @('--signing', $UpdateSigningDirectory) }
    $result = & node (Join-Path $PSScriptRoot 'publish-update.mjs') @Arguments
    if ($LASTEXITCODE -ne 0) { throw '伴侣更新清单生成或发布失败；请查看上面的错误。' }
    return ($result | ConvertFrom-Json)
}
function Copy-PreservedFile([string]$Source, [string]$Destination) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $Destination) -Force | Out-Null
    Copy-Item -LiteralPath $Source -Destination $Destination -Force
}
function Assert-UnlockedPackage([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) { return }
    $handles = [Collections.Generic.List[IO.FileStream]]::new()
    try {
        foreach ($file in Get-ChildItem -LiteralPath $Path -File -Force -Recurse) {
            try { $handles.Add([IO.File]::Open($file.FullName, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)) }
            catch { throw "应用文件正在使用或不可写，未替换现有程序。请从托盘退出伴侣后重试：$($file.FullName)" }
        }
    }
    finally { foreach ($handle in $handles) { $handle.Dispose() } }
}

# Refuse source directories and drive roots before any move or recursive cleanup.
if (-not $packageParent -or $releasePath -eq [IO.Path]::GetPathRoot($releasePath).TrimEnd('\') -or
    $workspaceRoot.StartsWith($releasePath + '\', [StringComparison]::OrdinalIgnoreCase) -or
    $releasePath -eq $workspaceRoot -or $releasePath -eq $PSScriptRoot -or
    (Test-Path -LiteralPath (Join-Path $releasePath '.git')) -or
    (Test-Path -LiteralPath (Join-Path $releasePath 'src'))) { throw "输出目录不能是磁盘根目录或源码目录：$releasePath" }
Assert-NoReparsePoints $releasePath
if ((Test-Path -LiteralPath $releasePath -PathType Container) -and
    @(Get-ChildItem -LiteralPath $releasePath -Force).Count -gt 0 -and
    -not (Test-Path -LiteralPath (Join-Path $releasePath 'Zoo.Desktop.exe') -PathType Leaf) -and
    -not (Test-Path -LiteralPath (Join-Path $releasePath 'app/Zoo.Desktop.exe') -PathType Leaf)) {
    throw "输出目录包含其他文件且不是现有 Zoo 分发目录，未移动或清理：$releasePath"
}
$server = $null
if (-not [Uri]::TryCreate($ServerUrl, [UriKind]::Absolute, [ref]$server) -or $server.Scheme -notin @('http', 'https')) {
    throw 'ServerUrl 必须是完整的 HTTP 或 HTTPS 网站地址。'
}
$existingConfig = Join-Path $releasePath 'Zoo.config.json'
$legacyConfig = Join-Path $releasePath 'workspace-test.json'
$configurationSource = $null
if (Test-Path -LiteralPath $existingConfig -PathType Leaf) { $configurationSource = $existingConfig }
elseif (Test-Path -LiteralPath $legacyConfig -PathType Leaf) { $configurationSource = $legacyConfig }
if ($configurationSource) {
    $savedConfiguration = Get-Content -LiteralPath $configurationSource -Raw | ConvertFrom-Json
    if (-not [string]::IsNullOrWhiteSpace([string]$savedConfiguration.dataDirectory)) {
        $DataDirectory = [string]$savedConfiguration.dataDirectory
    }
}
$hasExplicitDataDirectory = -not [string]::IsNullOrWhiteSpace($DataDirectory)
if (-not $hasExplicitDataDirectory) {
    $DataDirectory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Zoo/Agent'
}
$resolvedDataDirectory = if ([IO.Path]::IsPathRooted($DataDirectory)) { [IO.Path]::GetFullPath($DataDirectory) }
    else { [IO.Path]::GetFullPath((Join-Path $releasePath $DataDirectory)) }
if ($resolvedDataDirectory -eq $releasePath -or $resolvedDataDirectory.StartsWith($releasePath + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw '本地数据目录位于分发目录内；为保留数据库、凭据和待传事件，未替换现有目录。'
}
if (Test-Path -LiteralPath $releasePath -PathType Container) {
    $database = Get-ChildItem -LiteralPath $releasePath -File -Force -Recurse | Where-Object { $_.Name -match '\.(db|sqlite|sqlite3)(-wal|-shm)?$' } | Select-Object -First 1
    if ($database) { throw "分发目录中存在本地数据库，未移动或删除任何数据：$($database.FullName)" }
}

$stagePath = Assert-ChildPath (Join-Path $packageParent ('.' + (Split-Path -Leaf $releasePath) + '.stage.' + [Guid]::NewGuid().ToString('N'))) $packageParent
$previousPath = Assert-ChildPath (Join-Path $packageParent ('.' + (Split-Path -Leaf $releasePath) + '.previous.' + [Guid]::NewGuid().ToString('N'))) $packageParent
$stageApp = Join-Path $stagePath 'app'
$compilationRoot = Assert-ChildPath (Join-Path ([IO.Path]::GetTempPath()) ('zoo-windows-build-' + [Guid]::NewGuid().ToString('N'))) ([IO.Path]::GetTempPath())
$installed = $false
$previousMoved = $false
try {
    New-Item -ItemType Directory -Path $stageApp -Force | Out-Null
    if (-not $SkipTests) {
        foreach ($testProject in @('Zoo.Agent.Tests', 'Zoo.Parser.Tests', 'Zoo.Desktop.Tests')) {
            $testPath = Join-Path $PSScriptRoot "tests/$testProject/$testProject.csproj"
            if (-not (Test-Path -LiteralPath $testPath)) { throw "Required test project is missing: $testPath" }
            # The running test service may hold its parser build open. Keep
            # acceptance binaries separate instead of disturbing that service.
            $testOutput = (Join-Path $compilationRoot 'checks') + [IO.Path]::DirectorySeparatorChar
            Invoke-Dotnet -Arguments @('build', $testPath, '-c', 'Release', '-m:1', '-t:Rebuild', '--artifacts-path', $testOutput)
            Invoke-Dotnet -Arguments @('run', '--project', $testPath, '-c', 'Release', '--no-build', '--artifacts-path', $testOutput)
        }
        & (Join-Path $PSScriptRoot 'src/Zoo.Launcher/test.ps1')
        & (Join-Path $PSScriptRoot 'tests/Zoo.Update.Tests/test.ps1')
        $checksPath = Assert-ChildPath (Join-Path $compilationRoot 'checks') $compilationRoot
        if (Test-Path -LiteralPath $checksPath -PathType Container) { Remove-Item -LiteralPath $checksPath -Recurse -Force }
    }
    # Release packages must contain current sources even if an old build was
    # produced with a clock ahead of this machine. Desktop also builds Agent.
    $buildArtifacts = Join-Path $compilationRoot 'release'
    Invoke-Dotnet -Arguments @('build', (Join-Path $PSScriptRoot 'src/Zoo.Desktop/Zoo.Desktop.csproj'), '-c', 'Release', '-m:1', '-r', 'win-x64', '--self-contained', 'false', '--artifacts-path', $buildArtifacts, '-t:Rebuild', '-p:PublishSingleFile=false', '-p:DebugType=None', '-p:DebugSymbols=false', '-p:CopyDebugSymbolFilesFromPackages=false')
    foreach ($project in @('Zoo.Desktop', 'Zoo.Agent')) {
        Invoke-Dotnet -Arguments @('publish', (Join-Path $PSScriptRoot "src/$project/$project.csproj"), '-c', 'Release', '-m:1', '-r', 'win-x64', '--self-contained', 'false', '--no-build', '--artifacts-path', $buildArtifacts, '-p:PublishSingleFile=false', '-p:DebugType=None', '-p:DebugSymbols=false', '-p:CopyDebugSymbolFilesFromPackages=false', '-o', $stageApp)
    }
    [void](Assert-ChildPath $buildArtifacts $compilationRoot)
    Remove-Item -LiteralPath $buildArtifacts -Recurse -Force
    # Native package symbols are unnecessary for running the application.
    foreach ($symbol in Get-ChildItem -LiteralPath $stageApp -Filter '*.pdb' -File -Recurse) {
        $symbolPath = Assert-ChildPath $symbol.FullName $stagePath
        Remove-Item -LiteralPath $symbolPath -Force
    }
    & node (Join-Path $PSScriptRoot 'verify-windows-runtime.mjs') $stageApp
    if ($LASTEXITCODE -ne 0) { throw 'Windows 轻量发布依赖检查失败。' }
    & (Join-Path $PSScriptRoot 'src/Zoo.Launcher/build.ps1') -OutputPath (Join-Path $stagePath 'Zoo.exe')
    # The signed app can refresh an older root launcher before writing a newer
    # replacement journal. This small copy uses the existing release trust root.
    Copy-Item -LiteralPath (Join-Path $stagePath 'Zoo.exe') -Destination (Join-Path $stageApp 'Zoo.Launcher.exe')
    & (Join-Path $PSScriptRoot 'src/Zoo.Launcher/build.ps1') -OutputPath (Join-Path $stageApp 'Zoo.Update.exe') -UpdateWorker
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.md') -Destination (Join-Path $stageApp 'README.md') -Force

    # Custom files are preserved under legacy and are never exposed as public
    # update blobs. The signed target is the complete managed application only.
    $generatedFiles = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($file in Get-ChildItem -LiteralPath $stageApp -File -Recurse) { [void]$generatedFiles.Add([IO.Path]::GetRelativePath($stageApp, $file.FullName)) }
    $previousBuildFiles = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($manifestFile in @((Join-Path $releasePath 'release-manifest.json'), (Join-Path $releasePath 'app/release-manifest.json'))) {
        if (-not (Test-Path -LiteralPath $manifestFile -PathType Leaf)) { continue }
        try {
            $oldManifest = Get-Content -LiteralPath $manifestFile -Raw | ConvertFrom-Json
            foreach ($file in $oldManifest.files) {
                $relative = ([string]$file.name).Replace('/', '\')
                if ($relative -match '\.(dll|exe|pdb)$|\.(deps|runtimeconfig)\.json$') { [void]$previousBuildFiles.Add($relative) }
            }
        }
        catch { Write-Warning "旧构建清单无法读取，将保留未知文件：$manifestFile" }
    }
    if (Test-Path -LiteralPath $releasePath -PathType Container) {
        foreach ($file in Get-ChildItem -LiteralPath $releasePath -File -Force -Recurse) {
            $relative = [IO.Path]::GetRelativePath($releasePath, $file.FullName)
            if ($relative.StartsWith('app\', [StringComparison]::OrdinalIgnoreCase)) {
                $appRelative = $relative.Substring(4)
                if ($appRelative -in @('README.md', 'release-manifest.json', 'deployment.json', 'update-installed.json') -or $generatedFiles.Contains($appRelative) -or
                    ($previousBuildFiles.Contains($relative) -and -not $appRelative.StartsWith('plugins\', [StringComparison]::OrdinalIgnoreCase) -and
                        -not $appRelative.StartsWith('legacy\', [StringComparison]::OrdinalIgnoreCase))) { continue }
                if ($appRelative.StartsWith('plugins\', [StringComparison]::OrdinalIgnoreCase) -or $appRelative.StartsWith('legacy\', [StringComparison]::OrdinalIgnoreCase)) {
                    Copy-PreservedFile $file.FullName (Join-Path $stageApp $appRelative)
                }
                else { Copy-PreservedFile $file.FullName (Join-Path (Join-Path $stageApp 'legacy') $appRelative) }
            }
            elseif ($relative.StartsWith('plugins\', [StringComparison]::OrdinalIgnoreCase)) {
                Copy-PreservedFile $file.FullName (Join-Path $stageApp $relative)
            }
            elseif ($relative -eq 'Start-Server.cmd') {
                # This workspace entry point resolves the server relative to dist.
                Copy-PreservedFile $file.FullName (Join-Path $stagePath $relative)
            }
            elseif ($relative.StartsWith('.update\', [StringComparison]::OrdinalIgnoreCase)) { continue }
            elseif ($relative -in @('Zoo.exe', 'Zoo.config.json', 'workspace-test.json', 'README.md', 'release-manifest.json', 'deployment.json') -or
                $generatedFiles.Contains($relative) -or $previousBuildFiles.Contains($relative)) { continue }
            else { Copy-PreservedFile $file.FullName (Join-Path (Join-Path $stageApp 'legacy') $relative) }
        }
    }
    if ($configurationSource -eq $existingConfig -and @($savedConfiguration.PSObject.Properties.Name | Where-Object { $_ -ne 'dataDirectory' }).Count -gt 0) {
        Copy-PreservedFile $existingConfig (Join-Path $stageApp 'legacy/Zoo.config.previous.json')
    }
    if ($PluginSourceDirectory) {
        $pluginRoot = [IO.Path]::GetFullPath($PluginSourceDirectory)
        Assert-NoReparsePoints $pluginRoot
        if (-not (Test-Path -LiteralPath $pluginRoot -PathType Container)) { throw "插件源目录不存在：$pluginRoot" }
        foreach ($file in Get-ChildItem -LiteralPath $pluginRoot -File -Recurse) {
            if ($file.Extension -eq '.pdb') { continue }
            Copy-PreservedFile $file.FullName (Join-Path (Join-Path $stageApp 'plugins') ([IO.Path]::GetRelativePath($pluginRoot, $file.FullName)))
        }
        # User plugins remain preserved. The official bridge also has a separate
        # managed copy covered by the signed, differential application update.
        $officialBridge = Join-Path $pluginRoot 'Zoo.GameBridge.dll'
        if (Test-Path -LiteralPath $officialBridge -PathType Leaf) {
            Copy-PreservedFile $officialBridge (Join-Path $stageApp 'bundled-plugins/Zoo.GameBridge.dll')
        }
    }
    if ($configurationSource -eq $existingConfig) {
        Copy-PreservedFile $existingConfig (Join-Path $stagePath 'Zoo.config.json')
    }
    else {
        $configuration = if ($hasExplicitDataDirectory) { [ordered]@{ dataDirectory = $DataDirectory } } else { [ordered]@{} }
        $configuration | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stagePath 'Zoo.config.json') -Encoding utf8
    }

    $signatureState = 'unsigned'
    if ($CertificateThumbprint) {
        & (Join-Path $PSScriptRoot 'sign-windows.ps1') -OutputDirectory $stageApp -CertificateThumbprint $CertificateThumbprint -SignToolPath $SignToolPath
        if (-not $SignToolPath) {
            $kitsPath = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
            $SignToolPath = Get-ChildItem -LiteralPath $kitsPath -Filter signtool.exe -File -Recurse | Where-Object { $_.Directory.Name -eq 'x64' } | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
        }
        & $SignToolPath sign /sha1 $CertificateThumbprint /s My /fd SHA256 /tr https://timestamp.digicert.com /td SHA256 (Join-Path $stagePath 'Zoo.exe')
        if ($LASTEXITCODE -ne 0) { throw '启动入口签名失败。' }
        & $SignToolPath verify /pa /all (Join-Path $stagePath 'Zoo.exe')
        if ($LASTEXITCODE -ne 0) { throw '启动入口签名验证失败。' }
        # Timestamped Authenticode signatures differ between invocations; the
        # root and signed update copy must use the exact same signed bytes.
        Copy-Item -LiteralPath (Join-Path $stagePath 'Zoo.exe') -Destination (Join-Path $stageApp 'Zoo.Launcher.exe') -Force
        $signatureState = 'signed'
    }
    $updateRelease = Invoke-UpdateTool -Arguments @('prepare', '--package', $stagePath, '--installed', $installedPath, '--server-url', $ServerUrl, '--version', $releaseVersion)
    $manifestPath = Join-Path $stageApp 'release-manifest.json'
    $releaseFiles = @(Get-ChildItem -LiteralPath $stagePath -File -Recurse | Where-Object { $_.FullName -ne $manifestPath } | Sort-Object FullName | ForEach-Object {
        [ordered]@{ name = [IO.Path]::GetRelativePath($stagePath, $_.FullName).Replace('\','/'); bytes = $_.Length; sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
    })
    [ordered]@{ product = 'Zoo Companion'; version = $releaseVersion; rid = 'win-x64'; build = $updateRelease.build; releaseId = $updateRelease.releaseId; builtAt = [DateTimeOffset]::UtcNow.ToString('o'); signature = $signatureState; files = $releaseFiles } |
        ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $manifestPath -Encoding utf8

    # Never publish over mapped executables or runtime files. The old directory
    # stays intact if preflight fails; no process is stopped by the publisher.
    Assert-NoReparsePoints $releasePath
    Assert-UnlockedPackage $releasePath
    if (Test-Path -LiteralPath $releasePath -PathType Container) {
        [void](Assert-ChildPath $releasePath $packageParent)
        [IO.Directory]::Move($releasePath, $previousPath)
        $previousMoved = $true
    }
    try {
        [IO.Directory]::Move($stagePath, $releasePath)
        $installed = $true
    }
    catch {
        if ($previousMoved) { [IO.Directory]::Move($previousPath, $releasePath); $previousMoved = $false }
        throw
    }
    # Publishing is deliberately after the successful local directory swap. A
    # locked or failed installation cannot advance the update seen by clients.
    # A repository failure leaves the installed package and previous copy intact
    # so publication can be retried with publish-update.mjs publish --package ...
    if (-not $SkipUpdatePublication) {
        $publishedUpdate = Invoke-UpdateTool -Arguments @('publish', '--package', $releasePath)
    }
    if ($previousMoved) {
        [void](Assert-ChildPath $previousPath $packageParent)
        Assert-NoReparsePoints $previousPath
        Remove-Item -LiteralPath $previousPath -Recurse -Force
        $previousMoved = $false
    }
    Write-Output "Open directly: $(Join-Path $releasePath 'Zoo.exe')"
    Write-Output "Authenticode: $signatureState"
    if ($SkipUpdatePublication) { Write-Output 'Local test package only; update feed unchanged.' }
    else { Write-Output "Update: $($publishedUpdate.version) / $($publishedUpdate.build) / $($publishedUpdate.releaseId)" }
}
finally {
    if (Test-Path -LiteralPath $compilationRoot -PathType Container) {
        [void](Assert-ChildPath $compilationRoot ([IO.Path]::GetTempPath()))
        Assert-NoReparsePoints $compilationRoot
        Remove-Item -LiteralPath $compilationRoot -Recurse -Force
    }
    if (-not $installed -and (Test-Path -LiteralPath $stagePath -PathType Container)) {
        [void](Assert-ChildPath $stagePath $packageParent)
        Assert-NoReparsePoints $stagePath
        Remove-Item -LiteralPath $stagePath -Recurse -Force
    }
}
