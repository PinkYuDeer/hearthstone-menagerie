import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve, relative, isAbsolute, join } from 'node:path';

export const PUBLIC_ORIGIN = 'https://test.pinkyudeer.asia';
export const ROOT = resolve(import.meta.dirname, '../..');
export const DEFAULTS = Object.freeze({ websitePort: 4175, platformPort: 4182, databasePort: 55435,
  publicOrigin: PUBLIC_ORIGIN,
  container: 'zoo-formal-beta-pg', volume: 'zoo-formal-beta-pg', database: 'zoo_formal_beta' });

export function normalizePublicOrigin(value = PUBLIC_ORIGIN) {
  const url = new URL(value);
  // The distributed client is pinned to the domain already assigned by the host.
  if (url.origin !== PUBLIC_ORIGIN || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Error('正式内测公开地址必须为 ' + PUBLIC_ORIGIN);
  return url.origin;
}

export function deploymentConfig(input = {}) {
  const config = { ...DEFAULTS, ...input };
  config.publicOrigin = normalizePublicOrigin(config.publicOrigin);
  config.previewPort ??= 4177;
  if (!Number.isInteger(config.previewPort) || config.previewPort < 0 || config.previewPort > 65535) throw new Error('内测预览端口无效');
  if (![4175, 4176].includes(config.websitePort) || ![4182, 4183].includes(config.platformPort)
      || config.databasePort !== 55435) throw new Error('正式内测端口必须隔离于4173与现有55434数据库');
  if (config.container !== DEFAULTS.container
      || config.volume !== DEFAULTS.volume || config.database !== DEFAULTS.database)
    throw new Error('正式内测独立数据库标识不能覆盖');
  config.dataDirectory = resolve(config.dataDirectory ?? join(ROOT, 'data/formal-beta'));
  const inside = relative(ROOT, config.dataDirectory);
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)
      || !['data/formal-beta', 'outputs/formal-beta'].some(prefix => inside.replaceAll('\\', '/').startsWith(prefix + '/') || inside.replaceAll('\\', '/') === prefix))
    throw new Error('正式内测数据必须位于独立data/formal-beta或outputs/formal-beta目录');
  return Object.freeze({ ...config, host: '127.0.0.1',
    legacyOrigin: `http://127.0.0.1:${config.websitePort}`, platformOrigin: `http://127.0.0.1:${config.platformPort}` });
}

export function parseArguments(args) {
  const input = {}, flags = new Set();
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (['--check', '--no-parser'].includes(key)) { if (flags.has(key)) throw new Error('重复参数'); flags.add(key); continue; }
    const names = { '--website-port': 'websitePort', '--platform-port': 'platformPort', '--preview-port': 'previewPort', '--data-directory': 'dataDirectory', '--public-origin': 'publicOrigin' };
    if (!names[key] || args[i + 1] === undefined || args[i + 1].startsWith('--') || Object.hasOwn(input, names[key])) throw new Error('无效正式内测参数');
    input[names[key]] = key.endsWith('-port') ? Number(args[++i]) : args[++i];
  }
  return { config: deploymentConfig(input), check: flags.has('--check'), noParser: flags.has('--no-parser') };
}

// Hash actual runtime inputs instead of the development defaults shared by old tests.
export async function parserDigests(root = ROOT) {
  const parserDirectory = join(root, 'tools/zoo-platform/src/Zoo.Parser.Worker/bin/Release/net10.0');
  const names = (await readdir(parserDirectory)).filter(name => name.endsWith('.dll') || name.endsWith('.json')).sort();
  for (const required of ['Zoo.Parser.Worker.dll', 'Zoo.Collector.Core.dll']) if (!names.includes(required)) throw new Error('请先构建正式内测解析器');
  const parserHash = createHash('sha256');
  for (const name of names) parserHash.update(name + '\0').update(await readFile(join(parserDirectory, name)));
  const cardHash = createHash('sha256');
  for (const name of ['CardNames.zhCN.json', 'CardDefinitions.zhCN.json', 'CardMetadata.253932.json', 'CardMetadata.254477.json']) {
    cardHash.update(name + '\0').update(await readFile(join(root, 'tools/battle-collector/src/Zoo.Collector.Core/Data', name)));
  }
  return { parserBuildDigest: 'sha256:' + parserHash.digest('hex'), cardDataDigest: 'sha256:' + cardHash.digest('hex'),
    workerDll: join(parserDirectory, 'Zoo.Parser.Worker.dll') };
}

export function publicDeployment(config) {
  return { environment: 'formal-beta', publicOrigin: config.publicOrigin, websitePort: config.websitePort,
    platformPort: config.platformPort, databasePort: config.databasePort, database: config.database,
    previewPort: config.previewPort,
    accountAuthority: 'formal-beta-local-account-store', host: config.host, dataDirectory: config.dataDirectory,
    collectorOrigin: config.publicOrigin, pairingOrigin: config.publicOrigin };
}
