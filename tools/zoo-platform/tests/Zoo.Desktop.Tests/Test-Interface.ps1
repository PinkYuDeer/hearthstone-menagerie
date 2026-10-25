[CmdletBinding()]
param(
    [string]$DesktopPath = (Join-Path $PSScriptRoot '../../src/Zoo.Desktop/bin/Release/net10.0/Zoo.Desktop.exe'),
    [string]$OutputDirectory = (Join-Path $(if ($env:ZOO_WORK_ROOT) { $env:ZOO_WORK_ROOT } else { Join-Path $env:USERPROFILE 'Documents/ChatGPT/zoo-work' }) 'logs/desktop-interface'),
    [string[]]$Scenes = @()
)
$ErrorActionPreference = 'Stop'
$desktop = [IO.Path]::GetFullPath($DesktopPath)
$output = [IO.Path]::GetFullPath($OutputDirectory)
if (-not (Test-Path -LiteralPath $desktop -PathType Leaf)) { throw '请先构建 Zoo.Desktop Release。' }
New-Item -ItemType Directory -Path $output -Force | Out-Null
$results = @()
# Exercise real startup before rendering the isolated preview fixtures.
$smokeState = Join-Path $output ('state-startup-' + [Guid]::NewGuid().ToString('N'))
$smokeStart = [Diagnostics.ProcessStartInfo]::new($desktop)
$smokeStart.UseShellExecute = $false
$smokeStart.CreateNoWindow = $true
$smokeStart.RedirectStandardOutput = $true
$smokeStart.RedirectStandardError = $true
foreach ($argument in @('--smoke-ui', '--data-dir', $smokeState)) { $smokeStart.ArgumentList.Add($argument) }
$smoke = [Diagnostics.Process]::Start($smokeStart)
$smokeOutput = $smoke.StandardOutput.ReadToEndAsync()
$smokeError = $smoke.StandardError.ReadToEndAsync()
try {
    if (-not $smoke.WaitForExit(60000)) {
        $smoke.Kill()
        $smoke.WaitForExit()
        throw '真实桌面启动冒烟超时。'
    }
    if ($smoke.ExitCode -ne 0) { throw "真实桌面启动冒烟失败，退出码：$($smoke.ExitCode)" }
    if (-not [string]::IsNullOrWhiteSpace($smokeError.GetAwaiter().GetResult())) { throw '真实桌面启动产生错误输出，请查看 startup.stderr.log。' }
    $results += [pscustomobject]@{ Scene = 'real-startup'; Checks = 1; Passed = $true }
} finally {
    $smokeOutput.GetAwaiter().GetResult() | Set-Content -LiteralPath (Join-Path $output 'startup.stdout.log') -Encoding utf8
    $smokeError.GetAwaiter().GetResult() | Set-Content -LiteralPath (Join-Path $output 'startup.stderr.log') -Encoding utf8
    $smoke.Dispose()
}
$updateScenes = @(foreach ($surface in @('startup', 'settings')) {
    foreach ($phase in @('downloading', 'preparing', 'verifying', 'reused', 'cancelled', 'failed', 'retry')) {
        "$surface-progress-$phase"
        "$surface-progress-$phase-small"
    }
})
foreach ($scene in @('loading','startup-update','startup-failed','startup-launcher-failed','startup-launcher-failed-small','login','login-error','login-password','login-web-pending','login-web-retry','login-web-expired','login-backend-failure','logout','waiting','membership-recovery','hero-selection','recruit','combat','tasks','received','passive','owl-used','eliminated-needs-info','waiting-players','postgame','settlement','finished','settlement-small','overlay','overlay-idle','overlay-wave','overlay-wave-left','overlay-wave-right','overlay-wave-up','overlay-wave-down','overlay-ready','overlay-attention','overlay-hover','overlay-hover-cycle','overlay-offline','overlay-eliminated-needs-info','overlay-waiting-players','overlay-postgame','overlay-settlement','overlay-finished','offline','settings','settings-edit','settings-diagnostics','tasks-small','bridge-update-small','login-small','login-password-small','login-web-pending-small','login-web-retry-small','settings-small') + $updateScenes) {
    if ($Scenes.Count -gt 0 -and $scene -notin $Scenes) { continue }
    $fixture = $scene.Replace('-small', '')
    $image = Join-Path $output ($scene + '.png')
    $report = Join-Path $output ($scene + '.json')
    $state = Join-Path $output ('state-' + $scene)
    $arguments = @('--smoke-ui','--preview-scene',$fixture,'--data-dir',$state,'--screenshot',$image,'--preview-report',$report)
    if ($scene.StartsWith('overlay')) { $arguments += '--overlay' }
    if ($scene.EndsWith('-small')) { $arguments += @('--width','920','--height','650') }
    $startInfo = [Diagnostics.ProcessStartInfo]::new($desktop)
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    foreach ($argument in $arguments) { $startInfo.ArgumentList.Add($argument) }
    $process = [Diagnostics.Process]::Start($startInfo)
    if (-not $process.WaitForExit(15000)) { $process.Kill(); throw "界面预览超时：$scene" }
    $process.Refresh()
    if ($process.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $image) -or -not (Test-Path -LiteralPath $report)) { throw "界面预览失败：$scene" }
    $data = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
    if (-not $data.passed) { $data.checks | ConvertTo-Json | Write-Output; throw "界面检查失败：$scene" }
    $results += [pscustomobject]@{ Scene = $scene; Checks = @($data.checks.PSObject.Properties).Count; Passed = $data.passed }
}
$results | Format-Table -AutoSize
Write-Output "界面验收已通过，截图与隔离数据位于 $output"
