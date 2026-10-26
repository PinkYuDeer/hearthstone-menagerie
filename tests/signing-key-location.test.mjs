import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { loadOrCreateUpdateSigningKey, verifyCompanionUpdateEnvelope } from '../lib/companion-updates.mjs';
import { parsePublishUpdateArguments } from '../tools/zoo-platform/publish-update.mjs';
import { workPath, workRoot } from '../tools/maintenance/work-root.mjs';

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
