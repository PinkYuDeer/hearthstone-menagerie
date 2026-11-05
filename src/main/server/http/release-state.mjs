import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export function assertReleaseId(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/.test(id)) {
    throw new Error('Invalid release version id');
  }
  return id;
}

// One manifest replacement changes both logical slots. There are intentionally
// no current/previous directory renames: those leave a read gap on Windows.
export function readReleasePointer(releaseRoot) {
  let pointer;
  try { pointer = JSON.parse(readFileSync(path.join(releaseRoot, 'pointer.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (pointer.schemaVersion !== 1) throw new Error('Unsupported release pointer schema');
  assertReleaseId(pointer.current);
  if (pointer.previous !== null) assertReleaseId(pointer.previous);
  return pointer;
}

export function resolveReleaseDirectory(releaseRoot, slot = 'current') {
  if (!['current', 'previous'].includes(slot)) throw new Error('Invalid release slot');
  const id = readReleasePointer(releaseRoot)?.[slot];
  if (!id) return null;
  const directory = path.join(path.resolve(releaseRoot), 'versions', assertReleaseId(id));
  if (!statSync(directory).isDirectory()) throw new Error(`Missing release directory: ${id}`);
  return directory;
}

export function readReleaseManifest(releaseRoot, id) {
  const filename = path.join(releaseRoot, 'versions', assertReleaseId(id), 'manifest.json');
  const manifest = JSON.parse(readFileSync(filename, 'utf8'));
  if (manifest.schemaVersion !== 1 || manifest.id !== id) throw new Error('Invalid release manifest');
  return manifest;
}
