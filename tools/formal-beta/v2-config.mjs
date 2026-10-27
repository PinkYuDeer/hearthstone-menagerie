import { resolve, relative, join } from 'node:path';
import { PUBLIC_ORIGIN, ROOT, normalizePublicOrigin } from './config.mjs';

export const V2_DEFAULTS = Object.freeze({ websitePort: 4175, ingestPort: 4182,
  publicOrigin: PUBLIC_ORIGIN, dataDirectory: join(ROOT, 'data/formal-beta-v2'), authEnabled: false });

export function ingestV2DeploymentConfig(input = {}) {
  const config = { ...V2_DEFAULTS, ...input };
  config.publicOrigin = normalizePublicOrigin(config.publicOrigin);
  config.dataDirectory = resolve(config.dataDirectory);
  if (typeof config.authEnabled !== 'boolean') throw new Error('ingest-v2 authEnabled 必须是布尔值');
  const inside = relative(ROOT, config.dataDirectory).replaceAll('\\', '/');
  if (!['data/formal-beta-v2', 'outputs/formal-beta-v2'].some(prefix => inside === prefix || inside.startsWith(prefix + '/')))
    throw new Error('ingest-v2 内测数据必须位于独立 data/formal-beta-v2 或 outputs/formal-beta-v2 目录');
  if (![4175, 4176].includes(config.websitePort) || ![4182, 4183].includes(config.ingestPort))
    throw new Error('ingest-v2 内测端口必须隔离于主站与旧平台');
  if (config.websitePort === config.ingestPort) throw new Error('网站与 ingest 端口不能相同');
  return Object.freeze({ ...config, host: '127.0.0.1',
    websiteOrigin: `http://127.0.0.1:${config.websitePort}`,
    ingestOrigin: `http://127.0.0.1:${config.ingestPort}` });
}

export function parseIngestV2Arguments(args) {
  const input = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === '--check') continue;
    if (key === '--auth-enabled') { input.authEnabled = true; continue; }
    const names = { '--website-port': 'websitePort', '--ingest-port': 'ingestPort', '--data-directory': 'dataDirectory', '--public-origin': 'publicOrigin' };
    const name = names[key];
    if (!name || args[i + 1] === undefined || args[i + 1].startsWith('--') || Object.hasOwn(input, name)) throw new Error('无效 ingest-v2 内测参数');
    input[name] = key.endsWith('-port') ? Number(args[++i]) : args[++i];
  }
  return ingestV2DeploymentConfig(input);
}
