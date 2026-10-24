import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ROOT } from '../tools/formal-beta/config.mjs';
import { verifyClient } from '../tools/formal-beta/verify-client.mjs';

const json = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));

test('Windows distribution builds and publishes without bundling the .NET runtime', async () => {
  const source = await readFile(join(ROOT, 'tools/zoo-platform/publish-windows.ps1'), 'utf8');
  const commands = [...source.matchAll(/Invoke-Dotnet -Arguments @\('(?:build|publish)'[^\r\n]+/g)]
    .map(match => match[0]).filter(command => command.includes("'-r', 'win-x64'"));
  assert.equal(commands.length, 2, 'both the Windows app build and publish must declare runtime deployment');
  for (const command of commands) {
    assert.match(command, /'--self-contained', 'false'/);
    assert.doesNotMatch(command, /'--self-contained', 'true'/);
  }
});

// Run this contract against the chosen candidate before promotion. It does not
// select a mutable build-candidate pointer or start any desktop/Agent process.
const packageDirectory = process.env.ZOO_LEAN_CLIENT_DIRECTORY;
test('the selected formal package is signed, complete and excludes the .NET runtime',
  { skip: !packageDirectory && 'Set ZOO_LEAN_CLIENT_DIRECTORY to the candidate to verify.' }, async t => {
    const directory = resolve(packageDirectory);
    const verified = await verifyClient(directory);
    assert.equal(verified.verified, true);
    for (const application of ['Zoo.Desktop', 'Zoo.Agent']) {
      const runtime = (await json(join(directory, 'app', application + '.runtimeconfig.json'))).runtimeOptions;
      assert.equal(runtime.tfm, 'net10.0', application);
      assert.equal(runtime.includedFrameworks, undefined, application + ' must use the recipient runtime');
      assert.equal(runtime.framework?.name, 'Microsoft.NETCore.App', application);
      assert.match(runtime.framework?.version ?? '', /^10\.0\./, application);
    }
    async function walk(path, prefix = '') {
      for (const entry of await readdir(path, { withFileTypes: true })) {
        assert.equal(entry.isSymbolicLink(), false, 'package cannot contain linked entries');
        const name = prefix + entry.name;
        assert.doesNotMatch(name, /(?:^|\/)(?:coreclr|clrjit|hostfxr|hostpolicy|System\.Private\.CoreLib)\.dll$/i,
          'package cannot retain a bundled .NET runtime file');
        if (entry.isDirectory()) await walk(join(path, entry.name), name + '/');
      }
    }
    await walk(directory);
    t.diagnostic(`Verified ${verified.version}; ${verified.files} distribution files; ${directory}`);
  });
