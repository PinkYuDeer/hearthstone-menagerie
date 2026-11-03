[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$installation = Join-Path $taskRoot 'tools/zoo-platform/artifacts/dist'
# The first shipped launcher has a process-exit race and cannot update itself.
# This one-time workspace repair still downloads only the fixed server's signed
# files, using the original installed public key. It never replaces Zoo.exe,
# Zoo.config.json, login credentials, or the external Agent data directory.
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $start = Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Hidden -PassThru `
        -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"' + $PSCommandPath + '"'))
    $null = $start.Handle
    while (-not $start.WaitForExit(1000)) { }
    exit $start.ExitCode
}
$output = Join-Path $taskRoot 'outputs/update-recovery-engine'
New-Item -ItemType Directory -Path $output -Force | Out-Null
try {
    foreach ($name in @('Zoo.exe','Zoo.config.json','app/deployment.json','app/update-installed.json')) {
        if (-not (Test-Path -LiteralPath (Join-Path $installation $name) -PathType Leaf)) { throw '原程序目录不完整，未进行更新。' }
    }
    # Refuse a live companion instead of terminating it or changing its data.
    $running = Get-CimInstance Win32_Process -Filter "Name='Zoo.Desktop.exe' OR Name='Zoo.Agent.exe'"
    foreach ($process in $running) {
        if (-not $process.ExecutablePath -or $process.ExecutablePath.StartsWith($installation + '\', [StringComparison]::OrdinalIgnoreCase)) {
            throw '请先从托盘退出伴侣，再运行恢复更新。'
        }
    }
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    $hostPath = Join-Path $output 'Recovery.exe'
    & $compiler /nologo /target:exe /platform:x64 /reference:System.Runtime.Serialization.dll "/out:$hostPath" `
        (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/UpdateCore.cs') `
        (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/UpdateStaging.cs') `
        (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/UpdateTransport.cs') `
        (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/RuntimePrerequisite.cs') `
        (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Update/RuntimeDeployment.cs') `
        (Join-Path $taskRoot 'tools/zoo-platform/tests/Zoo.Update.Tests/InstallerDriver.cs') *> (Join-Path $output 'compile.log')
    if ($LASTEXITCODE -ne 0) { throw '恢复工具编译失败，原程序未替换。' }
    # Wait only for the installer, not for the new Desktop that inherits its
    # standard handles. In particular, do not use Start-Process -Wait here.
    $repair = Start-Process -FilePath $hostPath -ArgumentList @(('"' + $installation + '"'), 'repair') `
        -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $output 'result.log') `
        -RedirectStandardError (Join-Path $output 'error.log')
    $null = $repair.Handle # Retain the exit code on Windows PowerShell 5.1.
    while (-not $repair.WaitForExit(1000)) { }
    if ($repair.ExitCode -ne 0) { throw '恢复更新失败，原程序或下载候选已保留。详情见 outputs/update-recovery-engine/result.log。' }
}
catch {
    Add-Type -AssemblyName System.Windows.Forms
    [Windows.Forms.MessageBox]::Show($_.Exception.Message, '动物园 · 恢复更新', 'OK', 'Error') | Out-Null
    exit 1
}
