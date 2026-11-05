import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyIdFor } from '#server/engine/rules/index.mjs';
import { legacyGrantsProjection, candidateGrantsProjection } from '#scripts/dev/rules/grants-projection.mjs';
import { compareOutcome } from '#scripts/dev/rules/comparison.mjs';

// Persisted records are the adapter input contract (checklist 1.4); no effect cache is assembled.
function room(deathRounds = []) {
  return { id: 'strict-shadow', workflowVersion: 2, roundNumber: 2,
    players: [{ id: 'A' }, { id: 'B' }], current: { rulesVersion: '1013',
      picks: { A: legacyIdFor('deer'), B: legacyIdFor('deer') }, rankings: [],
      eliminationRounds: {}, skills: [], combatEvents: deathRounds.map((gameRound, index) => ({
        id: `manual-${index}`, killerId: 'B', victimId: 'A', gameRound,
        lethal: true, directRecorded: true, recordedBy: { role: 'judge' },
      })) } };
}

test('grants shadow §1.4: absent elimination → explicit unknown in public-query comparison', () => {
  const input = room(), before = structuredClone(input);
  const expected = legacyGrantsProjection(input), actual = candidateGrantsProjection(input);
  assert.deepEqual(actual.strictEliminations?.find(row => row.playerId === 'A')?.round,
    { state: 'unknown', value: null });
  assert.equal(compareOutcome({ kind: 'grants', output: expected }, { output: actual }, 'grants').equal, true);
  assert.deepEqual(input, before);
});

test('grants shadow D4: late earlier death → both public queries use earliest; old first-record output remains detectably different', () => {
  const input = room([10, 7]);
  const expected = legacyGrantsProjection(input), actual = candidateGrantsProjection(input);
  assert.deepEqual(actual.eliminations, expected.eliminations);
  assert.equal(compareOutcome({ kind: 'grants', output: expected }, { output: actual }, 'grants').equal, true);
  assert.deepEqual(actual.strictEliminations?.find(row => row.playerId === 'A')?.round,
    { state: 'known', value: 7 });
  const frozenOld = structuredClone(expected);
  frozenOld.strictEliminations.find(row => row.playerId === 'A').round = { state: 'known', value: 10 };
  assert.equal(compareOutcome({ kind: 'grants', output: frozenOld }, { output: actual }, 'grants').equal, false);
  assert.deepEqual(candidateGrantsProjection(room([7, 10])).strictEliminations, actual.strictEliminations);
});
