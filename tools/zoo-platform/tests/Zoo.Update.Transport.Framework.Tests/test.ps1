[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$workspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$workRoot = if ($env:ZOO_WORK_ROOT) { [IO.Path]::GetFullPath($env:ZOO_WORK_ROOT) } else { Join-Path (Split-Path -Parent $workspace) 'zoo-work' }
$testDirectory = Join-Path $workRoot ('tmp/framework-transport-tests-' + [Guid]::NewGuid().ToString('N'))
try {
    New-Item -ItemType Directory -Path $testDirectory -Force | Out-Null
    $source = Join-Path $PSScriptRoot '../../src/Zoo.Update'
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    $runner = Join-Path $testDirectory 'FrameworkTransport.Tests.exe'
    & $compiler /nologo /target:exe /platform:x64 /reference:System.Runtime.Serialization.dll "/out:$runner" `
        (Join-Path $source 'UpdateCore.cs') (Join-Path $source 'UpdateStaging.cs') (Join-Path $source 'UpdateTransport.cs') `
        (Join-Path $source 'RuntimePrerequisite.cs') (Join-Path $source 'RuntimeDeployment.cs') (Join-Path $source 'CompanionProcesses.cs') `
        (Join-Path $PSScriptRoot 'Driver.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Framework 压缩传输测试编译失败。' }
    & node (Join-Path $PSScriptRoot 'test.mjs') $runner
    if ($LASTEXITCODE -ne 0) { throw 'Framework 压缩传输回归失败。' }
}
finally {
    $absolute = [IO.Path]::GetFullPath($testDirectory)
    $prefix = [IO.Path]::GetFullPath((Join-Path $workRoot 'tmp')).TrimEnd('\') + '\'
    if (-not $absolute.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $absolute) -notmatch '^framework-transport-tests-[a-f0-9]{32}$') { throw 'Framework 测试清理路径校验失败。' }
    if (Test-Path -LiteralPath $absolute -PathType Container) {
        if (Get-ChildItem -LiteralPath $absolute -Force -Recurse | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint } | Select-Object -First 1) { throw 'Framework 测试暂存仍含链接，未清理。' }
        Remove-Item -LiteralPath $absolute -Recurse -Force
    }
}
