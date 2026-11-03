[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$testDirectory = Join-Path ([IO.Path]::GetTempPath()) ('zoo-update-tests-' + [Guid]::NewGuid().ToString('N'))
try {
    New-Item -ItemType Directory -Path $testDirectory -Force | Out-Null
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    $core = Join-Path $PSScriptRoot '../../src/Zoo.Update/UpdateCore.cs'
    $staging = Join-Path $PSScriptRoot '../../src/Zoo.Update/UpdateStaging.cs'
    $transport = Join-Path $PSScriptRoot '../../src/Zoo.Update/UpdateTransport.cs'
    $runtime = Join-Path $PSScriptRoot '../../src/Zoo.Update/RuntimePrerequisite.cs'
    $deployment = Join-Path $PSScriptRoot '../../src/Zoo.Update/RuntimeDeployment.cs'
    & $compiler /nologo /target:winexe /platform:x64 "/out:$(Join-Path $testDirectory 'Good.exe')" (Join-Path $PSScriptRoot 'Fixture.cs')
    if ($LASTEXITCODE -ne 0) { throw '成功启动fixture编译失败。' }
    & $compiler /nologo /target:winexe /platform:x64 /define:FAIL "/out:$(Join-Path $testDirectory 'Bad.exe')" (Join-Path $PSScriptRoot 'Fixture.cs')
    if ($LASTEXITCODE -ne 0) { throw '失败启动fixture编译失败。' }
    & $compiler /nologo /target:exe /platform:x64 /reference:System.Runtime.Serialization.dll "/out:$(Join-Path $testDirectory 'Installer.exe')" $core $staging $transport $runtime $deployment (Join-Path $PSScriptRoot 'InstallerDriver.cs')
    if ($LASTEXITCODE -ne 0) { throw '安装器测试宿主编译失败。' }
    & $compiler /nologo /target:exe /platform:x64 /reference:System.Runtime.Serialization.dll "/out:$(Join-Path $testDirectory 'Tests.exe')" $core $staging $transport $runtime $deployment (Join-Path $PSScriptRoot 'Tests.cs') (Join-Path $PSScriptRoot 'StagingAccessTests.cs')
    if ($LASTEXITCODE -ne 0) { throw '更新测试编译失败。' }
    & (Join-Path $testDirectory 'Tests.exe') $testDirectory
    if ($LASTEXITCODE -ne 0) { throw 'Windows热更新测试失败。' }
}
finally {
    $absolute = [IO.Path]::GetFullPath($testDirectory)
    $tempPrefix = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if (-not $absolute.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase) -or
        (Split-Path -Leaf $absolute) -notmatch '^zoo-update-tests-[a-f0-9]{32}$') { throw '测试暂存路径校验失败，未执行清理。' }
    if (Test-Path -LiteralPath $absolute -PathType Container) {
        # Tests remove their own junctions before cleanup. Never follow a link.
        if (Get-ChildItem -LiteralPath $absolute -Force -Recurse | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint } | Select-Object -First 1) { throw '测试目录仍含链接，未递归清理。' }
        Remove-Item -LiteralPath $absolute -Recurse -Force
    }
}
