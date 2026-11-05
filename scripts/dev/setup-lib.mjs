import { execFileSync } from 'node:child_process';
import { cp, lstat, mkdir, readFile, readdir, realpath, symlink } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configRoot, libRoot, repositoryRoot } from '#server/paths.mjs';

// Only these three existing local installations may become directory junctions.
const junctionSources = {
  hdt: 'C:/Program Files (x86)/Heartstone plugin/HDT',
  hsai: 'C:/Program Files (x86)/Heartstone plugin/HDT/Plugins',
  hsmod: 'C:/Program Files (x86)/Heartstone plugin/HsMod-bepinex5',
};
const expectedNames = ['hdt', 'hsai', 'hsmod', 'hdt-source', 'firestone', 'autotavern', 'unitypy'];
const normalize = value => resolve(value).replaceAll('\\', '/').toLowerCase();
const normalizedRepository = value => value.replace(/\.git$/, '').replace(/\/$/, '').toLowerCase();
const packageKey = value => value.toLowerCase().replaceAll('_', '-');

async function info(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function destination(name) {
  if (!expectedNames.includes(name) || !/^[a-z][a-z0-9-]*$/.test(name))
    throw new Error(`Unsupported library name: ${name}`);
  const target = resolve(libRoot, name), inside = relative(libRoot, target);
  if (isAbsolute(inside) || inside.startsWith('..') || inside.includes(sep))
    throw new Error(`Library destination escapes lib: ${name}`);
  return target;
}

function git(args, cwd) {
  const options = process.platform === 'win32' ? ['-c', 'http.sslBackend=schannel'] : [];
  return execFileSync('git', [...options, ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  }).trim();
}

async function ensureJunction(entry, target) {
  const allowed = junctionSources[entry.name];
  if (!allowed || normalize(entry.source) !== normalize(allowed))
    throw new Error(`Unapproved local junction source: ${entry.name}`);
  const source = await info(entry.source);
  if (!source?.isDirectory() || source.isSymbolicLink())
    throw new Error(`Local installation is missing or is a link: ${entry.source}`);
  const existing = await info(target);
  if (existing) {
    if (!existing.isSymbolicLink() || normalize(await realpath(target)) !== normalize(await realpath(entry.source)))
      throw new Error(`Existing junction differs; no files were removed: ${target}`);
    return 'unchanged';
  }
  await symlink(resolve(entry.source), target, 'junction');
  return 'created';
}

async function ensureClone(entry, target) {
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\.git)?$/.test(entry.source)
    || !/^[0-9a-f]{40}$/.test(entry.commit))
    throw new Error(`Clone needs an HTTPS GitHub source and a fixed commit: ${entry.name}`);
  let changed = false;
  const existing = await info(target);
  if (existing && (!existing.isDirectory() || existing.isSymbolicLink()))
    throw new Error(`Clone destination is not an ordinary directory: ${target}`);
  if (!existing) {
    git(['clone', '--filter=blob:none', '--no-checkout', entry.source, target], repositoryRoot);
    changed = true;
  }
  const metadata = await info(join(target, '.git'));
  if (!metadata?.isDirectory() || metadata.isSymbolicLink()
    || normalize(git(['rev-parse', '--show-toplevel'], target)) !== normalize(target))
    throw new Error(`Library is not a self-contained clone: ${target}`);
  if (normalizedRepository(git(['remote', 'get-url', 'origin'], target)) !== normalizedRepository(entry.source))
    throw new Error(`Existing clone origin differs: ${entry.name}`);
  if (!changed && git(['status', '--porcelain'], target))
    throw new Error(`Existing clone has local changes; refusing checkout: ${target}`);
  if (git(['rev-parse', 'HEAD'], target) !== entry.commit || changed) {
    try { git(['cat-file', '-e', `${entry.commit}^{commit}`], target); }
    catch { git(['fetch', '--depth', '1', 'origin', entry.commit], target); }
    git(['checkout', '--detach', entry.commit], target);
    changed = true;
  }
  if (git(['rev-parse', 'HEAD'], target) !== entry.commit)
    throw new Error(`Clone commit verification failed: ${entry.name}`);
  return changed ? 'pinned' : 'unchanged';
}

