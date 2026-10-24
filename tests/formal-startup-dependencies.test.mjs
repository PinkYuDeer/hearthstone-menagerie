import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { promisify } from 'node:util';
import { access, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ROOT } from '../tools/formal-beta/config.mjs';
import { assertDockerDependency, startupFailureSummary } from '../tools/formal-beta/startup-dependencies.mjs';
import { superviseFormalParser } from '../tools/formal-beta/parser-lifecycle.mjs';

const execute = promisify(execFile);
const checker = join(ROOT, 'tools/formal-beta/startup-dependencies.mjs');
const secret = 'postgres://user:fixture-secret@private-host/database';
const quote = value => "'" + value.replaceAll("'", "''") + "'";
const windows = { skip: process.platform !== 'win32' };

test('Docker preflight only reads the server engine type, with a bounded hidden command', async () => {
  const calls = [];
  const result = await assertDockerDependency({ run: async (...args) => {
    calls.push(args); return { stdout: 'linux\r\n', stderr: secret };
  } });
  assert.deepEqual(result, { engine: 'linux' });
  assert.deepEqual(calls, [['docker', ['info', '--format', '{{.OSType}}'], {
    windowsHide: true, timeout: 8000, killSignal: 'SIGKILL', maxBuffer: 16 * 1024,
  }]]);
});

test('Docker preflight distinguishes missing CLI, daemon failure, timeout and non-Linux engine safely', async () => {
  for (const [failure, code] of [
    [{ code: 'ENOENT' }, 'DOCKER_CLI_MISSING'],
    [{ code: 1 }, 'DOCKER_DAEMON_UNAVAILABLE'],
    [{ code: 'ETIMEDOUT' }, 'DOCKER_CHECK_TIMEOUT'],
    [{ killed: true, signal: 'SIGKILL' }, 'DOCKER_CHECK_TIMEOUT'],
  ]) {
    await assert.rejects(assertDockerDependency({ run: async () => {
      throw Object.assign(new Error(secret), failure, { stderr: secret });
    } }), error => {
      assert.equal(error.code, code); assert.match(startupFailureSummary(error), new RegExp('^' + code + ' '));
      assert.doesNotMatch(startupFailureSummary(error), /fixture-secret|private-host|postgres:\/\//);
      return true;
    });
  }
  for (const [engine, code] of [['windows', 'DOCKER_WRONG_ENGINE'], ['', 'DOCKER_RESPONSE_INVALID'], [secret, 'DOCKER_RESPONSE_INVALID']]) {
    await assert.rejects(assertDockerDependency({ run: async () => ({ stdout: engine }) }), error => {
      assert.equal(error.code, code); assert.doesNotMatch(startupFailureSummary(error), /fixture-secret|private-host/); return true;
    });
  }
});

test('startup diagnostics only describe known safe error codes and never emit raw command details', async () => {
  assert.match(startupFailureSummary({ code: 'EADDRINUSE', message: secret }), /^PORT_IN_USE /);
  assert.match(startupFailureSummary({ code: 'UNKNOWN_' + secret, message: secret, stderr: secret }), /^STARTUP_FAILED /);
  assert.match(startupFailureSummary({ code: 'constructor', message: secret }), /^STARTUP_FAILED /);
  for (const code of ['DOCKER_DAEMON_UNAVAILABLE', 'ORACLE_START_FAILED', 'PARSER_EXITED', secret]) {
    const { stdout, stderr } = await execute(process.execPath, [checker, '--describe-failure', code], { windowsHide: true });
    assert.doesNotMatch(stdout + stderr, /fixture-secret|private-host|postgres:\/\//);
    assert.equal(stderr, '');
  }
});

test('the dependency timeout terminates a hanging isolated command without exposing its output', async () => {
  const started = Date.now();
  await assert.rejects(assertDockerDependency({ timeoutMs: 100, run: (_program, _args, options) =>
    execute(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], options) }), { code: 'DOCKER_CHECK_TIMEOUT' });
  assert.ok(Date.now() - started < 5000);
});

test('direct Node startup fails before runtime state when Docker is absent; --check remains configuration-only', async () => {
  const directory = join(ROOT, 'outputs/formal-beta/dependency-check-' + randomUUID());
  const args = [join(ROOT, 'tools/formal-beta/run.mjs'), '--website-port', '4176', '--platform-port', '4183', '--data-directory', directory];
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path'));
  env.PATH = '';
  const checked = await execute(process.execPath, [...args, '--check'], { env, windowsHide: true, timeout: 10_000 });
  assert.equal(JSON.parse(checked.stdout).dataDirectory, directory);
  await assert.rejects(access(directory), { code: 'ENOENT' });
  await assert.rejects(execute(process.execPath, args, { env, windowsHide: true, timeout: 10_000 }), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /^FORMAL_BETA_START_FAILED DOCKER_CLI_MISSING /);
    assert.doesNotMatch(error.stderr, /Command failed|spawn|fixture-secret/);
    return true;
  });
  await assert.rejects(access(directory), { code: 'ENOENT' });
});

