// Local owner convenience: pair this isolated test room, then show the desktop.
// Preparing the client never grants log-read authorization.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve, join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
const execute = promisify(execFile), root = resolve(import.meta.dirname, '../..');
const web = 'http://127.0.0.1:4175';
const r = await fetch(web + '/api/live-test/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '实战测试员' }) });
const room = await r.json(); if (!r.ok) throw new Error(room.error ?? 'Test room unavailable');
const cookie = r.headers.getSetCookie()[0].split(';')[0];
const release = resolve(process.env.ZOO_LIVE_CLIENT_DIRECTORY ?? join(root, 'tools/zoo-platform/artifacts/dist'));
const dataDir = process.env.ZOO_LIVE_CLIENT_DATA_DIRECTORY
  ? resolve(process.env.ZOO_LIVE_CLIENT_DATA_DIRECTORY) : join(root, 'data/live-test/workspace-client');
await mkdir(dataDir, { recursive: true });
const agent = join(release, 'Zoo.Agent.exe');
const ipc = async (operation, args = {}) => JSON.parse((await execute(agent, ['--data-dir', dataDir, '--ipc', operation, '--args-json', JSON.stringify(args)], { windowsHide: true, timeout: 30000 })).stdout);
let ownedAgent;
async function closeOwnedAgent() {
  const owned = ownedAgent;
  if (!owned) return;
  try {
    if (!owned.finished && owned.ready) {
      const response = await ipc('shutdown');
      if (response.shuttingDown !== true) throw new Error('Preparation Agent did not acknowledge shutdown');
      await Promise.race([owned.exited, delay(5000, undefined, { ref: false }).then(() => { throw new Error('Preparation Agent did not exit'); })]);
    }
  } finally {
    // A failed startup has no usable IPC. Only terminate our own child, never a
    // process discovered by pipe name, executable name or the shared data path.
    if (!owned.finished) {
      owned.child.kill();
      await Promise.race([owned.exited, delay(5000, undefined, { ref: false }).then(() => { throw new Error('Preparation Agent cleanup timed out'); })]);
    }
    ownedAgent = undefined;
  }
}
try {
  let status = await ipc('getStatus').catch(() => null);
  if (!status) {
    const child = spawn(agent, ['--headless', '--from-now', '--server', web, '--data-dir', dataDir], { windowsHide: true, stdio: 'ignore' });
    const owned = ownedAgent = { child, ready: false, finished: false };
    owned.exited = new Promise(resolve => {
      child.once('exit', () => { owned.finished = true; resolve(); });
      child.once('error', error => {
        owned.error = error;
        if (!child.pid) { owned.finished = true; resolve(); }
      });
    });
    for (let i = 0; i < 10; i++) {
      status = await ipc('getStatus').catch(() => null);
      if (owned.finished) throw owned.error ?? new Error('Preparation Agent exited; another Agent may already be using this data directory');
      if (status) { owned.ready = true; break; }
      await delay(100);
    }
  }
  if (!status) throw new Error('Windows Agent did not start');
  if (status.pairingState !== 'paired') {
    const pairing = await ipc('pair', { deviceName: '本机 Windows 实战测试' });
    const approved = await fetch(web + '/api/live-test/pair', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ userCode: pairing.userCode }) });
    if (!approved.ok) throw new Error('Pairing failed: ' + await approved.text());
    await ipc('pollPair');
  }
  status = await ipc('getStatus');
  const tasks = await ipc('getTasks');
  if (tasks.matchSummary?.roomId !== room.roomId) throw new Error('Paired room mismatch');
  if (process.argv.includes('--smoke')) {
    const screenshot = resolve(root, 'outputs/warm-studio-ui/final-paired-desktop.png');
    await execute(join(release, 'Zoo.Desktop.exe'), ['--connect', '--smoke-ui', '--screenshot', screenshot, '--data-dir', dataDir], { timeout: 45000, windowsHide: false });
  } else {
    // Let the interactive desktop create its Agent in the same Windows context.
    await closeOwnedAgent();
    spawn(join(release, 'Zoo.Desktop.exe'), ['--connect', '--data-dir', dataDir], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  }
  console.log(JSON.stringify({ roomUrl: web + '/live-test.html', roomId: room.roomId, dataDir,
    pairingState: status.pairingState, captureEnabled: status.captureEnabled, pendingFrames: status.pendingFrames, observedSources: status.sources.length }));
} finally {
  await closeOwnedAgent();
}
