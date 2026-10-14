param([string]$IdentityLibraryDirectory = (Join-Path $PSScriptRoot '../../work/research-hdt-user/HDT'),
    [ValidateSet('x86','x64')][string]$IdentityArchitecture = 'x64')
$ErrorActionPreference = 'Stop'
function Invoke-CollectorDotnet([string[]]$Arguments) {
    & dotnet @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Local collector build failed ($LASTEXITCODE)." }
}
$collectorPayload = Join-Path $PSScriptRoot 'artifacts/identity-payload'
if (-not (Test-Path -LiteralPath (Join-Path $IdentityLibraryDirectory 'HearthMirror.dll'))) { throw 'Identity reader missing. Supply the local HDT or bg_tool library folder to this developer build script.' }
New-Item -ItemType Directory -Path $collectorPayload -Force | Out-Null
Invoke-CollectorDotnet @('build', (Join-Path $PSScriptRoot 'src/Zoo.Collector.IdentityBridge'), '-c', 'Debug',
    "-p:PlatformTarget=$IdentityArchitecture", '-o', $collectorPayload)
foreach ($collectorName in @('HearthMirror.dll','untapped-scry-dotnet.dll','System.Reflection.DispatchProxy.dll','msvcp140.dll','vcruntime140.dll')) {
    Copy-Item -LiteralPath (Join-Path $IdentityLibraryDirectory $collectorName) -Destination $collectorPayload -Force
}
foreach ($collectorOptionalName in @('vcruntime140_1.dll','ucrtbase.dll')) {
    $collectorOptionalPath = Join-Path $IdentityLibraryDirectory $collectorOptionalName
    if (Test-Path -LiteralPath $collectorOptionalPath) { Copy-Item -LiteralPath $collectorOptionalPath -Destination $collectorPayload -Force }
}
Invoke-CollectorDotnet @('publish', (Join-Path $PSScriptRoot 'src/Zoo.Collector.Windows'), '-c', 'Debug', '-r', 'win-x64',
    '--self-contained', 'true', '-o', (Join-Path $PSScriptRoot 'artifacts/local-test'))
$collectorOldSymbols = Join-Path $PSScriptRoot 'artifacts/local-test/Zoo.Collector.Core.pdb'
if (Test-Path -LiteralPath $collectorOldSymbols) { Remove-Item -LiteralPath $collectorOldSymbols }
Write-Output 'Local single-EXE test build only. No release archive was created.'
