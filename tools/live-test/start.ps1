[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
& node (Join-Path $PSScriptRoot 'environment-guard.mjs')
if ($LASTEXITCODE -ne 0) { throw '旧测试入口已停用，请使用正式内测工作区启动服务。' }
$env:MSBuildEnableWorkloadResolver = 'false'
& dotnet build (Join-Path $taskRoot 'tools/zoo-platform/src/Zoo.Parser.Worker/Zoo.Parser.Worker.csproj') -c Release -m:1
if ($LASTEXITCODE -ne 0) { throw 'Parser build failed' }
$taskData = Join-Path $taskRoot 'data/live-test'
New-Item -ItemType Directory -Path $taskData -Force | Out-Null
$taskListening = Get-NetTCPConnection -State Listen -LocalPort 4175 -ErrorAction SilentlyContinue
if (-not $taskListening) {
  Start-Process -FilePath (Get-Command node).Source -ArgumentList @(('"' + (Join-Path $PSScriptRoot 'run.mjs') + '"')) -WorkingDirectory $taskRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskData 'service.log') -RedirectStandardError (Join-Path $taskData 'service-error.log') | Out-Null
}
Write-Output 'Test room: http://127.0.0.1:4175/live-test.html'
