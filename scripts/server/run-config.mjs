import * as layout from '#server/paths.mjs';
import { resolve } from 'node:path';
import { PUBLIC_ORIGIN, MAIN_PUBLIC_ORIGIN, normalizePublicOrigin } from "./config.mjs";

/**
 * One runner, two sites. beta: 4175 (4176 isolated), accounts optional, loopback only.
 * main: 4173 (4178 for rehearsals), accounts always on, listening like the old main site (0.0.0.0).
 */
export const SITES = Object.freeze({
  beta: Object.freeze({ ports: [4175, 4176], publicOrigin: PUBLIC_ORIGIN, host: '127.0.0.1', authRequired: false }),
  main: Object.freeze({ ports: [4173, 4178], publicOrigin: MAIN_PUBLIC_ORIGIN, host: '0.0.0.0', authRequired: true }),
});

export const RUN_DEFAULTS = Object.freeze({ site: 'beta', websitePort: 4175,
  publicOrigin: PUBLIC_ORIGIN, dataDirectory: layout.liveRoot, authEnabled: false });

export function runConfig(input = {}) {
  const site = SITES[input.site ?? RUN_DEFAULTS.site];
  if (!site) throw new Error('站点必须是 beta 或 main');
  const config = { ...RUN_DEFAULTS, websitePort: site.ports[0], publicOrigin: site.publicOrigin,
    authEnabled: site.authRequired, ...input, site: input.site ?? RUN_DEFAULTS.site };
  config.publicOrigin = normalizePublicOrigin(config.publicOrigin, site.publicOrigin);
  config.dataDirectory = resolve(config.dataDirectory);
  if (typeof config.authEnabled !== 'boolean') throw new Error('authEnabled 必须是布尔值');
  if (site.authRequired && !config.authEnabled) throw new Error('主站必须开启账号');
  if (!layout.betaDataRoots.some(root => layout.isWithin(root, config.dataDirectory)))
    throw new Error('数据目录必须位于路径模块定义的运行数据或隔离构建目录');
  if (!site.ports.includes(config.websitePort)) throw new Error(`${config.site} 的端口只能是 ${site.ports.join(' 或 ')}`);
  return Object.freeze({ ...config, host: site.host, websiteOrigin: `http://127.0.0.1:${config.websitePort}` });
}

export function parseRunArguments(args) {
  const input = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === '--check') continue;
    if (key === '--auth-enabled') { input.authEnabled = true; continue; }
    const names = { '--site': 'site', '--website-port': 'websitePort', '--data-directory': 'dataDirectory', '--public-origin': 'publicOrigin' };
    const name = names[key];
    if (!name || args[i + 1] === undefined || args[i + 1].startsWith('--') || Object.hasOwn(input, name)) throw new Error('无效运行参数');
    input[name] = key.endsWith('-port') ? Number(args[++i]) : args[++i];
  }
  return runConfig(input);
}
