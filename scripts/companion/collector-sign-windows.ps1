[CmdletBinding()]
param(
    [string]$OutputDirectory,
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Fa-f0-9]{40}$')]
    [string]$CertificateThumbprint,
    [ValidateSet('CurrentUser', 'LocalMachine')]
    [string]$CertificateStore = 'CurrentUser',
    [string]$SignToolPath,
    [string]$TimestampUrl = 'https://timestamp.digicert.com'
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'paths.ps1')
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $zooPaths.buildRoot 'collector/windows-x64' }
Set-StrictMode -Version Latest

function Assert-NoReparsePoint([string]$FilePath) {
    $node = Get-Item -LiteralPath $FilePath -Force
    while ($null -ne $node) {
        if (($node.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw "Reparse points are not allowed in signing targets: $($node.FullName)"
        }
        if ($node -is [IO.FileInfo]) { $node = $node.Directory }
        else { $node = $node.Parent }
    }
}

function Find-SignTool {
    $kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
    if (-not (Test-Path -LiteralPath $kits -PathType Container)) {
        throw 'Windows SDK SignTool is unavailable. Supply -SignToolPath to an official x64 signtool.exe.'
    }
    $versions = @(Get-ChildItem -LiteralPath $kits -Directory |
        Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
        Sort-Object { [Version]$_.Name } -Descending)
    foreach ($version in $versions) {
        $candidate = Join-Path $version.FullName 'x64/signtool.exe'
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    }
    throw 'No x64 signtool.exe was found in the installed Windows SDK.'
}

function Assert-X64Pe([string]$FilePath) {
    $stream = [IO.File]::OpenRead($FilePath)
    $reader = [IO.BinaryReader]::new($stream)
    try {
        if ($stream.Length -lt 64 -or $reader.ReadUInt16() -ne 0x5A4D) {
            throw 'SignTool is not a valid Windows PE executable.'
        }
        $stream.Position = 0x3C
        $headerOffset = $reader.ReadUInt32()
        if ($headerOffset -gt ($stream.Length - 6)) { throw 'Invalid SignTool PE header.' }
        $stream.Position = $headerOffset
        if ($reader.ReadUInt32() -ne 0x00004550 -or $reader.ReadUInt16() -ne 0x8664) {
            throw 'The signing script requires an x64 signtool.exe.'
        }
    }
    finally { $reader.Dispose(); $stream.Dispose() }
}

function Invoke-SignTool([string[]]$Arguments) {
    $toolOutput = @(& $script:ResolvedSignTool @Arguments 2>&1)
    $toolExitCode = $LASTEXITCODE
    $log = ($toolOutput | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine
    if ($toolExitCode -ne 0) { throw "SignTool failed ($toolExitCode): $log" }
    return $log
}

# Complete all validation before changing any release file. No certificates are
# created/imported, no passwords are accepted, and no root trust is installed.
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw 'Windows certificate-store signing requires Windows.'
}
$timestampUri = $null
if (-not [Uri]::TryCreate($TimestampUrl, [UriKind]::Absolute, [ref]$timestampUri) -or
    $timestampUri.Scheme -notin @('http', 'https') -or
    [string]::IsNullOrWhiteSpace($timestampUri.Host) -or
    -not [string]::IsNullOrEmpty($timestampUri.UserInfo)) {
    throw 'TimestampUrl must be an absolute HTTP(S) RFC 3161 endpoint without embedded credentials.'
}
$releaseRoot = [IO.Path]::GetFullPath($OutputDirectory)
if (-not (Test-Path -LiteralPath $releaseRoot -PathType Container)) {
    throw "Release directory does not exist: $releaseRoot"
}
Assert-NoReparsePoint $releaseRoot

# Only first-party collector binaries are eligible. Third-party runtime DLLs,
# external HearthMirror libraries, and unrelated executables are never signed.
$relativeTargets = @(
    'Zoo.BattleCollector.exe',
    'Zoo.BattleCollector.dll',
    'Zoo.Collector.Core.dll',
    'Replay/Zoo.Collector.Replay.exe',
    'Replay/Zoo.Collector.Replay.dll',
    'Replay/Zoo.Collector.Core.dll',
    'IdentityBridge/Zoo.Collector.IdentityBridge.exe'
)
$targets = @()
foreach ($relative in $relativeTargets) {
    $fullPath = Join-Path $releaseRoot $relative
    if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
        throw "Required first-party signing target is missing: $relative"
    }
    Assert-NoReparsePoint $fullPath
    $targets += [pscustomobject]@{ Relative = $relative; FullPath = $fullPath }
}

$thumbprint = $CertificateThumbprint.ToUpperInvariant()
$certificatePath = "Cert:\$CertificateStore\My\$thumbprint"
if (-not (Test-Path -LiteralPath $certificatePath)) {
    throw "The specified signing certificate is not installed in $CertificateStore\My."
}
$certificate = Get-Item -LiteralPath $certificatePath
if (-not $certificate.HasPrivateKey) { throw 'The signing certificate has no accessible private key association.' }
$now = Get-Date
if ($now -lt $certificate.NotBefore -or $now -ge $certificate.NotAfter) {
    throw 'The signing certificate is not currently within its validity period.'
}
$allowsCodeSigning = $false
foreach ($extension in $certificate.Extensions) {
    if ($extension -is [Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]) {
        foreach ($usage in $extension.EnhancedKeyUsages) {
            if ($usage.Value -eq '1.3.6.1.5.5.7.3.3') { $allowsCodeSigning = $true }
        }
    }
}
if (-not $allowsCodeSigning) { throw 'The certificate must explicitly contain the Code Signing EKU.' }
if ($certificate.Subject -eq $certificate.Issuer) {
    throw 'Self-signed signing certificates are not accepted for this release.'
}
$chain = [Security.Cryptography.X509Certificates.X509Chain]::new()
try {
    $chain.ChainPolicy.RevocationMode = [Security.Cryptography.X509Certificates.X509RevocationMode]::Online
    $chain.ChainPolicy.RevocationFlag = [Security.Cryptography.X509Certificates.X509RevocationFlag]::EntireChain
    $chain.ChainPolicy.VerificationFlags = [Security.Cryptography.X509Certificates.X509VerificationFlags]::NoFlag
    $chain.ChainPolicy.ApplicationPolicy.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.3'))
    $chain.ChainPolicy.UrlRetrievalTimeout = [TimeSpan]::FromSeconds(15)
    if (-not $chain.Build($certificate)) {
        $chainErrors = ($chain.ChainStatus | ForEach-Object { $_.Status.ToString() }) -join ','
        throw "The signing certificate chain is not trusted or cannot be validated: $chainErrors"
    }
}
finally { $chain.Dispose() }

