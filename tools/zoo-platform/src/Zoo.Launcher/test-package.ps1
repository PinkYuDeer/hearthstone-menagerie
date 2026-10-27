[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$publisher = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../publish-windows.ps1'))
$previousWorkRoot = $env:ZOO_WORK_ROOT
$workRootModule = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../../tools/maintenance/work-root.mjs'))
$sharedWorkRoot = & 'C:\Program Files\nodejs\node.exe' --input-type=module -e "import { pathToFileURL } from 'node:url'; const { workRoot } = await import(pathToFileURL(process.argv[1])); console.log(workRoot());" $workRootModule
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($sharedWorkRoot)) { throw '无法解析共享测试暂存目录。' }
$fixtureParent = Join-Path $sharedWorkRoot 'tmp/collector-package-tests'
$testRoot = Join-Path $fixtureParent ('case-' + [Guid]::NewGuid().ToString('N'))

function Assert-Check([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
}
function Get-Snapshot([string]$Path) {
    return @(Get-ChildItem -LiteralPath $Path -File -Recurse | Sort-Object FullName | ForEach-Object {
        [IO.Path]::GetRelativePath($Path, $_.FullName) + ':' + (Get-FileHash -LiteralPath $_.FullName).Hash
    }) -join '|'
}
# Exercise the publisher with tiny fake publish outputs. No .NET SDK build or
# application is started; the real Framework launcher compiler still runs.
function dotnet {
    param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Arguments)
    $global:LASTEXITCODE = 0
    if ($Arguments[0] -eq '--version') { Write-Output '10.0.100-fixture'; return }
    Assert-Check ($Arguments[[Array]::IndexOf($Arguments, '--self-contained') + 1] -eq 'false') 'The Windows package must use the shared .NET runtime.'
    if ($Arguments[0] -eq 'build') {
        New-Item -ItemType Directory -Path $Arguments[[Array]::IndexOf($Arguments, '--artifacts-path') + 1] -Force | Out-Null
        return
    }
    Assert-Check ($Arguments[0] -eq 'publish') 'Unexpected dotnet invocation.'
    $destination = $Arguments[[Array]::IndexOf($Arguments, '-o') + 1]
    Assert-Check (-not [string]::IsNullOrWhiteSpace($destination)) 'Missing publish output argument.'
    $project = [IO.Path]::GetFileNameWithoutExtension($Arguments[1])
    Set-Content -LiteralPath (Join-Path $destination "$project.exe") -Value "fixture $project"
    Set-Content -LiteralPath (Join-Path $destination "$project.dll") -Value "fixture $project library"
    Set-Content -LiteralPath (Join-Path $destination 'Avalonia.Base.dll') -Value 'fixture UI dependency'
    Set-Content -LiteralPath (Join-Path $destination 'native.pdb') -Value 'fixture symbols'
    @{ runtimeOptions = @{ tfm = 'net10.0'; framework = @{ name = 'Microsoft.NETCore.App'; version = '10.0.0' }; rollForward = 'LatestPatch' } } |
        ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $destination "$project.runtimeconfig.json")
    $global:LASTEXITCODE = 0
}

