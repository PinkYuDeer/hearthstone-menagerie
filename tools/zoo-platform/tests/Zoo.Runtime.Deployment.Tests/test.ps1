[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$workspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$workRoot = if ($env:ZOO_WORK_ROOT) { [IO.Path]::GetFullPath($env:ZOO_WORK_ROOT) } else { Join-Path (Split-Path -Parent $workspace) 'zoo-work' }
$testDirectory = Join-Path $workRoot ('tmp/runtime-deployment-tests-' + [Guid]::NewGuid().ToString('N'))
try {
    New-Item -ItemType Directory -Path $testDirectory -Force | Out-Null
    $source = Join-Path $PSScriptRoot '../../src/Zoo.Update'
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    $runner = Join-Path $testDirectory 'RuntimeDeployment.Tests.exe'
    & $compiler /nologo /target:exe /platform:x64 /reference:System.Runtime.Serialization.dll "/out:$runner" `
        (Join-Path $source 'UpdateCore.cs') (Join-Path $source 'UpdateStaging.cs') (Join-Path $source 'UpdateTransport.cs') `
        (Join-Path $source 'RuntimePrerequisite.cs') (Join-Path $source 'RuntimeDeployment.cs') (Join-Path $PSScriptRoot 'Tests.cs')
    if ($LASTEXITCODE -ne 0) { throw '运行环境部署回归编译失败。' }
    & $runner (Join-Path $testDirectory 'fixtures')
    if ($LASTEXITCODE -ne 0) { throw '运行环境部署回归失败。' }
}
finally {
    $absolute = [IO.Path]::GetFullPath($testDirectory)
    $prefix = [IO.Path]::GetFullPath((Join-Path $workRoot 'tmp')).TrimEnd('\') + '\'
    if (-not $absolute.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $absolute) -notmatch '^runtime-deployment-tests-[a-f0-9]{32}$') { throw '测试清理路径校验失败。' }
    if (Test-Path -LiteralPath $absolute -PathType Container) {
        if (Get-ChildItem -LiteralPath $absolute -Force -Recurse | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint } | Select-Object -First 1) { throw '测试暂存仍含链接，未清理。' }
        Remove-Item -LiteralPath $absolute -Recurse -Force
    }
}
