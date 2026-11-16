import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { derive } from '#server/engine/rules/kernel/derive.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { score } from '#server/engine/rules/kernel/effects.mjs';
import { from, until, intersect } from '#server/engine/rules/kernel/windows.mjs';
import { applyImmunity } from '#server/engine/rules/interactions/immunity.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { applyProductionFact } from '#test/server/engine/rules/kit/production-facts.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const at = '2026-11-15T12:00:00.000Z';
const settings = { seed: 20261115, numRuns: 100 };
const eight = arbitrary => fc.array(arbitrary, { minLength: 8, maxLength: 8 });
const windowInput = fc.tuple(fc.integer({ min: 1, max: 100 }), fc.integer({ min: 1, max: 100 }))
  .map(([left, right]) => ({ start: Math.min(left, right), end: Math.max(left, right) }));
const input = fc.record({
  ranks: fc.shuffledSubarray(ids, { minLength: 8, maxLength: 8 }),
  bases: eight(fc.integer({ min: 0, max: 80 })).map(values => values.map(value => value / 4).sort((a, b) => b - a)),
  amounts: eight(fc.integer({ min: -12, max: 12 })),
  counts: eight(fc.integer({ min: 0, max: 7 })),
  adjustments: eight(fc.integer({ min: -20, max: 20 })).map(values => values.map(value => value / 4)),
  gameRound: fc.integer({ min: 1, max: 100 }),
  protection: windowInput,
});
const common = { status: 'released', params: {}, paramsSchema: { type: 'object', additionalProperties: false },
  interactions: { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none',
    copy: 'allowed', symbiosis: 'window' }, present: { catalogKey: 'kernel-property', formKey: null, texts: {} } };

function rulesFor({ amounts, gameRound, protection }) {
  const emitter = defineAnimal({ ...common, key: 'property-emitter', archetype: 'passiveTrigger',
    uses: ['board.minionCount'], interactions: { ...common.interactions, immunity: 'perRecipient' },
    emit(activation, ctx) {
      return { effects: ctx.players.map(({ id }, index) => {
        const observed = ctx.facts.get('board.minionCount', { playerId: id, gameRound });
        assert.equal(observed.state, 'known');
        return score(activation, `quantity-${index}`, id, amounts[index] * observed.value.count / 4,
          { round: gameRound, refs: observed.refs });
      }), needs: [] };
    } });
  const shield = defineAnimal({ ...common, key: 'property-shield', archetype: 'auraInterceptor', uses: [],
    window: () => intersect(from(protection.start), until(protection.end)),
    intercept: { slot: 'immunity', target: activation => activation.instance.subject, apply: applyImmunity } });
  const neutral = defineAnimal({ ...common, key: 'property-neutral', archetype: 'passiveTrigger', uses: [],
    emit: () => ({ effects: [], needs: [] }) });
  return createRuleSet([emitter, shield, neutral], { facts: FACT_DEFINITIONS });
}

function roomFor(data, { id = 'property-room', roundNumber = 2 } = {}) {
  const room = { id, phase: 'playing', games: [],
    players: ids.map(playerId => ({ id: playerId, name: playerId })), meta: { gameNumber: roundNumber, revision: 0, baseScores: [...data.bases] },
    current: { god: {}, records: {
      draft: { ...createDraftRecords(), picks: Object.fromEntries(ids.map((playerId, index) =>
        [playerId, index === 0 ? 'property-emitter' : index === 1 ? 'property-shield' : 'property-neutral'])) },
      declarations: createDeclarationRecords(), facts: createFactRecords(),
      decisions: { ...createDecisionRecords(), scoreAdjustments: Object.fromEntries(ids.map((playerId, index) =>
        [playerId, data.adjustments[index]])) }, receipts: createReceiptRecords(), observations: createObservationRecords(),
    } } };
  let sequence = 0;
  const record = (kind, key, value) => {
    const identity = `property-${roundNumber}-${++sequence}`;
    applyProductionFact(room, { type: 'record_rule_fact', operationId: `record-${identity}`, kind, key, value },
      { isJudge: true, name: 'judge' }, { now: () => at, id: () => identity });
  };
  for (const [index, playerId] of data.ranks.entries()) record('placement.final', { playerId }, { rank: index + 1 });
  for (const [index, playerId] of ids.entries()) record('board.minionCount', { playerId, gameRound: data.gameRound },
    { count: data.counts[index], cannotPlay: false });
  record('game.terminal', { kind: 'rules' }, { gameRound: 100 });
  return room;
}
const semantics = result => ({ effects: result.effects, needs: result.needs, settlement: result.settlement });

