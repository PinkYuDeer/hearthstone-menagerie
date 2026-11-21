import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveScores, createRuleSet, FACT_DEFINITIONS } from '#server/engine/rules/index.mjs';
import { settlementWriteback } from '#server/engine/room/projection.mjs';
import deer from '#server/engine/rules/animals/deer.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { stored, withStored } from '#test/server/support/room-builder.mjs';

// Public settlement projection → room write-back shape. Source: beta-new-engine-20261107 stage 08 cutover
// step 1 missing interface (old write in tournament.calculateSkillResults).
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const ruleSet = createRuleSet([deer], { facts: FACT_DEFINITIONS });
const base = () => scenario({ id: 'settlement-writeback', matchRound: 2 }).players(ids).rankings(ids);
const evaluate = builder => { const room = builder.build(ruleSet).room; return { room, derivation: deriveScores(ruleSet, room) }; };

test('settlement write-back: preview results and trace → skillResults/skillTrace, god row absent without god', () => {
  const { room, derivation } = evaluate(base());
  const written = settlementWriteback(room, derivation);
  assert.equal(written.skillResults.length, 8);
  assert.deepEqual(written.skillResults.map(row => row.playerId), ids);
  assert.equal(written.skillTrace.length, derivation.settlement.trace.length);
  for (const row of written.skillResults) {
    assert.equal(row.finalScore, row.baseScore + row.skillScore + row.adjustment + row.penaltyScore);
    assert.equal(row.skillDelta, row.skillScore);
    assert.ok(Array.isArray(row.trace));
  }
  assert.equal(written.godResult, null);
});

test('settlement write-back: bound god row copies the bound player result; automatic god keeps a base row', () => {
  const bound = base().god('deer', { bind: 'A' }), first = evaluate(bound);
  const written = settlementWriteback(first.room, first.derivation);
  assert.equal(written.godResult.kind, 'god');
  assert.equal(written.godResult.playerId, 'god');
  assert.equal(written.godResult.animalKey, undefined);
  assert.equal(written.godResult.boundPlayerId, 'A');
  assert.equal(written.godResult.finalScore, written.skillResults[0].finalScore);
  const automaticRoom = withStored(first.room, { god: { ...stored(first.room).god, automatic: true } });
  const automatic = settlementWriteback(automaticRoom, deriveScores(ruleSet, automaticRoom));
  assert.equal(automatic.godResult.automatic, true);
  assert.equal(automatic.godResult.rank, null);
  assert.equal(automatic.godResult.finalScore, 0);
});

test('settlement write-back: unknown player or non-finite score → rejected without partial output', () => {
  const { room, derivation } = evaluate(base());
  assert.throws(() => settlementWriteback(room, { settlement: { preview: [{ playerId: 'outside', rank: 1,
    baseScore: 9, skillScore: 0, adjustment: 0, penaltyScore: 0, finalScore: 9, trace: [] }], trace: [] } }),
    /player missing from room/);
  assert.throws(() => settlementWriteback(room, { settlement: { preview: [{ playerId: 'A', rank: 1,
    baseScore: Number.NaN, skillScore: 0, adjustment: 0, penaltyScore: 0, finalScore: 9, trace: [] }], trace: [] } }),
    /must be finite/);
  assert.throws(() => settlementWriteback(room, null), /Settlement derivation required/);
  assert.equal(Object.isFrozen(settlementWriteback(room, derivation).skillResults), true);
});
