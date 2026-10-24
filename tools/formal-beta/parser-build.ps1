function Assert-FormalBetaOwnedPath {
    param([string]$Path, [string]$Root)
    $absolute = [IO.Path]::GetFullPath($Path)
    $parent = [IO.Path]::GetFullPath($Root).TrimEnd([IO.Path]::DirectorySeparatorChar)
    if (-not $absolute.StartsWith($parent + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw '解析器切换路径不在预期目录内。'
    }
    # Do not follow junctions while moving or removing build directories.
    for ($current = $absolute; $current; $current = [IO.Path]::GetDirectoryName($current)) {
        if ((Test-Path -LiteralPath $current) -and ((Get-Item -LiteralPath $current -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw '解析器切换路径不能使用目录链接。'
        }
    }
    return $absolute
}

function Assert-FormalBetaParserRuntime {
    param([string]$Directory)
    foreach ($name in @('Zoo.Parser.Worker.dll', 'Zoo.Collector.Core.dll', 'Zoo.Parser.Worker.deps.json', 'Zoo.Parser.Worker.runtimeconfig.json')) {
        $file = Get-Item -LiteralPath (Join-Path $Directory $name) -ErrorAction Stop
        if ($file.PSIsContainer -or $file.Length -eq 0 -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "解析器构建文件无效：$name"
        }
    }
    $null = Get-Content -LiteralPath (Join-Path $Directory 'Zoo.Parser.Worker.deps.json') -Raw | ConvertFrom-Json -ErrorAction Stop
    $runtime = Get-Content -LiteralPath (Join-Path $Directory 'Zoo.Parser.Worker.runtimeconfig.json') -Raw | ConvertFrom-Json -ErrorAction Stop
    if ($runtime.runtimeOptions.tfm -ne 'net10.0') { throw '解析器运行时不是net10.0。' }
}

function New-FormalBetaParserBuild {
    param([string]$WorkspaceRoot)
    $buildRoot = Join-Path $WorkspaceRoot 'data/formal-beta/parser-build'
    $stage = Assert-FormalBetaOwnedPath -Path (Join-Path $buildRoot ([guid]::NewGuid().ToString('N'))) -Root $WorkspaceRoot
    New-Item -ItemType Directory -Path $stage -Force | Out-Null
    $previousResolver = $env:MSBuildEnableWorkloadResolver
    try {
        $env:MSBuildEnableWorkloadResolver = 'false'
        # --artifacts-path isolates project references AND intermediates. Never build
        # into the directory from which the old worker is currently executing.
        & dotnet build (Join-Path $WorkspaceRoot 'tools/zoo-platform/src/Zoo.Parser.Worker/Zoo.Parser.Worker.csproj') `
            -c Release -m:1 --artifacts-path $stage | Out-Host
        if ($LASTEXITCODE -ne 0) { throw '解析器独立构建失败；现有服务未停止。' }
        $runtime = Join-Path $stage 'bin/Zoo.Parser.Worker/release'
        Assert-FormalBetaParserRuntime -Directory $runtime
        return [pscustomobject]@{ Stage = $stage; Runtime = $runtime; Previous = (Join-Path $stage 'previous-runtime'); Installed = $false; HadPrevious = $false }
    } catch {
        Remove-FormalBetaBuildStage -Stage $stage -WorkspaceRoot $WorkspaceRoot
        throw
    } finally { $env:MSBuildEnableWorkloadResolver = $previousResolver }
}

function Install-FormalBetaParserBuild {
    param($Build, [string]$Target, [string]$WorkspaceRoot)
    $targetPath = Assert-FormalBetaOwnedPath -Path $Target -Root (Join-Path $WorkspaceRoot 'tools/zoo-platform/src/Zoo.Parser.Worker/bin')
    $null = Assert-FormalBetaOwnedPath -Path $Build.Stage -Root (Join-Path $WorkspaceRoot 'data/formal-beta/parser-build')
    $null = Assert-FormalBetaOwnedPath -Path $Build.Runtime -Root $Build.Stage
    $null = Assert-FormalBetaOwnedPath -Path $Build.Previous -Root $Build.Stage
    Assert-FormalBetaParserRuntime -Directory $Build.Runtime
    if (Test-Path -LiteralPath $targetPath) {
        Move-Item -LiteralPath $targetPath -Destination $Build.Previous -ErrorAction Stop
        $Build.HadPrevious = $true
    }
    # Directory moves are on the same workspace volume. On failure the caller
    # restores Previous before restarting the old service.
    New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($targetPath)) -Force | Out-Null
    Move-Item -LiteralPath $Build.Runtime -Destination $targetPath -ErrorAction Stop
    $Build.Installed = $true
}

function Restore-FormalBetaParserBuild {
    param($Build, [string]$Target, [string]$WorkspaceRoot)
    $targetPath = Assert-FormalBetaOwnedPath -Path $Target -Root (Join-Path $WorkspaceRoot 'tools/zoo-platform/src/Zoo.Parser.Worker/bin')
    $null = Assert-FormalBetaOwnedPath -Path $Build.Previous -Root (Join-Path $WorkspaceRoot 'data/formal-beta/parser-build')
    if ($Build.HadPrevious) { Assert-FormalBetaParserRuntime -Directory $Build.Previous }
    if ($Build.Installed -and (Test-Path -LiteralPath $targetPath)) {
        Remove-Item -LiteralPath $targetPath -Recurse -Force -ErrorAction Stop
        $Build.Installed = $false
    }
    if ($Build.HadPrevious) {
        Move-Item -LiteralPath $Build.Previous -Destination $targetPath -ErrorAction Stop
        $Build.HadPrevious = $false
    }
}

function Remove-FormalBetaBuildStage {
    param([string]$Stage, [string]$WorkspaceRoot)
    $path = Assert-FormalBetaOwnedPath -Path $Stage -Root (Join-Path $WorkspaceRoot 'data/formal-beta/parser-build')
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop }
}
