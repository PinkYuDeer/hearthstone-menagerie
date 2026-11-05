#!/usr/bin/env node
import * as layout from '#server/paths.mjs';
// Reproducible, dependency-free vendoring. Network is only used when explicitly run.
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const root = layout.repositoryRoot;
const output = layout.webPath("vendor/cap");
const lock = JSON.parse(await readFile(layout.configPath("deploy/oracle-gate/dependencies.json"), 'utf8'));
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const manifestPath = path.join(output, 'manifest.json');

if (process.argv.includes('--check')) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.lockSha256 !== sha256(await readFile(layout.configPath("deploy/oracle-gate/dependencies.json")))) {
    throw new Error('Cap dependency lock changed; regenerate the reviewed vendor files');
  }
  for (const file of manifest.files) {
    if (sha256(await readFile(path.join(output, file.name))) !== file.sha256) {
      throw new Error(`Cap vendor integrity mismatch: ${file.name}`);
    }
  }
  console.log(`Verified ${manifest.files.length} locally vendored Cap files (offline).`);
  process.exit(0);
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

// Read only named regular files from a tarball, never extract paths onto the filesystem.
function readTar(tgz) {
  const tar = gunzipSync(tgz, { maxOutputLength: 16 * 1024 * 1024 });
  const files = new Map();
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = header.subarray(0, 100).toString().replace(/\0.*$/s, '');
    const prefix = header.subarray(345, 500).toString().replace(/\0.*$/s, '');
    const size = Number.parseInt(header.subarray(124, 136).toString().replace(/\0.*$/s, '').trim(), 8);
    if (!Number.isSafeInteger(size) || size < 0 || offset + 512 + size > tar.length) throw new Error('Invalid tar entry');
    const type = header[156];
    if (type === 0 || type === 48) files.set(prefix ? `${prefix}/${name}` : name, tar.subarray(offset + 512, offset + 512 + size));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

function selfHostWidget(bytes) {
  let source = bytes.toString('utf8');
  const replacements = [
    ['https://cdn.jsdelivr.net/npm/pako@2.1.0/dist/pako_inflate.min.js', '/oracle-assets/pako_inflate.min.js'],
    ['https://cdn.jsdelivr.net/npm/@cap.js/wasm@${e}/browser/cap_wasm_bg.wasm', '/oracle-assets/cap_wasm_bg.wasm'],
    ['https://cdn.jsdelivr.net/npm/@cap.js/wasm@${e}/browser/hashwx.wasm', '/oracle-assets/hashwx.wasm'],
  ];
  for (const [upstream, local] of replacements) {
    if (source.split(upstream).length !== 2) throw new Error(`Upstream widget changed: expected one ${upstream}`);
    source = source.replace(upstream, local);
  }
  if (/cdn\.jsdelivr\.net|unpkg\.com|importScripts\s*\(/i.test(source)) throw new Error('Unexpected remote Cap dependency');
  return Buffer.from('/*! Cap 0.1.58, Copyright 2025 Tiago, Apache-2.0. Modified by Zoo: three default dependency URLs point to /oracle-assets/. See manifest.json and LICENSE-APACHE-2.0.txt. */\n' + source);
}

await mkdir(output, { recursive: true });
const files = [];
async function save(name, bytes, provenance) {
  await writeFile(path.join(output, name), bytes);
  files.push({ name, bytes: bytes.length, sha256: sha256(bytes), ...provenance });
}

for (const pkg of lock.packages) {
  const tgz = await download(pkg.tarball);
  const [algorithm, expected] = pkg.integrity.split('-');
  if (algorithm !== 'sha512' || createHash(algorithm).update(tgz).digest('base64') !== expected) throw new Error(`npm integrity mismatch: ${pkg.name}`);
  const entries = readTar(tgz);
  for (const [sourcePath, name] of Object.entries(pkg.files)) {
    const original = entries.get(`package/${sourcePath}`);
    if (!original) throw new Error(`Missing ${pkg.name}/${sourcePath}`);
    let bytes = name === 'widget.js' ? selfHostWidget(original) : original;
    if (name === 'LICENSE-PAKO-ZLIB.txt') {
      const notice = original.toString('utf8').match(/\/\/ \(C\)[\s\S]*?(?=\r?\n\r?\n)/)?.[0];
      if (!notice) throw new Error('Missing pako zlib license notice');
      bytes = Buffer.from(notice.replace(/^\/\/ ?/gm, '') + '\n');
    }
    await save(name, bytes, { package: `${pkg.name}@${pkg.version}`, sourcePath, originalSha256: sha256(original), modified: !bytes.equals(original) });
  }
}
const license = await download(lock.apacheLicense.url);
if (sha256(license) !== lock.apacheLicense.sha256) throw new Error('Apache license integrity mismatch');
await save('LICENSE-APACHE-2.0.txt', license, { source: lock.apacheLicense.url, modified: false });
const manifest = {
  schemaVersion: 1,
  lockSha256: sha256(await readFile(layout.configPath("deploy/oracle-gate/dependencies.json"))),
  packages: lock.packages.map(({ files: ignored, ...pkg }) => pkg),
  modifications: ['widget.js: replace the three jsdelivr fallback URLs with same-origin /oracle-assets/ URLs; preserve explicit CAP_CUSTOM_WASM_URL, CAP_CUSTOM_HASHWX_URL and CAP_PAKO_URL overrides.'],
  files: files.sort((a, b) => a.name.localeCompare(b.name, 'en')),
};
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`Vendored ${files.length} files into dist/vendor/cap; npm SHA-512 and license SHA-256 verified.`);
