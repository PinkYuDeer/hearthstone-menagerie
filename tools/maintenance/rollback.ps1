param(
    [Parameter(Mandatory = $true, Position = 0)][string]$Commit,
    [ValidateSet('All', 'Dist', 'Lib')][string]$Scope = 'All',
    [string]$Repository = (Join-Path $PSScriptRoot '..\..'),
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
try {
    $taskRoot = [IO.Path]::GetFullPath($Repository)
    $taskRevision = & git -C $taskRoot rev-parse --verify --end-of-options "$Commit`^{commit}"
    if ($LASTEXITCODE -ne 0) { throw '指定版本不是有效的本地 commit。' }
    $taskPaths = switch ($Scope) { 'Dist' { @('dist') }; 'Lib' { @('lib') }; default { @('dist', 'lib') } }
    $taskDirty = @(& git -C $taskRoot status --porcelain --untracked-files=all -- $taskPaths)
    if ($LASTEXITCODE -ne 0) { throw '无法检查工作区。' }
    if ($taskDirty.Count -gt 0) { throw '目标目录有未提交改动，请先 commit 保存，再运行回退。' }
    $taskChanges = @(& git -C $taskRoot diff --name-only HEAD $taskRevision -- $taskPaths)
    if ($LASTEXITCODE -ne 0) { throw '无法比较目标版本。' }
    if (@($taskChanges | Where-Object { $_ -like 'lib/*' }).Count -gt 0) {
        $taskDirtyServer = @(& git -C $taskRoot status --porcelain --untracked-files=all -- server.mjs)
        if ($LASTEXITCODE -ne 0) { throw '无法检查服务端入口工作区。' }
        if ($taskDirtyServer.Count -gt 0) {
            throw 'server.mjs 有未提交改动，无法确认目标 lib 与实际入口兼容，请先保存并核对入口。'
        }
        $taskServerChanges = @(& git -C $taskRoot diff --name-only HEAD $taskRevision -- server.mjs)
        if ($LASTEXITCODE -ne 0) { throw '无法检查服务端入口兼容性。' }
        if ($taskServerChanges.Count -gt 0) {
            throw 'server.mjs 在两版间也有改动，单独回退 lib 可能破坏依赖。页面可用 -Scope Dist 回退；服务端请按运维手册整体核对后恢复。'
        }
    }
    Write-Host ("回退版本：{0}" -f $taskRevision)
    $taskChanges | ForEach-Object { Write-Host $_ }
    if ($DryRun) { Write-Host 'Dry run：尚未修改任何文件。'; exit 0 }
    if ($taskChanges.Count -eq 0) { Write-Host '目标目录已经与该版本一致。'; exit 0 }
    & git -C $taskRoot restore "--source=$taskRevision" --worktree -- $taskPaths
    if ($LASTEXITCODE -ne 0) { throw '回退失败，请检查 git 输出。' }
    if (@($taskChanges | Where-Object { $_ -like 'lib/*' }).Count -gt 0) {
        Write-Host 'lib 已回退：需要重启对应服务后生效。数据库未变更。'
    } else { Write-Host 'dist 已回退，当前预览立即生效；启用 release 后请使用 tools/release/rollback.mjs 回退正式页面。' }
    Write-Host '请运行 npm run test:smoke，验收后提交回退。'
} catch { Write-Error $_; exit 1 }
