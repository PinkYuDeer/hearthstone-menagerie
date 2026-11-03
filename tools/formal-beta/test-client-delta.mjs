import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { verifyCompanionUpdateEnvelope } from '../../lib/companion-updates.mjs';

// Real signed-package network test. Only a temporary clone is prepared;
// neither the desktop nor the installed application's updater is launched.
const execute = promisify(execFile);
const workspace = resolve(import.meta.dirname, '../..');
const [installedArg, candidateArg] = process.argv.slice(2);
assert.ok(installedArg && candidateArg, 'Provide installed and candidate package directories');
const installed = resolve(installedArg), candidate = resolve(candidateArg);
const fixture = join(tmpdir(), 'zoo-real-delta-' + randomUUID());
const json = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
const deployment = await json(join(installed, 'app/deployment.json'));
const old = verifyCompanionUpdateEnvelope(await json(join(installed, 'app/update-installed.json')), deployment.updatePublicKey);
const envelope = await readFile(join(candidate, 'app/update-installed.json'));
const target = verifyCompanionUpdateEnvelope(JSON.parse(envelope.toString('utf8')), deployment.updatePublicKey);
assert.ok(target.build > old.build);
const localHashes = new Set();
for (const file of old.files) {
  const content = await readFile(join(installed, 'app', file.path));
  assert.equal(createHash('sha256').update(content).digest('hex'), file.sha256);
  localHashes.add(file.sha256);
}
const missing = new Map();
for (const file of target.files) if (!localHashes.has(file.sha256)) missing.set(file.sha256, file);
const expectedBytes = [...missing.values()].reduce((sum, file) => sum + file.bytes, 0);
let bytesSent = 0;
const requests = new Map();
const files = new Map(target.files.map(file => [file.sha256, file]));
const server = createServer(async (request, response) => {
  if (request.url === '/companion/v1/updates/windows-x64/stable') {
    response.writeHead(200, { 'Content-Length': envelope.length }); response.end(envelope); return;
  }
  const match = /^\/companion\/v1\/updates\/blobs\/([a-f0-9]{64})$/.exec(request.url);
  const file = match && files.get(match[1]);
  if (!file) { response.writeHead(404); response.end(); return; }
  requests.set(file.sha256, (requests.get(file.sha256) ?? 0) + 1);
  response.writeHead(200, { 'Content-Length': file.bytes });
  const stream = createReadStream(join(candidate, 'app', file.path));
  stream.on('data', chunk => { bytesSent += chunk.length; });
  stream.on('error', () => response.destroy()); stream.pipe(response);
});
try {
  await mkdir(fixture);
  await cp(join(installed, 'app'), join(fixture, 'installation/app'), { recursive: true });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  await writeFile(join(fixture, 'installation/app/deployment.json'), JSON.stringify({ ...deployment,
    serverUrl: `http://127.0.0.1:${server.address().port}` }));
  const driver = join(fixture, 'Installer.exe');
  await execute(join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo', '/target:exe', '/platform:x64', '/reference:System.Runtime.Serialization.dll', `/out:${driver}`,
      join(workspace, 'tools/zoo-platform/src/Zoo.Update/UpdateCore.cs'),
      join(workspace, 'tools/zoo-platform/src/Zoo.Update/UpdateStaging.cs'),
      join(workspace, 'tools/zoo-platform/src/Zoo.Update/UpdateTransport.cs'),
      join(workspace, 'tools/zoo-platform/src/Zoo.Update/RuntimePrerequisite.cs'),
      join(workspace, 'tools/zoo-platform/src/Zoo.Update/RuntimeDeployment.cs'),
      join(workspace, 'tools/zoo-platform/tests/Zoo.Update.Tests/InstallerDriver.cs')]);
  const prepare = () => execute(driver, [join(fixture, 'installation'), 'prepare'], { windowsHide: true, timeout: 60000 });
  const first = await prepare();
  assert.match(first.stdout, new RegExp(`prepared-download-bytes=${expectedBytes}\\b`));
  assert.equal(bytesSent, expectedBytes);
  assert.equal(requests.size, missing.size);
  for (const [hash, count] of requests) { assert.ok(missing.has(hash)); assert.equal(count, 1); }
  for (const file of target.files) {
    const content = await readFile(join(fixture, 'installation/.update/ready/app', file.path));
    assert.equal(content.length, file.bytes);
    assert.equal(createHash('sha256').update(content).digest('hex'), file.sha256);
  }
  const second = await prepare();
  assert.match(second.stdout, /prepared-download-bytes=0\b/);
  assert.equal(bytesSent, expectedBytes, 'Retry must use the validated staging cache');
  const report = { fromVersion: old.version, fromBuild: old.build, toVersion: target.version, toBuild: target.build,
    targetFiles: target.files.length, applicationBytes: target.files.reduce((sum, file) => sum + file.bytes, 0),
    changedContentFiles: missing.size, actualBlobBytes: bytesSent, retryBlobBytes: 0,
    everyPreparedFileVerified: true, installedOrUserApplicationStarted: false };
  await writeFile(join(workspace, 'outputs/formal-beta/delta-update-real-package.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  server.closeAllConnections(); if (server.listening) await new Promise(resolve => server.close(resolve));
  const parent = resolve(tmpdir()) + sep;
  assert.ok(resolve(fixture).startsWith(parent) && fixture.split(sep).at(-1).startsWith('zoo-real-delta-'));
  await rm(fixture, { recursive: true, force: true });
}
