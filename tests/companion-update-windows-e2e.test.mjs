import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createCompanionUpdateHttp, prepareCompanionUpdate, publishCompanionUpdate,
  verifyCompanionUpdateEnvelope, COMPANION_UPDATE_BLOB_PREFIX } from '../lib/companion-updates.mjs';
import { issueCompanionUpdateAccess, verifyCompanionUpdateAccess } from '../lib/companion-update-access.mjs';

const execute = promisify(execFile);
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
// The compiled driver prints through the Windows console code page, so its bytes are
// not UTF-8; decode strictly and fall back to the host code page instead of mojibake.
const driverText = bytes => {
  try { return new TextDecoder('utf8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('gb18030').decode(bytes); }
};

test('Windows Framework client downloads a real Node-signed differential release, installs and starts it',
  { skip: process.platform !== 'win32', timeout: 45000 }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'zoo-update-protocol-e2e-'));
    const installed = join(directory, 'installed'), candidate = join(directory, 'candidate');
    const repositoryDirectory = join(directory, 'public'), signingDirectory = join(directory, 'private');
    const app = join(installed, 'app'), requests = [], headers = [];
    const accessSecret = 'protocol-fixture-access-secret-123456';
    const access = issueCompanionUpdateAccess({ secret: accessSecret, accountId: 'fixture-account' });
    const handler = createCompanionUpdateHttp({ repositoryDirectory, authorize: request =>
      Boolean(verifyCompanionUpdateAccess(request.headers.authorization?.replace(/^Bearer /, ''), { secret: accessSecret })) });
    const server = createServer(async (request, response) => {
      requests.push(request.url);
      headers.push(request.headers.authorization);
      if (!await handler(request, response, new URL(request.url, 'http://localhost'))) {
        response.writeHead(404); response.end();
      }
    });
    try {
      server.listen(0, '127.0.0.1'); await once(server, 'listening');
      const serverUrl = `http://127.0.0.1:${server.address().port}`;
      const compiler = join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
      const source = resolve('tools/zoo-platform/tests/Zoo.Update.Tests');
      const core = resolve('tools/zoo-platform/src/Zoo.Update/UpdateCore.cs');
      const driver = join(directory, 'Installer.exe');
      for (const [name, defines] of [['Good', []], ['Bad', ['/define:FAIL']]]) {
        await execute(compiler, ['/nologo', '/target:winexe', '/platform:x64', ...defines,
          `/out:${join(directory, name + '.exe')}`, join(source, 'Fixture.cs')]);
      }
      await execute(compiler, ['/nologo', '/target:exe', '/platform:x64', '/reference:System.Runtime.Serialization.dll',
        `/out:${driver}`, core, resolve('tools/zoo-platform/src/Zoo.Update/UpdateStaging.cs'),
        resolve('tools/zoo-platform/src/Zoo.Update/UpdateTransport.cs'),
        resolve('tools/zoo-platform/src/Zoo.Update/RuntimePrerequisite.cs'),
        resolve('tools/zoo-platform/src/Zoo.Update/RuntimeDeployment.cs'), join(source, 'InstallerDriver.cs')]);
      await mkdir(app, { recursive: true }); await mkdir(join(candidate, 'app'), { recursive: true });
      await writeFile(join(app, 'Zoo.Desktop.exe'), await readFile(join(directory, 'Bad.exe')));
      await writeFile(join(app, 'shared.dat'), 'unchanged runtime');
      await writeFile(join(app, 'obsolete.dat'), 'old managed asset');
      const config = '{"dataDirectory":"../data","rememberMe":true}';
      await writeFile(join(installed, 'Zoo.config.json'), config);
      await mkdir(join(directory, 'data'));
      await writeFile(join(directory, 'data', 'credentials.dat'), 'fixture account stays private');
      await mkdir(join(app, 'plugins')); await writeFile(join(app, 'plugins', 'custom.dat'), 'custom plugin');
      const parameters = { repositoryDirectory, signingDirectory, serverUrl };
      const old = await prepareCompanionUpdate({ ...parameters, packageDirectory: installed, now: 1000 });
      await publishCompanionUpdate({ ...parameters, packageDirectory: installed });
      const deployment = await readFile(join(app, 'deployment.json'));
      await writeFile(join(candidate, 'app', 'Zoo.Desktop.exe'), await readFile(join(directory, 'Good.exe')));
      await writeFile(join(candidate, 'app', 'shared.dat'), 'unchanged runtime');
      await writeFile(join(candidate, 'app', 'new.dat'), 'new managed asset');
      const release = await prepareCompanionUpdate({ ...parameters, packageDirectory: candidate,
        installedDirectory: installed, now: 1001 });
      await publishCompanionUpdate({ ...parameters, packageDirectory: candidate });
      const runDriver = async (args, extra = {}) => {
        try {
          const result = await execute(driver, args, { timeout: 15000, encoding: 'buffer', ...extra });
          return { ...result, stdout: driverText(result.stdout), stderr: driverText(result.stderr) };
        } catch (error) {
          error.stdout = driverText(error.stdout ?? Buffer.alloc(0));
          error.stderr = driverText(error.stderr ?? Buffer.alloc(0));
          throw error;
        }
      };
      await assert.rejects(runDriver([installed, 'prepare']), error => /登录/.test(error.stdout));
      assert.equal(requests.some(path => path.startsWith(COMPANION_UPDATE_BLOB_PREFIX)), true, 'old clients receive a recoverable denial');
      requests.length = 0; headers.length = 0;
      const prepared = await runDriver([installed, 'prepare'],
        { env: { ...process.env, ZOO_TEST_UPDATE_ACCESS: access.token } });
      const changedBytes = release.payload.files.filter(file => file.path !== 'shared.dat').reduce((sum, file) => sum + file.bytes, 0);
      let transferredBytes = 0;
      for (const file of release.payload.files.filter(file => file.path !== 'shared.dat')) {
        try { transferredBytes += JSON.parse(await readFile(join(repositoryDirectory, 'compressed', file.sha256 + '.gz.json'), 'utf8')).bytes; }
        catch (error) { if (error.code !== 'ENOENT') throw error; transferredBytes += file.bytes; }
      }
      assert.ok(transferredBytes <= changedBytes);
      assert.match(prepared.stdout, new RegExp(`prepared-download-bytes=${changedBytes}\\b`));
      assert.match(prepared.stdout, new RegExp(`transferred-wire-bytes=${transferredBytes}\\b`));
      const shared = old.payload.files.find(file => file.path === 'shared.dat');
      assert.ok(!requests.includes(COMPANION_UPDATE_BLOB_PREFIX + shared.sha256));
      for (const file of release.payload.files.filter(file => file.path !== 'shared.dat'))
        assert.ok(requests.includes(COMPANION_UPDATE_BLOB_PREFIX + file.sha256));
      for (let index = 0; index < requests.length; index++)
        assert.ok(headers[index] === `Bearer ${access.token}`, 'Authenticated checks and blob downloads use the scoped bearer header');
      await runDriver([installed, 'apply']);
      const envelope = JSON.parse(await readFile(join(app, 'update-installed.json'), 'utf8'));
      const payload = verifyCompanionUpdateEnvelope(envelope, JSON.parse(deployment).updatePublicKey);
      assert.equal(payload.releaseId, release.payload.releaseId);
      assert.equal(await readFile(join(app, 'new.dat'), 'utf8'), 'new managed asset');
      await assert.rejects(readFile(join(app, 'obsolete.dat')), { code: 'ENOENT' });
      await assert.rejects(readFile(join(installed, '.update', 'previous-app', 'update-installed.json')), { code: 'ENOENT' });
      await assert.rejects(readFile(join(app, 'fixture-backup-observed.txt')), { code: 'ENOENT' });
      assert.deepEqual(await readFile(join(app, 'deployment.json')), deployment);
      assert.equal(await readFile(join(installed, 'Zoo.config.json'), 'utf8'), config);
      assert.equal(await readFile(join(app, 'plugins', 'custom.dat'), 'utf8'), 'custom plugin');
      assert.equal(await readFile(join(directory, 'data', 'credentials.dat'), 'utf8'), 'fixture account stays private');
      assert.match(await readFile(join(app, 'fixture-started.txt'), 'utf8'), /^\d+$/);
    } finally {
      server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
      // The no-UI test program exits itself; never kill an application process.
      let fixturePid;
      try { fixturePid = Number(await readFile(join(app, 'fixture-started.txt'), 'utf8')); } catch { }
      if (fixturePid) {
        let running = true;
        for (let attempt = 0; attempt < 70 && running; attempt++) {
          try { process.kill(fixturePid, 0); await delay(100); }
          catch (error) { if (error.code === 'ESRCH') running = false; else throw error; }
        }
        assert.equal(running, false, 'Isolated fixture must exit before cleanup.');
      }
      await rm(directory, { force: true, recursive: true });
    }
  });
