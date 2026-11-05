import * as layout from '#server/paths.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { verifyCompanionUpdateEnvelope } from "#server/engine/companion-updates.mjs";
import { ROOT, normalizePublicOrigin } from "#scripts/server/config.mjs";
import { verifyClient } from "#scripts/server/verify-client.mjs";
import { workPath } from "#scripts/maintenance/work-root.mjs";

const execute = promisify(execFile);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = value => Buffer.from(JSON.stringify(value) + '\n');
const json = bytes => JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));

async function noLinks(path) {
  for (let current = resolve(path); ; current = dirname(current)) {
    try { if ((await lstat(current)).isSymbolicLink()) throw new Error('完整包路径不能包含链接'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (dirname(current) === current) return;
  }
}

async function regularBytes(path) {
  await noLinks(path);
  if (!(await lstat(path)).isFile()) throw new Error('完整包输入必须是普通文件');
  return readFile(path);
}

// Export only signed application files, never the operator's installation tree.
export async function publishCompanionDownload({ packageDirectory, repositoryDirectory,
  outputFile = layout.dataPath("formal-beta/companion-package.zip") }) {
  const target = resolve(outputFile), lockFile = target + '.lock';
  await noLinks(target); await noLinks(lockFile); await mkdir(dirname(target), { recursive: true });
  const lock = new DatabaseSync(lockFile);
  try { lock.exec('BEGIN EXCLUSIVE'); }
  catch { lock.close(); throw new Error('另一个完整包发布正在运行'); }
  try { return await exportDownload({ packageDirectory, repositoryDirectory, outputFile: target }); }
  finally { try { lock.exec('ROLLBACK'); } finally { lock.close(); } }
}

async function exportDownload({ packageDirectory, repositoryDirectory, outputFile }) {
  const source = resolve(packageDirectory), app = join(source, 'app'), target = resolve(outputFile);
  const envelopeBytes = await regularBytes(join(app, 'update-installed.json'));
  const envelope = json(envelopeBytes), deployment = json(await regularBytes(join(app, 'deployment.json')));
  normalizePublicOrigin(deployment.serverUrl);
  const payload = verifyCompanionUpdateEnvelope(envelope, deployment.updatePublicKey);
  async function verifyPublishedRelease() {
    if (!repositoryDirectory) return;
    const published = verifyCompanionUpdateEnvelope(json(await regularBytes(join(repositoryDirectory, 'stable.json'))), deployment.updatePublicKey);
    if (JSON.stringify(published) !== JSON.stringify(payload)) throw new Error('完整包与当前更新源不一致');
  }
  await verifyPublishedRelease();
  const originalManifest = json(await regularBytes(join(app, 'release-manifest.json')));
  if (originalManifest.version !== payload.version || originalManifest.build !== payload.build
      || originalManifest.releaseId !== payload.releaseId) throw new Error('完整包分发版本不一致');
  const files = new Map();
  for (const file of payload.files) {
    const bytes = await regularBytes(join(app, ...file.path.split('/')));
    if (bytes.length !== file.bytes || digest(bytes) !== file.sha256) throw new Error('签名应用文件校验失败：' + file.path);
    files.set('app/' + file.path, bytes);
  }
  const launcher = files.get('app/Zoo.Launcher.exe');
  if (!launcher || !files.has('app/Zoo.Agent.exe')) throw new Error('完整包缺少签名启动入口或采集器');
  files.set('Zoo.exe', launcher);
  files.set('Zoo.config.json', encode({}));
  files.set('app/deployment.json', encode({ serverUrl: deployment.serverUrl, updatePublicKey: deployment.updatePublicKey }));
  files.set('app/update-installed.json', envelopeBytes);
  const manifest = { product: 'Zoo Companion', rid: 'win-x64', version: payload.version,
    build: payload.build, releaseId: payload.releaseId, signature: originalManifest.signature,
    files: [...files].map(([name, bytes]) => ({ name, bytes: bytes.length, sha256: digest(bytes) })) };
  files.set('app/release-manifest.json', encode(manifest));
  const inputHash = digest(encode([...files].map(([name, bytes]) => ({ name, sha256: digest(bytes) }))));
  await noLinks(target); await noLinks(target + '.json');
  try {
    const receipt = json(await regularBytes(target + '.json')), bytes = await regularBytes(target);
    if (receipt?.inputHash === inputHash && receipt.bytes === bytes.length && receipt.sha256 === digest(bytes))
      return { ...receipt, reused: true, outputFile: target };
  } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }

  const temporaryRoot = workPath('tmp', 'companion-download');
  await noLinks(temporaryRoot); await mkdir(temporaryRoot, { recursive: true });
  const scratch = await mkdtemp(join(temporaryRoot, 'export-'));
  const stage = join(scratch, 'package'), extracted = join(scratch, 'verified');
  const archive = join(scratch, 'package.zip');
  const pending = target + '.' + randomBytes(8).toString('hex') + '.tmp';
  const pendingReceipt = pending + '.json';
  try {
    for (const [name, bytes] of files) {
      const path = join(stage, ...name.split('/'));
      await mkdir(dirname(path), { recursive: true }); await writeFile(path, bytes);
    }
    await verifyClient(stage);
    await execute('powershell.exe', ['-NoProfile', '-File', join(import.meta.dirname, 'package-zip.ps1'),
      '-SourceDirectory', stage, '-ArchiveFile', archive, '-VerifyDirectory', extracted],
    { windowsHide: true, timeout: 120000 });
    await verifyClient(extracted);
    const archiveBytes = await regularBytes(archive);
    const receipt = { version: payload.version, build: payload.build, releaseId: payload.releaseId,
      inputHash, bytes: archiveBytes.length, sha256: digest(archiveBytes), files: files.size };
    await mkdir(dirname(target), { recursive: true }); await copyFile(archive, pending);
    await writeFile(pendingReceipt, encode(receipt));
    await verifyPublishedRelease();
    await rename(pending, target);
    await rename(pendingReceipt, target + '.json');
    return { ...receipt, reused: false, outputFile: target };
  } finally {
    await rm(pending, { force: true });
    await rm(pendingReceipt, { force: true });
    if (relative(temporaryRoot, scratch).startsWith('..') || dirname(scratch) !== temporaryRoot)
      throw new Error('拒绝清理范围外的完整包临时目录');
    await noLinks(scratch); await rm(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const [packageDirectory, repositoryDirectory, outputFile, ...extra] = process.argv.slice(2);
  if (!packageDirectory || extra.length) throw new Error('Usage: publish-download.mjs <package> [update-repository] [output.zip]');
  console.log(JSON.stringify(await publishCompanionDownload({ packageDirectory, repositoryDirectory, outputFile })));
}
