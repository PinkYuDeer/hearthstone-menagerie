import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';
import { HASHABLE, TEXT, isDynamicRoles, isProtectedStatic, rewriteText } from "./references.mjs";

export const digest = (buffer) => createHash('sha256').update(buffer).digest('hex');

export async function readTree(root, prefix = '', excluded = new Set()) {
  const result = new Map();
  for (const entry of await fs.readdir(path.join(root, prefix), { withFileTypes: true })) {
    const name = prefix ? prefix + '/' + entry.name : entry.name;
    if (excluded.has(name)) continue;
    if (entry.isSymbolicLink()) throw new Error(`Release source cannot contain symbolic links: ${name}`);
    if (entry.isDirectory()) {
      for (const [key, value] of await readTree(root, name, excluded)) result.set(key, value);
    } else if (entry.isFile()) {
      if (/\.(?:br|gz)$/i.test(name) || name === 'manifest.json') throw new Error(`Reserved release source filename: ${name}`);
      result.set(name, await fs.readFile(path.join(root, name)));
    } else throw new Error(`Unsupported release source entry: ${name}`);
  }
  return result;
}

export function buildRelease(source, { id, commit, entries, createdAt = new Date().toISOString() }) {
  for (const entry of entries) {
    if (!/\.html$/i.test(entry) || !source.has(entry)) throw new Error(`Missing release entry: ${entry}`);
  }
  const warnings = new Set(), assets = {}, output = new Map(), visiting = new Set();
  const hashable = (name) => HASHABLE.test(name) && !isDynamicRoles(name) && !isProtectedStatic(name);
  const dependencies = new Map();
  const inspect = (name, text, visit) => rewriteText(name, text, (target, context) => {
    if (!source.has(target)) throw new Error(`Missing static reference ${JSON.stringify(context.value)} in ${name} (${target})`);
    return visit(target, context);
  }, (warning) => warnings.add(`${name}: ${warning}`));
  // Inspect all sources before writing anything, including non-entry HTML.
  for (const [name, buffer] of source) {
    const deps = new Set();
    if (TEXT.test(name)) inspect(name, buffer.toString('utf8'), (target, context) => { if (hashable(target) && !context.serverAlias) deps.add(target); });
    dependencies.set(name, deps);
  }
  const render = (name) => {
    if (assets[name]) return assets[name].path;
    if (visiting.has(name)) throw new Error(`Cyclic content-hash dependency: ${[...visiting, name].join(' -> ')}. Keep a stable indirection or remove the cycle.`);
    visiting.add(name);
    for (const dep of dependencies.get(name) || []) render(dep);
    let buffer = source.get(name);
    if (TEXT.test(name)) buffer = Buffer.from(inspect(name, buffer.toString('utf8'), (target) => assets[target]?.path));
    const sha256 = digest(buffer), ext = path.posix.extname(name);
    const hashed = name.slice(0, -ext.length) + '.' + sha256.slice(0, 12) + ext;
    if (source.has(hashed) || output.has(hashed)) throw new Error(`Hashed filename collision: ${hashed}`);
    assets[name] = { path: hashed, sha256, bytes: buffer.length, immutable: true };
    output.set(hashed, buffer);
    // Original names remain valid for dynamically assembled runtime paths.
    output.set(name, buffer);
    visiting.delete(name);
    return hashed;
  };
  for (const name of source.keys()) if (hashable(name)) render(name);
  for (const [name, original] of source) {
    if (hashable(name)) continue;
    const buffer = TEXT.test(name) ? Buffer.from(inspect(name, original.toString('utf8'), (target) => assets[target]?.path)) : original;
    output.set(name, buffer);
  }
  for (const [name, buffer] of [...output]) {
    if (TEXT.test(name) && buffer.length > 1024) {
      output.set(name + '.gz', gzipSync(buffer, { level: 9, mtime: 0 }));
      output.set(name + '.br', brotliCompressSync(buffer, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }));
    }
  }
  const immutable = new Set(Object.values(assets).map((asset) => asset.path));
  const files = [...output].map(([name, buffer]) => ({ path: name, bytes: buffer.length, sha256: digest(buffer), immutable: immutable.has(name.replace(/\.(?:br|gz)$/, '')) }));
  const payloadBytes = files.reduce((sum, file) => sum + file.bytes, 0);
  const manifest = { schemaVersion: 1, id, commit, createdAt, entries, assets, files,
    compatibilityAliases: true, warnings: [...warnings], fileCount: files.length + 1, bytes: payloadBytes };
  // Include the manifest in the directory totals without a self-hash. Its byte
  // count converges once the decimal byte-count field has a stable width.
  for (;;) {
    const buffer = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
    const total = payloadBytes + buffer.length;
    if (manifest.bytes === total) { output.set('manifest.json', buffer); break; }
    manifest.bytes = total;
  }
  verifyRelease(output, manifest);
  return { output, manifest };
}

export function verifyRelease(files, manifest) {
  if (manifest.fileCount !== manifest.files.length + 1) throw new Error('Release file count mismatch');
  for (const entry of manifest.entries) if (!files.has(entry)) throw new Error(`Missing release entry: ${entry}`);
  for (const file of manifest.files) {
    const buffer = files.get(file.path);
    if (!buffer || digest(buffer) !== file.sha256 || buffer.length !== file.bytes) throw new Error(`Release integrity mismatch: ${file.path}`);
  }
  for (const [source, asset] of Object.entries(manifest.assets)) {
    if (!asset.path.includes('.' + asset.sha256.slice(0, 12) + '.') || digest(files.get(asset.path)) !== asset.sha256) throw new Error(`Content hash mismatch: ${source}`);
  }
  const metadataBytes = Buffer.byteLength(JSON.stringify(manifest, null, 2) + '\n');
  if (manifest.bytes !== manifest.files.reduce((sum, file) => sum + file.bytes, 0) + metadataBytes) throw new Error('Release byte count mismatch');
  for (const [name, buffer] of files) {
    if (!/\.(?:html?|css|m?js)$/i.test(name)) continue;
    rewriteText(name, buffer.toString('utf8'), (target, context) => {
      if (!files.has(target)) throw new Error(`Missing built reference ${context.value} in ${name}`);
    });
  }
  return { fileCount: manifest.fileCount, bytes: manifest.bytes };
}

export async function writeReleaseTree(directory, output) {
  for (const [name, buffer] of output) {
    const filename = path.join(directory, name);
    await fs.mkdir(path.dirname(filename), { recursive: true });
    await fs.writeFile(filename, buffer, { flag: 'wx' });
  }
}

export async function verifyVersionDirectory(directory, manifest) {
  const files = new Map();
  for (const file of manifest.files) {
    if (typeof file.path !== 'string' || path.posix.normalize(file.path) !== file.path || file.path.startsWith('../') || path.posix.isAbsolute(file.path) || file.path.includes('\\')) throw new Error('Invalid release manifest path');
    const filename = path.join(directory, file.path);
    if (!(await fs.lstat(filename)).isFile()) throw new Error(`Release entry is not a regular file: ${file.path}`);
    files.set(file.path, await fs.readFile(filename));
  }
  return verifyRelease(files, manifest);
}
