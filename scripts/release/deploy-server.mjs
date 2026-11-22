import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { repositoryRoot, runPath } from '#server/paths.mjs';
import { plainPath, readDeployment } from '#scripts/server/deployment.mjs';

const owner = 'zoo-beta-server-v1', root = runPath('server');
const git = args => execFileSync('git', args, { cwd: repositoryRoot, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
const generatedCatalog = new Set(['src/main/web/assets/animal-catalog.json', 'src/main/web/js/roles.js',
  'src/main/web/js/animal-photos.js']);
const selected = name => !generatedCatalog.has(name) && !name.startsWith('src/main/web/room-next/') && (/^(src\/main\/(server|web)\/|config\/(?!local\/))/.test(name)
  || name === 'scripts/release/room-web.mjs' || name === 'scripts/dev/rules/build-web-catalog.mjs' || name === 'scripts/maintenance/work-root.mjs'
  || /^src\/main\/companion\/Collector\/Core\/Data\/CardMetadata\.\d+\.json$/.test(name)
  || ['package.json', 'package-lock.json'].includes(name));
const sha = data => createHash('sha256').update(data).digest('hex');

async function inventory(directory, prefix = '', result = []) {
  for (const item of await readdir(join(directory, prefix), { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isSymbolicLink()) throw new Error('DEPLOYMENT_LINK_REJECTED');
    if (item.isDirectory()) await inventory(directory, name, result);
    else if (item.isFile()) result.push({ path: name, sha256: sha(await readFile(join(directory, name))) });
    else throw new Error('DEPLOYMENT_SPECIAL_FILE_REJECTED');
  }
  return result.sort((a, b) => a.path.localeCompare(b.path));
}

async function verify(directory) {
  await plainPath(directory);
  const manifest = JSON.parse(await readFile(join(directory, 'deployment.json'), 'utf8'));
  if (manifest.owner !== owner || manifest.id !== directory.split(/[\\/]/).at(-1) || resolve(manifest.runtimeRoot) !== repositoryRoot)
    throw new Error('DEPLOYMENT_MANIFEST_INVALID');
  const actual = (await inventory(directory)).filter(f => f.path !== 'deployment.json');
  if (JSON.stringify(actual) !== JSON.stringify(manifest.files)) throw new Error('DEPLOYMENT_CONTENT_CHANGED');
  return manifest;
}

async function pointer(value) {
  const temporary = join(root, `.current-${randomUUID()}.json`);
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  await rename(temporary, join(root, 'current.json'));
}

async function retain(current) {
  const versions = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.isDirectory() && /^[a-f0-9]{8,40}$/.test(entry.name)) {
      const directory = join(root, entry.name), manifest = JSON.parse(await readFile(join(directory, 'deployment.json'), 'utf8'));
      if (manifest.owner !== owner || manifest.id !== entry.name) throw new Error('UNOWNED_DEPLOYMENT');
      versions.push({ directory, ...manifest });
    }
  }
  versions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const keep = new Set([current.current, current.previous].filter(Boolean));
  for (const version of versions) if (keep.size < 3) keep.add(version.id);
  for (const version of versions) if (!keep.has(version.id)) { await verify(version.directory); await rm(version.directory, { recursive: true }); }
}

export async function deployServer({ rollback = false, restart = false, site = 'beta' } = {}) {
  await mkdir(root, { recursive: true }); await plainPath(root);
  const lockFile = join(root, '.deploy.lock'), lock = await open(lockFile, 'wx', 0o600);
  try {
    let prior = null;
    try { prior = (await readDeployment()).pointer; } catch (error) { if (error.code !== 'ENOENT') throw error; }
    let id;
    if (rollback) {
      if (!prior?.previous) throw new Error('PREVIOUS_DEPLOYMENT_MISSING');
      id = prior.previous; await verify(join(root, id));
    } else {
      const commit = git(['rev-parse', 'HEAD']).toString().trim(); id = commit.slice(0, 12);
      const names = git(['ls-tree', '-r', '--name-only', '-z', commit]).toString().split('\0').filter(selected);
      if (!names.includes('src/main/server/runtime-v2.mjs')) throw new Error('RUNTIME_NOT_COMMITTED');
      const destination = join(root, id);
      try { await lstat(destination); await verify(destination); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        const stage = join(root, `.stage-${id}-${randomUUID()}`); await mkdir(stage);
        for (const name of names) {
          if (name.split('/').some(p => p === '..' || !p)) throw new Error('UNSAFE_DEPLOYMENT_PATH');
          const target = join(stage, name); await mkdir(dirname(target), { recursive: true });
          await writeFile(target, git(['show', `${commit}:${name}`]), { flag: 'wx' });
        }
        const npm = join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
        const install = (command, deps) => execFileSync(process.execPath, [npm, command, deps, '--replace-registry-host=never',
          '--ignore-scripts', '--no-audit', '--no-fund'],
          { cwd: stage, stdio: 'inherit', windowsHide: true });
        install('ci', '--include=dev');
        // The candidate's generator imports only the staged commit's definitions.
        // Never render an immutable deployment from the host worktree's modules.
        execFileSync(process.execPath, [join(stage, 'scripts/dev/rules/build-web-catalog.mjs'), '--web-root',
          join(stage, 'src/main/web')], { cwd: stage, env: { ...process.env, ZOO_RUNTIME_ROOT: stage },
          stdio: 'inherit', windowsHide: true });
        const web = join(stage, 'src/main/web');
        execFileSync(process.execPath, [join(stage, 'scripts/release/room-web.mjs'), '--outdir', join(web, 'room-next')],
          { cwd: stage, env: { ...process.env, ZOO_RUNTIME_ROOT: stage }, stdio: 'inherit', windowsHide: true });
        await rm(join(web, 'room'), { recursive: true }); // only the candidate's TSX source, never the worktree
        install('prune', '--omit=dev');
        const manifest = { owner, id, commit, runtimeRoot: repositoryRoot, createdAt: new Date().toISOString(), files: await inventory(stage) };
        await writeFile(join(stage, 'deployment.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
        await rename(stage, destination);
      }
    }
    // Load the candidate's complete dependency graph before changing recovery's pointer.
    execFileSync(process.execPath, [join(root, id, 'src/main/server/runtime-v2.mjs')], {
      cwd: repositoryRoot, env: { ...process.env, ZOO_RUNTIME_ROOT: repositoryRoot }, windowsHide: true, stdio: 'inherit' });
    const next = { version: 1, current: id, previous: prior?.current === id ? prior.previous : prior?.current ?? null, updatedAt: new Date().toISOString() };
    await pointer(next); await retain(next);
    if (restart) execFileSync(process.execPath, [join(repositoryRoot, 'scripts/server/restart-live.mjs'), '--', '--site', site, '--auth-enabled', '--data-directory', join(repositoryRoot, 'data/live')], { cwd: repositoryRoot, windowsHide: true, stdio: 'inherit' });
    return next;
  } finally { await lock.close(); await rm(lockFile); }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2);
  const siteAt = args.indexOf('--site'), site = siteAt >= 0 ? args[siteAt + 1] : 'beta';
  if (!['beta', 'main'].includes(site) || args.some((a, i) => i !== siteAt && i !== siteAt + 1 && !['--rollback', '--restart'].includes(a)))
    throw new Error('Usage: deploy-server.mjs [--site beta|main] [--rollback] [--restart]');
  deployServer({ rollback: args.includes('--rollback'), restart: args.includes('--restart'), site }).then(value => console.log(JSON.stringify(value)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
