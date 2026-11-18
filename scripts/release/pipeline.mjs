import * as layout from '#server/paths.mjs';
import { promises as fs, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { assertReleaseId, readReleasePointer, readReleaseManifest } from "./state.mjs";
import { readTree, buildRelease, writeReleaseTree, verifyVersionDirectory } from "./build.mjs";
import { bundleTournamentModules } from "./bundle.mjs";
import { buildRoomWeb } from './room-web.mjs';

export const DEFAULT_REPO = layout.repositoryRoot;
export const DEFAULT_ENTRIES = ['index.html', 'tournament.html', 'profile.html'];

export function smoke(repo) {
  const result = process.platform === 'win32'
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm run test:smoke'], { cwd: repo, stdio: 'inherit' })
    : spawnSync('npm', ['run', 'test:smoke'], { cwd: repo, stdio: 'inherit' });
  if (result.error || result.status !== 0) throw new Error(`Smoke tests failed; release stopped (${result.error?.message || result.status})`);
}

function gitCommit(repo) {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}

function optionsFor(options) {
  const repo = path.resolve(options.repo || DEFAULT_REPO);
  const locations = layout.repositoryPaths(repo);
  const releaseRoot = path.resolve(options.releaseRoot || locations.pagesRoot);
  const sourceRoot = locations.webRoot;
  const relative = path.relative(sourceRoot, releaseRoot);
  if (relative === '' || !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)) throw new Error('Release output must be outside dist');
  let entries = options.entries;
  if (!entries) {
    try { entries = JSON.parse(readFileSync(locations.releaseEntries, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; entries = DEFAULT_ENTRIES; }
  }
  if (!Array.isArray(entries) || !entries.length || entries.some((entry) => typeof entry !== 'string' || !/^[\w/-]+\.html$/.test(entry) || entry.startsWith('/'))) throw new Error('Invalid release entry list');
  return { ...options, repo, releaseRoot, sourceRoot, entries };
}

export async function withReleaseLock(releaseRoot, action) {
  await fs.mkdir(releaseRoot, { recursive: true });
  const filename = path.join(releaseRoot, '.publish.lock');
  let lock;
  try { lock = await fs.open(filename, 'wx'); }
  catch (error) { if (error.code === 'EEXIST') throw new Error('Another release operation holds .publish.lock; check its process before removing a stale lock'); throw error; }
  try { await lock.writeFile(JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() })); return await action(); }
  finally { await lock.close(); await fs.unlink(filename); }
}

export async function replacePointer(releaseRoot, pointer) {
  const temp = path.join(releaseRoot, `.pointer-${randomUUID()}.tmp`);
  const handle = await fs.open(temp, 'wx');
  try { await handle.writeFile(JSON.stringify(pointer, null, 2) + '\n'); await handle.sync(); }
  finally { await handle.close(); }
  try {
    // Node's same-volume rename uses Windows replace-existing semantics. Never
    // unlink the destination or emulate it using two directory renames.
    const deadline = Date.now() + 5000;
    for (;;) {
      try { await fs.rename(temp, path.join(releaseRoot, 'pointer.json')); break; }
      catch (error) {
        // Windows can reject replacement while antivirus or a reader briefly
        // holds the destination. Keep serving the complete old pointer while
        // retrying the very same atomic replacement; never delete it first.
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || Date.now() >= deadline) throw error;
        await delay(15);
      }
    }
  } catch (error) { await fs.unlink(temp).catch(() => {}); throw error; }
}

async function record(releaseRoot, action, manifest, pointer) {
  const item = { action, commit: manifest.commit, time: new Date().toISOString(), id: manifest.id,
    fileCount: manifest.fileCount, bytes: manifest.bytes, current: pointer.current, previous: pointer.previous };
  await fs.appendFile(path.join(releaseRoot, 'history.jsonl'), JSON.stringify(item) + '\n');
  return item;
}

export async function publishRelease(rawOptions = {}) {
  const options = optionsFor(rawOptions);
  if (options.skipSmoke && !options.buildOnly && !options.dryRun) throw new Error('--skip-smoke requires --build-only or --dry-run');
  if (!options.skipSmoke) await (options.runSmoke || smoke)(options.repo);
  const id = assertReleaseId(options.id || new Date().toISOString().replace(/[-:.]/g, '') + '-' + randomUUID().slice(0, 8));
  const source = await readTree(options.sourceRoot, '', new Set(['room', 'room-next']));
  // Only the compiler output goes into the public manifest, not TypeScript, tests or obsolete generated assets.
  if (options.entries.includes('room-next/index.html') || await fs.stat(path.join(options.sourceRoot, 'room')).then(() => true,
    error => { if (error.code !== 'ENOENT') throw error; return false; })) {
    const page = await buildRoomWeb({ root: options.repo, webRoot: options.sourceRoot });
    for (const [name, bytes] of page.files) source.set('room-next/' + name, bytes);
  }
  const bundled = await bundleTournamentModules(source);
  const built = buildRelease(bundled, { id, commit: options.commit ?? gitCommit(options.repo), entries: options.entries });
  if (options.dryRun) return { dryRun: true, ...built.manifest };
  return withReleaseLock(options.releaseRoot, async () => {
    const staging = path.join(options.releaseRoot, 'staging', id), destination = path.join(options.releaseRoot, 'versions', id);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    // Neither an existing stage nor immutable version may ever be overwritten.
    try { await fs.lstat(destination); throw new Error(`Release already exists: ${id}`); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    await fs.mkdir(staging, { recursive: true });
    await writeReleaseTree(staging, built.output);
    await verifyVersionDirectory(staging, built.manifest);
    await fs.rename(staging, destination);
    if (options.buildOnly) return { buildOnly: true, directory: destination, ...built.manifest };
    const previous = readReleasePointer(options.releaseRoot);
    const pointer = { schemaVersion: 1, current: id, previous: previous?.current || null, updatedAt: new Date().toISOString() };
    await replacePointer(options.releaseRoot, pointer);
    const history = await record(options.releaseRoot, 'publish', built.manifest, pointer);
    return { directory: destination, pointer, history, ...built.manifest };
  });
}

export async function rollbackRelease(rawOptions = {}) {
  const options = optionsFor(rawOptions);
  const rollback = async () => {
    const before = readReleasePointer(options.releaseRoot);
    if (!before?.previous) throw new Error('No previous release is available');
    const manifest = readReleaseManifest(options.releaseRoot, before.previous);
    await verifyVersionDirectory(path.join(options.releaseRoot, 'versions', before.previous), manifest);
    const pointer = { schemaVersion: 1, current: before.previous, previous: before.current, updatedAt: new Date().toISOString() };
    if (options.dryRun) return { dryRun: true, pointer };
    await replacePointer(options.releaseRoot, pointer);
    return { pointer, history: await record(options.releaseRoot, 'rollback', manifest, pointer) };
  };
  return options.dryRun ? rollback() : withReleaseLock(options.releaseRoot, rollback);
}

export function parseOptions(argv) {
  const result = {};
  const values = { '--repo': 'repo', '--release-root': 'releaseRoot', '--id': 'id', '--entries': 'entries' };
  const flags = { '--dry-run': 'dryRun', '--build-only': 'buildOnly', '--skip-smoke': 'skipSmoke', '--help': 'help' };
  for (let index = 0; index < argv.length; index++) {
    const name = argv[index];
    if (flags[name]) result[flags[name]] = true;
    else if (values[name]) {
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${name}`);
      result[values[name]] = name === '--entries' ? value.split(',').map((item) => item.trim()).filter(Boolean) : value;
    } else throw new Error(`Unknown option: ${name}`);
  }
  return result;
}
