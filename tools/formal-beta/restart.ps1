[CmdletBinding()]
param(
    [ValidateSet(4175, 4176)][int]$WebsitePort = 4175,
    [ValidateSet(4182, 4183)][int]$PlatformPort = 4182,
    [switch]$SkipParserBuild,
    [switch]$NoParser,
    [switch]$ClearRooms,
    [switch]$CheckOnly,
    [switch]$IngestV2,
    [switch]$AuthEnabled
)
$ErrorActionPreference = 'Stop'
if ($IngestV2) {
    & (Join-Path $PSScriptRoot 'restart-v2.ps1') -WebsitePort $WebsitePort -IngestPort $PlatformPort -AuthEnabled:$AuthEnabled -CheckOnly:$CheckOnly
    exit $LASTEXITCODE
}
. (Join-Path $PSScriptRoot 'server-lifecycle.ps1')
Invoke-FormalBetaLifecycle -WebsitePort $WebsitePort -PlatformPort $PlatformPort -Restart -SkipParserBuild:$SkipParserBuild -NoParser:$NoParser -ClearRooms:$ClearRooms -CheckOnly:$CheckOnly
