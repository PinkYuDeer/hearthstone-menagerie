# PowerShell callers obtain repository locations from the shared JavaScript path module.
$zooPathModule = Join-Path $PSScriptRoot '../../src/main/server/paths.mjs'
$zooLayoutJson = & node --input-type=module -e "import { pathToFileURL } from 'node:url'; const m = await import(pathToFileURL(process.argv[1])); console.log(JSON.stringify(Object.fromEntries(Object.entries(m).filter(([,v])=>typeof v==='string'))));" $zooPathModule
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($zooLayoutJson)) { throw 'Cannot resolve repository paths.' }
$zooPaths = $zooLayoutJson | ConvertFrom-Json
