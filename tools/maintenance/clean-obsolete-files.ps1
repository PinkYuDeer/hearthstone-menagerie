[CmdletBinding()]
param([switch]$DryRun)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
# No caller-supplied root or wildcard: the manifest belongs to this checkout.
$workspaceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..')).TrimEnd('\')
$obsoletePaths = @(
    'work/research-hsmod',
    'tools/battle-collector/artifacts/local-test-0.1.16',
    'tools/battle-collector/artifacts/local-test-0.1.17',
    'tools/battle-collector/artifacts/local-test-0.1.18',
    'tools/battle-collector/artifacts/local-test-0.1.19',
    'tools/battle-collector/artifacts/windows-x64',
    'tools/battle-collector/artifacts/monitor-tests',
    'outputs/remove-game-extension-tests/bin',
    'outputs/remove-game-extension-tests/obj',
    'tools/zoo-platform/tests/Zoo.Agent.Tests/obj',
    'tools/zoo-platform/artifacts/perf-candidate',
    'tools/zoo-platform/artifacts/releases',
    'tools/zoo-platform/artifacts/warm-studio-candidate',
    'tools/zoo-platform/artifacts/windows-x64',
    'tools/zoo-platform/artifacts/windows-x64-before-final',
    'tools/zoo-platform/artifacts/ZooCompanion-0.1.0-win-x64.zip',
    'tools/zoo-platform/artifacts/ZooCompanion-0.1.0-win-x64.zip.sha256',
    'tools/live-test/Clean-Old-Artifacts.cmd',
    'tools/live-test/Clean-Old-Artifacts.ps1'
)
$cacheProjects = @(
    'tools/battle-collector/src/Zoo.Collector.Core',
    'tools/battle-collector/src/Zoo.Collector.IdentityBridge',
    'tools/battle-collector/src/Zoo.Collector.Replay',
    'tools/battle-collector/src/Zoo.Collector.Windows',
    'tools/battle-collector/tests/Zoo.Collector.CardDefinitions.Tests',
    'tools/battle-collector/tests/Zoo.Collector.CardMetadata.Tests',
    'tools/battle-collector/tests/Zoo.Collector.IdentityBridge.Tests',
    'tools/battle-collector/tests/Zoo.Collector.Tests',
    'tools/battle-collector/tests/Zoo.Collector.Windows.Tests',
    'tools/zoo-platform/src/Zoo.Agent',
    'tools/zoo-platform/src/Zoo.Desktop',
    'tools/zoo-platform/src/Zoo.Parser.Worker',
    'tools/zoo-platform/tests/Zoo.Desktop.Tests',
    'tools/zoo-platform/tests/Zoo.Parser.Tests'
)
foreach ($project in $cacheProjects) {
    $obsoletePaths += "$project/bin", "$project/obj"
}

function Assert-WorkspacePath([string]$Path) {
    $fullPath = [IO.Path]::GetFullPath($Path)
    if ($fullPath -ne $workspaceRoot -and
        -not $fullPath.StartsWith($workspaceRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw "Path outside workspace: $fullPath"
    }
    # Check every existing ancestor, including parents of the workspace.
    $cursor = $fullPath
    while ($cursor) {
        if (Test-Path -LiteralPath $cursor) {
            $attributes = [IO.File]::GetAttributes($cursor)
            if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                throw "Refusing a junction or symbolic link: $cursor"
            }
        }
        $cursor = [IO.Path]::GetDirectoryName($cursor)
    }
}

function Read-CleanupTree([string]$Path, $Files, $Directories) {
    Assert-WorkspacePath $Path
    $attributes = [IO.File]::GetAttributes($Path)
    if (($attributes -band [IO.FileAttributes]::Directory) -ne 0) {
        foreach ($child in [IO.Directory]::EnumerateFileSystemEntries($Path)) {
            Read-CleanupTree $child $Files $Directories
        }
        $Directories.Add($Path) # Children precede parents; no recursive delete.
    } else {
        if ([IO.Path]::GetExtension($Path) -match '^\.(sqlite(-wal|-shm)?|db|key|pem|pfx|log|jsonl)$') {
            throw "Possible user data inside obsolete output; review manually: $Path"
        }
        $Files.Add([pscustomobject]@{ Path = $Path; Bytes = ([IO.FileInfo]$Path).Length })
    }
}