// Total stage sums accepted score effects; adjustments and penalties remain separate from skill details.
test('kernel property: eight-player settlement conserves accepted score details and adjustments', () => {
  fc.assert(fc.property(input, data => {
    const ruleSet = rulesFor(data), room = roomFor(data);
    const result = runPipeline({ ruleSet, ...derive(ruleSet, room) });
    assert.equal(result.settlement.state, 'ready');
    assert.equal(result.settlement.results.length, 8);
    for (const row of result.settlement.results) {
      const effects = result.effects.filter(effect => effect.kind === 'score' && effect.recipient === row.playerId);
      const detailTotal = row.trace.reduce((sum, detail) => sum + detail.delta, 0);
      assert.equal(row.skillScore, effects.reduce((sum, effect) => sum + effect.delta, 0));
      assert.equal(row.skillScore, detailTotal);
      assert.equal(row.baseScore, data.bases[data.ranks.indexOf(row.playerId)]);
      assert.equal(row.adjustment, data.adjustments[ids.indexOf(row.playerId)]);
      assert.equal(row.finalScore, row.baseScore + detailTotal + row.adjustment + row.penaltyScore);
    }
  }), settings);
});

// Directed per-recipient skill scores are cancelled only inside the protection window; facts stay unchanged.
test('kernel property: immunity respects inclusive actual-round boundaries without changing factual evidence', () => {
  fc.assert(fc.property(input, fc.integer({ min: 0, max: 2 }), fc.integer({ min: 1, max: 28 }), fc.boolean(),
    (generated, boundary, magnitude, negative) => {
      const gameRound = boundary === 0 ? generated.protection.start
        : boundary === 1 ? generated.protection.end : generated.gameRound;
      const data = { ...generated, gameRound, counts: [...generated.counts], amounts: [...generated.amounts] };
      data.counts[1] = 1;
      data.amounts[1] = negative ? -magnitude : magnitude;
      const ruleSet = rulesFor(data), room = roomFor(data), before = structuredClone(room);
      const derived = derive(ruleSet, room), observed = derived.facts.get('board.minionCount', { playerId: 'B', gameRound });
      const result = runPipeline({ ruleSet, ...derived });
      assert.equal(result.settlement.state, 'ready');
      const effect = result.effects.find(row => row.kind === 'score' && row.recipient === 'B');
      const protectedRound = gameRound >= data.protection.start && gameRound <= data.protection.end;
      assert.equal(effect.delta, protectedRound ? 0 : data.amounts[1] / 4);
      assert.equal(effect.immune === true, protectedRound);
      if (protectedRound) assert.equal(effect.attemptedDelta, data.amounts[1] / 4);
      assert.deepEqual(effect.refs, observed.refs);
      assert.deepEqual(room, before);
    }), settings);
});

// Each derivation reads its own current.records; these definitions have no declared cross-game rule.
test('kernel property: A-B-A derivation and an unrelated archived game cannot contaminate current results', () => {
  fc.assert(fc.property(input, input, (left, right) => {
    const data = { ...left, amounts: [...left.amounts] };
    data.amounts[0] ||= 1;
    const other = { ...right, gameRound: data.gameRound, counts: [...right.counts] };
    other.counts[0] = (data.counts[0] + 1) % 8;
    const ruleSet = rulesFor(data), a = roomFor(data, { id: 'room-A' }), b = roomFor(other, { id: 'room-B' });
    const beforeA = structuredClone(a), beforeB = structuredClone(b);
    const execute = value => runPipeline({ ruleSet, ...derive(ruleSet, value) });
    const expected = semantics(execute(a));
    assert.equal(expected.settlement.state, 'ready');
    const different = execute(b);
    assert.equal(different.settlement.state, 'ready');
    assert.notEqual(different.effects.find(row => row.kind === 'score' && row.recipient === 'A').delta,
      expected.effects.find(row => row.kind === 'score' && row.recipient === 'A').delta);
    assert.deepEqual(semantics(execute(a)), expected);
    const prior = roomFor(other, { id: a.id, roundNumber: 1 }), priorScores = execute(prior);
    assert.equal(priorScores.settlement.state, 'ready');
    const archived = { ...prior.current, number: 1, confirmedAt: at, rankings: [...right.ranks],
      results: priorScores.settlement.results };
    const withHistory = { ...a, games: [archived] }, beforeHistory = structuredClone(withHistory);
    assert.deepEqual(semantics(execute(withHistory)), expected);
    assert.deepEqual(a, beforeA);
    assert.deepEqual(b, beforeB);
    assert.deepEqual(withHistory, beforeHistory);
  }), settings);
});
