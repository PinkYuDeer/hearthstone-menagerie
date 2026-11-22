[CmdletBinding()]
param(
    [string]$OutputDirectory,
    [string]$ServerUrl = 'https://test.pinkyudeer.asia',
    [string]$DataDirectory,
    [string]$InstalledPackageDirectory,
    [string]$UpdateRepositoryDirectory,
    [string]$UpdateSigningDirectory,
    [string]$CertificateThumbprint,
    [string]$SignToolPath,
    # Verified x64 HearthMirror/Scry vendor group.
    [string]$IdentityLibraryDirectory,
    [bool]$SelfContained = $true,
    # One migration release for clients whose old updater only understands
    # self-contained packages. Ordinary releases use the optional private root.
    [switch]$LegacySelfContained,
    [switch]$SkipUpdatePublication
)
$ErrorActionPreference = 'Stop'
# All apphosts stay framework-dependent so the signed binaries/configs work
# with either the optional private root or the machine's compatible runtime.
$selfContainedArgument = if ($LegacySelfContained) { 'true' } else { 'false' }
$script:relaunchCompanion = $false
$env:MSBuildEnableWorkloadResolver = 'false'
$nodePath = 'C:\Program Files\nodejs\node.exe'
. (Join-Path $PSScriptRoot 'paths.ps1')
$workspaceRoot = $zooPaths.repositoryRoot
$companionRoot = $zooPaths.companionRoot
$workBuildRoot = Join-Path $zooPaths.buildRoot 'companion'
$canonicalOutput = $zooPaths.companionRunRoot
if (-not $OutputDirectory) { $OutputDirectory = $canonicalOutput }
$releasePath = [IO.Path]::GetFullPath($OutputDirectory).TrimEnd([IO.Path]::DirectorySeparatorChar)
$isolatedBuildPrefix = [IO.Path]::GetFullPath($zooPaths.buildRoot).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
$isIsolatedBuild = $releasePath.StartsWith($isolatedBuildPrefix, [StringComparison]::OrdinalIgnoreCase)
if ($releasePath -ne $canonicalOutput -and -not ($SkipUpdatePublication -and $isIsolatedBuild)) {
    throw "Companion builds require $canonicalOutput, or an isolated build/ directory with -SkipUpdatePublication."
}
$packageParent = Split-Path -Parent $releasePath
# In-app updates: by default publish to the beta feed the beta runtime serves, signed
# with the beta update key. An existing key file is required; none is created.
if (-not $UpdateRepositoryDirectory) {
    $UpdateRepositoryDirectory = if ($isIsolatedBuild) { Join-Path $packageParent 'updates-isolated' }
        else { Join-Path $zooPaths.companionRunRoot 'updates' }
}
$betaSigningKey = Join-Path $zooPaths.localConfigRoot 'update-signing/private-key.pem'
if (-not $UpdateSigningDirectory -and -not $env:ZOO_UPDATE_SIGNING_KEY -and (Test-Path -LiteralPath $betaSigningKey -PathType Leaf)) {
    $env:ZOO_UPDATE_SIGNING_KEY = $betaSigningKey
}
. (Join-Path $PSScriptRoot 'package-cache.ps1')
$installedPath = if ($InstalledPackageDirectory) { [IO.Path]::GetFullPath($InstalledPackageDirectory) } else { $releasePath }
[xml]$desktopProject = Get-Content -LiteralPath (Join-Path $companionRoot 'Desktop/Desktop.csproj') -Raw
$versionNode = $desktopProject.SelectSingleNode('/Project/PropertyGroup/Version')
if (-not $versionNode -or $versionNode.InnerText -notmatch '^\d{1,6}\.\d{1,6}\.\d{1,6}$') {
    throw '桌面项目必须包含明确的三段版本号。'
}
$releaseVersion = $versionNode.InnerText
$expectedIdentityLibraryPath = [IO.Path]::GetFullPath((Join-Path $zooPaths.vendorRoot 'identity'))
if ($IdentityLibraryDirectory -and [IO.Path]::GetFullPath($IdentityLibraryDirectory) -ne $expectedIdentityLibraryPath) {
    throw 'Identity libraries must be collected into the repository vendor group.'
}
$identityLibraryPath = $expectedIdentityLibraryPath
& $nodePath (Join-Path $PSScriptRoot 'collect-vendor.mjs') --check identity
if ($LASTEXITCODE -ne 0) { throw 'Verified identity vendor files are missing or changed.' }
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
    $result = & $nodePath (Join-Path $PSScriptRoot 'publish-update.mjs') @Arguments
    if ($LASTEXITCODE -ne 0) { throw '伴侣更新清单生成或发布失败；请查看上面的错误。' }
    return ($result | ConvertFrom-Json)
}
function Copy-PreservedFile([string]$Source, [string]$Destination) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $Destination) -Force | Out-Null
    Copy-Item -LiteralPath $Source -Destination $Destination -Force
}
# These live publication files share the package root, but are not application
# payloads. Preserve only these named roots, after signing and manifest creation.
$publicationDirectories = @('updates', 'card-data')
$publicationFiles = @('companion-package.zip', 'companion-package.zip.json', 'companion-package.zip.lock',
    'companion-package.zip.lock-journal', 'companion-package.zip.lock-wal', 'companion-package.zip.lock-shm')
