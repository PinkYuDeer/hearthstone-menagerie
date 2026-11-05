import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { verifyCompanionUpdateEnvelope } from '#server/engine/companion-updates.mjs';
import { buildPath, runPath, logPath } from '#server/paths.mjs';

const candidate = buildPath('acceptance-companion/package'), installed = buildPath('acceptance-companion/installed');
const readJson = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
const deployment = await readJson(join(candidate, 'app/deployment.json'));
const trusted = await readJson(runPath('companion/app/deployment.json'));
assert.deepEqual(deployment.updatePublicKey, trusted.updatePublicKey, 'Package must use the existing deployment trust root');
const payload = verifyCompanionUpdateEnvelope(await readJson(join(candidate, 'app/update-installed.json')), trusted.updatePublicKey);
for (const file of payload.files) {
  const path = join(candidate, 'app', file.path), info = await lstat(path);
  assert.equal(info.isFile() && !info.isSymbolicLink(), true);
  const bytes = await readFile(path);
  assert.equal(bytes.length, file.bytes); assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
}
const source = await readFile(join(candidate, 'Zoo.exe')), signedLauncher = await readFile(join(candidate, 'app/Zoo.Launcher.exe'));
assert.equal(source.equals(signedLauncher), true, 'Root launcher must match signed payload');
await assert.rejects(lstat(installed), { code: 'ENOENT' });
await cp(candidate, installed, { recursive: true, force: false, errorOnExist: true });
await writeFile(join(installed, 'Zoo.config.json'), JSON.stringify({ dataDirectory: buildPath('live-acceptance/agent-data') }) + '\n');
const report = { passed: true, version: payload.version, build: payload.build, files: payload.files.length,
  signature: 'RSA-SHA256 verified against existing beta public key', authenticode: 'unsigned; no publisher certificate configured',
  installed, isolatedData: buildPath('live-acceptance/agent-data'), liveFeedPublished: false, completedAt: new Date().toISOString() };
await mkdir(logPath('live-acceptance'), { recursive: true });
await writeFile(logPath('live-acceptance/package-verification.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: true, version: payload.version, signedFiles: payload.files.length, isolatedInstall: true, liveFeedPublished: false }));
