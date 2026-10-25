param([string]$OutputDirectory = (Join-Path $PSScriptRoot 'artifacts/windows-x64'),
    [string]$CertificateThumbprint,
    [ValidateSet('CurrentUser', 'LocalMachine')][string]$CertificateStore = 'CurrentUser',
    [string]$IdentityLibraryDirectory = $(if ($env:ZOO_IDENTITY_LIBRARY_DIR) { $env:ZOO_IDENTITY_LIBRARY_DIR } elseif ($env:ZOO_WORK_ROOT) { Join-Path $env:ZOO_WORK_ROOT 'dependencies\IdentityLibraries' } else { [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..\zoo-work\dependencies\IdentityLibraries')) }))
$ErrorActionPreference = 'Stop'
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
function Invoke-Dotnet([string[]]$Arguments) {
    & dotnet @Arguments
    if ($LASTEXITCODE -ne 0) { throw "dotnet failed ($LASTEXITCODE)" }
}
Invoke-Dotnet @('run', '--project', (Join-Path $PSScriptRoot 'tests/Zoo.Collector.Tests'), '-c', 'Release')
Invoke-Dotnet @('run', '--project', (Join-Path $PSScriptRoot 'tests/Zoo.Collector.Windows.Tests'), '-c', 'Release')
Invoke-Dotnet @('publish', (Join-Path $PSScriptRoot 'src/Zoo.Collector.Windows'), '-c', 'Release', '-r', 'win-x64', '--self-contained', 'true', '-o', $OutputDirectory)
Invoke-Dotnet @('publish', (Join-Path $PSScriptRoot 'src/Zoo.Collector.Replay'), '-c', 'Release', '-r', 'win-x64', '--self-contained', 'true', '-o', (Join-Path $OutputDirectory 'Replay'))
Invoke-Dotnet @('build', (Join-Path $PSScriptRoot 'src/Zoo.Collector.IdentityBridge'), '-c', 'Release', '-o', (Join-Path $OutputDirectory 'IdentityBridge'))
if (-not (Test-Path -LiteralPath (Join-Path $IdentityLibraryDirectory 'HearthMirror.dll'))) {
    throw 'Identity library missing; set ZOO_IDENTITY_LIBRARY_DIR or pass -IdentityLibraryDirectory explicitly.'
}
if (Test-Path -LiteralPath (Join-Path $IdentityLibraryDirectory 'HearthMirror.dll')) {
    $collectorLibraryOutput = Join-Path $OutputDirectory 'IdentityLibraries'
    New-Item -ItemType Directory -Path $collectorLibraryOutput -Force | Out-Null
    # User authorized reuse of the friend-provided reader. Do not copy the original
    # application, config, credentials or server communication components.
    foreach ($collectorLibraryName in @('HearthMirror.dll','untapped-scry-dotnet.dll','System.Reflection.DispatchProxy.dll','msvcp140.dll','vcruntime140.dll','Newtonsoft.Json.dll')) {
        Copy-Item -LiteralPath (Join-Path $IdentityLibraryDirectory $collectorLibraryName) -Destination $collectorLibraryOutput -Force
    }
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'fixtures') -Destination $OutputDirectory -Recurse -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.md') -Destination $OutputDirectory -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'demo-replay.cmd') -Destination $OutputDirectory -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'SIGNING.md') -Destination $OutputDirectory -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'src/Zoo.Collector.IdentityBridge/README.md') -Destination (Join-Path $OutputDirectory 'IdentityBridge') -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'src/Zoo.Collector.IdentityBridge/LICENSE') -Destination (Join-Path $OutputDirectory 'IdentityBridge') -Force
if ($CertificateThumbprint) {
    & (Join-Path $PSScriptRoot 'sign-windows.ps1') -OutputDirectory $OutputDirectory -CertificateThumbprint $CertificateThumbprint -CertificateStore $CertificateStore
}
& (Join-Path $PSScriptRoot 'check-windows.ps1') -OutputDirectory $OutputDirectory
Write-Output "Windows build: $OutputDirectory"