function Test-PublicationRelativePath([string]$RelativePath) {
    $normalized = $RelativePath.Replace('\', '/')
    if ($normalized -in $publicationFiles) { return $true }
    foreach ($directory in $publicationDirectories) {
        if ($normalized -eq $directory -or $normalized.StartsWith($directory + '/', [StringComparison]::OrdinalIgnoreCase)) { return $true }
    }
    return $false
}
function Get-PublicationSnapshot([string]$Root) {
    $entries = [Collections.Generic.List[object]]::new()
    if (-not (Test-Path -LiteralPath $Root)) { return $entries.ToArray() }
    Assert-NoReparsePoints $Root
    function Add-PublicationEntry([string]$Path) {
        [void](Assert-ChildPath $Path $Root)
        $entry = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
        if (($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $entry.LinkType) {
            throw "发布内容不能包含链接：$Path"
        }
        $relative = [IO.Path]::GetRelativePath($Root, $entry.FullName)
        if ($entry.PSIsContainer) {
            $entries.Add([pscustomobject]@{ Relative = $relative; Directory = $true; Bytes = 0; Hash = '' })
            foreach ($child in Get-ChildItem -LiteralPath $entry.FullName -Force) { Add-PublicationEntry $child.FullName }
        }
        else {
            $entries.Add([pscustomobject]@{ Relative = $relative; Directory = $false; Bytes = $entry.Length;
                Hash = (Get-FileHash -LiteralPath $entry.FullName -Algorithm SHA256 -ErrorAction Stop).Hash })
        }
    }
    foreach ($name in @($publicationDirectories) + @($publicationFiles)) {
        $path = Assert-ChildPath (Join-Path $Root $name) $Root
        if (-not (Test-Path -LiteralPath $path)) { continue }
        $entry = Get-Item -LiteralPath $path -Force -ErrorAction Stop
        if (($name -in $publicationDirectories) -ne [bool]$entry.PSIsContainer) { throw "发布内容类型不符：$path" }
        Add-PublicationEntry $path
    }
    return $entries.ToArray()
}
function Copy-PublicationState([string]$SourceRoot, [string]$DestinationRoot) {
    $snapshot = @(Get-PublicationSnapshot $SourceRoot)
    Assert-NoReparsePoints $DestinationRoot
    foreach ($name in @($publicationDirectories) + @($publicationFiles)) {
        $target = Assert-ChildPath (Join-Path $DestinationRoot $name) $DestinationRoot
        if (Test-Path -LiteralPath $target) { throw "暂存目录已有同名发布内容，未覆盖：$target" }
    }
    foreach ($item in $snapshot) {
        $source = Assert-ChildPath (Join-Path $SourceRoot $item.Relative) $SourceRoot
        $target = Assert-ChildPath (Join-Path $DestinationRoot $item.Relative) $DestinationRoot
        Assert-NoReparsePoints $source
        Assert-NoReparsePoints (Split-Path -Parent $target)
        if (Test-Path -LiteralPath $target) { throw "暂存发布路径已存在，未覆盖：$target" }
        if ($item.Directory) { [void][IO.Directory]::CreateDirectory($target) }
        else { [IO.File]::Copy($source, $target, $false) }
    }
    # Re-read both trees: changed/new/deleted source files or incomplete copies
    # abort before the old package is moved. The existing root stays authoritative.
    $expected = ConvertTo-Json -InputObject @($snapshot | Sort-Object Relative) -Depth 3 -Compress
    $current = ConvertTo-Json -InputObject @(Get-PublicationSnapshot $SourceRoot | Sort-Object Relative) -Depth 3 -Compress
    $copied = ConvertTo-Json -InputObject @(Get-PublicationSnapshot $DestinationRoot | Sort-Object Relative) -Depth 3 -Compress
    if ($expected -ne $current -or $expected -ne $copied) { throw '发布内容在复制期间变化或副本不完整，保留现有成功包。' }
}
function Publish-DownloadPackage {
    # Local fixture feeds keep their existing publication behavior. Public feeds
    # export beside their own repository, never into another deployment's data.
    if ($ServerUrl.TrimEnd('/') -ne 'https://test.pinkyudeer.asia') { return }
    $downloadFile = Join-Path (Split-Path -Parent $UpdateRepositoryDirectory) 'companion-package.zip'
    & $nodePath (Join-Path $PSScriptRoot 'publish-download.mjs') $releasePath $UpdateRepositoryDirectory $downloadFile
    if ($LASTEXITCODE -ne 0) { throw '完整下载包发布失败，现有成功包保留。' }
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

# A running companion from this package is stopped instead of waiting for the user.
# Windows Restart Manager names the processes holding package files open (also
# elevated ones, whose paths a normal shell cannot read); only companion
# processes among them are stopped, elevated when needed (one UAC prompt).
function Get-PackageLockers([string]$Path) {
    $files = [string[]]@(Get-ChildItem -LiteralPath $Path -File -Recurse -Force | ForEach-Object FullName)
    if ($files.Count -eq 0) { return @() }
    if (-not ('ZooRestartManager' -as [type])) {
        Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class ZooRestartManager {
    [StructLayout(LayoutKind.Sequential)] struct UniqueProcess { public int ProcessId; public System.Runtime.InteropServices.ComTypes.FILETIME StartTime; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct ProcessInfo {
        public UniqueProcess Process;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string AppName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string ServiceShortName;
        public int ApplicationType; public uint AppStatus; public uint SessionId; [MarshalAs(UnmanagedType.Bool)] public bool Restartable; }
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint handle, int flags, string key);
    [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint handle);
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint handle, uint fileCount, string[] files, uint processCount, UniqueProcess[] processes, uint serviceCount, string[] services);
    [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint handle, out uint needed, ref uint count, [In, Out] ProcessInfo[] info, ref uint reasons);
    public static int[] Lockers(string[] files) {
        uint handle; if (RmStartSession(out handle, 0, Guid.NewGuid().ToString()) != 0) return new int[0];
        try {
            if (RmRegisterResources(handle, (uint)files.Length, files, 0, null, 0, null) != 0) return new int[0];
            uint needed, count = 0, reasons = 0;
            if (RmGetList(handle, out needed, ref count, null, ref reasons) != 234 || needed == 0) return new int[0];
            var info = new ProcessInfo[needed]; count = needed;
            if (RmGetList(handle, out needed, ref count, info, ref reasons) != 0) return new int[0];
            var ids = new List<int>(); for (int i = 0; i < count; i++) ids.Add(info[i].Process.ProcessId); return ids.ToArray();
        } finally { RmEndSession(handle); }
    }
}
'@
    }
    return [ZooRestartManager]::Lockers($files)
}
function Invoke-UpdateShutdownProcess([string]$Agent, [string]$PackagePath, [string[]]$Arguments, [int]$TimeoutMs) {
    $start = [Diagnostics.ProcessStartInfo]::new($Agent)
    $start.WorkingDirectory = $PackagePath; $start.UseShellExecute = $false; $start.CreateNoWindow = $true
    $start.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    foreach ($argument in $Arguments) { $start.ArgumentList.Add($argument) }
    $request = [Diagnostics.Process]::Start($start)
    try {
        if (-not $request.WaitForExit($TimeoutMs)) { $request.Kill(); return -1 }
        return $request.ExitCode
    }
    finally { $request.Dispose() }
}
function Request-PackageUpdateShutdown([string]$Path, [Diagnostics.Stopwatch]$Clock) {
    $agent = Join-Path $Path 'app/Zoo.Agent.exe'
    if (-not (Test-Path -LiteralPath $agent -PathType Leaf)) { $agent = Join-Path $Path 'Zoo.Agent.exe' }
    if (-not (Test-Path -LiteralPath $agent -PathType Leaf)) { return }
    try {
        $configPath = Join-Path $Path 'Zoo.config.json'
        $configuredData = if (Test-Path -LiteralPath $configPath -PathType Leaf) { [string](Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json).dataDirectory } else { '' }
        $arguments = @('--request-shutdown-for-update')
        if (-not [string]::IsNullOrWhiteSpace($configuredData)) {
            $targetData = if ([IO.Path]::IsPathRooted($configuredData)) { [IO.Path]::GetFullPath($configuredData) } else { [IO.Path]::GetFullPath((Join-Path $Path $configuredData)) }
            $arguments += @('--data-dir', $targetData)
        }
        else {
            # Match the launcher's deployment-scoped default when Zoo.config.json
            # intentionally has no explicit dataDirectory.
            $deployment = Join-Path $Path 'app/deployment.json'
            if (Test-Path -LiteralPath $deployment -PathType Leaf) {
                $fixedServer = [string](Get-Content -LiteralPath $deployment -Raw | ConvertFrom-Json).serverUrl
                if (-not [string]::IsNullOrWhiteSpace($fixedServer)) { $arguments += @('--fixed-server', $fixedServer) }
            }
        }
        # Older installed Agents already support the generic IPC entry point.
        # The compatibility attempt shares the same ten-second deadline.
        foreach ($mode in @('current', 'legacy')) {
            $remainingMs = [int][Math]::Max(0, 10000 - $Clock.ElapsedMilliseconds)
            if ($remainingMs -eq 0) { return }
            $modeArguments = if ($mode -eq 'legacy') { @('--ipc', 'shutdownForUpdate') + @($arguments | Select-Object -Skip 1) } else { $arguments }
            $exit = Invoke-UpdateShutdownProcess $agent $Path $modeArguments $remainingMs
            if ($exit -eq -1) { return }
            if ($exit -eq 0) { Write-Output 'Agent acknowledged update shutdown.'; return }
        }
    }
    catch { Write-Warning 'Agent update shutdown unavailable; using the package process fallback.' }
}
function Stop-PackageProcesses([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) { return }
    $names = @('Zoo', 'Zoo.Desktop', 'Zoo.Agent', 'Zoo.Update', 'Zoo.Launcher', 'Zoo.Collector.IdentityBridge')
    $ids = @(Get-PackageLockers $Path | Where-Object { $_ -ne $PID } | ForEach-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue } |
        Where-Object { $names -contains $_.ProcessName } | ForEach-Object Id | Select-Object -Unique)
    if ($ids.Count -eq 0) { return }
    $script:relaunchCompanion = $true
    $gracefulClock = [Diagnostics.Stopwatch]::StartNew()
    Request-PackageUpdateShutdown $Path $gracefulClock
    # shutdownForUpdate saves parsed batches before acknowledging, then allows
    # the IPC reply to flush before cancelling the Agent loop.
    do {
        $agentIds = @($ids | ForEach-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue } | Where-Object ProcessName -eq 'Zoo.Agent')
        if ($agentIds.Count -eq 0 -or $gracefulClock.ElapsedMilliseconds -ge 10000) { break }
        Start-Sleep -Milliseconds 100
    } while ($true)
    $ids = @((@($ids) + @(Get-PackageLockers $Path)) | Where-Object { $_ -ne $PID } |
        ForEach-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue } |
        Where-Object { $names -contains $_.ProcessName } | ForEach-Object Id | Select-Object -Unique)
    foreach ($id in $ids) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Milliseconds 500
    $remaining = @($ids | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
    if ($remaining.Count -gt 0) {
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes("Stop-Process -Id $($remaining -join ',') -Force -ErrorAction SilentlyContinue"))
        Write-Output 'Stopping the running companion (elevated)...'
        Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList @('-NoProfile', '-EncodedCommand', $encoded)
    }
    for ($i = 0; $i -lt 20 -and @($ids | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue }).Count -gt 0; $i++) { Start-Sleep -Milliseconds 250 }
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

