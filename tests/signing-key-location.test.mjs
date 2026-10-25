import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { loadOrCreateUpdateSigningKey, verifyCompanionUpdateEnvelope } from '../lib/companion-updates.mjs';
import { parsePublishUpdateArguments } from '../tools/zoo-platform/publish-update.mjs';
import { workPath, workRoot } from '../tools/maintenance/work-root.mjs';

const keyPair = () => generateKeyPairSync('rsa', { modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const execute = promisify(execFile);
async function fixture(t) {
  const parent = process.platform === 'win32' ? workPath('tests') : tmpdir();
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'signing-'));
  t.after(() => {
    const child = relative(resolve(parent), resolve(root));
    assert.ok(child && !child.startsWith('..') && !isAbsolute(child), 'cleanup stays in the fixture parent');
    return rm(root, { recursive: true, force: true });
  });
  return root;
}

test('publisher signing-key arguments select an existing PEM without implicitly creating a signing directory', async t => {
  const root = await fixture(t), absent = join(root, 'must-stay-absent', 'arbitrary.pem');
  const parameters = parsePublishUpdateArguments(['prepare', '--package', root, '--signing-key', absent]).parameters;
  assert.equal(parameters.signingKeyFile, resolve(absent));
  assert.equal(parameters.signingDirectory, undefined);
  assert.equal(parsePublishUpdateArguments(['prepare', '--package', root]).parameters.signingDirectory, undefined);
  assert.throws(() => parsePublishUpdateArguments(['prepare', '--package', root, '--signing', root, '--signing-key', absent]), /Choose/);
});

test('workspace build binds an explicit PEM and restores the caller environment even when the publisher fails',
  { skip: process.platform !== 'win32' }, async t => {
    const root = await fixture(t), script = join(root, 'tools/formal-beta/build-client.ps1');
    const publisher = join(root, 'tools/zoo-platform/publish-windows.ps1'), keyFile = join(root, 'fixture.pem');
    await mkdir(dirname(script), { recursive: true }); await mkdir(dirname(publisher), { recursive: true });
    await writeFile(script, await readFile(new URL('../tools/formal-beta/build-client.ps1', import.meta.url)));
    // Only the surrounding configuration check is stubbed; the real build script
    // still chooses the PEM and restores the caller's general signing variable.
    await writeFile(join(dirname(script), 'Start-Server.cmd'), '@echo fixture-only');
    await writeFile(join(dirname(script), 'run.mjs'), 'process.exitCode = 0;');
    await writeFile(keyFile, keyPair().privateKey);
    await writeFile(publisher, "Write-Output ('SELECTED_KEY=' + $env:ZOO_UPDATE_SIGNING_KEY); throw 'EXPECTED_FIXTURE_STOP'");
    const escape = value => "'" + value.replaceAll("'", "''") + "'";
    const command = `$ErrorActionPreference='Stop'; $env:ZOO_UPDATE_SIGNING_KEY='caller-sentinel';
      try { & ${escape(script)} -SkipTests -SigningKeyFile ${escape(keyFile)} }
      catch { if($_.Exception.Message -ne 'EXPECTED_FIXTURE_STOP') { throw } }
      if($env:ZOO_UPDATE_SIGNING_KEY -ne 'caller-sentinel') { throw 'caller environment changed' };
      Write-Output 'CALLER_RESTORED'`;
    const { stdout } = await execute('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', command],
      { windowsHide: true, timeout: 30000 });
    assert.ok(stdout.includes('SELECTED_KEY=' + keyFile)); assert.ok(stdout.includes('CALLER_RESTORED'));
    await assert.rejects(execute('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', script, '-SkipTests',
      '-SigningKeyFile', join(root, 'missing.pem')], { windowsHide: true, timeout: 30000 }));
    await assert.rejects(stat(join(root, 'missing.pem')), { code: 'ENOENT' });
  });

test('handoff preparation re-signs both copied packages with a fixture identity without reading the operator PEM',
  { skip: process.platform !== 'win32' }, async t => {
    const root = await fixture(t), app = join(root, 'data/live-test/update-candidate/app');
    for (const file of ['tools/live-test/test-update-handoff.ps1', 'tools/zoo-platform/publish-update.mjs', 'lib/companion-updates.mjs', 'lib/request-source.mjs']) {
      const target = join(root, file); await mkdir(dirname(target), { recursive: true });
      await writeFile(target, await readFile(new URL('../' + file, import.meta.url)));
    }
    await mkdir(app, { recursive: true }); await writeFile(join(app, 'Zoo.Desktop.exe'), 'dummy executable; never launched');
    await writeFile(join(app, 'update-installed.json'), JSON.stringify({ payload: Buffer.from(JSON.stringify({ version: '0.1.2', build: 7 })).toString('base64') }));
    const launcher = join(root, 'tools/zoo-platform/artifacts/dist/Zoo.exe');
    await mkdir(dirname(launcher), { recursive: true }); await writeFile(launcher, 'dummy outer launcher');
    const operatorPem = join(root, 'operator-must-not-be-read.pem'); await writeFile(operatorPem, 'deliberately invalid operator PEM');
    const output = join(root, 'isolated-handoff');
    const { stdout } = await execute('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File',
      join(root, 'tools/live-test/test-update-handoff.ps1'), '-OutputDirectory', output, '-PrepareOnly'],
      { windowsHide: true, timeout: 30000, env: { ...process.env, ZOO_WORK_ROOT: workRoot(), ZOO_UPDATE_SIGNING_KEY: operatorPem } });
    const result = JSON.parse(stdout); assert.equal(result.fixturePrepared, true); assert.equal(result.desktopStarted, false);
    assert.ok(result.targetBuild > result.baselineBuild);
    const key = await loadOrCreateUpdateSigningKey(result.signingDirectory);
    for (const relative of ['installation/app/update-installed.json', 'next-signed-package/app/update-installed.json']) {
      verifyCompanionUpdateEnvelope(JSON.parse(await readFile(join(output, relative), 'utf8')), key.publicKey);
    }
    assert.equal(await readFile(operatorPem, 'utf8'), 'deliberately invalid operator PEM');
    await assert.rejects(stat(join(root, 'data/companion-update-signing')), { code: 'ENOENT' });
    await assert.rejects(stat(join(output, 'unpublished-repository')), { code: 'ENOENT' });
  });
