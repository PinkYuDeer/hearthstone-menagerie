[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$OutputPath, [switch]$UpdateWorker)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'paths.ps1')
$launcherSource = Join-Path $zooPaths.companionRoot 'Zoo.Launcher'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw '未找到 Windows .NET Framework 4 编译器，无法生成启动入口。'
}
$launcherOutput = [IO.Path]::GetFullPath($OutputPath)
New-Item -ItemType Directory -Path (Split-Path -Parent $launcherOutput) -Force | Out-Null
$compilerOptions = @()
$manifest = Join-Path $launcherSource 'app.manifest'
if ($UpdateWorker) {
    $compilerOptions += '/define:UPDATE_WORKER'
    $manifest = Join-Path $launcherSource 'worker.manifest'
}
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /debug- @compilerOptions `
    /reference:System.Runtime.Serialization.dll `
 /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
    "/out:$launcherOutput" "/win32manifest:$manifest" `
    "/win32icon:$(Join-Path $zooPaths.companionRoot 'Zoo.Desktop/Assets/zoo-logo.ico')" `
    (Join-Path $launcherSource 'Program.cs') (Join-Path $launcherSource 'RuntimeSetupDialog.cs') (Join-Path $zooPaths.companionRoot 'Shared/BrowserAuthorizationCallback.cs') (Join-Path $zooPaths.companionRoot 'Zoo.Update/UpdateCore.cs') (Join-Path $zooPaths.companionRoot 'Zoo.Update/UpdateStaging.cs') (Join-Path $zooPaths.companionRoot 'Zoo.Update/UpdateTransport.cs') (Join-Path $zooPaths.companionRoot 'Zoo.Update/RuntimePrerequisite.cs') `
    (Join-Path $zooPaths.companionRoot 'Zoo.Update/RuntimeDeployment.cs') (Join-Path $zooPaths.companionRoot 'Zoo.Update/CompanionProcesses.cs')
if ($LASTEXITCODE -ne 0) { throw "启动入口编译失败：$LASTEXITCODE" }
Write-Output "Windows launcher: $launcherOutput"
