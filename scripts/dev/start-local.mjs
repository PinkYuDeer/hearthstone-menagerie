import * as layout from '#server/paths.mjs';
// Start the website and ingest-v2 together on loopback.  This development
// stack uses only isolated JSON/SQLite files under zoo-work; it never needs PG
// and never touches the main or beta ports.
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from "#server/server.mjs";
import { startIngest } from "#server/ingest/service/main.mjs";
import { loadIngestConfig } from "#server/ingest/service/config.mjs";
import { ROOT } from "#scripts/server/config.mjs";
import { workPath } from "#scripts/maintenance/work-root.mjs";

const HOST = '127.0.0.1';
const RESERVED_PORTS = new Set([4173, 4175, 4176, 4177, 4182, 4183]);

export function parseDevArguments(args) {
  const options = { websitePort: 4190, ingestPort: 4191, fixture: null,
    dataDirectory: workPath('runtime', 'dev-local') };
  for (let i = 0; i < args.length; i++) {
    const key = args[i], value = args[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error('参数缺少取值：' + key);
    if (key === '--fixture') options.fixture = resolve(value);
    else if (key === '--website-port') options.websitePort = Number(value);
    else if (key === '--ingest-port' || key === '--platform-port') options.ingestPort = Number(value);
    else if (key === '--data-dir') options.dataDirectory = resolve(value);
    else if (key === '--no-parser') continue; // accepted for old launch scripts
    else throw new Error('未知参数：' + key);
    i++;
  }
  for (const port of [options.websitePort, options.ingestPort])
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || RESERVED_PORTS.has(port))
      throw new Error('开发端口必须避开主站与内测端口：' + port);
  if (options.websitePort === options.ingestPort) throw new Error('网站与 ingest 端口不能相同');
  if (resolve(options.dataDirectory).toLowerCase().startsWith(layout.dataPath().toLowerCase()))
    throw new Error('开发数据目录不能位于仓库 data/（线上运行数据）下');
  return options;
}

export function devDatabaseUrl() {
  throw new Error('start-local 已改为网站 + ingest-v2 SQLite，不再接受 PostgreSQL');
}

export async function startLocal(options) {
  if (options.fixture) await stat(options.fixture);
  await mkdir(options.dataDirectory, { recursive: true });
  const internalToken = randomBytes(32).toString('hex');
  const websiteOrigin = `http://${HOST}:${options.websitePort}`;
  const ingestOrigin = `http://${HOST}:${options.ingestPort}`;
  const website = await createServer({ dataFile: join(options.dataDirectory, 'rooms.json'),
    sqliteFile: join(options.dataDirectory, 'website.sqlite'), mengConfig: null,
    authEnabled: false, joinOrigin: websiteOrigin, platformInternalToken: internalToken,
    // Pages come from this tree, as on the beta runtime (runtime-v2), not from published releases.
    ingestOrigin, legacyPlatformBridge: false, pagesFromDist: true });
  website.listen(options.websitePort, HOST); await once(website, 'listening');
  const ingestConfig = loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: internalToken,
    ZOO_INGEST_DATABASE: join(options.dataDirectory, 'ingest.sqlite'), ZOO_INGEST_PORT: String(options.ingestPort),
    ZOO_INGEST_HOST: HOST, ZOO_INGEST_WEBSITE_URL: websiteOrigin });
  const ingest = await startIngest({ config: ingestConfig });
  if (options.fixture) console.warn('本地 ingest-v2 已启动；fixture 将由 Desktop/Agent 端到端入口显式重放。');
  let stopped = false;
  const stop = async () => {
    if (stopped) return; stopped = true;
    await ingest.close(); website.closeAllConnections(); await new Promise(done => website.close(done));
  };
  return { options, internalToken, websiteOrigin, ingestOrigin, website, ingest, close: stop };
}

async function main() {
  const options = parseDevArguments(process.argv.slice(2));
  const local = await startLocal(options);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void local.close().then(() => process.exit(0)); });
  console.log(`DEV_LOCAL_READY ${local.websiteOrigin}/ (ingest ${local.ingestOrigin}; data ${options.dataDirectory})`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();

