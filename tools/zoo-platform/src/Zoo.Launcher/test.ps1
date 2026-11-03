[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$testDirectory = Join-Path ([IO.Path]::GetTempPath()) ('zoo-launcher-tests-' + [Guid]::NewGuid().ToString('N'))
try {
    New-Item -ItemType Directory -Path $testDirectory -Force | Out-Null
    $launcher = Join-Path $testDirectory 'Zoo.exe'
    & (Join-Path $PSScriptRoot 'build.ps1') -OutputPath $launcher
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    $fixtureApplication = Join-Path $testDirectory 'app'
    New-Item -ItemType Directory -Path $fixtureApplication -Force | Out-Null
    & $compiler /nologo /target:exe /platform:x64 "/out:$(Join-Path $fixtureApplication 'Zoo.Desktop.exe')" (Join-Path $PSScriptRoot 'ActivationFixture.cs')
    if ($LASTEXITCODE -ne 0) { throw '浏览器回调测试fixture编译失败。' }
    $testRunner = Join-Path $testDirectory 'Launcher.Tests.exe'
    & $compiler /nologo /target:exe /platform:x64 /main:Zoo.Launcher.Tests "/out:$testRunner" `
        /reference:System.Runtime.Serialization.dll `
 /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
        (Join-Path $PSScriptRoot 'Program.cs') (Join-Path $PSScriptRoot 'RuntimeSetupDialog.cs') (Join-Path $PSScriptRoot '../Shared/BrowserAuthorizationCallback.cs') (Join-Path $PSScriptRoot '../Zoo.Update/UpdateCore.cs') (Join-Path $PSScriptRoot '../Zoo.Update/UpdateStaging.cs') (Join-Path $PSScriptRoot '../Zoo.Update/UpdateTransport.cs') (Join-Path $PSScriptRoot '../Zoo.Update/RuntimePrerequisite.cs') (Join-Path $PSScriptRoot 'Tests.cs') `
        (Join-Path $PSScriptRoot '../Zoo.Update/RuntimeDeployment.cs') (Join-Path $PSScriptRoot '../Zoo.Update/CompanionProcesses.cs')
    if ($LASTEXITCODE -ne 0) { throw '启动入口测试编译失败。' }
    & $testRunner $launcher
    if ($LASTEXITCODE -ne 0) { throw '启动入口测试失败。' }
}
finally {
    $absolute = [IO.Path]::GetFullPath($testDirectory)
    $tempPrefix = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if (-not $absolute.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase) -or
        (Split-Path -Leaf $absolute) -notmatch '^zoo-launcher-tests-[a-f0-9]{32}$') { throw '测试暂存路径校验失败，未执行清理。' }
    if (Test-Path -LiteralPath $absolute -PathType Container) { Remove-Item -LiteralPath $absolute -Recurse -Force }
}
