[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$InstalledPackage,
    [Parameter(Mandatory = $true)][string]$CandidatePackage,
    [Parameter(Mandatory = $true)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$workspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$output = [IO.Path]::GetFullPath((Join-Path $workspace $OutputDirectory))
$allowed = [IO.Path]::GetFullPath((Join-Path $workspace 'outputs')) + '\'
if (-not $output.StartsWith($allowed, [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $output)) {
    throw 'Migration checks require a fresh isolated outputs directory.'
}
$old = [IO.Path]::GetFullPath($InstalledPackage)
$candidate = [IO.Path]::GetFullPath($CandidatePackage)
& node (Join-Path $PSScriptRoot 'verify-client.mjs') $old
if ($LASTEXITCODE -ne 0) { throw 'Old package is not a clean verified package.' }
& node (Join-Path $PSScriptRoot 'verify-client.mjs') $candidate
if ($LASTEXITCODE -ne 0) { throw 'Candidate package is not a clean verified package.' }
New-Item -ItemType Directory -Path $output | Out-Null
Set-Content -LiteralPath (Join-Path $output 'isolated-update-fixture') -Value 'account-free launcher migration'
$installation = Join-Path $output 'installation'
Copy-Item -LiteralPath $old -Destination $installation -Recurse
$data = Join-Path $output 'fresh-agent-data'
New-Item -ItemType Directory -Path $data | Out-Null
Set-Content -LiteralPath (Join-Path $data 'preservation.fixture') -Value 'no account or game data'
@{ dataDirectory = $data } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $installation 'Zoo.config.json') -Encoding utf8
$deploymentPath = Join-Path $installation 'app/deployment.json'
$deployment = Get-Content -LiteralPath $deploymentPath -Raw | ConvertFrom-Json
# Keep all network traffic inside this fixture. No real server or account is used.
$deployment.serverUrl = 'http://127.0.0.1:1'
$deployment | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $deploymentPath -Encoding utf8
$configHash = (Get-FileHash -LiteralPath (Join-Path $installation 'Zoo.config.json')).Hash
$dataHash = (Get-FileHash -LiteralPath (Join-Path $data 'preservation.fixture')).Hash
$oldLauncherHash = (Get-FileHash -LiteralPath (Join-Path $installation 'Zoo.exe')).Hash
$expectedLauncherHash = (Get-FileHash -LiteralPath (Join-Path $candidate 'app/Zoo.Launcher.exe')).Hash
if ($oldLauncherHash -eq $expectedLauncherHash) { throw 'The migration must cross an actual launcher change.' }
$envelope = Get-Content -LiteralPath (Join-Path $candidate 'app/update-installed.json') -Raw | ConvertFrom-Json
$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($envelope.payload)) | ConvertFrom-Json
$ready = Join-Path $installation '.update/ready'
New-Item -ItemType Directory -Path (Join-Path $ready 'app') -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $candidate 'app/update-installed.json') -Destination (Join-Path $ready 'update.json')
foreach ($file in $target.files) {
    $destination = Join-Path $ready ('app/' + $file.path)
    New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $candidate ('app/' + $file.path)) -Destination $destination
}
$handoff = Join-Path $output 'desktop-handoff.json'
$start = [Diagnostics.ProcessStartInfo]::new((Join-Path $installation 'app/Zoo.Desktop.exe'))
$start.UseShellExecute = $false; $start.CreateNoWindow = $true; $start.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
foreach ($argument in @('--smoke-ui', '--data-dir', $data, '--smoke-update-report', $handoff)) { $start.ArgumentList.Add($argument) }
$desktop = $null
try {
    $desktop = [Diagnostics.Process]::Start($start)
    if (-not $desktop.WaitForExit(25000) -or $desktop.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $handoff)) {
        throw 'The original Desktop did not complete its actual signed-worker handoff.'
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(25)
    $passed = $false
    do {
        $resultPath = Join-Path $installation '.update/result.json'
        if (Test-Path -LiteralPath $resultPath) {
            $result = Get-Content -LiteralPath $resultPath -Raw | ConvertFrom-Json
            if (-not $result.success) { throw 'The original signed updater reported an installation failure.' }
            $passed = (Get-FileHash -LiteralPath (Join-Path $installation 'Zoo.exe')).Hash -eq $expectedLauncherHash
            if ($passed) { break }
        }
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $passed) { throw 'The new Desktop did not replace the original root launcher after one update.' }
    $actualEnvelope = Get-Content -LiteralPath (Join-Path $installation 'app/update-installed.json') -Raw | ConvertFrom-Json
    $actual = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($actualEnvelope.payload)) | ConvertFrom-Json
    if ($actual.releaseId -ne $target.releaseId -or
        (Get-FileHash -LiteralPath (Join-Path $installation 'Zoo.config.json')).Hash -ne $configHash -or
        (Get-FileHash -LiteralPath (Join-Path $data 'preservation.fixture')).Hash -ne $dataHash -or
        (Test-Path -LiteralPath (Join-Path $installation '.update/previous-app')) -or
        (Test-Path -LiteralPath (Join-Path $installation '.update/transaction.json'))) { throw 'Migration changed user configuration or did not finish cleanly.' }
    [ordered]@{ passed = $true; version = $actual.version; build = $actual.build; actualOldWorkerHandoff = $true;
        rootLauncherUpdatedAfterOneUpgrade = $true; newRootMatchesSignedLauncher = $true;
        configAndExternalDataPreserved = $true; noBackupRetained = $true; accountsOrRealServerUsed = $false } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output 'report.json') -Encoding utf8
    Get-Content -LiteralPath (Join-Path $output 'report.json')
}
finally {
    # Identify only processes executing this new fixture's cloned binaries.
    $fixtureProcesses = Get-CimInstance Win32_Process -Filter "Name='Zoo.Desktop.exe' OR Name='Zoo.Agent.exe' OR Name='Zoo.Update.exe'" |
        Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($installation + '\', [StringComparison]::OrdinalIgnoreCase) }
    foreach ($fixtureProcess in $fixtureProcesses) { Stop-Process -Id $fixtureProcess.ProcessId -Force -ErrorAction SilentlyContinue }
    if ($desktop) { $desktop.Dispose() }
}