$stagePath = Assert-ChildPath (Join-Path $packageParent '.collector.stage') $packageParent
$previousPath = Assert-ChildPath (Join-Path $packageParent '.collector.previous') $packageParent
$stageApp = Join-Path $stagePath 'app'
Assert-NoReparsePoints $workBuildRoot
New-Item -ItemType Directory -Path $workBuildRoot -Force | Out-Null
$lockPath = Assert-ChildPath (Join-Path $workBuildRoot '.collector.lock') $workBuildRoot
Assert-NoReparsePoints $lockPath
try { $buildLock = [IO.File]::Open($lockPath, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None) }
catch { throw '已有伴侣构建正在运行，未创建第二份构建。' }
$compilationRoot = Assert-ChildPath (Join-Path $workBuildRoot '.collector.compile') $workBuildRoot
$installed = $false
$previousMoved = $false
$ownsStage = $false
$ownsCompilation = $false
try {
    foreach ($temporary in @($stagePath, $previousPath, $compilationRoot)) {
        Assert-NoReparsePoints $temporary
        if (Test-Path -LiteralPath $temporary) { throw "存在待恢复构建目录，未覆盖：$temporary" }
    }
    if ($UpdateSigningDirectory) {
        # This option already denotes an isolated fixture identity. Resolve it
        # before hashing so first preparation and later reuse have one identity.
        & $nodePath --input-type=module -e "import { pathToFileURL } from 'node:url'; const { loadOrCreateUpdateSigningKey } = await import(pathToFileURL(process.argv[1])); await loadOrCreateUpdateSigningKey(process.argv[2]);" (Join-Path $zooPaths.serverRoot 'engine/companion-updates.mjs') $UpdateSigningDirectory
        if ($LASTEXITCODE -ne 0) { throw '无法读取隔离签名身份，保留现有成功包。' }
    }
    if ($CertificateThumbprint -and -not $SignToolPath) {
        $kitsPath = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
        $SignToolPath = Get-ChildItem -LiteralPath $kitsPath -Filter signtool.exe -File -Recurse | Where-Object { $_.Directory.Name -eq 'x64' } | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
        if (-not $SignToolPath) { throw 'Official Windows SDK SignTool is required.' }
    }
    $runtimePackDirectory = $null
    $dotnetRoot = $null
    $bundledRuntimeVersion = $null
    if ($SelfContained -and -not $LegacySelfContained) {
        $runtimePropertiesJson = & dotnet msbuild (Join-Path $companionRoot 'Agent/Agent.csproj') -nologo '-getProperty:BundledNETCoreAppPackageVersion,NetCoreRoot,NuGetPackageRoot'
        if ($LASTEXITCODE -ne 0) { throw '无法确定SDK对应的官方.NET运行时包。' }
        $runtimeProperties = ($runtimePropertiesJson -join "`n" | ConvertFrom-Json).Properties
        $bundledRuntimeVersion = [string]$runtimeProperties.BundledNETCoreAppPackageVersion
        if ($bundledRuntimeVersion -notmatch '^10\.0\.\d+$') { throw 'SDK没有提供稳定.NET10运行时版本。' }
        $runtimePackDirectory = Join-Path ([string]$runtimeProperties.NuGetPackageRoot) "microsoft.netcore.app.runtime.win-x64/$bundledRuntimeVersion"
        $dotnetRoot = [string]$runtimeProperties.NetCoreRoot
    }
    # NuGet restore changes the Agent lock's RID section. Settle it before
    # fingerprinting instead of rejecting a successful build for that change.
    $ownsCompilation = $true
    $restoreArtifacts = Join-Path $compilationRoot 'restore'
    if ($SelfContained) {
        Invoke-Dotnet -Arguments @('restore', (Join-Path $companionRoot 'Agent/Agent.csproj'), '-r', 'win-x64', '-p:SelfContained=true', '--force-evaluate', '--artifacts-path', $restoreArtifacts)
    }
    Invoke-Dotnet -Arguments @('restore', (Join-Path $companionRoot 'Agent/Agent.csproj'), '-r', 'win-x64', "-p:SelfContained=$selfContainedArgument", '--force-evaluate', '--artifacts-path', $restoreArtifacts)
    $inputParameters = [ordered]@{ serverUrl = $ServerUrl; dataDirectory = $DataDirectory; installed = $installedPath;
        repository = $UpdateRepositoryDirectory; signing = $UpdateSigningDirectory; certificate = $CertificateThumbprint;
        signTool = $SignToolPath; nodeVersion = [string](& $nodePath --version);
        rid = 'win-x64'; configuration = 'Release'; selfContained = $SelfContained; legacySelfContained = [bool]$LegacySelfContained;
        runtimePackDirectory = $runtimePackDirectory; dotnetRoot = $dotnetRoot }
    $inputFingerprint = Get-DistributionFingerprint $workspaceRoot $inputParameters
    if (Test-DistributionCache $releasePath $inputFingerprint) {
        if (-not $SkipUpdatePublication) {
            $publishedUpdate = Invoke-UpdateTool -Arguments @('publish', '--package', $releasePath)
            Publish-DownloadPackage
        }
        Write-Output "Reused verified package: $releasePath"
        return
    }
    # Check mapped files before doing work. Unchanged verified packages above
    # are safe to reuse while running; only replacements require exclusive access.
    Stop-PackageProcesses $releasePath
    Assert-UnlockedPackage $releasePath
    $ownsStage = $true
    $ownsCompilation = $true
    New-Item -ItemType Directory -Path $stageApp -Force | Out-Null
    # Release packages must contain current sources even if an old build was
    # produced with a clock ahead of this machine. Both executables are explicit
    # build roots; Desktop references only the IPC contracts.
    $buildArtifacts = Join-Path $compilationRoot 'release'
    foreach ($project in @('Desktop', 'Agent')) {
        Invoke-Dotnet -Arguments @('build', (Join-Path $companionRoot "$project/$project.csproj"), '-c', 'Release', '-m:1', '-r', 'win-x64', '--self-contained', $selfContainedArgument, '--artifacts-path', $buildArtifacts, '-t:Rebuild', '-p:PublishSingleFile=false', '-p:DebugType=None', '-p:DebugSymbols=false', '-p:CopyDebugSymbolFilesFromPackages=false')
    }
    foreach ($project in @('Desktop', 'Agent')) {
        Invoke-Dotnet -Arguments @('publish', (Join-Path $companionRoot "$project/$project.csproj"), '-c', 'Release', '-m:1', '-r', 'win-x64', '--self-contained', $selfContainedArgument, '--no-build', '--artifacts-path', $buildArtifacts, '-p:PublishSingleFile=false', '-p:DebugType=None', '-p:DebugSymbols=false', '-p:CopyDebugSymbolFilesFromPackages=false', '-o', $stageApp)
    }
    if ($SelfContained -and -not $LegacySelfContained) {
        & $nodePath (Join-Path $PSScriptRoot 'package-runtime.mjs') --app $stageApp --runtime-pack $runtimePackDirectory --dotnet-root $dotnetRoot --version $bundledRuntimeVersion
        if ($LASTEXITCODE -ne 0) { throw '可选.NET运行时布局生成失败。' }
    }
    [void](Assert-ChildPath $buildArtifacts $compilationRoot)
    Remove-Item -LiteralPath $buildArtifacts -Recurse -Force
    # The game is a 64-bit Mono process: the bridge and every library are x64. The
    # libraries are user-provided third-party files copied verbatim, never rebuilt.
    $bridgeOutput = Assert-ChildPath (Join-Path $compilationRoot 'identity-bridge') $compilationRoot
    Invoke-Dotnet -Arguments @('build', (Join-Path $companionRoot 'Collector/IdentityBridge/IdentityBridge.csproj'), '-c', 'Release', '-m:1', '-t:Rebuild', '-p:PlatformTarget=x64', "-p:HearthMirrorLibraryDir=$identityLibraryPath", '-p:DebugType=None', '-p:DebugSymbols=false', '--artifacts-path', ((Join-Path $compilationRoot 'identity-bridge-build') + [IO.Path]::DirectorySeparatorChar), '-o', $bridgeOutput)
    $stageBridge = Join-Path $stageApp 'IdentityBridge'
    New-Item -ItemType Directory -Path $stageBridge -Force | Out-Null
    foreach ($file in Get-ChildItem -LiteralPath $bridgeOutput -File) { Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $stageBridge $file.Name) -Force }
    # Library files win over the bridge's own copies (e.g. a newer Newtonsoft.Json 13.x).
    foreach ($file in Get-ChildItem -LiteralPath $identityLibraryPath -File) { Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $stageBridge $file.Name) -Force }
    foreach ($required in @('Zoo.Collector.IdentityBridge.exe', 'HearthMirror.dll')) {
        if (-not (Test-Path -LiteralPath (Join-Path $stageBridge $required) -PathType Leaf)) { throw "Party roster bridge is missing $required." }
    }
    $bridgeBytes = [IO.File]::ReadAllBytes((Join-Path $stageBridge 'Zoo.Collector.IdentityBridge.exe'))
    if ([BitConverter]::ToUInt16($bridgeBytes, [BitConverter]::ToInt32($bridgeBytes, 0x3c) + 4) -ne 0x8664) { throw 'Party roster bridge must be an x64 build.' }
    # Native package symbols are unnecessary for running the application.
    foreach ($symbol in Get-ChildItem -LiteralPath $stageApp -Filter '*.pdb' -File -Recurse) {
        $symbolPath = Assert-ChildPath $symbol.FullName $stagePath
        Remove-Item -LiteralPath $symbolPath -Force
    }
    & $nodePath (Join-Path $PSScriptRoot 'verify-windows-runtime.mjs') $stageApp $selfContainedArgument
    if ($LASTEXITCODE -ne 0) { throw 'Windows 发布依赖检查失败。' }
    if ($SelfContained) {
        & $nodePath (Join-Path $PSScriptRoot 'verify-windows-startup.mjs') $stageApp (Join-Path $compilationRoot 'startup-checks')
        if ($LASTEXITCODE -ne 0) { throw '自带运行环境启动检查失败，未发布。' }
    }
    & (Join-Path $PSScriptRoot 'build-launcher.ps1') -OutputPath (Join-Path $stagePath 'Zoo.exe')
    # The signed app can refresh an older root launcher before writing a newer
    # replacement journal. This small copy uses the existing release trust root.
    Copy-Item -LiteralPath (Join-Path $stagePath 'Zoo.exe') -Destination (Join-Path $stageApp 'Zoo.Launcher.exe')
    & (Join-Path $PSScriptRoot 'build-launcher.ps1') -OutputPath (Join-Path $stageApp 'Zoo.Update.exe') -UpdateWorker
    Copy-Item -LiteralPath (Join-Path $zooPaths.docsRoot 'operations/companion/platform-README.md') -Destination (Join-Path $stageApp 'README.md') -Force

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
            # These belong at the publication root, never under signed app/legacy.
            if (Test-PublicationRelativePath $relative) { continue }
            # The retired in-game extension (and any copy an earlier publisher
            # placed under plugins or bundled-plugins) never migrates forward.
            if ($relative -match '(^|\\)(bundled-)?plugins\\') { continue }
            if ($relative.StartsWith('app\', [StringComparison]::OrdinalIgnoreCase)) {
                $appRelative = $relative.Substring(4)
                if ($appRelative -in @('README.md', 'release-manifest.json', 'deployment.json', 'update-installed.json') -or $generatedFiles.Contains($appRelative) -or
                    ($previousBuildFiles.Contains($relative) -and -not $appRelative.StartsWith('legacy\', [StringComparison]::OrdinalIgnoreCase))) { continue }
                if ($appRelative.StartsWith('legacy\', [StringComparison]::OrdinalIgnoreCase)) {
                    Copy-PreservedFile $file.FullName (Join-Path $stageApp $appRelative)
                }
                else { Copy-PreservedFile $file.FullName (Join-Path (Join-Path $stageApp 'legacy') $appRelative) }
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
    if ($configurationSource -eq $existingConfig) {
        Copy-PreservedFile $existingConfig (Join-Path $stagePath 'Zoo.config.json')
    }
    else {
        $configuration = if ($hasExplicitDataDirectory) { [ordered]@{ dataDirectory = $DataDirectory } } else { [ordered]@{} }
        $configuration | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stagePath 'Zoo.config.json') -Encoding utf8
    }

    # The user only needs to know one program: Zoo.exe at the top level starts
    # the others from app/. A second top-level executable fails the package.
    & $nodePath (Join-Path $PSScriptRoot 'check-single-entry.mjs') $stagePath --entry 'Zoo.exe'
    if ($LASTEXITCODE -ne 0) { throw '安装目录顶层出现了第二个可执行文件，未发布。' }

    $signatureState = 'unsigned'
    if ($CertificateThumbprint) {
        & (Join-Path $PSScriptRoot 'sign-windows.ps1') -OutputDirectory $stageApp -CertificateThumbprint $CertificateThumbprint -SignToolPath $SignToolPath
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
    # Source, tools, parameters and signing identity must stay stable throughout
    # preparation. A concurrent edit never replaces the last complete package.
    $finalFingerprint = Get-DistributionFingerprint $workspaceRoot $inputParameters
    if ($inputFingerprint -ne $finalFingerprint) { throw '构建输入在构建期间变化，保留现有成功包。' }
    $manifestPath = Join-Path $stageApp 'release-manifest.json'
    $releaseFiles = @(Get-ChildItem -LiteralPath $stagePath -File -Recurse | Where-Object { $_.FullName -ne $manifestPath } | Sort-Object FullName | ForEach-Object {
        [ordered]@{ name = [IO.Path]::GetRelativePath($stagePath, $_.FullName).Replace('\','/'); bytes = $_.Length; sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
    })
    [ordered]@{ product = 'Zoo Companion'; version = $releaseVersion; rid = 'win-x64'; build = $updateRelease.build; releaseId = $updateRelease.releaseId; builtAt = [DateTimeOffset]::UtcNow.ToString('o'); signature = $signatureState; inputFingerprint = $finalFingerprint; files = $releaseFiles } |
        ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $manifestPath -Encoding utf8

    # Never publish over mapped executables or runtime files. The old directory
    # stays intact if preflight fails; updates request durable shutdown first.
    Assert-NoReparsePoints $releasePath
    Stop-PackageProcesses $releasePath
    Assert-UnlockedPackage $releasePath
    Copy-PublicationState $releasePath $stagePath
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
    # A repository failure leaves the new complete local package intact for a
    # publication-only retry; the replaced package is no longer retained.
    if (-not $SkipUpdatePublication) {
        $publishedUpdate = Invoke-UpdateTool -Arguments @('publish', '--package', $releasePath)
        Publish-DownloadPackage
    }
    if ($previousMoved) {
        [void](Assert-ChildPath $previousPath $packageParent)
        Assert-NoReparsePoints $previousPath
        Remove-Item -LiteralPath $previousPath -Recurse -Force
        $previousMoved = $false
    }
    Write-Output "Open directly: $(Join-Path $releasePath 'Zoo.exe')"
    # A companion stopped for this build is started again (the launcher asks for elevation).
    if ($script:relaunchCompanion) { Start-Process -FilePath (Join-Path $releasePath 'Zoo.exe') -WorkingDirectory $releasePath -WindowStyle Hidden; Write-Output 'Companion restarted.' }
    Write-Output "Authenticode: $signatureState"
    if ($SkipUpdatePublication) { Write-Output 'Local test package only; update feed unchanged.' }
    else { Write-Output "Update: $($publishedUpdate.version) / $($publishedUpdate.build) / $($publishedUpdate.releaseId)" }
}
finally {
    try {
    if ($ownsCompilation -and (Test-Path -LiteralPath $compilationRoot -PathType Container)) {
        [void](Assert-ChildPath $compilationRoot $workBuildRoot)
        Assert-NoReparsePoints $compilationRoot
        Remove-Item -LiteralPath $compilationRoot -Recurse -Force
    }
    if ($ownsStage -and -not $installed -and (Test-Path -LiteralPath $stagePath -PathType Container)) {
        [void](Assert-ChildPath $stagePath $packageParent)
        Assert-NoReparsePoints $stagePath
        Remove-Item -LiteralPath $stagePath -Recurse -Force
    }
    if ($installed -and $previousMoved -and (Test-Path -LiteralPath $previousPath -PathType Container)) {
        [void](Assert-ChildPath $previousPath $packageParent)
        Assert-NoReparsePoints $previousPath
        Remove-Item -LiteralPath $previousPath -Recurse -Force
    }
    }
    finally { $buildLock.Dispose() }
}
