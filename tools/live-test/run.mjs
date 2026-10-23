import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from '../../server.mjs';
import { createPlatformApp } from '../../services/platform/app.ts';
import { deliverLiveTestFacts } from '../../services/platform/live-test-consumer.ts';
import { createLiveTestHttp } from '../../lib/live-test-http.mjs';
import { matchSummary } from '../../lib/live-test-room.mjs';
import { createNativeAccountAuthority } from '../../lib/native-account-authority.mjs';
import { assertLegacyTestEnvironment } from './environment-guard.mjs';

const execute = promisify(execFile), root = resolve(import.meta.dirname, '../..');
assertLegacyTestEnvironment(root);
const dir = resolve(root, 'data/live-test'); await mkdir(dir, { recursive: true });
let config;
try { config = JSON.parse(await readFile(resolve(dir, 'runtime.json'), 'utf8')); }
catch (e) { if (e.code !== 'ENOENT') throw e; config = { internalToken: randomBytes(32).toString('hex'), pairingSecret: randomBytes(32).toString('hex'), pgPassword: randomBytes(24).toString('hex') }; await writeFile(resolve(dir, 'runtime.json'), JSON.stringify(config), { mode: 0o600 }); }
// A named, dedicated database and loopback ports keep all test records outside normal play.
const container = 'zoo-live-test-pg';
const inspected = await execute('docker', ['inspect', '--format', '{{.State.Running}}', container], { windowsHide: true }).catch(() => null);
if (!inspected) await execute('docker', ['run', '-d', '--name', container, '--restart', 'unless-stopped', '-e', 'POSTGRES_PASSWORD=' + config.pgPassword, '-e', 'POSTGRES_DB=zoo_live_test', '-p', '127.0.0.1:55434:5432', '-v', 'zoo-live-test-pg:/var/lib/postgresql', 'postgres:18-alpine'], { windowsHide: true });
else if (!inspected.stdout.trim().startsWith('true')) await execute('docker', ['start', container], { windowsHide: true });
let ready = false;
for (let i = 0; i < 40; i++) { const r = await execute('docker', ['exec', container, 'pg_isready', '-U', 'postgres'], { windowsHide: true }).catch(() => null); if (r) { ready = true; break; } await new Promise(r => setTimeout(r, 500)); }
if (!ready) throw new Error('独立测试数据库启动失败');
const legacyOrigin = 'http://127.0.0.1:4175', platformOrigin = 'http://127.0.0.1:4182';
const nativeAccountAuthority = createNativeAccountAuthority(process.env.ZOO_ACCOUNT_ORIGIN ?? 'http://127.0.0.1:4173');
const options = { internalToken: config.internalToken, platformOrigin, nativeAccountAuthority,
  workspaceOnly: true };
const legacy = await createServer({ dataFile: resolve(dir, 'rooms.json'), mengConfig: null, presenceGraceMs: 3600000,
  companionUpdatesDirectory: resolve(dir, 'companion-updates'),
  platformInternalToken: config.internalToken, platformApiOrigin: platformOrigin, platformAccountCookieName: 'zoo_live_test',
  platformNativeAccountAuthority: nativeAccountAuthority,
  platformMatchSummary: matchSummary, extension: context => createLiveTestHttp(context, options) });
legacy.listen(4175, '127.0.0.1'); await once(legacy, 'listening');
const platform = await createPlatformApp({ connectionString: `postgres://postgres:${config.pgPassword}@127.0.0.1:55434/zoo_live_test`, internalToken: config.internalToken, pairingSecret: config.pairingSecret,
  legacyOrigin, publicOrigin: legacyOrigin, webOrigin: legacyOrigin, workspaceOnly: true, pairingVerificationPath: '/live-test.html' });
await platform.listen({ port: 4182, host: '127.0.0.1' });
const workerDll = resolve(root, 'tools/zoo-platform/src/Zoo.Parser.Worker/bin/Release/net10.0/Zoo.Parser.Worker.dll');
let parser, stopped = false, timer, delivering = false;
function startParser() {
  parser = spawn('dotnet', [workerDll], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, PLATFORM_URL: platformOrigin, PLATFORM_INTERNAL_TOKEN: config.internalToken } });
  parser.stderr.on('data', x => console.error('Parser:', String(x).trim()));
  parser.on('error', e => console.error('Parser process:', e.message));
  parser.on('exit', () => { if (!stopped) setTimeout(startParser, 3000); });
}
startParser();
timer = setInterval(async () => {
  if (delivering || stopped) return; delivering = true;
  try { for (let i = 0; i < 8; i++) if (!await deliverLiveTestFacts(platform.platformStore, { legacyOrigin, internalToken: config.internalToken })) break; }
  catch (e) { console.error('Facts retry:', e.message); }
  finally { delivering = false; }
}, 1000);
const stop = async () => { if (stopped) return; stopped = true; clearInterval(timer); parser?.kill(); await platform.close(); legacy.closeAllConnections(); await new Promise(r => legacy.close(r)); };
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { void stop().then(() => process.exit(0)); });
console.log('LIVE_TEST_READY ' + legacyOrigin + '/live-test.html');
