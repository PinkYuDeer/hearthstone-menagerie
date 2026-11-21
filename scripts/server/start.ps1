[CmdletBinding()]
param(
    [ValidateSet(4175, 4176)][int]$WebsitePort = 4175,
    [switch]$SkipParserBuild,
    [switch]$NoParser,
    [switch]$IngestV2,
    [switch]$AuthEnabled
)
$ErrorActionPreference = 'Stop'
# The legacy PostgreSQL/Parser Worker lifecycle is retired. Keep this stable
# entrypoint as a compatibility alias for the ingest-v2 launcher.
& (Join-Path $PSScriptRoot 'start-v2.ps1') -WebsitePort $WebsitePort -AuthEnabled:$AuthEnabled
exit $LASTEXITCODE
