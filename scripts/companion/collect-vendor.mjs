import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configRoot, vendorRoot } from '#server/paths.mjs';

async function regularFile(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Vendor input must be a regular file: ${path}`);
  return info;
}

async function checkFile(path, item) {
  const info = await regularFile(path);
  const digest = createHash('sha256').update(await readFile(path)).digest('hex');
  if (info.size !== item.bytes || digest !== item.sha256) throw new Error(`Vendor hash/size mismatch: ${path}`);
}

async function safeDestination(path) {
  const inside = relative(vendorRoot, path);
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw new Error(`Vendor destination escapes its root: ${path}`);
  let current = dirname(path);
  while (current !== dirname(current)) {
    try { if ((await lstat(current)).isSymbolicLink()) throw new Error(`Vendor destination contains a link: ${current}`); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    current = dirname(current);
  }
}

export async function collectVendor({ check = false, group } = {}) {
  const manifest = JSON.parse(await readFile(resolve(configRoot, 'vendor.json'), 'utf8'));
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.files)) throw new Error('Unsupported vendor manifest');
  const files = manifest.files.filter(item => !group || item.group === group);
  if (!files.length) throw new Error(`Unknown or empty vendor group: ${group ?? 'all'}`);
  const seen = new Set();
  for (const item of files) {
    if (!/^[a-z][a-z0-9-]*$/.test(item.group) || !/^[\w.-]+\.dll$/i.test(item.name) ||
        !/^[a-f0-9]{64}$/.test(item.sha256) || !Number.isSafeInteger(item.bytes) || item.bytes <= 0 || !item.authorization) {
      throw new Error('Invalid vendor manifest entry');
    }
    const target = resolve(vendorRoot, item.group, item.name);
    if (seen.has(target.toLowerCase())) throw new Error(`Duplicate vendor entry: ${target}`);
    seen.add(target.toLowerCase());
    await safeDestination(target);
    try { await checkFile(target, item); continue; }
    catch (error) { if (error.code !== 'ENOENT' || check) throw error; }
    await checkFile(item.source, item);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(item.source, target);
    await checkFile(target, item);
  }
  return { checkedFiles: files.length, group: group ?? 'all', mode: check ? 'check' : 'collect' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const check = args[0] === '--check';
    if (check) args.shift();
    if (args.length > 1 || args[0]?.startsWith('-')) throw new Error('Usage: collect-vendor.mjs [--check] [group]');
    console.log(JSON.stringify(await collectVendor({ check, group: args[0] })));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
