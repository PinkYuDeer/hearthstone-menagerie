[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$OutputDirectory,
    [Parameter(Mandatory = $true)][ValidatePattern('^[A-Fa-f0-9]{40}$')][string]$CertificateThumbprint,
    [string]$SignToolPath
)
$ErrorActionPreference = 'Stop'
$certificate = Get-Item -LiteralPath "Cert:\CurrentUser\My\$CertificateThumbprint"
if (-not $certificate.HasPrivateKey -or $certificate.NotAfter -le (Get-Date) -or $certificate.Subject -eq $certificate.Issuer) {
    throw 'A valid trusted publisher certificate with a private key is required.'
}
if (-not ($certificate.EnhancedKeyUsageList | Where-Object { $_.ObjectId.Value -eq '1.3.6.1.5.5.7.3.3' })) { throw 'Certificate must permit code signing.' }
if (-not $SignToolPath) {
    $kitsPath = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
    $SignToolPath = Get-ChildItem -LiteralPath $kitsPath -Filter signtool.exe -File -Recurse | Where-Object { $_.Directory.Name -eq 'x64' } | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $SignToolPath -or -not (Test-Path -LiteralPath $SignToolPath)) { throw 'Official Windows SDK SignTool is required.' }
$toolSignature = Get-AuthenticodeSignature -LiteralPath $SignToolPath
if ($toolSignature.Status -ne 'Valid' -or $toolSignature.SignerCertificate.Subject -notmatch 'Microsoft') { throw 'SignTool must have a valid Microsoft signature.' }
$releaseRoot = [IO.Path]::GetFullPath($OutputDirectory)
foreach ($name in @('Zoo.Desktop.exe', 'Zoo.Desktop.dll', 'Zoo.Agent.exe', 'Zoo.Agent.dll')) {
    $target = Join-Path $releaseRoot $name
    if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "Missing signing target: $name" }
    & $SignToolPath sign /sha1 $CertificateThumbprint /s My /fd SHA256 /tr https://timestamp.digicert.com /td SHA256 $target
    if ($LASTEXITCODE -ne 0) { throw "Signing failed: $name" }
    & $SignToolPath verify /pa /all $target
    if ($LASTEXITCODE -ne 0) { throw "Signature verification failed: $name" }
    $signed = Get-AuthenticodeSignature -LiteralPath $target
    if ($signed.Status -ne 'Valid' -or $signed.SignerCertificate.Thumbprint -ne $CertificateThumbprint -or -not $signed.TimeStamperCertificate) { throw "Publisher or timestamp invalid: $name" }
}
