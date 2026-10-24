[CmdletBinding()]
param(
    [ValidateSet(4175, 4176)][int]$WebsitePort = 4175,
    [ValidateSet(4182, 4183)][int]$PlatformPort = 4182,
    [switch]$SkipParserBuild,
    [switch]$NoParser,
    [switch]$ClearRooms,
    [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'server-lifecycle.ps1')
Invoke-FormalBetaLifecycle -WebsitePort $WebsitePort -PlatformPort $PlatformPort -Restart -SkipParserBuild:$SkipParserBuild -NoParser:$NoParser -ClearRooms:$ClearRooms -CheckOnly:$CheckOnly
