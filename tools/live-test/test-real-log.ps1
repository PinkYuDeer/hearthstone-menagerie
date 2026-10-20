[CmdletBinding()]
param([ValidateRange(0,600)][int]$HoldSeconds = 0)
$ErrorActionPreference = 'Stop'
$testRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$runtime = Get-Content -LiteralPath (Join-Path $testRoot 'data/live-test/runtime.json') -Raw | ConvertFrom-Json
$previousDatabase = $env:LIVE_TEST_E2E_DATABASE_URL
$previousHold = $env:ZOO_E2E_HOLD_MS
try {
    # This is the dedicated test PostgreSQL instance. The Node acceptance creates
    # and drops its own database and disposable account/room services.
    $env:LIVE_TEST_E2E_DATABASE_URL = 'postgres://postgres:' + [Uri]::EscapeDataString($runtime.pgPassword) + '@127.0.0.1:55434/zoo_live_test'
    $env:ZOO_E2E_HOLD_MS = [string]($HoldSeconds * 1000)
    Push-Location $testRoot
    try {
        & node (Join-Path $testRoot 'tests/platform/real-log-simulation-e2e.mjs')
        if ($LASTEXITCODE -ne 0) { throw '真实日志端到端验收失败，见outputs/real-log-simulation-e2e-report.json。' }
    } finally { Pop-Location }
} finally {
    $env:LIVE_TEST_E2E_DATABASE_URL = $previousDatabase
    $env:ZOO_E2E_HOLD_MS = $previousHold
}
