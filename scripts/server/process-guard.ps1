function Get-BetaInvocationPath {
    param([string]$CommandLine, [ValidateSet('node', 'dotnet')][string]$Executable)
    $command = $CommandLine.Replace('\', '/')
    $name = [regex]::Escape($Executable)
    $match = [regex]::Match($command, ('^(?:"?[^"\r\n]*?/' + $name + '\.exe"?|' + $name + '(?:\.exe)?)\s+(?:"([^"\r\n]+)"|([^\s"\r\n]+))(?:\s+.*)?$'))
    if (-not $match.Success) { return '' }
    if ($match.Groups[1].Success) { return $match.Groups[1].Value }
    return $match.Groups[2].Value
}

function Test-BetaInvocation {
    param([string]$Name, [string]$CommandLine, [ValidateSet('node', 'dotnet')][string]$Executable, [string[]]$AllowedPaths)
    if ($Name -ne "$Executable.exe") { return $false }
    $invoked = Get-BetaInvocationPath -CommandLine $CommandLine -Executable $Executable
    return $invoked -and $invoked -in @($AllowedPaths | ForEach-Object { $_.Replace('\', '/') })
}
