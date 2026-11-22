import * as layout from '#server/paths.mjs';
import { resolve, relative, join } from 'node:path';
import { PUBLIC_ORIGIN, ROOT, normalizePublicOrigin } from "./config.mjs";

export const RUN_DEFAULTS = Object.freeze({ websitePort: 4175,
  publicOrigin: PUBLIC_ORIGIN, dataDirectory: layout.liveRoot, authEnabled: false });

export function runConfig(input = {}) {
  const config = { ...RUN_DEFAULTS, ...input };
  config.publicOrigin = normalizePublicOrigin(config.publicOrigin);
  config.dataDirectory = resolve(config.dataDirectory);
  if (typeof config.authEnabled !== 'boolean') throw new Error('内测 authEnabled 必须是布尔值');
  if (!layout.betaDataRoots.some(root => layout.isWithin(root, config.dataDirectory)))
    throw new Error('内测数据目录必须位于路径模块定义的内测数据或隔离构建目录');
  if (![4175, 4176].includes(config.websitePort)) throw new Error('内测端口必须隔离于主站与旧平台');
  return Object.freeze({ ...config, host: '127.0.0.1', websiteOrigin: `http://127.0.0.1:${config.websitePort}` });
}

export function parseRunArguments(args) {
  const input = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === '--check') continue;
    if (key === '--auth-enabled') { input.authEnabled = true; continue; }
    const names = { '--website-port': 'websitePort', '--data-directory': 'dataDirectory', '--public-origin': 'publicOrigin' };
    const name = names[key];
    if (!name || args[i + 1] === undefined || args[i + 1].startsWith('--') || Object.hasOwn(input, name)) throw new Error('无效内测参数');
    input[name] = key.endsWith('-port') ? Number(args[++i]) : args[++i];
  }
  return runConfig(input);
}
