[CmdletBinding()]
param(
    [ValidateSet(4175, 4176)][int]$WebsitePort = 4175,
    [string]$DataDirectory,
    [switch]$AuthEnabled,
    [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../companion/paths.ps1')
if (-not $DataDirectory) { $DataDirectory = $zooPaths.liveRoot }
$runner = Join-Path $PSScriptRoot 'run-v2.mjs'
$arguments = @($runner, '--website-port', $WebsitePort, '--data-directory', $DataDirectory)
if ($AuthEnabled) { $arguments += '--auth-enabled' }
if ($CheckOnly) { & node @arguments '--check'; exit $LASTEXITCODE }
& node @arguments
exit $LASTEXITCODE
