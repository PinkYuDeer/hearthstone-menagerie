[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$artifactRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../zoo-platform/artifacts'))
# Explicit old build names only; dist, release, source and runtime data are never targets.
$obsoleteNames = @('perf-candidate', 'releases', 'warm-studio-candidate', 'windows-x64', 'windows-x64-before-final',
    'ZooCompanion-0.1.0-win-x64.zip', 'ZooCompanion-0.1.0-win-x64.zip.sha256')
$targets = foreach ($name in $obsoleteNames) {
    $candidate = [IO.Path]::GetFullPath((Join-Path $artifactRoot $name))
    if ([IO.Path]::GetDirectoryName($candidate) -ne $artifactRoot) { throw 'Unsafe cleanup target.' }
    if (Test-Path -LiteralPath $candidate) {
        $item = Get-Item -LiteralPath $candidate -Force
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "Unexpected link: $candidate" }
        # Refuse junctions below old builds as well, before deleting anything.
        if ($item.PSIsContainer -and (Get-ChildItem -LiteralPath $candidate -Force -Recurse -Attributes ReparsePoint | Select-Object -First 1)) {
            throw "Unexpected link inside: $candidate"
        }
        $candidate
    }
}
foreach ($target in $targets) {
    Remove-Item -LiteralPath $target -Recurse -Force
    Write-Output "Removed: $([IO.Path]::GetFileName($target))"
}
New-Item -ItemType Directory -Path (Join-Path $artifactRoot 'release') -Force | Out-Null
Get-ChildItem -LiteralPath $artifactRoot -Force | Select-Object Name,Mode
