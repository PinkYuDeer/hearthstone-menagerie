import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { runLegacyScenario } from '#test/server/engine/rules/kit/legacy-scenario.mjs';

const directory = new URL('../fixtures/scenarios/', import.meta.url);
const at = (object, path) => path.split('.').reduce((value, key) => value?.[key], object);
for (const filename of (await readdir(directory)).filter(name => name.endsWith('.json')).sort()) {
  const scenario = JSON.parse(await readFile(new URL(filename, directory), 'utf8'));
  test(`${scenario.ruleSource}: ${scenario.id} — ${scenario.behavior}`, () => {
    const checkpoints = runLegacyScenario(scenario);
    for (const checkpoint of checkpoints) {
      assert.ok(Object.keys(checkpoint.expected).length > 0, `${checkpoint.id} has explicit rule expectations`);
      for (const [path, expected] of Object.entries(checkpoint.expected)) {
        const actual = at(checkpoint.value, path);
        const context = `${scenario.id}/${checkpoint.id}: ${path}`;
        if (typeof expected === 'number') assert.ok(typeof actual === 'number' && Math.abs(actual - expected) < 1e-10,
          `${context}: expected ${expected}, received ${actual}`);
        else assert.deepEqual(actual, expected, context);
      }
    }
  });
}
