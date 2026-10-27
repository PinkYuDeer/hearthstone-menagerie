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
# The legacy PostgreSQL/Parser Worker lifecycle is retired. Keep this stable
# entrypoint as a compatibility alias for the ingest-v2 launcher.
& (Join-Path $PSScriptRoot 'start-v2.ps1') -WebsitePort $WebsitePort -IngestPort $PlatformPort -AuthEnabled:$AuthEnabled
exit $LASTEXITCODE
