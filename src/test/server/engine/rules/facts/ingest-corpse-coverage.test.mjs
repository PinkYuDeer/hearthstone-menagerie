import test from 'node:test';
import assert from 'node:assert/strict';
import { at } from '#server/engine/rules/shared/windows.mjs';
import { roomFacts } from '#test/server/support/opponent-facts.mjs';
import { extractionScenario } from '#test/server/support/extraction.mjs';
import { result, board, capture, apply, key, coverage } from '#test/server/support/ingest-cases/ingest-corpse-coverage.mjs';

const setup = () => extractionScenario('deer-playing');

for (const metric of ['damage', 'kills']) test(`R1.5 corpse ${metric}: same-source next recruitment closes only the real local player's range`, () => {
  const s = setup(); apply(s);
  const facts = roomFacts(s), proof = coverage(s, metric);
  assert.equal(proof.state, 'known');
  assert.equal(proof.value.noTrigger, true);
  assert.equal(proof.value.notApplicable, true);
  const refs = proof.refs.flatMap(row => row.evidenceRefs ?? []);
  assert.ok(refs.some(ref => ref.seq === 2));
  assert.ok(refs.some(ref => ref.seq === 5));
  assert.ok(refs.some(ref => ref.seq === 8));
  assert.equal(facts.get('kill.coverage', key(s, metric)).state, 'known');
  assert.equal(coverage(s, metric, 3).state, 'unknown');
  assert.equal(facts.observe('damage', at(4)).items.length, 0);
  assert.equal(facts.observe('kill', at(4)).items.length, 0);
  for (const requestId of ['native-use', 'copy-use', 'symbiosis-use'])
    assert.deepEqual(facts.restrict(['kill.coverage'], { requestId })
      .get('kill.coverage', { ...key(s, metric), requestId }), facts.get('kill.coverage', key(s, metric)));
});

test('R1.5 corpse closure: absent, cross-source, late, interrupted or contradictory recruitment does not close a range', () => {
  const wrong = board(); wrong.payload.players[3].health = 30;
  const cases = [
    [capture([result()], [])], [capture([], [board()], { actual: false })],
    [capture([result()], []), capture([], [board()], { actual: false })],
    [capture([result()], [{ ...board(), gameRound: 6 }])], [capture([result()], [{ ...board(), seq: 4 }])],
    [capture([result()], [board()], { interrupted: true })],
    [capture([result()], [board()], { sourceContext: { intervalId: null } })],
    [capture([result(), { seq: 6, section: 'players', value: { playerId: 1, health: 30 },
      sourceContext: { intervalId: 'different-middle' } }])], [capture([result()], [wrong])],
    [capture(), capture([result()], [], { health: 30 })],
  ];
  for (const captures of cases) {
    const s = setup();
    apply(s, captures);
    for (const metric of ['damage', 'kills']) {
      assert.notEqual(coverage(s, metric).state, 'known', JSON.stringify(captures));
      assert.notEqual(roomFacts(s).get('kill.coverage', key(s, metric)).state, 'known');
    }
  }
});
