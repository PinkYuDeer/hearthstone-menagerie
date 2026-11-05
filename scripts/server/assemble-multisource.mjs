#!/usr/bin/env node
/* Assemble completed ingest-v2 archive uploads into a portable, provenance-rich package. */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = message => { throw new Error(message); };

export async function assembleMultisource({ archives, output }) {
  if (!Array.isArray(archives) || archives.length === 0) fail('archives_required');
  const sources = [];
  const destination = resolve(output), sourceDirectory = join(destination, 'sources');
  await mkdir(sourceDirectory, { recursive: true });
  for (const item of archives) {
    if (!item || typeof item.manifestPath !== 'string' || typeof item.archivePath !== 'string') fail('invalid_archive_input');
    const manifest = JSON.parse(await readFile(resolve(item.manifestPath), 'utf8'));
    const bytes = await readFile(resolve(item.archivePath));
    if (manifest.compressedBytes !== bytes.length) fail(`compressed_length_mismatch:${item.archivePath}`);
    if (manifest.compressedSha256 && manifest.compressedSha256 !== hash(bytes)) fail(`compressed_hash_mismatch:${item.archivePath}`);
    const sourceName = `${manifest.sourceId ?? manifest.archiveId ?? sources.length}.complete`;
    const copiedPath = join(sourceDirectory, sourceName.replace(/[^A-Za-z0-9_.-]/g, '_'));
    await writeFile(copiedPath, bytes, { flag: 'wx' }).catch(async error => {
      if (error.code !== 'EEXIST') throw error;
      const prior = await readFile(copiedPath); if (hash(prior) !== hash(bytes)) throw new Error(`archive_name_conflict:${sourceName}`);
    });
    sources.push({ sourceId: manifest.sourceId ?? null, archiveId: manifest.archiveId ?? null,
      gameUuid: manifest.gameUuid ?? null, role: manifest.role ?? null, perspectiveOwner: manifest.perspectiveOwner ?? null,
      roomRound: manifest.roomRound ?? null, byteRange: manifest.byteRange ?? null,
      compressedSha256: hash(bytes), compressedBytes: bytes.length, manifest, archivePath: copiedPath });
  }
  const gameUuids = new Set(sources.map(x => x.gameUuid).filter(Boolean));
  if (gameUuids.size > 1) fail('game_uuid_conflict');
  const assembled = { schema: 'ingest-v2-multisource-archive-v1', assembledAt: new Date().toISOString(),
    gameUuid: [...gameUuids][0] ?? null, sources: sources.sort((a, b) => String(a.sourceId).localeCompare(String(b.sourceId))),
    gaps: sources.filter(x => x.sourceId == null).map(x => x.archiveId) };
  await mkdir(resolve(output), { recursive: true });
  const manifestPath = join(resolve(output), 'manifest.json');
  await writeFile(manifestPath, `${JSON.stringify(assembled, null, 2)}\n`);
  return { manifestPath, sourceCount: sources.length, gameUuid: assembled.gameUuid };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const args = process.argv.slice(2), outputIndex = args.indexOf('--output');
  if (outputIndex < 0 || !args[outputIndex + 1]) fail('usage: --output DIR --archive MANIFEST,FILE [...]');
  const archives = [];
  for (let i = 0; i < args.length; i++) if (args[i] === '--archive') {
    const pair = args[++i]?.split(','); if (!pair || pair.length !== 2) fail('invalid_archive');
    archives.push({ manifestPath: pair[0], archivePath: pair[1] });
  }
  assembleMultisource({ archives, output: args[outputIndex + 1] }).then(result => console.log(JSON.stringify(result)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
