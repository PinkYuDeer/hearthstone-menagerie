param(
    [string]$GameReferences = (Join-Path $PSScriptRoot '../../work/research-hsmod/HsMod/LibHearthstone'),
    [string]$BepInExReferences = (Join-Path $PSScriptRoot '../../work/research-hsmod/HsMod/BepInExCore'),
    [string]$RuntimeReferences
)
$ErrorActionPreference = 'Stop'
$gameBridgeOutput = Join-Path $PSScriptRoot 'artifacts/plugins'
& dotnet build (Join-Path $PSScriptRoot 'Zoo.GameBridge.csproj') -c Release "-p:GameReferences=$GameReferences" "-p:BepInExReferences=$BepInExReferences" -o $gameBridgeOutput
if ($LASTEXITCODE -ne 0) { throw "Game bridge build failed ($LASTEXITCODE)." }
$gameBridgePlugin = Join-Path $gameBridgeOutput 'Zoo.GameBridge.dll'
$gameBridgeCecil = Join-Path $BepInExReferences 'Mono.Cecil.dll'
if (-not (Test-Path -LiteralPath $gameBridgeCecil)) { throw 'Mono.Cecil.dll from the existing BepInEx reference directory is required for the target dependency check.' }
[void][Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $gameBridgeCecil).Path))
$gameBridgeAssembly = [Mono.Cecil.AssemblyDefinition]::ReadAssembly($gameBridgePlugin)
try {
    $gameBridgeFramework = $gameBridgeAssembly.CustomAttributes | Where-Object { $_.AttributeType.FullName -eq 'System.Runtime.Versioning.TargetFrameworkAttribute' }
    if ($gameBridgeFramework.ConstructorArguments[0].Value -ne '.NETFramework,Version=v4.7.2') { throw 'The plugin must target the game-compatible net472 framework.' }
    $gameBridgeForbidden = @($gameBridgeAssembly.MainModule.AssemblyReferences | Where-Object { $_.Name -in @('System.Runtime.Serialization', 'System.Text.Json', 'System.Web.Extensions') })
    if ($gameBridgeForbidden.Count -ne 0) { throw "Plugin depends on serializers unavailable in the trimmed game runtime: $($gameBridgeForbidden.Name -join ', ')." }
    $gameBridgeSerializerReferences = @($gameBridgeAssembly.MainModule.GetTypeReferences() | Where-Object { $_.Namespace -like 'System.Runtime.Serialization*' })
    if ($gameBridgeSerializerReferences.Count -ne 0) { throw 'Plugin still references DataContract serialization types.' }
}
finally { $gameBridgeAssembly.Dispose() }
Write-Output 'Verified net472 plugin metadata: no desktop JSON serializer dependency.'
if ($RuntimeReferences) {
    if (-not (Test-Path -LiteralPath (Join-Path $RuntimeReferences 'mscorlib.dll'))) { throw 'RuntimeReferences must explicitly name the game Managed directory containing mscorlib.dll.' }
    $gameBridgeResolver = New-Object Mono.Cecil.DefaultAssemblyResolver
    foreach ($directory in @($gameBridgeResolver.GetSearchDirectories())) { $gameBridgeResolver.RemoveSearchDirectory($directory) }
    $gameBridgeResolver.AddSearchDirectory((Resolve-Path -LiteralPath $RuntimeReferences).Path)
    $gameBridgeResolver.AddSearchDirectory((Resolve-Path -LiteralPath $BepInExReferences).Path)
    $gameBridgeReadParameters = New-Object Mono.Cecil.ReaderParameters
    $gameBridgeReadParameters.AssemblyResolver = $gameBridgeResolver
    $gameBridgeAssembly = [Mono.Cecil.AssemblyDefinition]::ReadAssembly($gameBridgePlugin, $gameBridgeReadParameters)
    try {
        $gameBridgeReferences = @{}
        foreach ($reference in $gameBridgeAssembly.MainModule.GetTypeReferences()) { $gameBridgeReferences["type:$($reference.FullName)"] = $reference }
        foreach ($reference in $gameBridgeAssembly.MainModule.GetMemberReferences()) { $gameBridgeReferences["member:$($reference.FullName)"] = $reference }
        $gameBridgeTypes = New-Object 'System.Collections.Generic.Queue[Mono.Cecil.TypeDefinition]'
        foreach ($type in $gameBridgeAssembly.MainModule.Types) { $gameBridgeTypes.Enqueue($type) }
        while ($gameBridgeTypes.Count -gt 0) {
            $type = $gameBridgeTypes.Dequeue()
            foreach ($nested in $type.NestedTypes) { $gameBridgeTypes.Enqueue($nested) }
            foreach ($method in $type.Methods) {
                if (-not $method.HasBody) { continue }
                foreach ($instruction in $method.Body.Instructions) {
                    $reference = $instruction.Operand
                    if ($reference -is [Mono.Cecil.MethodReference] -or $reference -is [Mono.Cecil.FieldReference]) {
                        $gameBridgeReferences["member:$($reference.FullName)"] = $reference
                    }
                }
            }
        }
        foreach ($reference in $gameBridgeReferences.Values) {
            if ($null -eq $reference.Resolve()) { throw "Game runtime API is unavailable: $($reference.FullName)" }
        }
        Write-Output "Verified $($gameBridgeReferences.Count) unique type/member references against the explicit game runtime."
    }
    finally { $gameBridgeAssembly.Dispose(); $gameBridgeResolver.Dispose() }
}
Write-Output "Plugin: $(Join-Path $gameBridgeOutput 'Zoo.GameBridge.dll')"
Write-Output 'Build only. The plugin was not installed into a game directory.'
