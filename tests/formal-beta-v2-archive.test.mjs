import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createIngestStore } from '../services/ingest/store.mjs';
import { archiveIngestV2, readCompletedIngestArchives } from '../tools/formal-beta/archive-ingest-v2.mjs';

test('formal beta v2 archive adapter reads completed ingest rows and assembles provenance', async t => {
  const root = await mkdtemp(join(process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work', 'formal-v2-archive-'));
  const database = join(root, 'ingest.sqlite'), archive = Buffer.from('compressed-v2-archive');
  const store = createIngestStore({ path: database }); t.after(() => store.close());
  const digest = (await import('node:crypto')).createHash('sha256').update(archive).digest('hex');
  store.createArchive({ roomId: 'room-v2', roomRound: 1, sourceId: 'source-1', archiveId: 'archive-1',
    manifest: { schema: 'ingest-archive-v1', gameUuid: 'game-v2', compressedBytes: archive.length, compressedSha256: digest }, rawBytes: 42, compressedBytes: archive.length });
  store.appendArchiveChunk('archive-1', { offset: 0, bytes: archive }); store.completeArchive('archive-1', { sha256: digest });
  const rows = readCompletedIngestArchives({ database, roomId: 'room-v2', roomRound: 1 });
  assert.equal(rows.length, 1); assert.equal(rows[0].sourceId, 'source-1');
  const result = await archiveIngestV2({ database, output: join(root, 'assembled'), roomId: 'room-v2', roomRound: 1 });
  const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8'));
  assert.equal(manifest.schema, 'ingest-v2-multisource-archive-v1'); assert.equal(manifest.sources.length, 1);
});
