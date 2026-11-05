# Shared by the publisher and its fixture tests; never stores source or key bytes.
function Get-DistributionFingerprint([string]$Workspace, [System.Collections.IDictionary]$Parameters) {
    $sdk = @(& dotnet --version)
    if ($LASTEXITCODE -ne 0 -or $sdk.Count -ne 1 -or [string]$sdk[0] -notmatch '^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$') {
        throw '无法读取明确的 dotnet SDK 版本，未构建或替换分发包。'
    }
    $inputs = [Collections.Generic.List[string]]::new()
    $inputs.Add('distribution-cache-v1')
    $inputs.Add([string]$sdk[0])
    $inputs.Add(($Parameters | ConvertTo-Json -Compress -Depth 6))
    function Add-InputFile([string]$Path, [string]$Name) {
        if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { $inputs.Add($Name + ':missing'); return }
        if ((Get-Item -LiteralPath $Path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "构建输入不能是链接：$Path" }
        $inputs.Add($Name + ':' + (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash)
    }
    function Add-InputTree([string]$Path, [string]$Name) {
        if (-not (Test-Path -LiteralPath $Path -PathType Container)) { $inputs.Add($Name + ':missing'); return }
        if ((Get-Item -LiteralPath $Path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "构建输入不能是链接：$Path" }
        foreach ($entry in Get-ChildItem -LiteralPath $Path -Force | Sort-Object Name) {
            if ($entry.PSIsContainer -and $entry.Name -in @('bin', 'obj', 'artifacts', 'node_modules', '.git')) { continue }
            if ($entry.PSIsContainer) { Add-InputTree $entry.FullName ($Name + '/' + $entry.Name) }
            else { Add-InputFile $entry.FullName ($Name + '/' + $entry.Name) }
        }
    }
    foreach ($inputPath in @($script:zooPaths.companionRoot, $PSScriptRoot, $script:zooPaths.serverRoot)) {
        Add-InputTree $inputPath ([IO.Path]::GetRelativePath($Workspace, $inputPath))
    }
    if ($Parameters.runtimePackDirectory) { Add-InputTree $Parameters.runtimePackDirectory 'official-runtime-pack' }
    if ($Parameters.dotnetRoot) { Add-InputFile (Join-Path $Parameters.dotnetRoot 'dotnet.exe') 'runtime-muxer' }
    foreach ($relative in @('package.json', 'package-lock.json', 'global.json', 'NuGet.Config', 'nuget.config')) {
        Add-InputFile (Join-Path $Workspace $relative) $relative
    }
    foreach ($inputPath in @((Join-Path $script:zooPaths.companionRoot 'Directory.Build.props'),
        (Join-Path $script:zooPaths.configRoot 'vendor.json'), (Join-Path $script:zooPaths.serverRoot 'paths.mjs'))) {
        Add-InputFile $inputPath ([IO.Path]::GetRelativePath($Workspace, $inputPath))
    }
    Add-InputFile (Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe') 'framework-launcher-compiler'
    $identityDirectory = Join-Path $script:zooPaths.vendorRoot 'identity'
    Add-InputTree $identityDirectory 'external-identity-libraries'
    $signingKey = if ($script:UpdateSigningDirectory) { Join-Path $script:UpdateSigningDirectory 'private-key.pem' }
        else { $env:ZOO_UPDATE_SIGNING_KEY }
    if ($signingKey) { Add-InputFile $signingKey 'update-signing-identity' }
    if ($script:SignToolPath) { Add-InputFile $script:SignToolPath 'authenticode-tool' }
    if ($Parameters.installed -and [IO.Path]::GetFullPath($Parameters.installed).TrimEnd('\') -ne $script:releasePath) {
        Add-InputFile (Join-Path $Parameters.installed 'app/update-installed.json') 'external-installed-receipt'
    }
    $bytes = [Text.Encoding]::UTF8.GetBytes(($inputs -join "`n"))
    return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
}

function Test-DistributionCache([string]$Directory, [string]$Fingerprint) {
    $manifestName = 'app/release-manifest.json'
    $path = Join-Path $Directory $manifestName
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return $false }
    try {
        $manifest = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
        if ($manifest.inputFingerprint -ne $Fingerprint -or $manifest.product -ne 'Zoo Companion' -or $manifest.rid -ne 'win-x64') { return $false }
        if (Test-Path -LiteralPath (Join-Path $Directory 'app/runtime-layout.json') -PathType Leaf) {
            & $script:nodePath (Join-Path $PSScriptRoot 'restore-packaged-runtime.mjs') $Directory $script:UpdateRepositoryDirectory | Out-Host
            if ($LASTEXITCODE -ne 0) { return $false }
        }
        $files = @($manifest.files)
        if ($files.Count -lt 5 -or $files.Count -gt 8192) { return $false }
        $names = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
        foreach ($file in $files) {
            $name = [string]$file.name
            if ($name -match '[\\:]|(^|/)\.\.?(/|$)|^/|/$|//|^\.update/|(^|/)(bundled-)?plugins/' -or
                $name -eq $manifestName -or -not $names.Add($name) -or $file.sha256 -notmatch '^[a-f0-9]{64}$') { return $false }
            $absolute = Join-Path $Directory $name
            if (-not (Test-Path -LiteralPath $absolute -PathType Leaf)) { return $false }
            $entry = Get-Item -LiteralPath $absolute -Force
            if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint -or $entry.Length -ne $file.bytes -or
                (Get-FileHash -LiteralPath $absolute -Algorithm SHA256).Hash.ToLowerInvariant() -ne $file.sha256) { return $false }
        }
        foreach ($required in @('Zoo.exe', 'Zoo.config.json', 'app/Zoo.Desktop.exe', 'app/Zoo.Agent.exe', 'app/update-installed.json')) {
            if (-not $names.Contains($required)) { return $false }
        }
        # The updater owns root .update state; it is not part of the built app.
        $actual = @(Get-ChildItem -LiteralPath $Directory -File -Force -Recurse | Where-Object {
            -not [IO.Path]::GetRelativePath($Directory, $_.FullName).StartsWith('.update\', [StringComparison]::OrdinalIgnoreCase)
        })
        if ($actual.Count -ne $files.Count + 1) { return $false }
        foreach ($file in $actual) {
            $name = [IO.Path]::GetRelativePath($Directory, $file.FullName).Replace('\', '/')
            if ($name -ne $manifestName -and -not $names.Contains($name)) { return $false }
        }
        return $true
    }
    catch { return $false }
}
