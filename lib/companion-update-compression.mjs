import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

export function acceptsUpdateGzip(value) {
  let gzip, wildcard;
  for (const item of String(value ?? '').toLowerCase().split(',')) {
    const [name, ...parameters] = item.trim().split(';');
    const quality = parameters.find(part => part.trim().startsWith('q='));
    const q = quality === undefined ? 1 : Number(quality.trim().slice(2));
    const accepted = Number.isFinite(q) && q > 0 && q <= 1;
    if (name === 'gzip') gzip = accepted;
    if (name === '*') wildcard = accepted;
  }
  return gzip ?? wildcard ?? false;
}

async function digestFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

// The signed identity remains the uncompressed blob hash. This cache only
// changes its HTTP representation; the client always validates decoded bytes.
export async function prepareUpdateGzip(repository, file, assertNoLinks) {
  if (file.bytes < 1024) return;
  const directory = join(repository, 'compressed');
  await assertNoLinks(directory, true); await mkdir(directory, { recursive: true });
  const path = join(directory, file.sha256 + '.gz');
  const receiptPath = path + '.json';
  await assertNoLinks(path, true); await assertNoLinks(receiptPath, true);
  try {
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
    if (receipt.sourceHash === file.sha256 && receipt.sourceBytes === file.bytes
        && Number.isSafeInteger(receipt.bytes) && receipt.bytes > 0 && receipt.bytes < file.bytes
        && /^[a-f0-9]{64}$/.test(receipt.sha256) && (await stat(path)).size === receipt.bytes
        && await digestFile(path) === receipt.sha256) return;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = join(directory, '.' + randomBytes(16).toString('hex') + '.tmp');
  const receiptTemporary = temporary + '.json';
  try {
    await pipeline(createReadStream(join(repository, 'blobs', file.sha256)), createGzip({ level: 6 }),
      createWriteStream(temporary, { flags: 'wx' }));
    const bytes = (await stat(temporary)).size;
    if (bytes >= file.bytes) return;
    const receipt = { sourceHash: file.sha256, sourceBytes: file.bytes, bytes, sha256: await digestFile(temporary) };
    await writeFile(receiptTemporary, JSON.stringify(receipt) + '\n', { flag: 'wx' });
    await rename(temporary, path); await rename(receiptTemporary, receiptPath);
  } finally { await rm(temporary, { force: true }); await rm(receiptTemporary, { force: true }); }
}

export async function openUpdateGzip(repository, hash, sourceBytes, { assertNoLinks, openRegular, hashHandle }) {
  const path = join(repository, 'compressed', hash + '.gz'), receiptPath = path + '.json';
  try {
    await assertNoLinks(receiptPath);
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
    if (receipt.sourceHash !== hash || receipt.sourceBytes !== sourceBytes || !Number.isSafeInteger(receipt.bytes)
        || receipt.bytes <= 0 || receipt.bytes >= sourceBytes || !/^[a-f0-9]{64}$/.test(receipt.sha256)) return null;
    const opened = await openRegular(path, sourceBytes);
    if (opened.info.size !== receipt.bytes || await hashHandle(opened.handle) !== receipt.sha256) {
      await opened.handle.close(); return null;
    }
    return opened;
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