async function rejectLinks(root) {
  const state = await lstat(root);
  if (state.isSymbolicLink()) throw new Error(`Refusing to traverse a library link: ${root}`);
  if (!state.isDirectory()) return;
  for (const item of await readdir(root)) await rejectLinks(join(root, item));
}

async function verifyPackages(entry, target) {
  const installed = new Map();
  for (const item of await readdir(target)) {
    if (!item.endsWith('.dist-info')) continue;
    const metadata = await readFile(join(target, item, 'METADATA'), 'utf8');
    const name = metadata.match(/^Name: (.+)$/m)?.[1].trim();
    const version = metadata.match(/^Version: (.+)$/m)?.[1].trim();
    if (name && version) installed.set(packageKey(name), version);
  }
  for (const spec of entry.packages ?? []) {
    const [name, version] = spec.split('==');
    if (!name || !version || installed.get(packageKey(name)) !== version)
      throw new Error(`Missing or mismatched reference package ${spec}: ${target}`);
  }
  if (installed.get('unitypy') !== entry.version)
    throw new Error(`UnityPy version differs from manifest: ${target}`);
}

async function ensureDirectory(entry, target) {
  if (entry.name !== 'unitypy' || entry.pythonVersion !== '3.12'
    || !Array.isArray(entry.packages) || !entry.packages.length
    || entry.packages.some(spec => !/^[\w.-]+==[\w.+-]+$/.test(spec)))
    throw new Error('UnityPy requires Python 3.12 and an exact package list');
  const existing = await info(target);
  if (existing && (!existing.isDirectory() || existing.isSymbolicLink()))
    throw new Error(`UnityPy destination is not an ordinary directory: ${target}`);
  if (!existing) {
    const source = await info(entry.source);
    if (source) {
      await rejectLinks(entry.source);
      await cp(entry.source, target, { recursive: true, errorOnExist: true, force: false });
    } else {
      // The migrated source is temporary. A fresh checkout can reconstruct the
      // reference installation without depending on zoo-work surviving.
      const command = process.platform === 'win32' ? 'py' : 'python3.12';
      const prefix = process.platform === 'win32' ? ['-3.12'] : [];
      execFileSync(command, [...prefix, '-m', 'pip', 'install', '--no-compile', '--no-deps',
        '--target', target, ...entry.packages], { cwd: repositoryRoot, stdio: 'inherit', windowsHide: true });
    }
  }
  await rejectLinks(target);
  await verifyPackages(entry, target);
  return existing ? 'unchanged' : 'created';
}

export async function setupLib() {
  const root = await info(libRoot);
  if (root && (!root.isDirectory() || root.isSymbolicLink()))
    throw new Error(`Reference root must be an ordinary repository directory: ${libRoot}`);
  await mkdir(libRoot, { recursive: true });
  const manifest = JSON.parse(await readFile(join(configRoot, 'lib.json'), 'utf8'));
  if (manifest.schemaVersion !== 1 || manifest.entries?.length !== expectedNames.length
    || new Set(manifest.entries.map(entry => entry.name)).size !== expectedNames.length)
    throw new Error('Invalid library manifest or duplicate entries');
  const results = [];
  for (const entry of manifest.entries) {
    const target = destination(entry.name);
    const action = entry.type === 'junction' ? await ensureJunction(entry, target)
      : entry.type === 'clone' ? await ensureClone(entry, target)
        : entry.type === 'directory' ? await ensureDirectory(entry, target) : null;
    if (!action) throw new Error(`Unsupported library type: ${entry.type}`);
    results.push({ name: entry.name, type: entry.type, action, commit: entry.commit });
  }
  return results;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify({ status: 'pass', entries: await setupLib() }, null, 2)); }
  catch (error) { console.error(`SETUP_LIB_FAILED: ${error.message}`); process.exitCode = 1; }
}