function parserFixture(child = new EventEmitter()) {
  const failures = [], scheduled = [], cancelled = [];
  let retries = 0;
  const supervisor = superviseFormalParser(child, {
    retry: () => retries++, onFailure: code => failures.push(code),
    schedule: (callback, delay) => { const item = { callback, delay }; scheduled.push(item); return item; },
    cancel: item => cancelled.push(item),
  });
  return { child, supervisor, failures, scheduled, cancelled, get retries() { return retries; } };
}

test('parser error/close and exit/close each schedule exactly one retry with one safe diagnostic', () => {
  for (const events of [['error', 'close'], ['exit', 'close'], ['error', 'exit', 'close']]) {
    const fixture = parserFixture();
    for (const event of events) fixture.child.emit(event, event === 'error' ? new Error(secret) : 1);
    fixture.child.emit('close');
    assert.deepEqual(fixture.failures, [events[0] === 'error' ? 'PARSER_START_FAILED' : 'PARSER_EXITED']);
    assert.equal(fixture.scheduled.length, 1); assert.equal(fixture.scheduled[0].delay, 3000);
    fixture.scheduled[0].callback(); assert.equal(fixture.retries, 1);
  }
});

test('stopping parser supervision cancels queued retries and prevents retry or logging after stop', () => {
  const fixture = parserFixture();
  fixture.child.emit('exit', 1); fixture.child.emit('close', 1);
  fixture.supervisor.stop(); fixture.supervisor.stop();
  assert.deepEqual(fixture.cancelled, [fixture.scheduled[0]]);
  fixture.scheduled[0].callback(); assert.equal(fixture.retries, 0);
  const stopped = parserFixture(); stopped.supervisor.stop();
  stopped.child.emit('error', new Error(secret)); stopped.child.emit('close', 1);
  assert.deepEqual(stopped.failures, []); assert.deepEqual(stopped.scheduled, []);
});

test('a real missing executable emits error/close and is eligible for exactly one parser retry', async () => {
  const child = spawn(join(tmpdir(), 'missing-formal-parser-' + randomUUID()), [], { windowsHide: true, stdio: 'ignore' });
  const fixture = parserFixture(child);
  await new Promise(resolve => child.once('close', resolve));
  assert.equal(child.pid, undefined);
  assert.deepEqual(fixture.failures, ['PARSER_START_FAILED']); assert.equal(fixture.scheduled.length, 1);
  fixture.supervisor.stop(); assert.deepEqual(fixture.cancelled, [fixture.scheduled[0]]);
});

async function powershell(script) {
  const { stdout } = await execute('pwsh', ['-NoProfile', '-Command', "$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n" + script],
    { windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024 });
  const line = stdout.split(/\r?\n/).find(row => row.startsWith('RESULT '));
  assert.ok(line, stdout); return JSON.parse(line.slice(7));
}

async function serviceFixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'formal-startup-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'tools/formal-beta'), { recursive: true });
  await mkdir(join(root, 'data/formal-beta'), { recursive: true });
  await copyFile(checker, join(root, 'tools/formal-beta/startup-dependencies.mjs'));
  return root;
}

const lifecycle = `. ${quote(join(ROOT, 'tools/formal-beta/server-lifecycle.ps1'))}\n`;
const serviceMocks = `
$global:checks = 0; $global:stops = 0
$global:created = [datetime]'2026-10-23T01:00:00Z'
function Start-Process {
  $process = [pscustomobject]@{ Id=1234; StartTime=$global:created; HasExited=$false }
  $process | Add-Member -MemberType ScriptMethod -Name Refresh -Value { $global:checks++ }
  return $process
}
function Get-CimInstance { [pscustomobject]@{ ProcessId=1234; Name='node.exe'; CommandLine='verified-fixture'; CreationDate=$global:created } }
function Test-FormalBetaInvocation { return $true }
function Get-FormalBetaPortOwners { 1234 }
function Stop-FormalBetaServices { $global:stops++ }
function Start-Sleep { }
`;

