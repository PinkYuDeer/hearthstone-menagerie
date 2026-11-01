import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { prepareCompanionUpdate, publishCompanionUpdate } from '../lib/companion-updates.mjs';
import { publishCompanionDownload } from '../tools/zoo-platform/publish-download.mjs';
import { verifyClient } from '../tools/formal-beta/verify-client.mjs';
import { workPath } from '../tools/maintenance/work-root.mjs';

test('full companion download exports only verified portable files, reuses inputs and preserves the old archive on failure',
  { skip: process.platform !== 'win32', timeout: 60000 }, async t => {
    const parent = workPath('tmp', 'companion-download-tests'); await mkdir(parent, { recursive: true });
    const root = await mkdtemp(join(parent, 'case-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const packageDirectory = join(root, 'installed'), app = join(packageDirectory, 'app');
    await mkdir(app, { recursive: true });
    for (const name of ['Zoo.Desktop.exe', 'Zoo.Agent.exe', 'Zoo.Launcher.exe']) await writeFile(join(app, name), name);
    const runtime = { runtimeOptions: { tfm: 'net10.0', framework: { name: 'Microsoft.NETCore.App', version: '10.0.0' }, rollForward: 'LatestPatch' } };
    for (const name of ['Zoo.Desktop', 'Zoo.Agent']) await writeFile(join(app, name + '.runtimeconfig.json'), JSON.stringify(runtime));
    const parameters = { packageDirectory, repositoryDirectory: join(root, 'feed'), signingDirectory: join(root, 'signing'),
      serverUrl: 'https://test.pinkyudeer.asia', version: '0.1.33' };
    const { payload } = await prepareCompanionUpdate(parameters); await publishCompanionUpdate(parameters);
    await writeFile(join(app, 'release-manifest.json'), JSON.stringify({ ...payload, signature: 'unsigned', files: [] }));
    await writeFile(join(packageDirectory, 'Zoo.config.json'), JSON.stringify({ dataDirectory: 'C:/private/operator' }));
    await mkdir(join(packageDirectory, '.update')); await writeFile(join(packageDirectory, '.update', 'secret'), 'private');
    await mkdir(join(app, 'legacy')); await writeFile(join(app, 'legacy', 'credentials.json'), 'private');
    await writeFile(join(app, 'unknown-private.txt'), 'private');
    const outputFile = join(root, 'download.zip'), options = { ...parameters, outputFile };
    const first = await publishCompanionDownload(options), before = await stat(outputFile);
    assert.equal(first.version, '0.1.33'); assert.equal(first.reused, false);
    const extracted = join(root, 'extracted');
    const unpack = join(root, 'unpack.ps1');
    await writeFile(unpack, 'param($Archive,$Output) Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($Archive,$Output)');
    await promisify(execFile)('powershell.exe', ['-NoProfile', '-File', unpack, outputFile, extracted], { windowsHide: true });
    const verified = await verifyClient(extracted);
    assert.equal(verified.portableDefault, true); assert.equal(verified.files, payload.files.length + 4);
    assert.deepEqual(JSON.parse(await readFile(join(extracted, 'Zoo.config.json'), 'utf8')), {});
    assert.equal((await readFile(join(packageDirectory, 'Zoo.config.json'), 'utf8')).includes('operator'), true);
    assert.deepEqual(await readFile(join(extracted, 'Zoo.exe')), await readFile(join(app, 'Zoo.Launcher.exe')));
    for (const name of ['.update/secret', 'app/legacy/credentials.json', 'app/unknown-private.txt'])
      await assert.rejects(stat(join(extracted, name)), { code: 'ENOENT' });
    const reused = await publishCompanionDownload(options);
    assert.equal(reused.reused, true); assert.equal((await stat(outputFile)).mtimeMs, before.mtimeMs);
    const lock = new DatabaseSync(outputFile + '.lock'); lock.exec('BEGIN EXCLUSIVE');
    try { await assert.rejects(publishCompanionDownload(options), /另一个完整包发布/); }
    finally { lock.exec('ROLLBACK'); lock.close(); }
    await writeFile(outputFile + '.json', '{broken');
    const repaired = await publishCompanionDownload(options);
    assert.equal(repaired.reused, false);
    assert.equal(JSON.parse(await readFile(outputFile + '.json', 'utf8')).sha256, repaired.sha256);
    const repairedArchive = await readFile(outputFile);
    await writeFile(join(app, 'Zoo.Agent.exe'), 'tampered');
    await assert.rejects(publishCompanionDownload(options), /签名应用文件校验失败/);
    assert.deepEqual(await readFile(outputFile), repairedArchive);
    await writeFile(join(app, 'Zoo.Agent.exe'), 'Zoo.Agent.exe');
    const { payload: next } = await prepareCompanionUpdate(parameters);
    await writeFile(join(app, 'release-manifest.json'), JSON.stringify({ ...next, signature: 'unsigned', files: [] }));
    await assert.rejects(publishCompanionDownload(options), /当前更新源不一致/);
    assert.deepEqual(await readFile(outputFile), repairedArchive);
  });
