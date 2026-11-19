import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { PROTOCOL_KINDS, afterTerminalRound, eventProblem } from '#server/protocol/protocol.mjs';
import { readTable, staleOutputs } from '#scripts/dev/protocol/generate-events.mjs';

const samples = new URL('../../contracts/protocol/', import.meta.url);
const read = (folder, name) => JSON.parse(readFileSync(new URL(`${folder}/${name}`, samples), 'utf8'));
const files = folder => readdirSync(new URL(folder, samples)).filter(name => name.endsWith('.json')).sort();
const expected = { captureId: 'sample-capture', seq: 1 };

test('protocol samples: every table kind has exactly one valid sample, and each passes the table', () => {
  assert.deepEqual(files('valid').map(name => name.slice(0, -5)), [...PROTOCOL_KINDS].sort());
  for (const name of files('valid')) assert.equal(eventProblem(read('valid', name), expected), null, name);
});

test('protocol samples: each invalid sample is refused for its stated reason', () => {
  const cases = files('invalid');
  assert.ok(cases.length >= 5);
  for (const name of cases) {
    const { reason, event } = read('invalid', name);
    assert.equal(eventProblem(event, expected), reason, name);
  }
});

test('protocol table: generated server types and companion constants match the table', async () => {
  assert.deepEqual(await staleOutputs(readTable()), []);
});

test('late data by round: terminal round 12 → only round 13 start and game end still close it; untimed never late', () => {
  for (const [kind, gameRound, payload, late] of [
    ['combat_started', 12, {}, false],
    ['combat_result', 12, {}, false],
    ['combat_started', 13, {}, true],
    ['combat_result', 13, {}, true],
    ['combat_pairing', 13, {}, false],
    ['player_snapshot', 13, { boundary: 'round_start' }, false],
    ['player_snapshot', 13, { boundary: 'lethal_combat' }, true],
    ['game_ended', 13, {}, false],
    ['tavern_upgraded', 13, {}, true],
    ['combat_pairing', 14, {}, true],
    ['coin_cap_snapshot', 20, {}, true],
    ['combat_started', null, {}, false],
  ]) assert.equal(afterTerminalRound({ kind, gameRound, payload }, 12), late, `${kind} ${gameRound}`);
});
