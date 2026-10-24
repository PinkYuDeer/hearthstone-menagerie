import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { roomGolden, demoGolden } from '../../tools/testing/room-golden.mjs';

const root = new URL('../fixtures/production-rooms/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
test('27 historical rooms preserve exact canonical state, projections and overtime/finish results', async () => {
  assert.equal(index.rooms.length, 27);
  for (const fixture of index.rooms) {
    const state = JSON.parse(await readFile(new URL(fixture.file, root), 'utf8'));
    assert.deepEqual(roomGolden(state), fixture.expected, fixture.file);
  }
});
test('four shared demo modes preserve their initial action and projection goldens', () => {
  assert.deepEqual(demoGolden(), index.demos);
});
