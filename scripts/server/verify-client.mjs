import * as layout from '#server/paths.mjs';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyCompanionUpdateEnvelope } from "#server/engine/companion-updates.mjs";
import { normalizePublicOrigin } from "./config.mjs";
import { verifyWindowsRuntime } from "#scripts/companion/verify-windows-runtime.mjs";
import { assertRuntimePathHasNoLinks } from '#scripts/companion/package-runtime.mjs';

const persistentDirectories = new Set(['updates', 'card-data', '.update']);
const persistentFiles = new Set(['companion-package.zip', 'companion-package.zip.json', 'companion-package.zip.lock',
  'companion-package.zip.lock-journal', 'companion-package.zip.lock-wal', 'companion-package.zip.lock-shm']);
const persistentRoots = new Set([...persistentDirectories, ...persistentFiles]);
const json = async path => {
  await assertRuntimePathHasNoLinks(path);
  if (!(await lstat(path)).isFile()) throw new Error('分发元数据必须是普通文件');
  return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
};
async function fingerprint(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { bytes: (await lstat(path)).size, sha256: hash.digest('hex') };
}
export async function verifyClient(packageDirectory = layout.companionRunRoot) {
  const directory = resolve(packageDirectory);
  await assertRuntimePathHasNoLinks(directory);
  if (!(await lstat(directory)).isDirectory()) throw new Error('分发候选必须是普通目录');
  const deployment = await json(join(directory, 'app/deployment.json'));
  normalizePublicOrigin(deployment.serverUrl);
  if (Object.keys(await json(join(directory, 'Zoo.config.json'))).length !== 0) throw new Error('便携候选包含本机配置');
  const payload = verifyCompanionUpdateEnvelope(await json(join(directory, 'app/update-installed.json')), deployment.updatePublicKey);
  const manifest = await json(join(directory, 'app/release-manifest.json'));
  if (manifest.build !== payload.build || manifest.releaseId !== payload.releaseId || manifest.version !== payload.version) throw new Error('分发清单与签名载荷版本不一致');
  const files = new Map();
  for (const file of manifest.files) {
    if (typeof file.name !== 'string' || file.name.includes('\\') || file.name.includes(':')
        || file.name.split('/').some(part => !part || part === '.' || part === '..') || files.has(file.name)) throw new Error('分发清单路径无效');
    if (persistentRoots.has(file.name.split('/')[0])) throw new Error('分发清单不能包含根持久发布路径：' + file.name);
    files.set(file.name, file);
  }
  const found = new Set();
  async function walk(path, prefix = '') {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = prefix + entry.name, absolute = join(path, entry.name);
      const info = await lstat(absolute);
      if (info.isSymbolicLink()) throw new Error('候选不能包含链接');
      // The running package shares its root with durable publication data.
      // Only these exact root paths are outside the distribution manifest.
      if (!prefix && (info.isDirectory() && persistentDirectories.has(name)
          || info.isFile() && persistentFiles.has(name))) {
        continue;
      }
      if (info.isDirectory()) {
        if (![...files.keys()].some(file => file.startsWith(name + '/'))) throw new Error('候选包含清单外目录：' + name);
        await walk(absolute, name + '/');
      }
      else if (!info.isFile()) throw new Error('候选包含非普通文件：' + name);
      else if (name !== 'app/release-manifest.json') {
        const expected = files.get(name), actual = await fingerprint(absolute);
        if (!expected || expected.bytes !== actual.bytes || expected.sha256 !== actual.sha256) throw new Error('分发文件校验失败：' + name);
        found.add(name);
      }
    }
  }
  await walk(directory);
  if (found.size !== files.size) throw new Error('分发文件数量与清单不一致');
  for (const signed of payload.files) {
    const actual = files.get('app/' + signed.path);
    if (!actual || actual.bytes !== signed.bytes || actual.sha256 !== signed.sha256) throw new Error('应用载荷与签名清单不一致');
  }
  const [major, minor, patch] = payload.version.split('.').map(Number);
  if (major > 0 || minor > 1 || patch >= 8) {
    const launcher = files.get('app/Zoo.Launcher.exe'), root = files.get('Zoo.exe');
    if (!payload.files.some(file => file.path === 'Zoo.Launcher.exe') || !launcher || !root ||
        launcher.bytes !== root.bytes || launcher.sha256 !== root.sha256) throw new Error('签名启动入口与完整包根入口不一致');
  }
  // The in-game plugin is retired after 0.1.24 (still installed in the field): newer
  // packages must not sign or ship any game extension.
  if ((major > 0 || minor > 1 || patch >= 25) && payload.files.some(file => /^(bundled-)?plugins\//i.test(file.path)))
    throw new Error('伴侣包仍包含已退役的游戏插件');
  const runtime = await verifyWindowsRuntime(join(directory, 'app'));
  return { verified: true, version: payload.version, serverUrl: deployment.serverUrl, portableDefault: true, runtime,
    files: files.size, signedAppFiles: payload.files.length, signature: manifest.signature, packageDirectory: directory };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await verifyClient(process.argv[2]), null, 2));
}
