import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { assembleMultisource } from '../../tools/ingest/assemble-multisource.mjs';

test('assemble-multisource preserves source provenance and rejects hash mismatch', async t => {
  const root = await mkdtemp(join(process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work', 'assemble-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bytes = Buffer.from('source-a'), digest = createHash('sha256').update(bytes).digest('hex');
  const manifestPath = join(root, 'a.json'), archivePath = join(root, 'a.complete');
  await writeFile(archivePath, bytes); await writeFile(manifestPath, JSON.stringify({ schema: 'ingest-archive-v1', archiveId: 'a', sourceId: 's1', gameUuid: 'g1', compressedBytes: bytes.length, compressedSha256: digest }));
  const result = await assembleMultisource({ archives: [{ manifestPath, archivePath }], output: join(root, 'out') });
  assert.equal(result.sourceCount, 1);
  assert.equal(JSON.parse(await readFile(result.manifestPath, 'utf8')).sources[0].sourceId, 's1');
  await writeFile(manifestPath, JSON.stringify({ archiveId: 'a', sourceId: 's1', gameUuid: 'g1', compressedBytes: bytes.length, compressedSha256: 'bad' }));
  await assert.rejects(() => assembleMultisource({ archives: [{ manifestPath, archivePath }], output: join(root, 'bad') }), /hash_mismatch/);
});
