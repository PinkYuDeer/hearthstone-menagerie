. (Join-Path $PSScriptRoot 'process-guard.ps1')
. (Join-Path $PSScriptRoot 'parser-build.ps1')

function Get-FormalBetaPortOwners {
    param([int[]]$Ports)
    @(Get-NetTCPConnection -State Listen -LocalPort $Ports -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
}

function Assert-FormalBetaMainUnchanged {
    param([int[]]$Before)
    $after = @(Get-FormalBetaPortOwners -Ports @(4173))
    if ((($Before | Sort-Object) -join ',') -cne (($after | Sort-Object) -join ',')) { throw '4173监听进程发生变化，请核查。' }
}

function Get-FormalBetaWorkers {
    param($Runner, [string]$WorkerPath)
    @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($Runner.ProcessId)" | Where-Object {
        $_.CreationDate -ge $Runner.CreationDate -and
        (Test-FormalBetaInvocation -Name $_.Name -CommandLine $_.CommandLine -Executable dotnet -AllowedPaths @($WorkerPath))
    })
}

function Get-FormalBetaServices {
    param([int[]]$Ports, [int[]]$ProtectedOwners, [string[]]$AllowedRunners, [string]$WorkerPath)
    $runners = @(); $workers = @()
    foreach ($ownerId in @(Get-FormalBetaPortOwners -Ports $Ports)) {
        if ($ProtectedOwners -contains $ownerId) { throw '目标端口与4173共用进程，未停止任何服务。' }
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId = $ownerId"
        if (-not $owner -or -not (Test-FormalBetaInvocation -Name $owner.Name -CommandLine $owner.CommandLine -Executable node -AllowedPaths $AllowedRunners)) {
            throw "目标端口不是本工作区已知测试服务，未停止任何服务：$ownerId"
        }
        $runners += $owner
        $workers += @(Get-FormalBetaWorkers -Runner $owner -WorkerPath $WorkerPath)
    }
    [pscustomobject]@{ Runners = $runners; Workers = $workers }
}

function Stop-FormalBetaVerifiedProcess {
    param($Verified)
    $current = Get-CimInstance Win32_Process -Filter "ProcessId = $($Verified.ProcessId)" -ErrorAction SilentlyContinue
    if (-not $current) { return }
    if ($current.CreationDate -ne $Verified.CreationDate -or $current.CommandLine -ne $Verified.CommandLine) {
        throw '待停止进程身份已变化，未继续停止。'
    }
    Stop-Process -Id $Verified.ProcessId -ErrorAction Stop
    Wait-Process -Id $Verified.ProcessId -Timeout 10 -ErrorAction SilentlyContinue
    if (Get-CimInstance Win32_Process -Filter "ProcessId = $($Verified.ProcessId)" -ErrorAction SilentlyContinue | Where-Object CreationDate -EQ $Verified.CreationDate) {
        throw '已核验的内测进程尚未退出。'
    }
}

function Stop-FormalBetaServices {
    param($Services, [string]$WorkerPath)
    $workers = @($Services.Workers)
    # Capture respawns before AND after the parent stops. Only exact worker
    # invocations with the verified parent's lifetime are eligible for cleanup.
    foreach ($runner in $Services.Runners) {
        $workers += @(Get-FormalBetaWorkers -Runner $runner -WorkerPath $WorkerPath)
        Stop-FormalBetaVerifiedProcess -Verified $runner
        $workers += @(Get-FormalBetaWorkers -Runner $runner -WorkerPath $WorkerPath)
    }
    foreach ($worker in @($workers | Sort-Object ProcessId,CreationDate -Unique)) { Stop-FormalBetaVerifiedProcess -Verified $worker }
}

function Get-FormalBetaFailureDescription {
    param([string]$WorkspaceRoot, [string]$Code = 'STARTUP_FAILED')
    # Resolve a code through the same fixed Node descriptions. Never display a
    # captured command's stderr or arbitrary text from the service error log.
    try {
        $description = @(& node (Join-Path $WorkspaceRoot 'tools/formal-beta/startup-dependencies.mjs') --describe-failure $Code 2>$null)
        if ($LASTEXITCODE -eq 0 -and $description.Count -eq 1) { return [string]$description[0] }
    } catch { }
    return 'STARTUP_FAILED 正式内测启动未完成；请检查独立依赖和本地配置。'
}

