[CmdletBinding()]
param([string]$OutputDirectory, [switch]$ScanWithDefender, [switch]$RequireVerified)
. (Join-Path $PSScriptRoot 'paths.ps1')
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $zooPaths.buildRoot 'collector/windows-x64' }
$ErrorActionPreference = 'Stop'
$collectorRoot = [IO.Path]::GetFullPath($OutputDirectory)
if (-not (Test-Path -LiteralPath $collectorRoot -PathType Container)) { throw 'Release directory missing.' }
function Get-CollectorHashes {
    @(Get-ChildItem -LiteralPath $collectorRoot -File -Recurse | Where-Object { $_.Extension -in '.exe','.dll' } |
        Sort-Object FullName | ForEach-Object {
            $signature = Get-AuthenticodeSignature -LiteralPath $_.FullName
            [ordered]@{path=[IO.Path]::GetRelativePath($collectorRoot,$_.FullName); sha256=(Get-FileHash -LiteralPath $_.FullName).Hash.ToLowerInvariant();
                signature=$signature.Status.ToString(); signer=$signature.SignerCertificate.Subject}
        })
}
$collectorScan = [ordered]@{state='not_run';engine='Microsoft Defender';version=$null;signatureVersion=$null;diagnostic=$null;exitCode=$null}
if ($ScanWithDefender) { try {
    $collectorDefender = Get-MpComputerStatus
    $collectorScan.version = $collectorDefender.AMProductVersion
    $collectorScan.signatureVersion = $collectorDefender.AntivirusSignatureVersion
    if (-not $collectorDefender.AntivirusEnabled -or $collectorDefender.AMRunningMode -eq 'Not running') {
        $collectorScan.state='unavailable'; $collectorScan.diagnostic='Defender is disabled or not running.'
    } elseif (-not $collectorDefender.AntivirusSignatureLastUpdated -or
        ((Get-Date) - $collectorDefender.AntivirusSignatureLastUpdated).TotalDays -gt 2) {
        $collectorScan.state='unavailable'; $collectorScan.diagnostic='Defender virus definitions need updating.'
    } else {
        $collectorMp = @(Get-ChildItem -LiteralPath (Join-Path $env:ProgramData 'Microsoft/Windows Defender/Platform') -Directory |
            Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'MpCmdRun.exe' } |
            Where-Object { Test-Path -LiteralPath $_ -PathType Leaf }) | Select-Object -First 1
        if (-not $collectorMp) { throw 'Defender command-line scanner missing.' }
        if ((Get-AuthenticodeSignature -LiteralPath $collectorMp).Status -ne 'Valid') { throw 'Defender scanner signature invalid.' }
        $collectorScan.state='running'
        $collectorScan.startedAtUtc=[DateTimeOffset]::UtcNow.ToString('o')
        $collectorScan.output = (@(& $collectorMp -Scan -ScanType 3 -File $collectorRoot -DisableRemediation 2>&1) | Out-String).Trim()
        $collectorScan.exitCode=$LASTEXITCODE
        $collectorScan.state=if ($LASTEXITCODE -eq 0) {'passed'} else {'failed'}
        $collectorScan.completedAtUtc=[DateTimeOffset]::UtcNow.ToString('o')
    }
} catch { $collectorScan.state='unavailable';$collectorScan.diagnostic=$_.Exception.Message } }
else { $collectorScan.state='not_requested';$collectorScan.diagnostic='Antivirus compatibility is checked by the user with their chosen product.' }
$collectorHashes = Get-CollectorHashes
$collectorFirstParty = @($collectorHashes | Where-Object { $_.path -match '(^|[\\/])Zoo\.' })
$collectorSigned = @($collectorFirstParty | Where-Object {$_.signature -ne 'Valid'}).Count -eq 0 -and $collectorFirstParty.Count -eq 7
$collectorReport = [ordered]@{schemaVersion=1;observedAtUtc=[DateTimeOffset]::UtcNow.ToString('o');
    signed=$collectorSigned;scan=$collectorScan;files=$collectorHashes;externalIdentityLibraries='not_bundled_not_scanned';
    publicReleaseSignatureAndScanGate=if($collectorSigned -and $collectorScan.state -eq 'passed'){'passed'}else{'not_verified'}}
$collectorPath = Join-Path $collectorRoot 'release-checks.json'
[IO.File]::WriteAllText($collectorPath, ($collectorReport | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
Write-Output "Release checks: $collectorPath (signed=$collectorSigned, scan=$($collectorScan.state))"
if($RequireVerified -and $collectorReport.publicReleaseSignatureAndScanGate -ne 'passed') { throw 'Signature and antivirus gate has not passed. See release-checks.json.' }
