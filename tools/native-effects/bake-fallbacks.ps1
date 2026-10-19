[CmdletBinding()]
param([string]$Session = 'collector-fx', [string]$Output = 'outputs/collector-fx-20261019/fallback-frames.json')
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$taskScript = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'bake-fallbacks.js'))
$taskBase64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($taskScript))
$taskResult = agent-browser --session $Session --json eval -b $taskBase64 | ConvertFrom-Json
if (-not $taskResult.success -or -not $taskResult.data.result.frames.Count) { throw ($taskResult | ConvertTo-Json -Depth 5) }
$taskDestination = [IO.Path]::GetFullPath((Join-Path $taskRoot $Output))
New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($taskDestination)) -Force | Out-Null
$taskResult.data.result | ConvertTo-Json -Depth 6 -Compress | Set-Content -LiteralPath $taskDestination -Encoding utf8
Write-Output "Rendered $($taskResult.data.result.frames.Count) fallback frames to $taskDestination"