function Assert-FormalBetaDependencies {
    param([string]$WorkspaceRoot)
    $output = @(& node (Join-Path $WorkspaceRoot 'tools/formal-beta/startup-dependencies.mjs') 2>&1)
    if ($LASTEXITCODE -ne 0) {
        $code = 'STARTUP_FAILED'
        foreach ($line in $output) {
            if ([string]$line -match '^FORMAL_BETA_START_FAILED ([A-Z_]+)(?:\s|$)') { $code = $Matches[1] }
        }
        $description = Get-FormalBetaFailureDescription -WorkspaceRoot $WorkspaceRoot -Code $code
        throw "正式内测依赖预检失败：$description 现有服务未停止。"
    }
}

function Get-FormalBetaStartupFailure {
    param([string]$WorkspaceRoot, [string]$DefaultCode = 'STARTUP_FAILED')
    $code = $DefaultCode
    try {
        foreach ($line in @(Get-Content -LiteralPath (Join-Path $WorkspaceRoot 'data/formal-beta/service-error.log') -Tail 80 -ErrorAction Stop)) {
            if ($line -match '^FORMAL_BETA_(?:START_FAILED|PARSER_START_FAILED) ([A-Z_]+)(?:\s|$)') { $code = $Matches[1] }
        }
    } catch { }
    $description = Get-FormalBetaFailureDescription -WorkspaceRoot $WorkspaceRoot -Code $code
    return "$description 检查data/formal-beta/service-error.log。"
}

