import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePublishUpdateArguments } from '../tools/zoo-platform/publish-update.mjs';
import { prepareCompanionUpdate, verifyCompanionUpdateEnvelope } from '../lib/companion-updates.mjs';

const execute = promisify(execFile);
const cli = fileURLToPath(new URL('../tools/zoo-platform/publish-update.mjs', import.meta.url));

test('prepare accepts an explicit release version and isolated update paths', () => {
  const { command, parameters } = parsePublishUpdateArguments(['prepare', '--package', 'candidate',
    '--installed', 'installed', '--repository', 'test-updates', '--signing', 'existing-signing', '--version', '0.1.2']);
  assert.equal(command, 'prepare');
  assert.equal(parameters.version, '0.1.2');
  assert.equal(parameters.packageDirectory, resolve('candidate'));
  assert.equal(parameters.installedDirectory, resolve('installed'));
  assert.equal(parameters.repositoryDirectory, resolve('test-updates'));
  assert.equal(parameters.signingDirectory, resolve('existing-signing'));
  assert.equal(Object.hasOwn(parsePublishUpdateArguments(['prepare', '--package', 'candidate']).parameters, 'version'), false,
    'omitting --version retains the library fixture default');
});

test('publisher rejects ambiguous versions or incomplete arguments before touching a package', () => {
  for (const tail of [['--version'], ['--version', '--repository', 'test-updates'], ['--version', '0.1'],
    ['--version', '0.1.2-beta'], ['--version', '0.1.2', '--version', '0.1.3'], ['--unknown', 'value'], ['--version', ' ']]) {
    assert.throws(() => parsePublishUpdateArguments(['prepare', '--package', 'candidate', ...tail]));
  }
  assert.throws(() => parsePublishUpdateArguments(['publish', '--package', 'candidate', '--version', '0.1.3']), /signed package version/);
  const published = parsePublishUpdateArguments(['publish', '--package', 'candidate', '--repository', 'test-updates']);
  assert.equal(published.command, 'publish');
  assert.equal(Object.hasOwn(published.parameters, 'version'), false);
});

test('0.1.2 CLI preparation preserves the installed package and signing identity without publishing a feed', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-update-version-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const installed = join(directory, 'installed'), candidate = join(directory, 'candidate');
  const signing = join(directory, 'test-signing'), repository = join(directory, 'test-updates');
  await mkdir(join(installed, 'app'), { recursive: true });
  await mkdir(join(candidate, 'app'), { recursive: true });
  await writeFile(join(installed, 'app/Zoo.Desktop.exe'), 'old fixture only');
  await writeFile(join(candidate, 'app/Zoo.Desktop.exe'), 'new fixture only');
  const old = await prepareCompanionUpdate({ packageDirectory: installed, signingDirectory: signing,
    repositoryDirectory: repository, serverUrl: 'http://127.0.0.1:4175', now: Date.now() + 100000 });
  assert.equal(old.payload.version, '0.1.1');
  const installedBefore = await readFile(join(installed, 'app/update-installed.json'));
  const keyBefore = await readFile(join(signing, 'private-key.pem'));
  const prepared = await execute(process.execPath, [cli, 'prepare', '--package', candidate, '--installed', installed,
    '--repository', repository, '--signing', signing, '--server-url', 'http://127.0.0.1:4175', '--version', '0.1.2'], { windowsHide: true });
  const result = JSON.parse(prepared.stdout);
  assert.equal(result.version, '0.1.2');
  assert.equal(result.build, old.payload.build + 1, 'the installed version remains the monotonic build baseline');
  const deployment = JSON.parse(await readFile(join(candidate, 'app/deployment.json'), 'utf8'));
  assert.deepEqual(deployment.updatePublicKey, old.updatePublicKey);
  const envelope = JSON.parse(await readFile(join(candidate, 'app/update-installed.json'), 'utf8'));
  assert.equal(verifyCompanionUpdateEnvelope(envelope, old.updatePublicKey).version, '0.1.2');
  assert.deepEqual(await readFile(join(installed, 'app/update-installed.json')), installedBefore);
  assert.deepEqual(await readFile(join(signing, 'private-key.pem')), keyBefore);
  await assert.rejects(stat(repository), { code: 'ENOENT' });
});

test('the standalone publisher prepares a staged package and publishes that exact release only on request', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-update-cli-publication-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const packageDirectory = join(directory, 'candidate'), repositoryDirectory = join(directory, 'public-updates');
  const signingDirectory = join(directory, 'private-signing'), app = join(packageDirectory, 'app');
  await mkdir(app, { recursive: true });
  await writeFile(join(app, 'Zoo.Desktop.exe'), 'fixture executable only');
  await writeFile(join(packageDirectory, 'Zoo.config.json'), '{"privateCredential":"fixture-only"}');
  const args = ['--package', packageDirectory, '--repository', repositoryDirectory, '--signing', signingDirectory];
  const prepared = await execute(process.execPath, [cli, 'prepare', ...args], { windowsHide: true });
  const preparation = JSON.parse(prepared.stdout);
  assert.equal(preparation.prepared, true); assert.equal(prepared.stderr, '');
  await assert.rejects(stat(repositoryDirectory), { code: 'ENOENT' });
  const staged = JSON.parse(await readFile(join(app, 'update-installed.json'), 'utf8'));
  const published = await execute(process.execPath, [cli, 'publish', ...args], { windowsHide: true });
  const publication = JSON.parse(published.stdout);
  assert.equal(publication.published, true); assert.equal(published.stderr, '');
  assert.equal(preparation.releaseId, publication.releaseId);
  assert.deepEqual(JSON.parse(await readFile(join(repositoryDirectory, 'stable.json'), 'utf8')), staged);
  assert.doesNotMatch(prepared.stdout + published.stdout, /PRIVATE KEY|privateCredential|modulus|signature/);
});

test('desktop and Agent report the same effective publishable release version', async () => {
  const shared = await readFile(new URL('../tools/zoo-platform/Directory.Build.props', import.meta.url), 'utf8');
  const inheritedVersion = shared.match(/<Version>([^<]+)<\/Version>/)?.[1];
  const versions = [];
  for (const relative of ['src/Zoo.Desktop/Zoo.Desktop.csproj', 'src/Zoo.Agent/Zoo.Agent.csproj']) {
    const source = await readFile(new URL('../tools/zoo-platform/' + relative, import.meta.url), 'utf8');
    const version = source.match(/<Version>([^<]+)<\/Version>/)?.[1] ?? inheritedVersion;
    assert.equal(parsePublishUpdateArguments(['prepare', '--package', 'candidate', '--version', version]).parameters.version, version, relative);
    versions.push(version);
  }
  assert.equal(versions[0], versions[1], 'Desktop and Agent must advertise the same release');
});
