import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { factDefinitions } from '#server/engine/rules/facts/definitions.mjs';

const catalogUrl = import.meta.resolve('#server/engine/rules/facts/catalog.mjs');
const definitionsUrl = import.meta.resolve('#server/engine/rules/facts/definitions.mjs');
const automaticUrl = import.meta.resolve('#server/engine/rules/automatic-observations.mjs');
const roomBuilderUrl = import.meta.resolve('#test/server/support/room-builder.mjs');
// Facts registered before 2026-11-21 keep their order; a new fact is appended, so this list never needs to grow.
const originalKinds = ['placement.final', 'eliminationRound', 'kill', 'damage', 'battle.result', 'opponent.actual',
  'board.recruitStart', 'armor.initial', 'armor.terminal', 'survival.killable', 'tribe.count', 'tavern.upgrade',
  'tavern.affordability', 'minion.play', 'darkGift.count', 'board.minionCount', 'game.terminal', 'kill.coverage',
  'battle.courage', 'kill.cause', 'kill.first', 'execution.confirmed', 'game.clock', 'opponent.next',
  'darkGift.total', 'board.combatStart'];

function isolated(script, args) {
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', script, ...args],
    { encoding: 'utf8', cwd: process.cwd(), windowsHide: true });
  assert.equal(child.status, 0, child.error?.message ?? child.stderr);
  return JSON.parse(child.stdout);
}

test('fact definitions preserve the original catalog order, frozen array and static module identities', async () => {
  assert.deepEqual(FACT_DEFINITIONS.slice(0, originalKinds.length).map(fact => fact.kind), originalKinds);
  assert.equal(new Set(FACT_DEFINITIONS.map(fact => fact.kind)).size, FACT_DEFINITIONS.length);
  assert.equal(factDefinitions(), FACT_DEFINITIONS);
  assert.equal(factDefinitions(), factDefinitions());
  assert.equal(Object.isFrozen(FACT_DEFINITIONS), true);
  for (const fact of FACT_DEFINITIONS) {
    assert.equal(isolated(`
      const fact = (await import(process.argv[1])).default;
      const { factDefinitions } = await import(process.argv[2]);
      process.stdout.write(JSON.stringify(factDefinitions().includes(fact)));
    `, [fact.sourceModule, definitionsUrl]), true);
    assert.equal(Object.isFrozen(fact), true);
  }
});

// A child begins with this definition alone: the parent's warmed module cache
// cannot hide the kill-coverage -> automatic extraction -> catalog cycle.
for (const fact of FACT_DEFINITIONS) {
  test(`fact cold entry ${fact.kind}: independent import retains the one catalog definition`, () => {
    const kind = isolated(`
      import assert from 'node:assert/strict';
      const fact = (await import(process.argv[1])).default;
      const { factDefinitions } = await import(process.argv[2]);
      const { FACT_DEFINITIONS } = await import(process.argv[3]);
      assert.equal(factDefinitions(), FACT_DEFINITIONS);
      assert.equal(factDefinitions(), factDefinitions());
      assert.equal(FACT_DEFINITIONS.find(row => row.kind === fact.kind), fact);
      process.stdout.write(JSON.stringify(fact.kind));
    `, [fact.sourceModule, definitionsUrl, catalogUrl]);
    assert.equal(kind, fact.kind);
  });
}

for (const [first, second] of [[automaticUrl, catalogUrl], [catalogUrl, automaticUrl]]) {
  test(`fact loading ${first === automaticUrl ? 'automatic then catalog' : 'catalog then automatic'}: static facts, no animals`, () => {
    const result = isolated(`
      import assert from 'node:assert/strict';
      import { registerHooks } from 'node:module';
      const facts = new Set(), animals = new Set();
      registerHooks({ load(url, context, next) {
        if (url.includes('/rules/facts/')) facts.add(url);
        if (url.includes('/rules/animals/')) animals.add(url);
        return next(url, context);
      } });
      await import(process.argv[1]);
      await import(process.argv[2]);
      const { factDefinitions } = await import(process.argv[3]);
      const { FACT_DEFINITIONS } = await import(process.argv[4]);
      const { extractAutomaticFactPool } = await import(process.argv[5]);
      assert.equal(factDefinitions(), FACT_DEFINITIONS);
      assert.equal(factDefinitions(), factDefinitions());
      assert.equal(Object.isFrozen(FACT_DEFINITIONS), true);
      for (const fact of FACT_DEFINITIONS) {
        assert.ok(facts.has(fact.sourceModule), fact.kind);
        assert.equal((await import(fact.sourceModule)).default, fact);
      }
      assert.deepEqual([...animals], []);
      const { buildRoom } = await import(process.argv[6]);
      const room = buildRoom({ id: 'empty-catalog' });
      const snapshot = { digest: 'empty', contextRevision: 0, sourceWatermarks: {}, sources: [] };
      const pool = extractAutomaticFactPool(room, snapshot);
      assert.deepEqual(pool, { scope: { roomId: 'empty-catalog', roomRound: 1, attemptId: null, gameUuid: null },
        snapshotDigest: 'empty', contextRevision: 0, sourceWatermarks: {}, facts: [] });
      process.stdout.write(JSON.stringify({ kinds: FACT_DEFINITIONS.map(fact => fact.kind), animals: [...animals] }));
    `, [first, second, definitionsUrl, catalogUrl, automaticUrl, roomBuilderUrl]);
    assert.deepEqual(result, { kinds: FACT_DEFINITIONS.map(fact => fact.kind), animals: [] });
  });
}
