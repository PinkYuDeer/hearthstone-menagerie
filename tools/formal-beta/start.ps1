[CmdletBinding()]
param(
    [ValidateSet(4175, 4176)][int]$WebsitePort = 4175,
    [ValidateSet(4182, 4183)][int]$PlatformPort = 4182,
    [switch]$SkipParserBuild,
    [switch]$NoParser,
    [switch]$IngestV2,
    [switch]$AuthEnabled
)
$ErrorActionPreference = 'Stop'
if ($IngestV2) {
    & (Join-Path $PSScriptRoot 'start-v2.ps1') -WebsitePort $WebsitePort -IngestPort $PlatformPort -AuthEnabled:$AuthEnabled
    exit $LASTEXITCODE
}
. (Join-Path $PSScriptRoot 'server-lifecycle.ps1')
Invoke-FormalBetaLifecycle -WebsitePort $WebsitePort -PlatformPort $PlatformPort -SkipParserBuild:$SkipParserBuild -NoParser:$NoParser
