import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rmdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadDeployment, readDeployment } from './deployment.mjs';
import { serverPath, temporaryPath } from '#server/paths.mjs';

await mkdir(temporaryPath('tmp'), { recursive: true });
const root = await mkdtemp(temporaryPath('tmp/deployment-fixture-')), id = 'abcdef012345';
const code = join(root, 'run/server', id), entry = join(code, 'src/main/server');
await mkdir(entry, { recursive: true });
await writeFile(join(code, 'package.json'), '{"type":"module"}');
await copyFile(serverPath('paths.mjs'), join(entry, 'paths.mjs'));
await writeFile(join(entry, 'runtime-v2.mjs'), `import { repositoryRoot, codeRoot, webRoot, localConfigRoot, liveRoot, logsRoot, companionRunRoot, pagesRoot } from './paths.mjs';
export const paths = { repositoryRoot, codeRoot, webRoot, localConfigRoot, liveRoot, logsRoot, companionRunRoot, pagesRoot };`);
await writeFile(join(code, 'deployment.json'), JSON.stringify({ owner: 'zoo-beta-server-v1', id, runtimeRoot: root }));
const pointer = join(root, 'run/server/current.json');
const setPointer = current => writeFile(pointer, JSON.stringify({ version: 1, current, previous: null }));
await setPointer(id);
const original = process.env.ZOO_RUNTIME_ROOT;
try {
  const loaded = await loadDeployment(root), p = loaded.module.paths;
  assert.equal(p.codeRoot, code); assert.equal(p.repositoryRoot, root);
  assert.equal(p.webRoot, join(code, 'src/main/web'));
  for (const [name, path] of Object.entries({ localConfigRoot: 'config/local', liveRoot: 'data/live', logsRoot: 'logs', companionRunRoot: 'run/companion', pagesRoot: 'run/pages' }))
    assert.equal(p[name], join(root, path));
  const before = await readFile(join(entry, 'runtime-v2.mjs'));
  await mkdir(join(root, 'src/main/server'), { recursive: true });
  await writeFile(join(root, 'src/main/server/runtime-v2.mjs'), 'throw new Error("undeployed source");');
  assert.deepEqual(await readFile(join(entry, 'runtime-v2.mjs')), before);
  assert.equal((await loadDeployment(root)).module, loaded.module);
  await setPointer('../outside'); await assert.rejects(readDeployment(root), /DEPLOYMENT_POINTER_INVALID/);
  const linked = 'fedcba012345'; await symlink(code, join(root, 'run/server', linked), 'junction');
  await setPointer(linked); await assert.rejects(readDeployment(root), /DEPLOYMENT_LINK_REJECTED/);
  await rmdir(join(root, 'run/server', linked));
  await setPointer('012345abcdef'); await assert.rejects(readDeployment(root), { code: 'ENOENT' });
} finally { if (original === undefined) delete process.env.ZOO_RUNTIME_ROOT; else process.env.ZOO_RUNTIME_ROOT = original; }
console.log(JSON.stringify({ ok: true, fixtureRoot: root, checks: 13 }));
