param([int]$Port = 4173)
$ErrorActionPreference = 'Stop'
$taskRoot = $PSScriptRoot
$taskBundledNode = 'C:\Users\pinky\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
$taskNodeCommand = Get-Command node -ErrorAction SilentlyContinue
$taskNodeExe = if ($taskNodeCommand) { $taskNodeCommand.Source } elseif (Test-Path -LiteralPath $taskBundledNode) { $taskBundledNode } else { throw '请先安装 Node.js 20 或更新版本。' }
Set-Location -LiteralPath $taskRoot
& $taskNodeExe (Join-Path $taskRoot 'server.mjs') --port $Port --host '0.0.0.0'
