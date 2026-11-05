import * as layout from '#server/paths.mjs';
// Restart the live beta site (website 4175 + ingest 4182) in place.
//
// 1. Pre-check: a child starts the website and ingest with the beta options on
//    free ports and throwaway data; it must answer before the live process is touched.
// 2. Stop only the run-v2 process of this repository that owns 4175, reusing
//    its arguments so the live configuration is preserved.
// 3. Start an independent runner via WMI (no inherited handles) logging to zoo-work.
// 4. Probe local and public endpoints; a failure exits non-zero with the log tail.
//
// Usage: node tools/formal-beta/restart-live.mjs [--skip-precheck] [-- <run-v2 args when nothing is running>]
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ROOT } from "./config.mjs";
import { workPath } from "#scripts/maintenance/work-root.mjs";

const RUNNER = layout.scriptPath("server/run-v2.mjs");
const LOG = workPath('logs', 'formal-beta', 'run-v2.log');
const powershell = script => execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim();

/** The live runner: pid and its run-v2 arguments, or null when 4175 is free. */
export function liveRunner(port = 4175) {
  const owner = powershell(`(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`);
  if (!owner) return null;
  const commandLine = powershell(`(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(owner)}").CommandLine`);
  return { pid: Number(owner), commandLine, args: runnerArguments(commandLine) };
}

/** Extracts run-v2 arguments; null when the command line is not this repository's runner. */
export function runnerArguments(commandLine) {
  const normalized = commandLine.replaceAll('\\', '/'), marker = 'scripts/server/run-v2.mjs';
  const at = normalized.indexOf(marker);
  if (at < 0) return null;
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
  const { createServer } = await import("#server/server.mjs");
  const { startIngest } = await import("#server/ingest/service/main.mjs");
  const { loadIngestConfig } = await import("#server/ingest/service/config.mjs");
  const parent = workPath('tmp', 'beta-precheck'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'run-')), token = 'beta-precheck-internal-token';
  const website = await createServer({ dataFile: join(directory, 'rooms.json'), sqliteFile: join(directory, 'website.sqlite'),
    mengConfig: null, authEnabled: false, platformInternalToken: token, ingestOrigin: 'http://127.0.0.1:1',
    ingestCompanionPollMs: 0, legacyPlatformBridge: false, betaTestRooms: true, pagesFromDist: true });
  website.listen(0, '127.0.0.1'); await once(website, 'listening');
  const websiteOrigin = `http://127.0.0.1:${website.address().port}`;
  const ingest = await startIngest({ config: { ...loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: token,
    ZOO_INGEST_DATABASE: join(directory, 'ingest.sqlite'), ZOO_INGEST_WEBSITE_URL: websiteOrigin }), host: '127.0.0.1', port: 0 } });
  try {
    await probe(websiteOrigin + '/', [200, 303]); await probe(websiteOrigin + '/api/info', [200]);
    await probe(`http://127.0.0.1:${ingest.server.address().port}/ingest/v2/health`, [200]);
  } finally {
    await ingest.close(); website.closeAllConnections(); await new Promise(done => website.close(done));
    await rm(directory, { recursive: true, force: true });
  }
}

async function main(argv) {
  const skipPrecheck = argv.includes('--skip-precheck'), split = argv.indexOf('--');
  const fallbackArgs = split >= 0 ? argv.slice(split + 1) : null;
  const live = liveRunner();
  if (live && !live.args) throw new Error(`port 4175 belongs to pid ${live.pid}, which is not this repository's run-v2: ${live.commandLine}`);
  const args = live?.args ?? fallbackArgs;
  if (!args) throw new Error('nothing is running on 4175; pass run-v2 arguments after --');
  if (!skipPrecheck) {
    console.log('pre-check: website + ingest on free ports …');
    execFileSync(process.execPath, [import.meta.filename, '--precheck-child'], { cwd: ROOT, stdio: 'inherit', timeout: 120_000 });
    console.log('pre-check ok');
  }
  if (live) {
    console.log(`stopping live runner pid ${live.pid}`);
    execFileSync('taskkill', ['/PID', String(live.pid), '/T', '/F'], { stdio: 'ignore' });
    await waitForListen(4175, false);
  }
  await mkdir(dirname(LOG), { recursive: true });
  await appendFile(LOG, `\n=== restart ${new Date().toISOString()} args: ${args.join(' ')}\n`);
  console.log(`started runner via pid ${startIndependent(args)}; log ${LOG}`);
  try {
    await waitForListen(4175, true);
    // A reducer version change replays the durable journal before ingest
    // listens. Keep the normal readiness probe after that bounded recovery.
    await waitForListen(4182, true, 120_000);
    const config = JSON.parse(execFileSync(process.execPath, [RUNNER, ...args, '--check'], { cwd: ROOT, encoding: 'utf8' }));
    for (const line of await Promise.all([
      probe('http://127.0.0.1:4175/api/info', config.authEnabled ? [401] : [200]),
      probe(new URL('/', config.publicOrigin).href, [200, 303]),
      probe(new URL('/ingest/v2/health', config.publicOrigin).href, [200]),
    ])) console.log('probe ok:', line);
    console.log('BETA_RESTART_OK');
  } catch (error) {
    const tail = (await readFile(LOG, 'utf8').catch(() => '')).split('\n').slice(-30).join('\n');
    console.error(`BETA_RESTART_FAILED ${error.message}\n--- log tail ---\n${tail}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  (process.argv.includes('--precheck-child') ? precheckChild() : main(process.argv.slice(2))).catch(error => { console.error('BETA_RESTART_FAILED ' + error.message); process.exitCode = 1; });
}
