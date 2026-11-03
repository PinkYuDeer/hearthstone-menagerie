import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, mkdir, mkdtemp, writeFile, copyFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT } from '../tools/formal-beta/config.mjs';
import { verifyClient } from '../tools/formal-beta/verify-client.mjs';
import { workPath } from '../tools/maintenance/work-root.mjs';

const json = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));

test('Windows distribution consistently builds and publishes the requested runtime deployment, bundled by default', async () => {
  const source = await readFile(join(ROOT, 'tools/zoo-platform/publish-windows.ps1'), 'utf8');
  const commands = [...source.matchAll(/Invoke-Dotnet -Arguments @\('(?:build|publish)'[^\r\n]+/g)]
    .map(match => match[0]).filter(command => command.includes("'-r', 'win-x64'"));
  assert.equal(commands.length, 2, 'both the Windows app build and publish must declare runtime deployment');
  assert.match(source, /\[bool\]\$SelfContained = \$true/);
  assert.match(source, /\[switch\]\$LegacySelfContained/);
  assert.match(source, /\$selfContainedArgument = if \(\$LegacySelfContained\) \{ 'true' \} else \{ 'false' \}/,
    'the default uses framework-dependent apphosts, while the compatibility release can retain old app-local runtime loading');
  assert.match(source, /legacySelfContained = \[bool\]\$LegacySelfContained/,
    'compatibility and optional-runtime packages must have distinct cache inputs');
  for (const command of commands) {
    assert.match(command, /'--self-contained', \$selfContainedArgument/);
  }
  for (const name of ['Zoo.Agent', 'Zoo.Desktop']) {
    const project = await readFile(join(ROOT, 'tools/zoo-platform/src', name, name + '.csproj'), 'utf8');
    assert.match(project, /<AppHostDotNetSearch Condition="'\$\(SelfContained\)' == 'true'">AppLocal<\/AppHostDotNetSearch>/);
    assert.match(project, /<AppHostDotNetSearch Condition="'\$\(SelfContained\)' != 'true'">AppRelative;Global<\/AppHostDotNetSearch>/);
    assert.match(project, /<AppHostRelativeDotNet>\.runtime<\/AppHostRelativeDotNet>/);
  }
  assert.match(source, /'package-runtime\.mjs'[\s\S]*?--runtime-pack \$runtimePackDirectory/);
  assert.ok(source.indexOf("'verify-windows-startup.mjs'") < source.indexOf("@('prepare', '--package'"),
    'bundled processes must actually start before publication');
});

test('the Windows publisher reuses verified inputs and preserves the old package on build or lock failure',
  { skip: process.platform !== 'win32', timeout: 60000 }, async t => {
    const scratchRoot = workPath('tmp', 'publisher-contract');
    await mkdir(scratchRoot, { recursive: true });
    const fixture = await mkdtemp(join(scratchRoot, 'case-'));
    t.after(() => rm(fixture, { recursive: true, force: true }));
    const platform = join(fixture, 'tools/zoo-platform');
    for (const directory of ['src/Zoo.Desktop', 'src/Zoo.Agent', 'src/Zoo.Launcher'])
      await mkdir(join(platform, directory), { recursive: true });
    for (const project of ['Zoo.Agent.Tests', 'Zoo.Desktop.Tests']) {
      await mkdir(join(platform, 'tests', project), { recursive: true });
      await writeFile(join(platform, 'tests', project, project + '.csproj'), '<Project/>');
    }
    for (const directory of ['Zoo.Update.Tests', 'Zoo.Runtime.Deployment.Tests', 'Zoo.Update.Transport.Framework.Tests'])
      await mkdir(join(platform, 'tests', directory), { recursive: true });
    for (const [file, marker] of [['src/Zoo.Launcher/test.ps1', 'launcher-check'], ['tests/Zoo.Update.Tests/test.ps1', 'update-check'],
      ['tests/Zoo.Update.Tests/test-processes.ps1', 'process-check'], ['tests/Zoo.Runtime.Deployment.Tests/test.ps1', 'runtime-check'],
      ['tests/Zoo.Update.Transport.Framework.Tests/test.ps1', 'framework-gzip-check']])
      await writeFile(join(platform, file), `Add-Content -LiteralPath $env:ZOO_FIXTURE_LOG -Value '${marker}'`);
    for (const file of ['publish-windows.ps1', 'package-cache.ps1', 'verify-windows-runtime.mjs', 'package-runtime.mjs'])
      await copyFile(join(ROOT, 'tools/zoo-platform', file), join(platform, file));
    await mkdir(join(fixture, 'tests'));
    for (const name of ['companion-update-transport-e2e', 'companion-update-auth-chain', 'companion-update-compression', 'windows-optional-runtime'])
      await writeFile(join(fixture, 'tests', name + '.test.mjs'), `import test from 'node:test';
import {appendFileSync} from 'node:fs';
test('${name}', () => appendFileSync(process.env.ZOO_FIXTURE_LOG, '${name}\\n'));
`);
    await mkdir(join(fixture, 'tools/maintenance'), { recursive: true });
    await copyFile(join(ROOT, 'tools/maintenance/work-root.mjs'), join(fixture, 'tools/maintenance/work-root.mjs'));
    await writeFile(join(platform, 'src/Zoo.Desktop/Zoo.Desktop.csproj'), '<Project><PropertyGroup><Version>1.2.3</Version></PropertyGroup></Project>');
    await writeFile(join(platform, 'src/Zoo.Agent/input.cs'), 'first source');
    await writeFile(join(platform, 'README.md'), 'fixture package');
    await writeFile(join(platform, 'src/Zoo.Launcher/build.ps1'), String.raw`param([string]$OutputPath, [switch]$UpdateWorker)
Set-Content -LiteralPath $OutputPath -Value 'mock executable'
$global:LASTEXITCODE = 0
`);
    await writeFile(join(platform, 'sign-windows.ps1'), String.raw`param([string]$OutputDirectory, [string]$CertificateThumbprint, [string]$SignToolPath)
if (-not (Test-Path -LiteralPath $SignToolPath)) { throw 'The automatically resolved signing tool was not passed through' }
Add-Content -LiteralPath $env:ZOO_FIXTURE_LOG -Value 'sign-app'
`);
    await mkdir(join(fixture, 'lib'));
    await writeFile(join(fixture, 'lib/companion-updates.mjs'), `import {mkdir, writeFile, access} from 'node:fs/promises';
import {join} from 'node:path';
export async function loadOrCreateUpdateSigningKey(path) { await mkdir(path,{recursive:true}); const key=join(path,'private-key.pem'); try {await access(key)} catch {await writeFile(key,'fixture identity')} }
`);
    await writeFile(join(platform, 'publish-update.mjs'), `import {writeFile,appendFile} from 'node:fs/promises';
import {join} from 'node:path';
if (process.argv[2] === 'publish') {
  await appendFile(process.env.ZOO_FIXTURE_LOG,'update-publication\\n');
  console.log(JSON.stringify({version:'1.2.3',build:1,releaseId:'fixture'}));
  process.exit(0);
}
if (process.argv[2] !== 'prepare') throw Error('Unexpected update operation');
const args=process.argv.slice(3), packageDirectory=args[args.indexOf('--package')+1];
await writeFile(join(packageDirectory,'app/update-installed.json'),JSON.stringify({fixture:true}));
await writeFile(join(packageDirectory,'app/deployment.json'),JSON.stringify({serverUrl:args[args.indexOf('--server-url')+1]}));
await appendFile(process.env.ZOO_FIXTURE_LOG,'prepare\\n');
console.log(JSON.stringify({version:'1.2.3',build:1,releaseId:'fixture'}));
`);
    await writeFile(join(platform, 'publish-download.mjs'), `import {appendFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
if (resolve(process.argv[4]) !== join(dirname(resolve(process.argv[3])),'companion-package.zip')) throw Error('Download escaped its deployment');
await appendFile(process.env.ZOO_FIXTURE_LOG,'download-publication\\n');
`);
    const driver = join(fixture, 'contract.ps1');
    await writeFile(driver, String.raw`param([string]$Root)
$ErrorActionPreference = 'Stop'
$env:ZOO_WORK_ROOT = Join-Path $Root 'work'
$env:ZOO_IDENTITY_LIBRARY_DIR = Join-Path $Root 'identity'
$env:ZOO_FIXTURE_LOG = Join-Path $Root 'calls.log'
$env:ZOO_FIXTURE_SDK = '10.0.100'
$publisher = Join-Path $Root 'tools/zoo-platform/publish-windows.ps1'
$package = Join-Path $Root 'release/companion'
$source = Join-Path $Root 'tools/zoo-platform/src/Zoo.Agent/input.cs'
$options = @{SelfContained=$false; SkipTests=$true; SkipUpdatePublication=$true; UpdateSigningDirectory=(Join-Path $Root 'signing'); ServerUrl='http://127.0.0.1:4175'}
New-Item -ItemType Directory -Path $env:ZOO_IDENTITY_LIBRARY_DIR -Force | Out-Null
Set-Content -LiteralPath (Join-Path $env:ZOO_IDENTITY_LIBRARY_DIR 'HearthMirror.dll') -Value 'fixture library'
function Check([bool]$condition, [string]$message) { if (-not $condition) { throw $message } }
function Snapshot { return (@(Get-ChildItem -LiteralPath $package -File -Recurse | Sort-Object FullName | ForEach-Object { $_.FullName + ':' + (Get-FileHash -LiteralPath $_.FullName).Hash }) -join '|') }
function Calls { return @(Get-Content -LiteralPath $env:ZOO_FIXTURE_LOG | Where-Object { $_ -match '^(build|publish)$' }).Count }
function Clean { foreach ($parent in @((Split-Path -Parent $package), (Join-Path $env:ZOO_WORK_ROOT 'builds'))) { if (Test-Path -LiteralPath $parent) { Check (@(Get-ChildItem -LiteralPath $parent -Directory -Force | Where-Object Name -like '.collector.*').Count -eq 0) 'Temporary build tree leaked' } } }
function dotnet {
    param([Parameter(ValueFromRemainingArguments=$true)][string[]]$Arguments)
    $global:LASTEXITCODE = 0
    if ($Arguments[0] -eq '--version') { Write-Output $env:ZOO_FIXTURE_SDK; return }
    Add-Content -LiteralPath $env:ZOO_FIXTURE_LOG -Value $Arguments[0]
    if ($Arguments[0] -eq 'restore') {
        New-Item -ItemType Directory -Path $Arguments[[Array]::IndexOf($Arguments,'--artifacts-path')+1] -Force | Out-Null
        return
    }
    if ($env:ZOO_FIXTURE_FAIL -eq 'yes') { $global:LASTEXITCODE=1; return }
    if ($env:ZOO_FIXTURE_DRIFT -eq 'yes') { Add-Content -LiteralPath $source -Value 'concurrent edit'; $env:ZOO_FIXTURE_DRIFT='' }
    if ($Arguments[0] -eq 'build') {
        New-Item -ItemType Directory -Path $Arguments[[Array]::IndexOf($Arguments,'--artifacts-path')+1] -Force | Out-Null
        if ($Arguments[1] -like '*Zoo.Collector.IdentityBridge.csproj') {
            # Minimal x64 PE header: the publisher verifies the bridge architecture.
            $out=$Arguments[[Array]::IndexOf($Arguments,'-o')+1]; New-Item -ItemType Directory -Path $out -Force | Out-Null
            $pe=[byte[]]::new(0x48); $pe[0]=0x4D; $pe[1]=0x5A; [BitConverter]::GetBytes([int]0x40).CopyTo($pe,0x3c)
            $pe[0x40]=0x50; $pe[0x41]=0x45; [BitConverter]::GetBytes([uint16]0x8664).CopyTo($pe,0x44)
            [IO.File]::WriteAllBytes((Join-Path $out 'Zoo.Collector.IdentityBridge.exe'), $pe)
        }
        return
    }
    if ($Arguments[0] -eq 'run') { return }
    Check ($Arguments[0] -eq 'publish') 'Unexpected dotnet operation'
    $destination=$Arguments[[Array]::IndexOf($Arguments,'-o')+1]
    $project=[IO.Path]::GetFileNameWithoutExtension($Arguments[1])
    Set-Content -LiteralPath (Join-Path $destination ($project+'.exe')) -Value ('mock '+$project)
    Set-Content -LiteralPath (Join-Path $destination ($project+'.dll')) -Value ('mock library '+$project)
    @{runtimeOptions=@{tfm='net10.0'; framework=@{name='Microsoft.NETCore.App';version='10.0.0'}; rollForward='LatestPatch'}} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $destination ($project+'.runtimeconfig.json'))
}
& $publisher @options
Check ((Calls) -eq 5) 'Initial build did not use exactly three build (two apps and the identity bridge) and two publish operations'
$before=Snapshot
& $publisher @options
Check ((Calls) -eq 5 -and (Snapshot) -eq $before) 'Unchanged package was rebuilt or rewritten'
New-Item -ItemType Directory -Path (Join-Path $package '.update') -Force | Out-Null
Set-Content -LiteralPath (Join-Path $package '.update/install.lock') -Value ''
$before=Snapshot
& $publisher @options
Check ((Calls) -eq 5 -and (Snapshot) -eq $before) 'Updater runtime state invalidated the package cache'
$handle=[IO.File]::Open((Join-Path $package 'app/Zoo.Desktop.exe'),[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try { & $publisher @options; Check ((Calls) -eq 5) 'Running unchanged package was rebuilt' } finally { $handle.Dispose() }
foreach ($change in @('source','sdk','identity','parameter','tamper','missing','unknown-app-file')) {
    $count=Calls
    switch ($change) {
        source { Add-Content -LiteralPath $source -Value 'new input' }
        sdk { $env:ZOO_FIXTURE_SDK='10.0.101' }
        identity { Add-Content -LiteralPath (Join-Path $env:ZOO_IDENTITY_LIBRARY_DIR 'HearthMirror.dll') -Value 'new identity library' }
        parameter { $options.ServerUrl='http://127.0.0.1:4176' }
        tamper { Add-Content -LiteralPath (Join-Path $package 'app/Zoo.Agent.dll') -Value 'tampered bytes' }
        missing { Remove-Item -LiteralPath (Join-Path $package 'app/Zoo.Agent.dll') }
        unknown-app-file { Set-Content -LiteralPath (Join-Path $package 'app/unmanaged.json') -Value '{}' }
    }
    & $publisher @options
    Check ((Calls) -eq $count+5) ('Changed input or output was incorrectly reused: '+$change)
    Clean
}
Add-Content -LiteralPath $source -Value 'must rebuild'
$before=Snapshot
$env:ZOO_FIXTURE_FAIL='yes'
$failed=$false
try { & $publisher @options } catch { $failed=$true }
$env:ZOO_FIXTURE_FAIL=''
Check ($failed -and (Snapshot) -eq $before) 'Failed build replaced the last complete package'
Clean
$count=Calls
$handle=[IO.File]::Open((Join-Path $package 'app/Zoo.Desktop.exe'),[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try { $failed=$false; try { & $publisher @options } catch { $failed=$true }; Check ($failed -and (Calls) -eq $count) 'Locked replacement was not rejected before compiling' } finally { $handle.Dispose() }
Check ((Snapshot) -eq $before) 'Locked replacement changed the package'
$env:ZOO_FIXTURE_DRIFT='yes'
$failed=$false
try { & $publisher @options } catch { $failed=$true }
Check ($failed -and (Snapshot) -eq $before) 'Concurrent source changes replaced the last complete package'
Clean
& $publisher @options
Clean
$before=Snapshot
$lock=[IO.File]::Open((Join-Path $env:ZOO_WORK_ROOT 'builds/.collector.lock'),[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
try { $failed=$false; try { & $publisher @options } catch { $failed=$true }; Check $failed 'Concurrent publisher was not rejected' } finally { $lock.Dispose() }
Check ((Snapshot) -eq $before) 'Concurrent publisher changed the package'
$failed=$false
try { & $publisher @options -OutputDirectory (Join-Path $Root 'artifacts/dist') } catch { $failed=$true }
Check $failed 'A second output package path was accepted'
Check (-not (Test-Path -LiteralPath (Join-Path $Root 'artifacts'))) 'Rejected output path created artifacts'
Clean
$count=Calls
$options.SkipTests=$false
& $publisher @options
Check ((Calls) -eq $count+7) 'Default checks did not build both existing test projects before packaging'
$log=@(Get-Content -LiteralPath $env:ZOO_FIXTURE_LOG)
Check (@($log | Where-Object { $_ -eq 'run' }).Count -eq 3) 'Default checks did not run both test projects and the identity bridge tests'
Check ($log -contains 'launcher-check' -and $log -contains 'update-check') 'Default native checks were omitted'
foreach ($check in @('process-check','runtime-check','framework-gzip-check','companion-update-transport-e2e','companion-update-auth-chain','companion-update-compression','windows-optional-runtime')) {
    Check (@($log | Where-Object { $_ -eq $check }).Count -eq 1) ('Default update check was omitted or repeated: '+$check)
}
$before=Snapshot
& $publisher @options
Check ((Calls) -eq $count+7 -and (Snapshot) -eq $before) 'A package that passed default checks was rebuilt'
$options.SkipTests=$true
$baseline=Join-Path $Root 'external-baseline'
New-Item -ItemType Directory -Path (Join-Path $baseline 'app') -Force | Out-Null
Set-Content -LiteralPath (Join-Path $baseline 'app/update-installed.json') -Value 'first baseline'
$options.InstalledPackageDirectory=$baseline
& $publisher @options
$count=Calls
Set-Content -LiteralPath (Join-Path $baseline 'app/update-installed.json') -Value 'changed baseline'
& $publisher @options
Check ((Calls) -eq $count+5) 'A changed external installed receipt was reused'
$tool=Join-Path $Root 'mock-sdk/x64/signtool.ps1'
New-Item -ItemType Directory -Path (Split-Path -Parent $tool) -Force | Out-Null
Set-Content -LiteralPath $tool -Value @'
Add-Content -LiteralPath $env:ZOO_FIXTURE_LOG -Value ('sign-tool:'+$args[0])
$global:LASTEXITCODE=0
'@
# Replace only SDK discovery and signing operations; all file enumeration and
# package validation remain real. No certificate or executable is created.
function Get-ChildItem {
    [CmdletBinding()]
    param([string[]]$LiteralPath, [string]$Filter, [switch]$File, [switch]$Directory, [switch]$Force, [switch]$Recurse)
    if ($Filter -eq 'signtool.exe') {
        Add-Content -LiteralPath $env:ZOO_FIXTURE_LOG -Value 'resolve-sign-tool'
        return Get-Item -LiteralPath $tool
    }
    Microsoft.PowerShell.Management\Get-ChildItem @PSBoundParameters
}
$options.CertificateThumbprint='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
$count=Calls
& $publisher @options
Check ((Calls) -eq $count+5) 'Automatically resolved signing tool changed the fingerprint during preparation'
$before=Snapshot
& $publisher @options
Check ((Calls) -eq $count+5 -and (Snapshot) -eq $before) 'An unchanged signed package was rebuilt'
$log=@(Get-Content -LiteralPath $env:ZOO_FIXTURE_LOG)
Check (@($log | Where-Object { $_ -eq 'resolve-sign-tool' }).Count -eq 2) 'Signing tool was not resolved before each cache lookup'
Check (@($log | Where-Object { $_ -eq 'sign-app' }).Count -eq 1) 'Signing application path was not exercised once'
Check (@($log | Where-Object { $_ -like 'sign-tool:*' }).Count -eq 2) 'Launcher signing and verification were not exercised'
$options.SkipUpdatePublication=$false
$options.ServerUrl='https://test.pinkyudeer.asia'
$options.UpdateRepositoryDirectory=Join-Path $Root 'isolated-deployment/updates'
& $publisher @options
$count=Calls
& $publisher @options
Check ((Calls) -eq $count) 'Public package reuse rebuilt the app'
$log=@(Get-Content -LiteralPath $env:ZOO_FIXTURE_LOG)
Check (@($log | Where-Object { $_ -eq 'update-publication' }).Count -eq 2) 'Fresh and cached packages must both publish the update feed'
Check (@($log | Where-Object { $_ -eq 'download-publication' }).Count -eq 2) 'Fresh and cached public packages must both export a full download'
Clean
Write-Output 'PACKAGE_CACHE_CONTRACT_PASSED'
`);
    // The publisher starts independent Node test processes. They must not
    // inherit this parent's node:test child marker and silently skip checks.
    const childEnv = { ...process.env };
    delete childEnv.NODE_TEST_CONTEXT;
    const { stdout } = await promisify(execFile)('pwsh', ['-NoProfile', '-File', driver, '-Root', fixture],
      { env: childEnv, windowsHide: true, timeout: 55000, maxBuffer: 1024 * 1024 });
    assert.match(stdout, /PACKAGE_CACHE_CONTRACT_PASSED/);
  });

// Run this contract against the chosen candidate before promotion. It does not
// select a mutable build-candidate pointer or start any desktop/Agent process.
const packageDirectory = process.env.ZOO_LEAN_CLIENT_DIRECTORY;
test('the selected formal package is signed, complete and validates its declared runtime deployment',
  { skip: !packageDirectory && 'Set ZOO_LEAN_CLIENT_DIRECTORY to the candidate to verify.' }, async t => {
    const directory = resolve(packageDirectory);
    const verified = await verifyClient(directory);
    assert.equal(verified.verified, true);
    for (const application of ['Zoo.Desktop', 'Zoo.Agent']) {
      const runtime = (await json(join(directory, 'app', application + '.runtimeconfig.json'))).runtimeOptions;
      assert.equal(runtime.tfm, 'net10.0', application);
      const framework = verified.runtime.mode === 'self-contained' ? runtime.includedFrameworks?.[0] : runtime.framework;
      assert.equal(framework?.name, 'Microsoft.NETCore.App', application);
      assert.match(framework?.version ?? '', /^10\.0\./, application);
    }
    async function walk(path, prefix = '') {
      for (const entry of await readdir(path, { withFileTypes: true })) {
        assert.equal(entry.isSymbolicLink(), false, 'package cannot contain linked entries');
        const name = prefix + entry.name;
        if (verified.runtime.mode !== 'self-contained' && !name.startsWith('app/.runtime/'))
          assert.doesNotMatch(name, /(?:^|\/)(?:coreclr|clrjit|hostfxr|hostpolicy|System\.Private\.CoreLib)\.dll$/i,
            'framework-dependent package can bundle .NET only in its verified optional private root');
        if (entry.isDirectory()) await walk(join(path, entry.name), name + '/');
      }
    }
    await walk(directory);
    t.diagnostic(`Verified ${verified.version}; ${verified.files} distribution files; ${directory}`);
  });
