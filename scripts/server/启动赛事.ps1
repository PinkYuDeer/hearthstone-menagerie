param([switch]$CheckRuntime, [switch]$CheckOnly, [string]$DataDirectory)
# 正式内测启动入口：网站 4175 + ingest 4182（公网 test.pinkyudeer.asia）。
# 由 scripts/server/restart-live.mjs 先在空闲端口预检，再原地重启运行中的内测
# （沿用其原参数），分离启动并探测本机与公网。主站 4173 用主站仓库自己的启动赛事。
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
. (Join-Path $PSScriptRoot '../companion/paths.ps1')
$taskRoot = $zooPaths.repositoryRoot
if (-not $DataDirectory) { $DataDirectory = Join-Path $zooPaths.legacyBetaV2DataRoot 'live-20261027' }
try {
    $taskNodeCommand = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $taskNodeExe = if ($env:ZOO_NODE_PATH) { $env:ZOO_NODE_PATH } elseif ($taskNodeCommand) { $taskNodeCommand.Source } else { throw '请先安装系统 Node.js 26 或更新版本，或设置绝对路径 ZOO_NODE_PATH。' }
    if ($taskNodeExe -notmatch '^(?:[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+[\\/])' -or -not [IO.File]::Exists($taskNodeExe)) {
        throw 'ZOO_NODE_PATH 必须指向已安装的 Node.js 26 或更新版本可执行文件。'
    }
    $taskRuntime = & $taskNodeExe -p 'JSON.stringify({version:process.version,executable:process.execPath})' | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or $taskRuntime.version -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 26) {
        throw ("要求 Node.js 26 或更新版本；当前为 {0}（{1}）。请使用系统 Node 或设置 ZOO_NODE_PATH。" -f $taskRuntime.version, $taskNodeExe)
    }
    Write-Host ("Node {0} · {1}" -f $taskRuntime.version, $taskRuntime.executable)
    if ($CheckRuntime) { exit 0 }
    Set-Location -LiteralPath $taskRoot
    # Arguments after -- are used only when no beta is running; a running beta keeps its own.
    $taskArguments = @((Join-Path $PSScriptRoot 'restart-live.mjs'), '--', '--auth-enabled', '--data-directory', $DataDirectory)
    if ($CheckOnly) { Write-Host ("内测启动命令：{0} {1}" -f $taskNodeExe, ($taskArguments -join ' ')); exit 0 }
    Write-Host '正在启动正式内测：网站 4175 + ingest 4182 …'
    & $taskNodeExe @taskArguments
    $taskCode = $LASTEXITCODE
    if ($taskCode -eq 0) { Write-Host '正式内测已启动：https://test.pinkyudeer.asia' -ForegroundColor Green; Start-Sleep -Seconds 5 }
    else { Write-Host ("正式内测启动失败，请查看上方输出与 {0}。" -f (Join-Path $zooPaths.logsRoot 'formal-beta/run-v2.log')) -ForegroundColor Red; [void](Read-Host '按回车关闭') }
    exit $taskCode
} catch {
    Write-Host ("正式内测启动失败：{0}" -f $_.Exception.Message) -ForegroundColor Red
    exit 1
}
