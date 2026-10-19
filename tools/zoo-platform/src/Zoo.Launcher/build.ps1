[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$OutputPath)
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw '未找到 Windows .NET Framework 4 编译器，无法生成启动入口。'
}
$launcherOutput = [IO.Path]::GetFullPath($OutputPath)
New-Item -ItemType Directory -Path (Split-Path -Parent $launcherOutput) -Force | Out-Null
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /debug- `
    /reference:System.Runtime.Serialization.dll `
    "/out:$launcherOutput" "/win32manifest:$(Join-Path $PSScriptRoot 'app.manifest')" `
    "/win32icon:$(Join-Path $PSScriptRoot '../Zoo.Desktop/Assets/zoo-logo.ico')" `
    (Join-Path $PSScriptRoot 'Program.cs') (Join-Path $PSScriptRoot '../Zoo.Update/UpdateCore.cs')
if ($LASTEXITCODE -ne 0) { throw "启动入口编译失败：$LASTEXITCODE" }
Write-Output "Windows launcher: $launcherOutput"