if ([string]::IsNullOrWhiteSpace($SignToolPath)) { $SignToolPath = Find-SignTool }
$script:ResolvedSignTool = [IO.Path]::GetFullPath($SignToolPath)
if (-not (Test-Path -LiteralPath $script:ResolvedSignTool -PathType Leaf) -or
    [IO.Path]::GetFileName($script:ResolvedSignTool) -ne 'signtool.exe') {
    throw 'SignToolPath must identify an existing official signtool.exe.'
}
Assert-X64Pe $script:ResolvedSignTool
$toolSignature = Get-AuthenticodeSignature -LiteralPath $script:ResolvedSignTool
if ($toolSignature.Status -ne 'Valid' -or $null -eq $toolSignature.SignerCertificate -or
    $toolSignature.SignerCertificate.Subject -notmatch '(^|,\s*)CN=Microsoft (Corporation|Windows)(,|$)') {
    throw 'SignTool must have a valid Microsoft Authenticode signature.'
}

$entries = @($targets | ForEach-Object {
    [ordered]@{
        path = $_.Relative
        sha256 = (Get-FileHash -LiteralPath $_.FullPath -Algorithm SHA256).Hash.ToLowerInvariant()
        status = 'not_processed'
        authenticodeStatus = $null
        subject = $null
        issuer = $null
        certificateThumbprint = $null
        timestamp = $null
        verificationOutput = $null
        diagnostic = $null
    }
})
$manifest = [ordered]@{
    schemaVersion = 1
    state = 'signing'
    observedAtUtc = [DateTimeOffset]::UtcNow.ToString('o')
    certificateStore = $CertificateStore
    requestedCertificateThumbprint = $thumbprint
    digestAlgorithm = 'SHA256'
    timestampDigestAlgorithm = 'SHA256'
    files = $entries
}
$manifestPath = Join-Path $releaseRoot 'signatures.json'
if (Test-Path -LiteralPath $manifestPath) { Assert-NoReparsePoint $manifestPath }
try {
    for ($index = 0; $index -lt $targets.Count; $index++) {
        $target = $targets[$index]
        $entry = $entries[$index]
        $entry.status = 'signing'
        $signArguments = @('sign', '/sha1', $thumbprint, '/s', 'My', '/fd', 'SHA256',
            '/tr', $TimestampUrl, '/td', 'SHA256')
        if ($CertificateStore -eq 'LocalMachine') { $signArguments += '/sm' }
        $signArguments += $target.FullPath
        $null = Invoke-SignTool $signArguments
        $entry.status = 'verifying'
        $entry.verificationOutput = Invoke-SignTool @('verify', '/pa', '/all', '/v', $target.FullPath)
        $signature = Get-AuthenticodeSignature -LiteralPath $target.FullPath
        $entry.authenticodeStatus = $signature.Status.ToString()
        if ($signature.Status -ne 'Valid' -or $null -eq $signature.SignerCertificate -or
            $signature.SignerCertificate.Thumbprint -ne $thumbprint) {
            throw "Authenticode signer verification failed for $($target.Relative)."
        }
        if ($null -eq $signature.TimeStamperCertificate) {
            throw "The signed target has no verified timestamp certificate: $($target.Relative)"
        }
        $entry.subject = $signature.SignerCertificate.Subject
        $entry.issuer = $signature.SignerCertificate.Issuer
        $entry.certificateThumbprint = $signature.SignerCertificate.Thumbprint
        $entry.timestamp = [ordered]@{
            present = $true
            rfc3161Url = $TimestampUrl
            verifiedAtUtc = [DateTimeOffset]::UtcNow.ToString('o')
            subject = $signature.TimeStamperCertificate.Subject
            issuer = $signature.TimeStamperCertificate.Issuer
            certificateThumbprint = $signature.TimeStamperCertificate.Thumbprint
        }
        $entry.status = 'verified'
        Write-Output "Signed and verified: $($target.Relative)"
    }
    $manifest.state = 'verified'
}
catch {
    $manifest.state = 'failed'
    if ($null -ne $entry) { $entry.diagnostic = $_.Exception.Message; $entry.status = 'failed' }
    throw
}
finally {
    for ($index = 0; $index -lt $targets.Count; $index++) {
        $entries[$index].sha256 = (Get-FileHash -LiteralPath $targets[$index].FullPath -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    $manifest.observedAtUtc = [DateTimeOffset]::UtcNow.ToString('o')
    $json = $manifest | ConvertTo-Json -Depth 10
    [IO.File]::WriteAllText($manifestPath, $json, [Text.UTF8Encoding]::new($false))
}
Write-Output "Signature evidence: $manifestPath"
