// Local-only development stack: website + platform + parser on 127.0.0.1,
// with an isolated data directory under zoo-work. Replaces the retired
// tools/live-test launchers and the companion's built-in log simulation.
//
//   $env:ZOO_DEV_DATABASE_URL = 'postgres://postgres:<pw>@127.0.0.1:<port>/<disposable db>'
//   node tools/dev/start-local.mjs [--fixture <Power.log>] [--website-port 4190] [--platform-port 4191] [--no-parser]
//
// --fixture additionally starts Zoo.Agent with --fixture-input against the
// local website, so one saved log replays through collector -> platform -> web.
// Never binds 0.0.0.0, never uses the formal/main ports or their data.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from '../../server.mjs';
import { createPlatformApp } from '../../services/platform/app.ts';
import { deliverRoomFacts } from '../../services/platform/room-consumer.ts';
import { ROOT, parserDigests } from '../formal-beta/config.mjs';
import { workPath } from '../maintenance/work-root.mjs';

const HOST = '127.0.0.1';
const RESERVED_PORTS = new Set([4173, 4175, 4176, 4177, 4182, 4183]);

export function parseDevArguments(args) {
  const options = { websitePort: 4190, platformPort: 4191, fixture: null, parser: true,
    dataDirectory: workPath('runtime', 'dev-local') };
  for (let i = 0; i < args.length; i++) {
    const key = args[i], value = args[i + 1];
    if (key === '--no-parser') { options.parser = false; continue; }
    if (value === undefined || value.startsWith('--')) throw new Error('参数缺少取值：' + key);
    if (key === '--fixture') options.fixture = resolve(value);
    else if (key === '--website-port') options.websitePort = Number(value);
    else if (key === '--platform-port') options.platformPort = Number(value);
    else if (key === '--data-dir') options.dataDirectory = resolve(value);
    else throw new Error('未知参数：' + key);
    i++;
  }
  for (const port of [options.websitePort, options.platformPort])
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || RESERVED_PORTS.has(port))
      throw new Error('开发端口必须避开主站与内测端口：' + port);
  if (options.websitePort === options.platformPort) throw new Error('网站与平台端口不能相同');
  if (resolve(options.dataDirectory).toLowerCase().startsWith(resolve(ROOT, 'data').toLowerCase()))
    throw new Error('开发数据目录不能位于仓库 data/（线上运行数据）下');
  return options;
}

export function devDatabaseUrl(value = process.env.ZOO_DEV_DATABASE_URL) {
  if (!value) throw new Error('请设置 ZOO_DEV_DATABASE_URL 指向本机一次性 PostgreSQL 数据库');
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('开发数据库必须位于本机回环地址');
  if (['zoo_formal_beta', 'zoo_live_test'].includes(url.pathname.slice(1))) throw new Error('开发环境不能使用内测或旧测试数据库');
  return url.href;
}

async function main() {
  const options = parseDevArguments(process.argv.slice(2));
  const connectionString = devDatabaseUrl();
  if (options.fixture) await stat(options.fixture);
  await mkdir(options.dataDirectory, { recursive: true });
  const internalToken = randomBytes(32).toString('hex'), pairingSecret = randomBytes(32).toString('hex');
  const websiteOrigin = `http://${HOST}:${options.websitePort}`, platformOrigin = `http://${HOST}:${options.platformPort}`;
  const children = [];
  let stopped = false, delivering = false;

  const website = await createServer({ dataFile: join(options.dataDirectory, 'rooms.json'), mengConfig: null,
    joinOrigin: websiteOrigin, formalCompanion: true, betaTestRooms: true,
    platformInternalToken: internalToken, platformApiOrigin: platformOrigin });
  const platform = await createPlatformApp({ connectionString, internalToken, pairingSecret,
    legacyOrigin: websiteOrigin, publicOrigin: websiteOrigin, workspaceOnly: false,
    pairingVerificationPath: '/collector-pairing.html' });
  await platform.listen({ port: options.platformPort, host: HOST });
  website.listen(options.websitePort, HOST); await once(website, 'listening');

  if (options.parser) {
    const digests = await parserDigests();
    children.push(spawn('dotnet', [digests.workerDll], { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, PLATFORM_URL: platformOrigin, PLATFORM_INTERNAL_TOKEN: internalToken,
        PLATFORM_PARSER_BUILD_DIGEST: digests.parserBuildDigest, PLATFORM_CARD_DATA_DIGEST: digests.cardDataDigest } }));
  }
  if (options.fixture) {
    // Normal companion login still applies (desktop or `Zoo.Agent --ipc login`);
    // the Agent then reads only this fixed file instead of the game's Logs.
    children.push(spawn('dotnet', ['run', '--project', join(ROOT, 'tools/zoo-platform/src/Zoo.Agent'), '--',
      '--headless', '--data-dir', join(options.dataDirectory, 'agent'), '--server', websiteOrigin,
      '--fixture-input', options.fixture], { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] }));
  }
  const timer = setInterval(async () => {
    if (stopped || delivering) return; delivering = true;
    try { for (let i = 0; i < 8; i++) if (!await deliverRoomFacts(platform.platformStore, { legacyOrigin: websiteOrigin, internalToken })) break; }
    catch (error) { console.error('DEV_FACT_DELIVERY_RETRY', error.message); }
    finally { delivering = false; }
  }, 1000);
  const stop = async () => {
    if (stopped) return; stopped = true; clearInterval(timer);
    for (const child of children) child.kill();
    await platform.close(); website.closeAllConnections(); await new Promise(done => website.close(done));
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void stop().then(() => process.exit(0)); });
  console.log(`DEV_LOCAL_READY ${websiteOrigin}/ (platform ${platformOrigin}; data ${options.dataDirectory})`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();
