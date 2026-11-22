import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Replaying a frozen baseline must not even load a planner or generation entry point.
registerHooks({ resolve(specifier, context, nextResolve) {
  const resolved = nextResolve(specifier, context);
  if (/\/tournament\/demo(?:[-.]|\/)|\/replay\/(?:generate|coverage-plans)\.mjs$/.test(resolved.url))
    throw new Error(`Planner forbidden during frozen replay: ${resolved.url}`);
  return resolved;
} });
const { replaySample, coverageOf, frozenCoreHash } = await import('./harness.mjs');

/** One frozen sample per test file, so the runner replays the samples in parallel. */
export function replaySampleTest(name) {
  test(`production command replay ${name}: all games, score items, trace and actual effects`, async () => {
    const sample = JSON.parse(await readFile(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
    assert.equal(sample.name, name);
    const result = replaySample(sample);
    assert.equal(frozenCoreHash(sample), sample.frozenCoreSha256, 'Frozen command/output core was edited');
    assert.deepEqual(coverageOf([sample]).animals, sample.covers.animals);
    assert.deepEqual(coverageOf([sample]).policies, sample.covers.policyValuesOnTriggeredSources);
    assert.equal(result.actual.phase, 'finished');
    assert.equal(result.actual.games.length, 3);
    assert.equal(sample.assignments.length, 3, 'All game draws must be explicitly frozen');
    for (const game of sample.assignments) {
      assert.equal(game.players.length, 8);
      assert.equal(new Set(game.players.map(row => row.playerId)).size, 8);
      assert.ok(game.players.every(row => row.animalKey));
      assert.ok(game.god.animalKey);
    }
    for (const game of result.actual.games) {
      assert.equal(game.results.length, 8);
      assert.ok(game.results.every(row => Number.isFinite(row.finalScore)));
      for (const row of game.results) {
        for (const key of ['rank', 'baseScore', 'skillScore', 'skillDelta', 'adjustment', 'penaltyScore', 'finalScore'])
          assert.ok(Object.hasOwn(row, key), `Missing frozen score item ${key}`);
      }
    }
  });
}