function Start-FormalBetaService {
    param([string]$WorkspaceRoot, [int]$WebsitePort, [int]$PlatformPort, [string]$WorkerPath, [switch]$NoParser,
        [ValidateRange(1,300)][int]$ReadyTimeoutSeconds = 180)
    $serviceData = Join-Path $WorkspaceRoot 'data/formal-beta'
    New-Item -ItemType Directory -Path $serviceData -Force | Out-Null
    $runnerPath = Join-Path $WorkspaceRoot 'tools/formal-beta/run.mjs'
    $arguments = @(('"' + $runnerPath + '"'), '--website-port', $WebsitePort, '--platform-port', $PlatformPort)
    if ($NoParser) { $arguments += '--no-parser' }
    $serviceProcess = Start-Process -FilePath (Get-Command node -ErrorAction Stop).Source -ArgumentList $arguments `
        -WorkingDirectory $WorkspaceRoot -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $serviceData 'service.log') -RedirectStandardError (Join-Path $serviceData 'service-error.log')
    $identity = $null
    try {
        $startedAt = $serviceProcess.StartTime.ToUniversalTime()
        $candidate = Get-CimInstance Win32_Process -Filter "ProcessId = $($serviceProcess.Id)"
        if (-not $candidate -or -not (Test-FormalBetaInvocation -Name $candidate.Name -CommandLine $candidate.CommandLine -Executable node -AllowedPaths @($runnerPath)) -or
            [Math]::Abs(($candidate.CreationDate.ToUniversalTime() - $startedAt).Ticks) -gt [TimeSpan]::TicksPerMillisecond) {
            throw '新内测服务进程身份核验失败。'
        }
        $identity = $candidate
        $stableWorker = $null
        # A cold database/image and Compose's 60s dependency startup can exceed
        # the old 50 short polls. Use an explicit bounded elapsed-time budget.
        $readiness = [Diagnostics.Stopwatch]::StartNew()
        while ($readiness.Elapsed.TotalSeconds -lt $ReadyTimeoutSeconds) {
            $serviceProcess.Refresh()
            if ($serviceProcess.HasExited) {
                $description = Get-FormalBetaStartupFailure -WorkspaceRoot $WorkspaceRoot
                throw "正式内测启动失败：$description"
            }
            $healthy = $false
            try {
                $health = Invoke-WebRequest "http://127.0.0.1:$PlatformPort/healthz" -TimeoutSec 2
                $account = Invoke-RestMethod "http://127.0.0.1:$WebsitePort/api/auth/me" -TimeoutSec 2
                $owners = @(Get-FormalBetaPortOwners -Ports @($WebsitePort,$PlatformPort))
                $healthy = $health.StatusCode -eq 200 -and $account.enabled -eq $true -and $owners.Count -eq 1 -and $owners[0] -eq $identity.ProcessId
            } catch { }
            if ($healthy) {
                if ($NoParser) { return }
                $workers = @(Get-FormalBetaWorkers -Runner $identity -WorkerPath $WorkerPath)
                # A child must stay alive across checks; a crash/restart loop is
                # not a ready parser even when the HTTP endpoints respond.
                if ($workers.Count -eq 1) {
                    $worker = $workers[0]
                    if ($stableWorker -and $stableWorker.ProcessId -eq $worker.ProcessId -and $stableWorker.CreationDate -eq $worker.CreationDate) { return }
                    $stableWorker = $worker
                } else { $stableWorker = $null }
            }
            Start-Sleep -Milliseconds 500
        }
        $description = Get-FormalBetaStartupFailure -WorkspaceRoot $WorkspaceRoot -DefaultCode 'READINESS_TIMEOUT'
        throw "正式内测或解析器在$ReadyTimeoutSeconds 秒内尚未就绪：$description"
    } catch {
        $failure = $_
        $exited = $false
        try { $serviceProcess.Refresh(); $exited = $serviceProcess.HasExited } catch { }
        if ($identity) {
            Stop-FormalBetaServices -Services ([pscustomobject]@{ Runners = @($identity); Workers = @() }) -WorkerPath $WorkerPath
        } elseif (-not $exited) {
            # Never kill by an unverified PID when a process could not be identified.
            Write-Warning '新服务身份不可读取，未停止未知进程。'
        }
        if (-not $identity -and $exited) {
            # A fast failure may disappear from CIM or lose StartTime before
            # identity capture. The child is already gone; only read safe codes.
            $description = Get-FormalBetaStartupFailure -WorkspaceRoot $WorkspaceRoot
            throw "正式内测启动失败：$description"
        }
        throw $failure
    }
}

function Invoke-FormalBetaLifecycle {
    param([int]$WebsitePort, [int]$PlatformPort, [switch]$Restart, [switch]$SkipParserBuild, [switch]$NoParser, [switch]$ClearRooms, [switch]$CheckOnly,
        [string]$WorkspaceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..')))
    # Native .NET/Node output and PowerShell's pipe decoder must use the same
    # encoding, including when launched directly from a Chinese CP936 terminal.
    $utf8 = [Text.UTF8Encoding]::new($false)
    [Console]::InputEncoding = $utf8
    [Console]::OutputEncoding = $utf8
    $OutputEncoding = $utf8
    $workspaceRoot = [IO.Path]::GetFullPath($WorkspaceRoot)
    $formalRunner = Join-Path $workspaceRoot 'tools/formal-beta/run.mjs'
    # This worktree has independent formal data. Never convert a legacy live-test
    # process during rollback or silently start it against another data store.
    $allowedRunners = @($formalRunner)
    $workerDirectory = Join-Path $workspaceRoot 'tools/zoo-platform/src/Zoo.Parser.Worker/bin/Release/net10.0'
    $workerPath = Join-Path $workerDirectory 'Zoo.Parser.Worker.dll'
    $normalOwners = @(Get-FormalBetaPortOwners -Ports @(4173))
    if ($CheckOnly) {
        $services = Get-FormalBetaServices -Ports @($WebsitePort,$PlatformPort) -ProtectedOwners $normalOwners -AllowedRunners $allowedRunners -WorkerPath $workerPath
        [ordered]@{ readyToSwitch = $true; websitePort = $WebsitePort; platformPort = $PlatformPort;
            protected4173 = @($normalOwners); verifiedRunners = @($services.Runners | ForEach-Object ProcessId); verifiedWorkers = @($services.Workers | ForEach-Object ProcessId) } | ConvertTo-Json
        return
    }
    $serviceData = Join-Path $workspaceRoot 'data/formal-beta'
    $null = Assert-FormalBetaOwnedPath -Path $serviceData -Root $workspaceRoot
    New-Item -ItemType Directory -Path $serviceData -Force | Out-Null
    $lock = $null; $build = $null; $stopped = $false; $restoreService = $false; $keepStage = $false
    try {
        try { $lock = [IO.File]::Open((Join-Path $serviceData 'server-start.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None) }
        catch { throw '另一个启动或重启正在进行，请等待完成后再试。' }
        $services = Get-FormalBetaServices -Ports @($WebsitePort,$PlatformPort) -ProtectedOwners $normalOwners -AllowedRunners $allowedRunners -WorkerPath $workerPath
        if (-not $Restart -and $services.Runners.Count -gt 0) { throw '正式内测端口已占用；使用restart.ps1进行受核验的测试服务切换。' }
        & node $formalRunner --check --website-port $WebsitePort --platform-port $PlatformPort
        if ($LASTEXITCODE -ne 0) { throw '正式内测配置校验失败；现有服务未停止。' }
        Assert-FormalBetaDependencies -WorkspaceRoot $workspaceRoot
        if (-not $SkipParserBuild) { $build = New-FormalBetaParserBuild -WorkspaceRoot $workspaceRoot }
        else { Assert-FormalBetaParserRuntime -Directory $workerDirectory }
        # Recheck listeners after the potentially slow build; do not replace a
        # service installed by an unrelated process while the build was running.
        $current = Get-FormalBetaServices -Ports @($WebsitePort,$PlatformPort) -ProtectedOwners $normalOwners -AllowedRunners $allowedRunners -WorkerPath $workerPath
        foreach ($runner in $current.Runners) {
            if (-not @($services.Runners | Where-Object { $_.ProcessId -eq $runner.ProcessId -and $_.CreationDate -eq $runner.CreationDate -and $_.CommandLine -eq $runner.CommandLine }).Count) {
                throw '构建期间目标服务已变化，未停止新的服务。'
            }
        }
        # A runner can exit during the build and leave a parser behind. Keep
        # the original verified identities, rather than trusting listeners alone.
        $current.Runners = @(@($services.Runners) + @($current.Runners) | Sort-Object ProcessId,CreationDate -Unique)
        $current.Workers = @(@($services.Workers) + @($current.Workers) | Sort-Object ProcessId,CreationDate -Unique)
        Assert-FormalBetaMainUnchanged -Before $normalOwners
        $restoreService = $current.Runners.Count -gt 0
        # Set before stopping: even a partial stop must enter recovery.
        $stopped = $true
        Stop-FormalBetaServices -Services $current -WorkerPath $workerPath
        if ($ClearRooms) {
            if ($WebsitePort -ne 4175 -or $PlatformPort -ne 4182) { throw '仅允许清理主内测实例的房间。' }
            & node (Join-Path $workspaceRoot 'tools/formal-beta/reset-rooms.mjs') --apply
            if ($LASTEXITCODE -ne 0) { throw '内测房间清理失败；检查审计备份。' }
        }
        if ($build) { Install-FormalBetaParserBuild -Build $build -Target $workerDirectory -WorkspaceRoot $workspaceRoot }
        Start-FormalBetaService -WorkspaceRoot $workspaceRoot -WebsitePort $WebsitePort -PlatformPort $PlatformPort -WorkerPath $workerPath -NoParser:$NoParser
        $stopped = $false
        Assert-FormalBetaMainUnchanged -Before $normalOwners
        Write-Output 'FORMAL_BETA_LOCAL_READY https://test.pinkyudeer.asia/ (public TLS is checked separately with probe.mjs)'
        if ($Restart) { Write-Output 'FORMAL_BETA_RESTART_READY https://test.pinkyudeer.asia/; 4173 process unchanged.' }
    } catch {
        $failure = $_
        if ($stopped) {
            try {
                if ($build) { Restore-FormalBetaParserBuild -Build $build -Target $workerDirectory -WorkspaceRoot $workspaceRoot }
                if ($restoreService) {
                    # Preserve the previous instance's parser mode on recovery.
                    $oldNoParser = @($services.Runners | Where-Object { $_.CommandLine -match '(?:^|\s)--no-parser(?:\s|$)' }).Count -eq $services.Runners.Count
                    Start-FormalBetaService -WorkspaceRoot $workspaceRoot -WebsitePort $WebsitePort -PlatformPort $PlatformPort -WorkerPath $workerPath -NoParser:$oldNoParser
                    Write-Warning '新版启动失败，已恢复之前的解析器与内测服务。'
                }
                $stopped = $false
            } catch {
                $keepStage = $true
                throw "内测切换失败且未能自动恢复；旧解析器备份保留于data/formal-beta/parser-build。检查service-error.log。原错误：$($failure.Exception.Message)；恢复错误：$($_.Exception.Message)"
            }
        }
        throw $failure
    } finally {
        if ($build -and -not $keepStage -and -not $stopped) {
            try { Remove-FormalBetaBuildStage -Stage $build.Stage -WorkspaceRoot $workspaceRoot }
            catch { Write-Warning '临时构建目录暂未清理；服务与旧解析器备份未被强制删除。' }
        }
        if ($lock) { $lock.Dispose() }
    }
}
