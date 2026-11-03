[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$taskWorkRoot = if ($env:ZOO_WORK_ROOT) { [IO.Path]::GetFullPath($env:ZOO_WORK_ROOT) } else { [IO.Path]::GetFullPath((Join-Path $repository '../zoo-work')) }
$parentDirectory = Join-Path $taskWorkRoot 'tmp/companion-process-cleanup'
$fixtureDirectory = Join-Path $parentDirectory ('case-' + [Guid]::NewGuid().ToString('N'))
$fixtureProcess = $null
try {
    $installation = Join-Path $fixtureDirectory 'installation'
    $external = Join-Path $fixtureDirectory 'external'
    foreach ($path in @('app', 'app/tools', 'app/ancestor', '.update/ready/app/IdentityBridge')) {
        New-Item -ItemType Directory -Force -Path (Join-Path $installation $path) | Out-Null
    }
    New-Item -ItemType Directory -Force -Path $external | Out-Null
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    $fixture = Join-Path $fixtureDirectory 'Fixture.exe'
    & $compiler /nologo /target:exe /platform:x64 /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "/out:$fixture" (Join-Path $PSScriptRoot 'CompanionProcessFixture.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Process fixture compilation failed.' }
    foreach ($path in @('app/Zoo.Desktop.exe', 'app/Zoo.Agent.exe', 'app/ancestor/Zoo.Agent.exe', '.update/ready/app/IdentityBridge/Zoo.Collector.IdentityBridge.exe', '.update/Zoo.Update.exe', 'app/unrelated.exe')) {
        Copy-Item -LiteralPath $fixture -Destination (Join-Path $installation $path)
    }
    Copy-Item -LiteralPath $fixture -Destination (Join-Path $external 'Zoo.Agent.exe')
    $runner = Join-Path $installation 'app/tools/Zoo.Desktop.exe'
    & $compiler /nologo /target:exe /platform:x64 "/out:$runner" (Join-Path $PSScriptRoot '../../src/Zoo.Update/CompanionProcesses.cs') (Join-Path $PSScriptRoot 'CompanionProcessChecks.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Process cleanup compilation failed.' }
    $start = [Diagnostics.ProcessStartInfo]::new((Join-Path $installation 'app/ancestor/Zoo.Agent.exe'))
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.Arguments = 'parent "' + $runner + '" "' + $installation + '" "' + $external + '"'
    $fixtureProcess = [Diagnostics.Process]::Start($start)
    $outputRead = $fixtureProcess.StandardOutput.ReadToEndAsync()
    $errorRead = $fixtureProcess.StandardError.ReadToEndAsync()
    if (-not $fixtureProcess.WaitForExit(25000)) { throw 'Process cleanup checks exceeded fixture deadline.' }
    Write-Output $outputRead.GetAwaiter().GetResult()
    $errorText = $errorRead.GetAwaiter().GetResult()
    if ($errorText) { Write-Output $errorText }
    if ($fixtureProcess.ExitCode -ne 0) { throw "Process cleanup checks failed: $($fixtureProcess.ExitCode)" }
}
finally {
    if ($null -ne $fixtureProcess) {
        if (-not $fixtureProcess.HasExited) { $fixtureProcess.Kill(); $fixtureProcess.WaitForExit(3000) | Out-Null }
        $fixtureProcess.Dispose()
    }
    $absolute = [IO.Path]::GetFullPath($fixtureDirectory)
    $prefix = [IO.Path]::GetFullPath($parentDirectory).TrimEnd('\') + '\'
    if (-not $absolute.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $absolute) -notmatch '^case-[a-f0-9]{32}$') { throw 'Process fixture cleanup path refused.' }
    if (Test-Path -LiteralPath $absolute -PathType Container) {
        $links = @(Get-ChildItem -LiteralPath $absolute -Recurse -Force | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint })
        if ($links.Count -ne 0) { throw 'Process fixture cleanup refused a link.' }
        Remove-Item -LiteralPath $absolute -Recurse -Force
    }
}