test('service exit reports a safe child failure cause and still performs verified cleanup', windows, async t => {
  const root = await serviceFixture(t);
  await writeFile(join(root, 'data/formal-beta/service-error.log'), secret + '\nFORMAL_BETA_START_FAILED DOCKER_DAEMON_UNAVAILABLE ' + secret + '\n');
  const report = await powershell(lifecycle + serviceMocks + `
function Start-Process {
  $process = [pscustomobject]@{ Id=1234; StartTime=$global:created; HasExited=$true }
  $process | Add-Member -MemberType ScriptMethod -Name Refresh -Value { }
  return $process
}
try { Start-FormalBetaService -WorkspaceRoot ${quote(root)} -WebsitePort 4176 -PlatformPort 4183 -WorkerPath 'fixture.dll' -NoParser } catch { $failure=$_.Exception.Message }
@{failure=$failure;stops=$global:stops} | ConvertTo-Json -Compress | ForEach-Object { 'RESULT ' + $_ }
`);
  assert.match(report.failure, /DOCKER_DAEMON_UNAVAILABLE.*Linux 引擎/);
  assert.doesNotMatch(report.failure, /fixture-secret|private-host|postgres:\/\//);
  assert.equal(report.stops, 1);
});

test('a fast service exit missing from CIM still reports its safe diagnostic without stopping an unknown PID', windows, async t => {
  const root = await serviceFixture(t);
  await writeFile(join(root, 'data/formal-beta/service-error.log'), 'FORMAL_BETA_START_FAILED DOCKER_DAEMON_UNAVAILABLE ' + secret + '\n');
  const report = await powershell(lifecycle + serviceMocks + `
function Start-Process {
  $process = [pscustomobject]@{ Id=1234; StartTime=$global:created; HasExited=$true }
  $process | Add-Member -MemberType ScriptMethod -Name Refresh -Value { }
  return $process
}
function Get-CimInstance { return $null }
try { Start-FormalBetaService -WorkspaceRoot ${quote(root)} -WebsitePort 4176 -PlatformPort 4183 -WorkerPath 'fixture.dll' -NoParser } catch { $failure=$_.Exception.Message }
@{failure=$failure;stops=$global:stops} | ConvertTo-Json -Compress | ForEach-Object { 'RESULT ' + $_ }
`);
  assert.match(report.failure, /DOCKER_DAEMON_UNAVAILABLE.*Linux 引擎/);
  assert.doesNotMatch(report.failure, /身份核验失败|fixture-secret|private-host|postgres:\/\//);
  assert.equal(report.stops, 0);
});

test('a fast service exit with an unreadable StartTime still reports its safe diagnostic without stopping an unknown PID', windows, async t => {
  const root = await serviceFixture(t);
  await writeFile(join(root, 'data/formal-beta/service-error.log'), 'FORMAL_BETA_START_FAILED ORACLE_START_FAILED ' + secret + '\n');
  const report = await powershell(lifecycle + serviceMocks + `
function Start-Process {
  $process = [pscustomobject]@{ Id=1234; HasExited=$true }
  $process | Add-Member -MemberType ScriptProperty -Name StartTime -Value { throw [InvalidOperationException]::new('Process has exited.') }
  $process | Add-Member -MemberType ScriptMethod -Name Refresh -Value { }
  return $process
}
function Get-CimInstance { throw 'must-not-query-after-unreadable-start-time' }
try { Start-FormalBetaService -WorkspaceRoot ${quote(root)} -WebsitePort 4176 -PlatformPort 4183 -WorkerPath 'fixture.dll' -NoParser } catch { $failure=$_.Exception.Message }
@{failure=$failure;stops=$global:stops} | ConvertTo-Json -Compress | ForEach-Object { 'RESULT ' + $_ }
`);
  assert.match(report.failure, /ORACLE_START_FAILED.*神谕/);
  assert.doesNotMatch(report.failure, /Process has exited|must-not-query|fixture-secret|private-host|postgres:\/\//);
  assert.equal(report.stops, 0);
});

test('readiness allows cold dependencies beyond 50 polls and still requires matching port ownership', windows, async t => {
  const root = await serviceFixture(t);
  const report = await powershell(lifecycle + serviceMocks + `
function Invoke-WebRequest { if ($global:checks -lt 80) { throw 'fixture-cold-dependencies' }; [pscustomobject]@{ StatusCode=200 } }
function Invoke-RestMethod { [pscustomobject]@{ enabled=$true } }
function Get-FormalBetaPortOwners { if ($global:checks -eq 80) { 9999 } else { 1234 } }
Start-FormalBetaService -WorkspaceRoot ${quote(root)} -WebsitePort 4176 -PlatformPort 4183 -WorkerPath 'fixture.dll' -NoParser
@{checks=$global:checks;stops=$global:stops} | ConvertTo-Json -Compress | ForEach-Object { 'RESULT ' + $_ }
`);
  assert.equal(report.checks, 81); assert.equal(report.stops, 0);
});

test('readiness has a bounded elapsed-time deadline and uses a safe fallback without a startup marker', windows, async t => {
  const root = await serviceFixture(t);
  await writeFile(join(root, 'data/formal-beta/service-error.log'), secret + '\n');
  const report = await powershell(lifecycle + serviceMocks + `
function Invoke-WebRequest { throw 'fixture-not-ready' }
$elapsed = [Diagnostics.Stopwatch]::StartNew()
try { Start-FormalBetaService -WorkspaceRoot ${quote(root)} -WebsitePort 4176 -PlatformPort 4183 -WorkerPath 'fixture.dll' -NoParser -ReadyTimeoutSeconds 1 } catch { $failure=$_.Exception.Message }
@{failure=$failure;stops=$global:stops;seconds=$elapsed.Elapsed.TotalSeconds} | ConvertTo-Json -Compress | ForEach-Object { 'RESULT ' + $_ }
`);
  assert.match(report.failure, /READINESS_TIMEOUT/); assert.doesNotMatch(report.failure, /fixture-secret|private-host/);
  assert.equal(report.stops, 1); assert.ok(report.seconds >= 1 && report.seconds < 10, JSON.stringify(report));
});