try {
    Assert-WorkspacePath $workspaceRoot
    foreach ($sentinel in @('AGENTS.md', 'package.json', 'tools/zoo-platform/README.md', 'dist/index.html')) {
        if (-not [IO.File]::Exists((Join-Path $workspaceRoot $sentinel))) {
            throw "Workspace marker missing: $sentinel. Keep the BAT and helper in the original checkout."
        }
    }
    $plans = @()
    [long]$totalBytes = 0
    # Complete the entire read-only preflight before any write or deletion.
    foreach ($relative in $obsoletePaths) {
        $target = [IO.Path]::GetFullPath((Join-Path $workspaceRoot $relative))
        Assert-WorkspacePath $target
        $files = [Collections.Generic.List[object]]::new()
        $directories = [Collections.Generic.List[string]]::new()
        $exists = Test-Path -LiteralPath $target
        if ($exists) { Read-CleanupTree $target $files $directories }
        [long]$bytes = 0
        foreach ($file in $files) { $bytes += $file.Bytes }
        $totalBytes += $bytes
        $plans += [pscustomobject]@{
            Relative = $relative; Exists = $exists; Files = $files; Directories = $directories
            Bytes = $bytes; Status = $(if ($exists) { 'pending' } else { 'missing' }); Error = $null
        }
        if ($exists) { Write-Host ("{0} | {1} files | {2:N2} MiB" -f $relative, $files.Count, ($bytes / 1MB)) }
    }
    Write-Host ("Total: {0} existing targets; {1:N2} MiB" -f @($plans | Where-Object Exists).Count, ($totalBytes / 1MB))
    if ($DryRun) {
        Write-Host 'DRY RUN: no files, attributes or directories changed.'
        exit 0
    }

    $reportDirectory = Join-Path $workspaceRoot 'outputs/cleanup-2026-10-23'
    Assert-WorkspacePath $reportDirectory
    [IO.Directory]::CreateDirectory($reportDirectory) | Out-Null
    $reportPath = Join-Path $reportDirectory ("cleanup-{0}-{1}.json" -f (Get-Date -Format 'yyyyMMdd-HHmmss-fff'), $PID)
    $report = [ordered]@{ Workspace = $workspaceRoot; StartedAt = (Get-Date).ToString('o'); PlannedBytes = $totalBytes; Completed = $false; Targets = @() }
    # Verify report write access before deleting anything.
    $report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $reportPath -Encoding UTF8
    $failureCount = 0
    foreach ($plan in $plans) {
        if (-not $plan.Exists) { continue }
        try {
            foreach ($file in $plan.Files) {
                Assert-WorkspacePath $file.Path
                $attributes = [IO.File]::GetAttributes($file.Path)
                if (($attributes -band [IO.FileAttributes]::Directory) -ne 0) { throw "File became a directory: $($file.Path)" }
                [IO.File]::SetAttributes($file.Path, ($attributes -band (-bnot [IO.FileAttributes]::ReadOnly)))
                [IO.File]::Delete($file.Path)
            }
            foreach ($directory in $plan.Directories) {
                Assert-WorkspacePath $directory
                $attributes = [IO.File]::GetAttributes($directory)
                [IO.File]::SetAttributes($directory, ($attributes -band (-bnot [IO.FileAttributes]::ReadOnly)))
                [IO.Directory]::Delete($directory, $false)
            }
            $plan.Status = 'deleted'
            Write-Host "Deleted: $($plan.Relative)"
        } catch {
            $plan.Status = 'failed'
            $plan.Error = $_.Exception.Message
            $failureCount++
            Write-Warning "Incomplete: $($plan.Relative): $($plan.Error)"
        }
    }
    $report.Completed = ($failureCount -eq 0)
    $report.Targets = @($plans | Select-Object Relative, Bytes, Status, Error)
    $report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $reportPath -Encoding UTF8
    Write-Host "Report: $reportPath"
    if ($failureCount) { exit 1 }
    exit 0
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
