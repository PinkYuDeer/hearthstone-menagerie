import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ROOT, PUBLIC_ORIGIN, deploymentConfig, normalizePublicOrigin, parseArguments, publicDeployment } from '../tools/formal-beta/config.mjs';
import { probeOrigins } from '../tools/formal-beta/probe.mjs';
import { createPlatformApp } from '../services/platform/app.ts';
import { DEFAULT_LIMITS } from '../services/platform/contracts.ts';

const execute = promisify(execFile);

test('formal beta pins the remote HTTPS origin and refuses loopback, credentials, alternate domain and path overrides', () => {
  assert.equal(normalizePublicOrigin(), PUBLIC_ORIGIN);
  for (const origin of ['http://test.pinkyudeer.asia', 'http://127.0.0.1:4175', 'https://localhost',
    'https://test.pinkyudeer.asia.evil.example', 'https://user:password@test.pinkyudeer.asia',
    PUBLIC_ORIGIN + '/live-test.html', PUBLIC_ORIGIN + '?x=1', PUBLIC_ORIGIN + '#room']) {
    assert.throws(() => normalizePublicOrigin(origin), undefined, origin);
  }
});

test('formal beta retains fixed 4175 routing and isolates the database from main and live-test state', () => {
  const config = deploymentConfig();
  assert.equal(config.websitePort, 4175); assert.equal(config.platformPort, 4182);
  assert.equal(config.databasePort, 55435); assert.equal(config.database, 'zoo_formal_beta');
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.legacyOrigin, 'http://127.0.0.1:4175');
  assert.equal(publicDeployment(config).collectorOrigin, PUBLIC_ORIGIN);
  assert.equal(publicDeployment(config).pairingOrigin, PUBLIC_ORIGIN);
  assert.equal(publicDeployment(config).accountAuthority, 'formal-beta-local-account-store');
  for (const input of [{ websitePort: 4173 }, { platformPort: 4180 }, { databasePort: 55434 },
    { database: 'zoo_live_test' }, { container: 'zoo-live-test-pg' }, { volume: 'zoo-live-test-pg' },
    { dataDirectory: join(ROOT, 'data/live-test') }, { dataDirectory: join(ROOT, 'data/formal-beta-foreign') },
    { dataDirectory: ROOT }]) assert.throws(() => deploymentConfig(input));
  assert.equal(deploymentConfig({ websitePort: 4176, platformPort: 4183,
    dataDirectory: join(ROOT, 'outputs/formal-beta/isolated') }).websitePort, 4176);
});

test('strict runner argument parsing keeps check mode non-mutating and rejects accidental overrides', async () => {
  for (const args of [['--website-port'], ['--website-port', '4173'], ['--database-port', '55434'],
    ['--no-parser', '--no-parser'], ['--check', '--check'], ['--platform-port', '4182', '--platform-port', '4183']]) {
    assert.throws(() => parseArguments(args));
  }
  const directory = join(ROOT, 'outputs/formal-beta/check-' + randomUUID());
  const { stdout } = await execute(process.execPath, [join(ROOT, 'tools/formal-beta/run.mjs'), '--check',
    '--website-port', '4176', '--platform-port', '4183', '--data-directory', directory], { windowsHide: true });
  const report = JSON.parse(stdout);
  assert.equal(report.websitePort, 4176); assert.equal(report.publicOrigin, PUBLIC_ORIGIN);
  await assert.rejects(access(directory), { code: 'ENOENT' });
});

test('pairing responses point remote clients at the fixed public website', async t => {
  const store = { limits: DEFAULT_LIMITS, epoch: 'isolated-unit-fixture',
    newPairing: async () => ({ pairingId: 'fixture', userCode: 'LOCAL-ONLY', pollToken: 'fixture-token' }) };
  const app = await createPlatformApp({ store, internalToken: 'unit-internal-token-at-least-32-bytes',
    pairingSecret: 'unit-pairing-secret-at-least-32-bytes',
    legacyOrigin: 'http://127.0.0.1:4175', publicOrigin: PUBLIC_ORIGIN,
    pairingVerificationPath: '/collector-pairing.html' });
  t.after(() => app.close());
  const result = await app.inject({ method: 'POST', url: '/collector/v1/pairings',
    payload: { deviceName: 'isolated fixture', clientVersion: 'unit/1' } });
  assert.equal(result.statusCode, 201);
  assert.equal(result.json().verificationUri, PUBLIC_ORIGIN + '/collector-pairing.html?code=LOCAL-ONLY');
  assert.doesNotMatch(result.body, /localhost|127\.0\.0\.1|4182/);
});

test('public reachability probe never sends account credentials and does not accept working HTTP as TLS readiness', async () => {
  const calls = [];
  const report = await probeOrigins({ request: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ enabled: true, account: null }), {
      status: url.startsWith('https:') ? 503 : 200, headers: { 'content-type': 'application/json' } });
  } });
  assert.equal(report.tlsReady, false); assert.equal(report.credentialsSent, false);
  assert.equal(calls.length, 4);
  for (const { url, options } of calls) {
    assert.ok(['/', '/api/auth/me'].includes(new URL(url).pathname));
    assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'manual');
    assert.deepEqual(Object.keys(options.headers), ['accept']); assert.equal(options.body, undefined);
  }
  const ready = await probeOrigins({ request: async () => new Response(JSON.stringify({ enabled: true, account: null }),
    { headers: { 'content-type': 'application/json' } }) });
  assert.equal(ready.tlsReady, true);
});

