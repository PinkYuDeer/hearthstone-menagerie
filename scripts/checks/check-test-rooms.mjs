import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Tests build stored rooms only through src/test/server/support/room-builder.mjs (or real
 * commands) and read them only through its `stored()` view, so moving a stored field
 * changes the builder, not every test. Public-room fixtures for the page (src/test/web)
 * are stage 04 contract samples and are not stored rooms. A stored room always has meta,
 * roster or current, so `players:` alone (payloads, buildRoom options) is not flagged.
 */
const SCOPE = 'src/test/server';
const HELPERS = /(?:^|\/)(?:support|kit)\//;
const PATTERNS = [
  { rule: 'hand-built-room', pattern: /(?<![\w.$'"])(?:roster|meta|current)\s*:\s*\{/g,
    message: 'Build stored rooms with buildRoom() from support/room-builder.mjs.' },
  { rule: 'private-room-exit', pattern: /\bprivateRoom\s*\(/g,
    message: 'Read stored rooms with stored() from support/room-builder.mjs.' },
];
/** Files whose subject is the stored or historical shape itself. */
export const TEST_ROOM_EXCEPTIONS = Object.freeze({
  'src/test/server/scripts/convert-rooms-latest.test.mjs': 'Converter input is the historical stored shape.',
  'src/test/server/scripts/room-record-conversion-adjustments.test.mjs': 'Converter input is the historical stored shape.',
  'src/test/server/scripts/room-record-conversion-canonical-inputs.test.mjs': 'Converter input is the historical stored shape.',
  'src/test/server/scripts/room-record-conversion-dsf.test.mjs': 'Converter input is the historical stored shape.',
  'src/test/server/scripts/room-record-conversion-jq.test.mjs': 'Converter input is the historical stored shape.',
  'src/test/server/scripts/room-record-conversion-o.test.mjs': 'Converter input is the historical stored shape.',
  'src/test/server/scripts/room-record-conversion-trigger-proofs.test.mjs': 'Converter input is the historical stored shape.',
  'src/test/server/ingest/ingest-observation-repository.test.mjs': 'Asserts the saved SQLite row equals an input-only room.',
  'src/test/server/engine/room/playing-projections.test.mjs': 'Coverage decisions have their own current/history record, not a room.',
  'src/test/server/engine/rules/facts/production-facts.test.mjs': 'A child process proves the fact helper loads no animal, so it cannot use the builder.',
  'src/test/server/engine/room/demo/allowed-pool-draft.test.mjs': 'Calls the production DemoController.privateRoom(id).',
});

export async function checkTestRooms({ root }) {
  const files = [], findings = [];
  async function visit(directory) {
    let entries;
    try { entries = await readdir(join(root, directory), { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    for (const entry of entries) {
      const file = `${directory}/${entry.name}`;
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile() && file.endsWith('.mjs') && !HELPERS.test(file)) files.push(file);
    }
  }
  await visit(SCOPE);
  for (const file of files.sort()) {
    if (Object.hasOwn(TEST_ROOM_EXCEPTIONS, file)) continue;
    const source = await readFile(join(root, file), 'utf8');
    for (const { rule, pattern, message } of PATTERNS) for (const match of source.matchAll(pattern)) {
      const line = source.slice(0, match.index).split('\n').length;
      findings.push({ file, line, column: match.index - source.lastIndexOf('\n', match.index - 1), rule, message });
    }
  }
  return { checkedFiles: files.length, findings };
}
