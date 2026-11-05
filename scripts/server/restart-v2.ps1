[CmdletBinding()]
param(
    [ValidateSet(4175, 4176)][int]$WebsitePort = 4175,
    [ValidateSet(4182, 4183)][int]$IngestPort = 4182,
    [string]$DataDirectory,
    [switch]$AuthEnabled,
    [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../companion/paths.ps1')
if (-not $DataDirectory) { $DataDirectory = $zooPaths.legacyBetaV2DataRoot }
# v2 has no PG/Parser supervisor. The runner owns both listeners and exits
# cleanly on Ctrl+C/SIGTERM; restart is intentionally an explicit re-launch.
$runner = Join-Path $PSScriptRoot 'run-v2.mjs'
$arguments = @($runner, '--website-port', $WebsitePort, '--ingest-port', $IngestPort, '--data-directory', $DataDirectory)
if ($AuthEnabled) { $arguments += '--auth-enabled' }
if ($CheckOnly) { & node @arguments '--check'; exit $LASTEXITCODE }
& node @arguments
exit $LASTEXITCODE
