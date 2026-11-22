import * as layout from '#server/paths.mjs';
// Restart the live site in place: beta (4175) or, with `--site main` in the runner arguments, the main site (4173).
//
// 1. Pre-check: a child starts the website with the beta options on
//    free ports and throwaway data; it must answer before the live process is touched.
// 2. Stop only the runner process of this repository that owns 4175, reusing
//    its arguments so the live configuration is preserved.
// 3. Start an independent runner via WMI (no inherited handles) logging to zoo-work.
// 4. Probe local and public endpoints; a failure exits non-zero with the log tail.
//
// Usage: node scripts/server/restart-live.mjs [--skip-precheck] [-- <runner args when nothing is running>]
import { execFileSync } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ROOT } from "./config.mjs";
import { workPath } from "#scripts/maintenance/work-root.mjs";
import { DatabaseSync } from 'node:sqlite';
import { startRuntime } from './run.mjs';
import { parseRunArguments, SITES } from './run-config.mjs';

const RUNNER = layout.scriptPath("server/run.mjs");
const LOG = layout.logPath('run.log');
const powershell = script => execFileSync('powershell.exe', ['-NoProfile', '-Command',
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); ' + script], { encoding: 'utf8' }).trim();

/** The live runner: pid and its runner arguments, or null when 4175 is free. */
export function liveRunner(port = 4175) {
  const owner = powershell(`(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`);
  if (!owner) return null;
  const commandLine = powershell(`(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(owner)}").CommandLine`);
  return { pid: Number(owner), commandLine, args: runnerArguments(commandLine) };
}

/** Extracts runner arguments; null when the command line is not this repository's runner. */
export function runnerArguments(commandLine) {
  // A runner started before the script rename still carries its old name, run-v2.mjs.
  const normalized = commandLine.replaceAll('\\', '/');
  const marker = ['scripts/server/run.mjs', 'scripts/server/run-v2.mjs'].find(value => normalized.includes(value));
  if (!marker) return null;
  const at = normalized.indexOf(marker);
  const rest = commandLine.slice(at + marker.length).replace(/^"/, '').trim();
  return [...rest.matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2]);
}

/**
 * Starts the runner through WMI so it inherits no handle (console, pipes, job)
 * from whoever launched the restart and keeps running after it exits.
 */
function startIndependent(args) {
  const quote = value => `"${value}"`, literal = value => `'${String(value).replaceAll("'", "''")}'`;
  const command = `cmd.exe /d /s /c "${[process.execPath, RUNNER, ...args].map(quote).join(' ')} >> ${quote(LOG)} 2>&1"`;
  const script = [
    "$ProgressPreference = 'SilentlyContinue'",
    '$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }',
    `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = ${literal(command)}; CurrentDirectory = ${literal(ROOT)}; ProcessStartupInformation = $si }`,
    'if ($r.ReturnValue -ne 0) { throw "Win32_Process.Create failed: $($r.ReturnValue)" }', '$r.ProcessId'].join('\n');
  return Number(execFileSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { encoding: 'utf8' }).trim());
}

async function waitForListen(port, present, ms = 30_000) {
  const limit = Date.now() + ms;
  while (Date.now() < limit) {
    const owner = powershell(`(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`);
    if (Boolean(owner) === present) return;
    await delay(250);
  }
  throw new Error(`port ${port} did not ${present ? 'open' : 'close'} within ${ms} ms`);
}

async function probe(url, expected) {
  const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
  if (!expected.includes(response.status)) throw new Error(`${url} answered ${response.status}, expected ${expected.join('/')}`);
  return `${url} ${response.status}`;
}

/** Loads every server module and answers on free ports, like the live runner would. */
async function precheckChild() {
  const parent = workPath('tmp', 'beta-precheck'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'run-'));
  const runtime = await startRuntime({ dataDirectory: directory, websitePort: 0,
    host: '127.0.0.1', publicOrigin: 'http://127.0.0.1:1', websiteOrigin: 'http://127.0.0.1:1', authEnabled: false });
  try {
    const websiteOrigin = `http://127.0.0.1:${runtime.website.address().port}`;
    await probe(websiteOrigin + '/', [200, 303]); await probe(websiteOrigin + '/api/info', [200]);
    await probe(websiteOrigin + '/ingest/v2/health', [200]);
  } finally {
    await runtime.stop();
    await rm(directory, { recursive: true, force: true });
  }
}

function requireIdle() {
  const database = new DatabaseSync(layout.dataPath('live/website.sqlite'), { readOnly: true });
  try {
    if (database.prepare('SELECT state FROM rooms').all().some(row => !['lobby', 'finished'].includes(JSON.parse(row.state).meta?.phase)))
      throw new Error('Active beta room; restart postponed');
  } finally { database.close(); }
}

async function main(argv) {
  const skipPrecheck = argv.includes('--skip-precheck'), split = argv.indexOf('--');
  const fallbackArgs = split >= 0 ? argv.slice(split + 1) : null;
  // The site comes from the arguments the caller passed; without them, the beta port is looked at.
  const wanted = fallbackArgs ? parseRunArguments(fallbackArgs) : null;
  const port = wanted?.websitePort ?? SITES.beta.ports[0], marker = (wanted?.site ?? 'beta').toUpperCase();
  const live = liveRunner(port);
  if (live && !live.args) throw new Error(`port ${port} belongs to pid ${live.pid}, which is not this repository's runner: ${live.commandLine}`);
  const args = live?.args ?? fallbackArgs;
  if (!args) throw new Error(`nothing is running on ${port}; pass runner arguments after --`);
  requireIdle();
  if (!skipPrecheck) {
    console.log('pre-check: website on a free port …');
    execFileSync(process.execPath, [import.meta.filename, '--precheck-child'], { cwd: ROOT, stdio: 'inherit', timeout: 120_000 });
    console.log('pre-check ok');
  }
  if (live) {
    requireIdle();
    console.log(`stopping live runner pid ${live.pid}`);
    execFileSync('taskkill', ['/PID', String(live.pid), '/T', '/F'], { stdio: 'ignore' });
    await waitForListen(port, false);
  }
  await mkdir(dirname(LOG), { recursive: true });
  await appendFile(LOG, `\n=== restart ${new Date().toISOString()} args: ${args.join(' ')}\n`);
  console.log(`started runner via pid ${startIndependent(args)}; log ${LOG}`);
  try {
    // A reducer version change replays the capture journal before the website listens.
    await waitForListen(port, true, 300_000);
    const config = JSON.parse(execFileSync(process.execPath, [RUNNER, ...args, '--check'], { cwd: ROOT, encoding: 'utf8' }));
    for (const line of await Promise.all([
      probe(`http://127.0.0.1:${port}/api/info`, config.authEnabled ? [401] : [200]),
      probe(new URL('/', config.publicOrigin).href, [200, 303]),
      probe(new URL('/ingest/v2/health', config.publicOrigin).href, [200]),
    ])) console.log('probe ok:', line);
    console.log(`${marker}_RESTART_OK`);
  } catch (error) {
    const tail = (await readFile(LOG, 'utf8').catch(() => '')).split('\n').slice(-30).join('\n');
    console.error(`${marker}_RESTART_FAILED ${error.message}\n--- log tail ---\n${tail}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  (process.argv.includes('--precheck-child') ? precheckChild() : main(process.argv.slice(2))).catch(error => { console.error('BETA_RESTART_FAILED ' + error.message); process.exitCode = 1; });
}
