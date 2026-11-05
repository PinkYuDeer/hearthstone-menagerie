import { lstat, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { repositoryRoot } from '#server/paths.mjs';

export async function plainPath(path) {
  for (let current = resolve(path);;) {
    const info = await lstat(current);
    if (info.isSymbolicLink()) throw new Error('DEPLOYMENT_LINK_REJECTED');
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
}

export async function readDeployment(root = repositoryRoot) {
  const directory = join(root, 'run/server'), pointer = join(directory, 'current.json');
  await plainPath(pointer);
  const value = JSON.parse(await readFile(pointer, 'utf8'));
  if (value.version !== 1 || !/^[a-f0-9]{8,40}$/.test(value.current) || value.previous !== null && !/^[a-f0-9]{8,40}$/.test(value.previous))
    throw new Error('DEPLOYMENT_POINTER_INVALID');
  const code = join(directory, value.current); await plainPath(code);
  const manifest = JSON.parse(await readFile(join(code, 'deployment.json'), 'utf8'));
  if (manifest.owner !== 'zoo-beta-server-v1' || manifest.id !== value.current || resolve(manifest.runtimeRoot) !== resolve(root))
    throw new Error('DEPLOYMENT_MANIFEST_INVALID');
  return { pointer: value, id: value.current, code, runtimeRoot: resolve(root) };
}

export async function loadDeployment(root = repositoryRoot) {
  const deployment = await readDeployment(root);
  // The only computed import: fixed entry inside a validated, link-free deployment.
  const entry = join(deployment.code, 'src/main/server/runtime-v2.mjs'); await plainPath(entry);
  process.env.ZOO_RUNTIME_ROOT = deployment.runtimeRoot;
  return { deployment, module: await import(pathToFileURL(entry).href) };
}