test('Windows restart guard accepts exact workspace runners and rejects substring impersonation', { skip: process.platform !== 'win32' }, async () => {
  const guard = join(ROOT, 'tools/formal-beta/process-guard.ps1').replaceAll("'", "''");
  const { stdout } = await execute('pwsh', ['-NoProfile', '-Command', `
. '${guard}'
$allowed = 'C:/workspace/tools/live-test/run.mjs'
$valid = Test-FormalBetaInvocation -Name node.exe -CommandLine '"C:/Program Files/nodejs/node.exe" "C:/workspace/tools/live-test/run.mjs"' -Executable node -AllowedPaths @($allowed)
$spoof = Test-FormalBetaInvocation -Name node.exe -CommandLine '"C:/node.exe" "C:/workspace/other.mjs" "C:/workspace/tools/live-test/run.mjs"' -Executable node -AllowedPaths @($allowed)
$relative = Test-FormalBetaInvocation -Name node.exe -CommandLine 'node tools/live-test/run.mjs' -Executable node -AllowedPaths @($allowed)
$wrongExe = Test-FormalBetaInvocation -Name evil.exe -CommandLine 'node "C:/workspace/tools/live-test/run.mjs"' -Executable node -AllowedPaths @($allowed)
$worker = Test-FormalBetaInvocation -Name dotnet.exe -CommandLine 'dotnet C:/workspace/Worker.dll' -Executable dotnet -AllowedPaths @('C:/workspace/Worker.dll')
@{valid=$valid;spoof=$spoof;relative=$relative;wrongExe=$wrongExe;worker=$worker} | ConvertTo-Json -Compress
`], { windowsHide: true });
  assert.deepEqual(JSON.parse(stdout), { valid: true, spoof: false, relative: false, wrongExe: false, worker: true });
});

test('all deployment PowerShell scripts parse without executing startup, builds or stops', { skip: process.platform !== 'win32' }, async () => {
  const path = join(ROOT, 'tools/formal-beta').replaceAll("'", "''");
  const { stdout } = await execute('pwsh', ['-NoProfile', '-Command', `
$failures = @()
foreach ($file in Get-ChildItem -LiteralPath '${path}' -Filter '*.ps1') {
  $tokens = $null; $parseErrors = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$tokens, [ref]$parseErrors)
  $failures += @($parseErrors | ForEach-Object { $_.Message })
}
ConvertTo-Json -InputObject @($failures) -Compress
`], { windowsHide: true });
  assert.deepEqual(JSON.parse(stdout), []);
});

test('packaged formal server entry resolves its workspace and delegates repeated starts to the guarded restart', { skip: process.platform !== 'win32' }, async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'formal-entry-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const scripts = join(workspace, 'tools/formal-beta');
  const candidate = join(workspace, 'data/formal-beta/build-stage/fixture');
  await mkdir(scripts, { recursive: true }); await mkdir(candidate, { recursive: true });
  await writeFile(join(scripts, 'restart.ps1'), `param([int]$WebsitePort, [int]$PlatformPort)
& node -e 'console.log("中文构建输出：动物园里有什么-正式内测")' | Out-Host
@{ websitePort = $WebsitePort; platformPort = $PlatformPort; workspace = (Get-Location).Path } |
  ConvertTo-Json -Compress | Add-Content -LiteralPath (Join-Path $PSScriptRoot 'invocations.jsonl')
`);
  const entry = join(candidate, 'Start-Server.cmd');
  await copyFile(join(ROOT, 'tools/formal-beta/Start-Server.cmd'), entry);
  const legacyConsoleEntry = join(workspace, 'cp936.cmd');
  await writeFile(legacyConsoleEntry, '@echo off\r\nchcp 936 >nul\r\ncall "' + entry + '"\r\n');
  for (let count = 0; count < 2; count++) {
    const result = await new Promise((ok, fail) => {
      const child = execFile('cmd.exe', ['/d', '/c', legacyConsoleEntry], { windowsHide: true }, (error, stdout, stderr) => {
        if (error) fail(error); else ok({ stdout, stderr });
      });
      child.stdin.end('\r\n');
    });
    assert.match(result.stdout, /http:\/\/127\.0\.0\.1:4175\/tournament\.html/);
    assert.match(result.stdout, /https:\/\/test\.pinkyudeer\.asia\/tournament\.html/);
    assert.ok(result.stdout.includes('中文构建输出：动物园里有什么-正式内测'), result.stdout);
    assert.doesNotMatch(result.stdout, /live-test|live-dev/);
  }
  const calls = (await readFile(join(scripts, 'invocations.jsonl'), 'utf8')).trim().split(/\r?\n/).map(row => JSON.parse(row));
  assert.deepEqual(calls, Array.from({ length: 2 }, () => ({ websitePort: 4175, platformPort: 4182, workspace })));
});
