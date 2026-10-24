import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Exercises the packaged headless Agent and its authenticated same-user pipe.
// Uses only new fixture directories, accepts no privacy agreement and logs in
// to no account. Neither the desktop nor the game is opened.
const execute = promisify(execFile);
const workspace = resolve(import.meta.dirname, '../..');
const packageDirectory = resolve(process.argv[2] ?? JSON.parse((await readFile(join(workspace,
  'data/formal-beta/build-candidate.json'), 'utf8')).replace(/^\uFEFF/, '')).packageDirectory);
const executable = join(packageDirectory, 'app/Zoo.Agent.exe');
const release = JSON.parse((await readFile(join(packageDirectory, 'app/release-manifest.json'), 'utf8')).replace(/^\uFEFF/, ''));
const fixture = join(workspace, 'outputs/formal-beta/client-startup-' + randomUUID());
await mkdir(fixture, { recursive: true });
const official = 'https://test.pinkyudeer.asia';
const children = new Set();
const ipc = async (directory, origin, operation) => {
  const { stdout } = await execute(executable, ['--data-dir', directory, '--fixed-server', origin, '--ipc', operation],
    { windowsHide: true, timeout: 6000, maxBuffer: 1024 * 1024 });
  return JSON.parse(stdout);
};
function start(directory, origin) {
  const child = spawn(executable, ['--headless', '--data-dir', directory, '--fixed-server', origin],
    { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  children.add(child);
  let diagnostic = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-256); });
  const exited = new Promise((ok, fail) => {
    child.once('error', fail);
    child.once('exit', (code, signal) => { children.delete(child); ok({ code, signal, diagnostic }); });
  });
  return { child, exited };
}
async function ready(directory, origin, process) {
  for (let attempt = 0; attempt < 10; attempt++) {
    try { return await ipc(directory, origin, 'getStatus'); }
    catch {
      if (process.child.exitCode !== null) throw new Error('FIXTURE_BACKEND_EXITED');
      if (attempt === 9) throw new Error('FIXTURE_PIPE_UNAVAILABLE');
    }
  }
}
async function stop(directory, origin, process) {
  await ipc(directory, origin, 'shutdown');
  const result = await Promise.race([process.exited,
    new Promise((_, fail) => { const timer = setTimeout(() => fail(new Error('SHUTDOWN_TIMEOUT')), 8000); timer.unref(); })]);
  assert.equal(result.code, 0);
  assert.equal(result.diagnostic, '');
}
try {
  const fresh = join(fixture, 'fresh');
  const process = start(fresh, official);
  const status = await ready(fresh, official, process);
  assert.equal(status.serverUrl, official);
  assert.equal(status.clientVersion, release.version);
  assert.equal(status.privacyAccepted, false);
  assert.equal(status.captureEnabled, false);
  assert.equal(status.connectionState, 'consent_required');
  assert.equal(status.pendingFrames, 0);
  assert.equal(status.pendingBytes, 0);
  await stop(fresh, official, process);
  const restarted = start(fresh, official);
  const again = await ready(fresh, official, restarted);
  assert.equal(again.privacyAccepted, false);
  assert.equal(again.gameActive, false);
  await stop(fresh, official, restarted);

  const legacy = join(fixture, 'other-site'), oldOrigin = 'http://127.0.0.1:4175';
  const old = start(legacy, oldOrigin);
  await ready(legacy, oldOrigin, old);
  await stop(legacy, oldOrigin, old);
  const refused = start(legacy, official);
  const failure = await refused.exited;
  assert.equal(failure.code, 1);
  assert.equal(failure.diagnostic.trim(), 'ZOO_AGENT_STARTUP:SERVER_SCOPE_MISMATCH');
  const db = new DatabaseSync(join(legacy, 'spool/spool.db'), { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT value FROM settings WHERE key='serverUrl'").get().value, oldOrigin);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM frames').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM observations').get().n, 0);
  } finally { db.close(); }
  const report = { completedAt: new Date().toISOString(), packagedVersion: status.clientVersion,
    freshBackendAndIpc: true, privacyRequiredWithoutCapture: true, restartAndShutdown: true,
    crossWebsiteRejectedWithSafeCode: true, previousServerOwnershipPreserved: true,
    credentialsUsed: false, desktopOrGameStarted: false };
  await writeFile(join(workspace, 'outputs/formal-beta/client-startup-acceptance.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  // Only child handles created above can be stopped; no user process matching.
  for (const child of children) child.kill();
}