try {
    $env:ZOO_WORK_ROOT = $testRoot
    $package = Join-Path $testRoot 'builds/collector'
    $data = Join-Path $testRoot 'builds/user-data'
    New-Item -ItemType Directory -Path (Join-Path $package 'plugins'), $data -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $data 'credentials.dat') -Value 'do not change'
    Set-Content -LiteralPath (Join-Path $data 'spool.sqlite') -Value 'pending events'
    $dataBefore = Get-Snapshot $data
    Set-Content -LiteralPath (Join-Path $package 'Zoo.Desktop.exe') -Value 'old desktop'
    Set-Content -LiteralPath (Join-Path $package 'obsolete.dll') -Value 'old runtime'
    Set-Content -LiteralPath (Join-Path $package 'plugins/Custom.dll') -Value 'custom plugin'
    Set-Content -LiteralPath (Join-Path $package 'notes.json') -Value '{"preserve":true}'
    @{ serverUrl = 'http://old.invalid'; dataDirectory = '../user-data' } | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $package 'workspace-test.json')
    @{ files = @(@{ name = 'Zoo.Desktop.exe' }, @{ name = 'obsolete.dll' }, @{ name = 'notes.json' }) } | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $package 'release-manifest.json')

    $publishOptions = @{ OutputDirectory = $package; ServerUrl = 'http://127.0.0.1:4175'; SkipTests = $true;
        UpdateRepositoryDirectory = (Join-Path $testRoot 'updates'); UpdateSigningDirectory = (Join-Path $testRoot 'signing') }
    & $publisher @publishOptions -DataDirectory '../wrong-data'
    $rootNames = @(Get-ChildItem -LiteralPath $package | Sort-Object Name | Select-Object -ExpandProperty Name) -join ','
    Assert-Check ($rootNames -eq 'app,Zoo.config.json,Zoo.exe') 'The package root must contain only app, Zoo.config.json and Zoo.exe.'
    $config = Get-Content -LiteralPath (Join-Path $package 'Zoo.config.json') -Raw | ConvertFrom-Json
    Assert-Check ($config.dataDirectory -eq '../user-data') 'Legacy data directory was not preserved.'
    Assert-Check (@($config.PSObject.Properties).Count -eq 1) 'Root configuration must contain only dataDirectory.'
    $deployment = Get-Content -LiteralPath (Join-Path $package 'app/deployment.json') -Raw | ConvertFrom-Json
    Assert-Check ($deployment.serverUrl -eq 'http://127.0.0.1:4175') 'The deployment server was not applied.'
    Assert-Check (@($deployment.PSObject.Properties).Count -eq 2 -and $deployment.updatePublicKey.modulus) 'Deployment must contain only serverUrl and update public key.'
    Assert-Check (-not (Test-Path -LiteralPath (Join-Path $package 'app/plugins'))) 'Retired game extensions were carried into the package.'
    Assert-Check (Test-Path -LiteralPath (Join-Path $package 'app/legacy/notes.json')) 'The unknown configuration was not preserved.'
    Assert-Check (-not (Test-Path -LiteralPath (Join-Path $package 'app/legacy/obsolete.dll'))) 'An obsolete build output was preserved.'
    Assert-Check (@(Get-ChildItem -LiteralPath $package -Filter '*.pdb' -File -Recurse).Count -eq 0) 'Symbols should not be distributed.'
    $manifest = Get-Content -LiteralPath (Join-Path $package 'app/release-manifest.json') -Raw | ConvertFrom-Json
    foreach ($file in $manifest.files) {
        Assert-Check ((Get-FileHash -LiteralPath (Join-Path $package $file.name)).Hash.ToLowerInvariant() -eq $file.sha256) "Manifest hash mismatch: $($file.name)"
    }

    foreach ($extensionDirectory in @('app/plugins', 'app/legacy/plugins')) {
        New-Item -ItemType Directory -Path (Join-Path $package $extensionDirectory) -Force | Out-Null
        Set-Content -LiteralPath (Join-Path $package "$extensionDirectory/Retired.dll") -Value 'obsolete game extension'
    }
    & $publisher @publishOptions
    Assert-Check (@(Get-ChildItem -LiteralPath $package -File -Recurse | Where-Object { $_.FullName -match '[\\/]plugins[\\/]' }).Count -eq 0) 'A repeated update preserved an obsolete extension directory.'
    Assert-Check ((Get-Content -LiteralPath (Join-Path $package 'Zoo.config.json') -Raw | ConvertFrom-Json).dataDirectory -eq '../user-data') 'Updating a package changed the configured data directory.'
    $beforeLockedUpdate = Get-Snapshot $package
    $locked = [IO.File]::Open((Join-Path $package 'app/Zoo.Desktop.exe'), [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
        & $publisher @publishOptions
        Assert-Check ((Get-Snapshot $package) -eq $beforeLockedUpdate) 'An unchanged running package was rebuilt.'
        $publishOptions.ServerUrl = 'http://127.0.0.1:4176'
        $blocked = $false
        try { & $publisher @publishOptions }
        catch { $blocked = $_.Exception.Message -like '*正在使用*'; if (-not $blocked) { throw } }
        Assert-Check $blocked 'A locked executable did not block package replacement.'
    }
    finally { $locked.Dispose() }
    Assert-Check ((Get-Snapshot $package) -eq $beforeLockedUpdate) 'A rejected update changed the existing package.'
    Assert-Check ((Get-Snapshot $data) -eq $dataBefore) 'Agent credentials or pending events changed.'
    Assert-Check (@(Get-ChildItem -LiteralPath (Join-Path $testRoot 'builds') -Directory -Filter '.collector.*').Count -eq 0) 'A temporary package directory was left behind.'
    Write-Output 'Package checks passed: flat migration, clean root, config preservation, extension removal, manifest hashes, repeat update, locked-file refusal, and untouched Agent data.'
}
finally {
    $env:ZOO_WORK_ROOT = $previousWorkRoot
    $absolute = [IO.Path]::GetFullPath($testRoot)
    $fixturePrefix = [IO.Path]::GetFullPath($fixtureParent).TrimEnd('\') + '\'
    if (-not $absolute.StartsWith($fixturePrefix, [StringComparison]::OrdinalIgnoreCase) -or
        (Split-Path -Leaf $absolute) -notmatch '^case-[a-f0-9]{32}$') { throw '测试暂存路径校验失败，未执行清理。' }
    if (Test-Path -LiteralPath $absolute -PathType Container) { Remove-Item -LiteralPath $absolute -Recurse -Force }
}
