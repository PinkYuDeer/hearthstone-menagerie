param([ValidateRange(1, 65535)][int]$Port = 4173, [switch]$CheckRuntime, [ValidateRange(0, 65535)][int]$PreviewPort)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$taskRoot = $PSScriptRoot

function Get-TournamentPortListeners {
    param([int]$ListenPort)
    # netstat avoids the slow initial load of the NetTCPIP CIM provider. Include
    # IPv4 and IPv6, and match the complete local port rather than a substring.
    $taskConnections = & (Join-Path $env:SystemRoot 'System32\netstat.exe') -ano
    if ($LASTEXITCODE -ne 0) { throw '无法检查端口占用，请重新启动。' }
    foreach ($taskConnection in $taskConnections) {
        if ($taskConnection -match '^\s*TCP\s+(\S+):(\d+)\s+\S+\s+LISTEN(?:ING)?\s+(\d+)\s*$' -and [int]$Matches[2] -eq $ListenPort) {
            [pscustomobject]@{
                LocalAddress = $Matches[1]
                LocalPort = [int]$Matches[2]
                OwningProcess = [int]$Matches[3]
            }
        }
    }
}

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
    Write-Host "正在检查端口 $Port..."
    $taskListeners = @(Get-TournamentPortListeners -ListenPort $Port)

    if ($taskListeners.Count -gt 0) {
        Write-Host "端口 $Port 已被以下进程占用：" -ForegroundColor Yellow
        $taskOwners = @($taskListeners | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object {
            $taskOwnerId = [int]$_
            $taskOwner = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $taskOwnerId" -ErrorAction Stop
            if ($taskOwner) {
                Write-Host ("  PID {0} · {1}" -f $taskOwnerId, $taskOwner.Name)
                if ($taskOwner.ExecutablePath) { Write-Host ("    {0}" -f $taskOwner.ExecutablePath) }
                $taskOwner
            }
        })

        if ($taskOwners | Where-Object { $_.ProcessId -in @(0, 4, $PID) -or -not $_.CreationDate }) {
            throw '该端口由系统或无法确认身份的进程占用，请改用其他端口。'
        }
        if ($taskOwners.Count -gt 0) {
            $taskAnswer = [string](Read-Host '输入 y 结束以上进程并启动本赛事（其他输入取消）')
            if ($taskAnswer.Trim() -ine 'y') {
                Write-Host '已取消启动，原进程继续运行。'
                exit 1
            }

            foreach ($taskOwner in $taskOwners) {
                $taskOwnerId = [int]$taskOwner.ProcessId
                $taskStillListening = @(Get-TournamentPortListeners -ListenPort $Port | Where-Object { $_.OwningProcess -eq $taskOwnerId })
                if ($taskStillListening.Count -eq 0) { continue }
                $taskCurrentOwner = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $taskOwnerId" -ErrorAction Stop
                if (-not $taskCurrentOwner) { continue }
                # A PID can be reused while the user reads the confirmation.
                # End only the same process that was shown above.
                if ($taskCurrentOwner.CreationDate -ne $taskOwner.CreationDate) {
                    throw "PID $taskOwnerId 已属于另一个进程，请重新启动后再确认。"
                }
                Stop-Process -Id $taskOwnerId -Force -ErrorAction Stop
                Write-Host ("已结束 PID {0} · {1}。" -f $taskOwnerId, $taskOwner.Name)
            }
        }

        $taskReleaseWait = [System.Diagnostics.Stopwatch]::StartNew()
        do {
            $taskListeners = @(Get-TournamentPortListeners -ListenPort $Port)
            if ($taskListeners.Count -eq 0) { break }
            if ($taskReleaseWait.Elapsed.TotalSeconds -ge 10) {
                throw "端口 $Port 仍未释放，请重新启动检查。"
            }
            Start-Sleep -Milliseconds 200
        } while ($true)
        Write-Host "端口 $Port 已释放，正在启动本赛事。" -ForegroundColor Green
    }

    $taskServerArguments = @((Join-Path $taskRoot 'server.mjs'), '--port', $Port, '--host', '0.0.0.0')
    if ($PSBoundParameters.ContainsKey('PreviewPort')) { $taskServerArguments += @('--preview-port', $PreviewPort) }
    & $taskNodeExe @taskServerArguments
    exit $LASTEXITCODE
} catch {
    Write-Host ("赛事启动失败：{0}" -f $_.Exception.Message) -ForegroundColor Red
    exit 1
}
