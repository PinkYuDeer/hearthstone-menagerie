import { DatabaseSync } from 'node:sqlite';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { assembleMultisource } from '../ingest/assemble-multisource.mjs';

const parse = text => JSON.parse(text);

/** Read only completed ingest-v2 archive rows without touching website/PG tables. */
export function readCompletedIngestArchives({ database, roomId, roomRound } = {}) {
  if (typeof database !== 'string' || !database) throw new Error('ingest_database_required');
  const db = new DatabaseSync(resolve(database), { readOnly: true });
  try {
    const rows = db.prepare(`SELECT room_id,room_round,source_id,archive_id,manifest_json,path
      FROM archives WHERE state='complete' AND (? IS NULL OR room_id=? )
      AND (? IS NULL OR room_round=?) ORDER BY source_id,archive_id`).all(roomId ?? null, roomId ?? null, roomRound ?? null, roomRound ?? null);
    return rows.map(row => ({ roomId: row.room_id, roomRound: row.room_round, sourceId: row.source_id,
      archiveId: row.archive_id, manifest: parse(row.manifest_json), archivePath: resolve(row.path) }));
  } finally { db.close(); }
}

/** Assemble completed v2 archives into the same portable output used by C8.4. */
export async function archiveIngestV2({ database, output, roomId, roomRound } = {}) {
  const entries = readCompletedIngestArchives({ database, roomId, roomRound });
  if (!entries.length) throw new Error('completed_ingest_archives_required');
  const root = resolve(output); await mkdir(root, { recursive: true });
  const inputs = [];
  for (const entry of entries) {
    await readFile(entry.archivePath);
    const manifestPath = join(root, `.manifest-${entry.archiveId}.json`);
    await writeFile(manifestPath, JSON.stringify({ ...entry.manifest, archiveId: entry.archiveId,
      sourceId: entry.sourceId, roomId: entry.roomId, roomRound: entry.roomRound }, null, 2));
    inputs.push({ manifestPath, archivePath: entry.archivePath });
  }
  return assembleMultisource({ archives: inputs, output: root });
}
