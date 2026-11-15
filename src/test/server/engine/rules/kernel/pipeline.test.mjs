import { observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { createRuleSet, KERNEL_PARAMS, animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { derive, deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { readRoomRecords } from '#server/engine/rules/adapters/room-records.mjs';
import { createRoomFacts } from '#server/engine/rules/adapters/room-timeline.mjs';
import { readRoomScoreInputs } from '#server/engine/rules/adapters/room-score-inputs.mjs';
import { runPipeline, SETTLEMENT_PARAMS, SCORE_PIPELINE_STAGES } from '#server/engine/rules/kernel/pipeline.mjs';
import { score, note, constraint, need } from '#server/engine/rules/kernel/effects.mjs';
import { intersect, from, until, whole } from '#server/engine/rules/kernel/windows.mjs';
import elephant from '#server/engine/rules/animals/elephant.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';

const rules = { defineAnimal, derive, deriveScores, readRoomRecords, createRoomFacts, readRoomScoreInputs,
  runPipeline, SETTLEMENT_PARAMS, SCORE_PIPELINE_STAGES, KERNEL_PARAMS, score, note, constraint, need,
  intersect, from, until, whole, animalKeyOf, elephant, bear, turtle, skunk };
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';

// Pure kernel/adapter contract inputs: explicit persisted data exercises the
// boundary, not fabricated reachability. Public action coverage is named below.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const saved = ({ picks = { A: 'elephant' }, godAnimalKey = null, uses = [], physicalPlacements = [...ids], eliminationRounds = {}, decisions = {}, automatic = {}, ...current } = {}, extra = {}) => observationInputRoom({ id: 'pipeline-room', roundNumber: 1,
  players: ids.map(id => ({ id })), god: { id: 'GOD' }, rounds: [],
  current: { records: { decisions: { ...createDecisionRecords(), ...decisions },  declarations: { ...createDeclarationRecords(), uses }, draft: { ...createDraftRecords({ rulesVersion: '1013' }), picks, godAnimalKey },
    facts: { ...createFactRecords(), physicalPlacements, eliminationRounds } }, ...current }, ...extra },
  { scope: { roomId: 'pipeline-room', roomRound: 1, attemptId: null, gameUuid: null }, automatic });
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze); Object.freeze(value);
  }
  return value;
};
const definition = (patch = {}) => rules.defineAnimal({ key: 'elephant', archetype: 'passiveTrigger', status: 'testing',
  uses: [], params: {}, paramsSchema: { type: 'object', additionalProperties: false },
  interactions: { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none', copy: 'allowed', symbiosis: 'window' },
  present: { catalogKey: 'elephant', formKey: null, texts: {} },
  emit: () => ({ effects: [], needs: [] }), ...patch });
const ruleSet = animals => createRuleSet(animals, { facts: FACT_DEFINITIONS, constraints: CONSTRAINT_DEFINITIONS });
function pipeline(input, animals, transform = null) {
  const set = ruleSet(animals), derived = rules.derive(set, input);
  const records = rules.readRoomRecords(input), facts = rules.createRoomFacts(input, { catalog: set.facts });
  const scoreInputs = rules.readRoomScoreInputs(input, { instances: derived.instances, records });
  const args = { ruleSet: set, instances: derived.instances, records, facts, scoreInputs };
  return rules.runPipeline(transform ? transform(args) : args);
}
const person = (result, id = 'A') => result.settlement.preview.find(row => row.playerId === id);
const realElephant = () => {
  assert.equal(typeof rules.elephant?.emit, 'function');
  return rules.elephant;
};

test('pipeline architecture §6 Placement: missing rank → blocked need without final results or fabricated zero', () => {
  const result = pipeline(saved({ physicalPlacements: ['B', null, ...ids.slice(2)] }), [definition()]);
  assert.equal(result.settlement.state, 'blocked');
  assert.equal(result.settlement.results, null);
  const missing = result.needs.find(row => row.query.kind === 'placement.final' && row.query.key.playerId === 'A');
  assert.equal(missing.state, 'unknown');
  assert.equal(result.settlement.preview.some(row => row.playerId === 'A'), false);
});

test('pipeline architecture §6 Placement: duplicate persisted player rank → retain conflict and missing-person needs', () => {
  const result = pipeline(saved({ physicalPlacements: ['A', 'A', ...ids.slice(2)] }), [definition()]);
  assert.equal(result.settlement.state, 'blocked');
  assert.equal(result.needs.some(row => row.query.key.playerId === 'A' && row.state === 'conflict'), true);
  assert.equal(result.needs.some(row => row.query.key.playerId === 'B' && row.state === 'unknown'), true);
});

test('pipeline Placement contract: invalid score table → reject before partial totals', () => {
  for (const baseScores of [[1], [NaN, 7, 6, 5, 4, 3, 2, 1]])
    assert.throws(() => pipeline(saved({}, { baseScores }), [definition()]), TypeError);
});

test('elephant catalog 庇护: native rank eight with unknown death → promotion uses immutable placement without unrelated timing gate', () => {
  const animal = realElephant(), input = saved({ physicalPlacements: [...ids.slice(1), ids[0]] });
  const before = structuredClone(input), result = pipeline(freeze(input), [animal]), row = person(result);
  assert.equal(result.settlement.state, 'ready');
  const expected = result.settlement.preview.find(item => item.rank === row.rank - animal.params.promote).baseScore - row.baseScore;
  assert.equal(row.skillScore, expected);
  assert.equal(result.needs.length, 0);
  assert.equal(result.effects[0].round, null);
  assert.equal(result.effects[0].source.useId, null);
  assert.equal(row.trace[0].effectRound, rules.SETTLEMENT_PARAMS.untimedLegacyRound);
  assert.equal(row.trace[0].requestId, `instance:${result.effects[0].source.instanceId}`);
  assert.deepEqual(input, before);
});

for (const gameRound of [8, 9])
  test(`elephant symbiosis first-game window: confirmed death ${gameRound} → grant boundary is respected`, () => {
    const animal = realElephant(), input = saved({ picks: {}, godAnimalKey: 'elephant', god: {
      boundPlayerId: 'H', effectStartRound: rules.KERNEL_PARAMS.symbiosisFirstRound }, eliminationRounds: { H: gameRound } });
    const result = pipeline(input, [animal]), row = person(result, 'H');
    const expected = gameRound < rules.KERNEL_PARAMS.symbiosisFirstRound ? 0
      : result.settlement.preview.find(item => item.rank === row.rank - animal.params.promote).baseScore - row.baseScore;
    assert.equal(result.settlement.state, 'ready'); assert.equal(row.skillScore, expected);
    assert.equal(row.trace[0].actorType, 'god'); assert.equal(row.trace[0].ownerId, input.god.id);
    assert.equal(row.trace[0].sourceId, 'H');
  });

test('elephant symbiosis window: unknown required death → need remains unknown instead of late-round fallback', () => {
  const result = pipeline(saved({ picks: {}, godAnimalKey: 'elephant', god: {
    boundPlayerId: 'H', effectStartRound: rules.KERNEL_PARAMS.symbiosisFirstRound } }), [realElephant()]);
  assert.equal(result.settlement.state, 'blocked');
  assert.equal(result.needs.some(row => row.query.kind === 'eliminationRound' && row.state === 'unknown'), true);
  assert.deepEqual(result.effects, []);
});

test('pipeline precision contract: fractional effects, base and adjustment → retain full Number precision in every result field', () => {
  const portions = [1 / 3, 1 / 7], adjustment = 1 / 11;
  const animal = definition({ emit: activation => ({ effects: portions.map((delta, index) =>
    rules.score(activation, `portion-${index}`, 'A', delta)), needs: [] }) });
  const result = pipeline(saved({ decisions: { scoreAdjustments: { A: adjustment } } }, { baseScores: ids.map((_id, index) => 1 / (index + 2)) }), [animal]);
  const row = person(result), sum = portions.reduce((value, portion) => value + portion, 0);
  assert.equal(row.skillScore, sum); assert.equal(row.skillDelta, sum); assert.equal(row.adjustment, adjustment);
  assert.equal(row.finalScore, row.baseScore + sum + adjustment);
  assert.equal(row.skillScore !== Math.round(sum * 100) / 100, true);
});

for (const [name, current, expected] of [
  ['scalar map', { adjustments: { A: 1.25 } }, 1.25],
  ['object delta', { adjustments: { A: { delta: 1.25 } } }, 1.25],
  ['object amount', { adjustments: { A: { amount: 1.25 } } }, 1.25],
  ['object adjustment', { adjustments: { A: { adjustment: 1.25 } } }, 1.25],
  ['record array', { adjustments: [{ playerId: 'A', delta: 1.25 }, { playerId: 'A', amount: -0.5 }] }, 0.75],
  ['legacy singular fallback', { adjustment: { A: 1.25 } }, 1.25],
  ['explicit zero', { adjustments: { A: 0 }, adjustment: { A: 9 } }, 0],
]) test(`canonical J adjustment: ${name} cache → explicit numeric ruling has priority`, () => {
  const row = person(pipeline(saved({ ...current, decisions: { scoreAdjustments: { A: expected } } }), [definition()]));
  assert.equal(row.adjustment, expected);
  assert.equal(row.finalScore, row.baseScore + expected);
});

test('canonical J adjustment: unknown player or nonfinite amount → reject instead of silently dropping a ruling', () => {
  for (const adjustments of [{ absent: 1 }, [{ playerId: 'absent', delta: 1 }], { A: Infinity }])
    assert.throws(() => pipeline(saved({ decisions: { scoreAdjustments: adjustments } }), [definition()]), TypeError);
});

test('pipeline Penalty contract: exact supported active penalty with request source → added after skill and adjustment, never into skillScore', () => {
  const params = rules.SETTLEMENT_PARAMS, request = 'real-request';
  const valid = { id: 'valid', playerId: 'A', active: true, requirement: params.penaltyRequirements[0],
    delta: params.penalty, sourceRequestIds: [request] };
  const penalties = [valid, { ...valid, id: 'inactive', active: false }, { ...valid, id: 'unsupported', requirement: 'unknown_rule' },
    { ...valid, id: 'wrong-amount', delta: params.penalty / 2 }, { ...valid, id: 'no-source', sourceRequestIds: [] },
    { ...valid, id: 'different-player', playerId: 'B' }];
  const animal = definition({ emit: activation => ({ effects: [rules.score(activation, 'reward', 'A', 1 / 3)], needs: [] }) });
  const result = pipeline(saved({ automatic: { formalExecutionPenalties: penalties }, decisions: { scoreAdjustments: { A: 1 / 7 } } }), [animal]);
  const row = person(result);
  assert.equal(row.skillScore, 1 / 3); assert.equal(row.penaltyScore, params.penalty);
  assert.equal(row.finalScore, row.baseScore + row.skillScore + row.adjustment + params.penalty);
  assert.equal(row.trace.length, 1); assert.equal(row.trace[0].delta, row.skillScore);
  assert.equal(person(result, 'B').penaltyScore, params.penalty);
  assert.equal(result.stages.indexOf('penalty') > result.stages.indexOf('adjust'), true);
});

test('pipeline deterministic effects: independent emission order and exact replay → stable order, one score per canonical effect', () => {
  const build = rows => definition({ emit: activation => ({ effects: rows.map(([id, delta]) =>
    rules.score(activation, 'observed', 'A', delta, { discriminator: { id, recipient: 'A' } })), needs: [] }) });
  const rows = [['c', 1 / 7], ['a', 1 / 3], ['b', 1 / 11]];
  const first = pipeline(saved(), [build(rows)]), second = pipeline(saved(), [build([...rows.toReversed(), rows[0]])]);
  assert.deepEqual(first.effects, second.effects); assert.deepEqual(first.settlement, second.settlement);
  assert.equal(first.effects.length, rows.length);
  assert.throws(() => pipeline(saved(), [build([...rows, ['a', 2]])]), TypeError);
});

test('pipeline migration contract: active animal without emitter or pending God binding → cannot return ready', () => {
  const unmigrated = pipeline(saved(), [{ key: 'elephant' }]);
  assert.equal(unmigrated.settlement.state, 'partial'); assert.equal(unmigrated.settlement.results, null);
  const pending = pipeline(saved({ picks: {}, godAnimalKey: 'elephant', god: { boundPlayerId: null } }), [definition()]);
  assert.notEqual(pending.settlement.state, 'ready'); assert.equal(pending.settlement.results, null);
});

test('pipeline constraint contract: an unregistered rule → partial state identifies unsupported work', () => {
  const animal = definition({ emit: activation => ({ effects: [rules.constraint(activation, 'command', 'A', 'test.rule')], needs: [] }) });
  const result = pipeline(saved(), [animal]);
  assert.equal(result.settlement.state, 'partial'); assert.equal(result.settlement.results, null);
  assert.equal(result.diagnostics.some(row => row.kind === 'unregisteredConstraint'), true);
  assert.deepEqual(result.stages, rules.SCORE_PIPELINE_STAGES);
});

test('pipeline grant window: factual game end before activation → one inactive note without evaluating irrelevant evidence', () => {
  const animal = definition({ emit: () => { throw new Error('An inactive grant must not ask for declaration evidence'); } });
  const input = saved({ picks: {}, eliminationRounds: { B: 8 },
    godAnimalKey: 'elephant', god: { boundPlayerId: 'H', effectStartRound: rules.KERNEL_PARAMS.symbiosisFirstRound } });
  const result = pipeline(input, [animal]);
  assert.equal(result.settlement.state, 'ready');
  assert.deepEqual(result.needs, []);
  assert.equal(result.effects.length, 1); assert.equal(result.effects[0].kind, 'note');
  assert.equal(result.settlement.trace[0].delta, 0); assert.equal(result.settlement.trace[0].effectRound, 8);
});

test('legacy elephant trace contract: top placement and inactive early death → explanation uses terminal display round without inventing a fact', () => {
  const top = pipeline(saved({ eliminationRounds: { B: 12 } }), [realElephant()]);
  assert.equal(person(top).skillScore, 0); assert.equal(top.effects[0].round, null);
  assert.equal(top.settlement.trace[0].effectRound, 12);
  const early = pipeline(saved({ picks: {}, eliminationRounds: { B: 12, H: 8 },
    godAnimalKey: 'elephant', god: { boundPlayerId: 'H', effectStartRound: rules.KERNEL_PARAMS.symbiosisFirstRound } }), [realElephant()]);
  assert.equal(person(early, 'H').skillScore, 0); assert.equal(early.effects[0].round, 8);
  assert.equal(early.settlement.trace[0].effectRound, 12);
});

test('pipeline Need contract: duplicate query with conflict and separate evidence → one conflict preserving both sources and gate audiences', () => {
  // Pure need-algebra outcomes deliberately exercise merging; no room evidence
  // or claim of reachable competing factual states is fabricated here.
  const animal = definition({ emit(activation) {
    const query = { kind: 'eliminationRound', key: { playerId: 'A' } };
    return { effects: [], needs: [
      rules.need(activation, { state: 'unknown', source: 'first', refs: [{ kind: 'eliminationRound', identity: { id: 'first' } }] }, query),
      rules.need(activation, { state: 'conflict', source: 'second', refs: [{ kind: 'eliminationRound', identity: { id: 'second' } }] },
        { ...query, audience: ['owner'], blocks: ['playing->settlement'] }),
    ] };
  } });
  const result = pipeline(saved(), [animal]);
  assert.equal(result.needs.length, 1); assert.equal(result.needs[0].state, 'conflict');
  assert.deepEqual(result.needs[0].refs.map(ref => ref.identity.id), ['first', 'second']);
  assert.deepEqual(result.needs[0].audience, ['judge', 'owner']);
  assert.deepEqual(result.needs[0].blocks, ['playing->settlement', 'settlement->committed']);
  assert.equal(result.settlement.state, 'blocked'); assert.deepEqual(result.effects, []);
});

test('pipeline refs/trace contract: FactRefs and external trace fields → retain canonical origin and compatibility identity', () => {
  const external = { immune: true, attemptedDelta: 1, turtleAdjusted: true, reflected: true, originalDelta: -1,
    reflectedByRequestIds: ['reflector'], duckBindings: ['pair'], combatEventId: 'kill', battleReportId: 'battle',
    reflectionReward: true, reflectedRequestId: 'reflected-use', reflectedPlayerId: 'B', nonScoreReflection: true, finalAveragingReward: true };
  const animal = definition({ uses: ['placement.final'], emit(activation, ctx) {
    const fact = ctx.placement.rankOf(activation.instance.subject);
    return { effects: [rules.score(activation, 'fact-source', activation.instance.subject, 0,
      { refs: [...fact.refs, { kind: 'battle.result', identity: { reportId: 'battle' }, source: 'human' }],
        round: 9, displayRound: null, ...Object.fromEntries(Object.entries(external).filter(([key]) => key !== 'battleReportId')) })], needs: [] };
  } });
  const passive = { id: 'legacy-passive', status: 'approved', reviewAuthority: 'human', abilityRef: { playerId: 'A', ownerId: 'A', actorType: 'player', animalKey: 'elephant' } };
  const result = pipeline(saved({ decisions: { declarationReviews: [passive] } }), [animal]), effect = result.effects[0], trace = person(result).trace[0];
  assert.equal(effect.refs[0].kind, 'placement.final'); assert.deepEqual(effect.refs[0].identity, { playerId: 'A' });
  assert.equal(effect.source.useId, null); assert.equal(effect.source.legacyRequestId, passive.id);
  assert.equal(trace.requestId, passive.id); assert.equal(trace.animalKey, animal.key);
  assert.equal(Object.hasOwn(trace, 'roleId'), false); assert.equal(trace.sourceId, 'A'); assert.equal(trace.playerId, 'A');
  assert.equal(effect.round, 9); assert.equal(trace.effectRound, rules.SETTLEMENT_PARAMS.untimedLegacyRound);
  assert.equal(Object.hasOwn(trace, 'displayRound'), false);
  for (const [key, value] of Object.entries(external)) assert.deepEqual(trace[key], value);
  assert.deepEqual(Object.keys(person(result)).sort(), ['playerId', 'rank', 'baseScore', 'skillScore', 'skillDelta',
    'adjustment', 'penaltyScore', 'finalScore', 'note', 'trace'].sort());
  assert.throws(() => effect.refs.push({}), TypeError); assert.throws(() => trace.duckBindings.push('changed'), TypeError);
});

test('pipeline window evidence: judge-approved untimed hit belongs to this request → bounded grant scores without inventing an actual round', () => {
  const ref = { kind: 'damage', source: 'human', visibility: 'judge',
    identity: { reportId: 'hit', requestId: 'god-passive' }, key: { reportId: 'hit' },
    qualification: { judgeApproved: true, timing: 'request_window', damageProvided: false } };
  const input = saved({ picks: {}, eliminationRounds: { B: 20 }, godAnimalKey: 'elephant', god: { boundPlayerId: 'A', effectStartRound: rules.KERNEL_PARAMS.symbiosisFirstRound }, decisions: { declarationReviews: [{ id: 'god-passive', status: 'approved', reviewAuthority: 'human', abilityRef: { playerId: 'A', actorType: 'god', ownerId: 'GOD', animalKey: 'elephant' } }] } });
  const animal = proof => definition({ emit(activation) {
    return { effects: [rules.score(activation, 'qualified-hit', 'C', -1,
      { timing: 'request_window', refs: [proof] })], needs: [] };
  } });
  const before = structuredClone(input), result = pipeline(input, [animal(ref)]);
  assert.equal(result.settlement.state, 'ready'); assert.deepEqual(result.needs, []);
  assert.equal(person(result, 'C').skillScore, -1); assert.equal(result.effects[0].round, null);
  assert.equal(person(result, 'C').trace[0].effectRound, rules.SETTLEMENT_PARAMS.untimedLegacyRound);
  assert.deepEqual(input, before);
  for (const proof of [{ ...ref, identity: { requestId: 'another-use' } },
    { ...ref, qualification: { ...ref.qualification, judgeApproved: false } },
    { ...ref, qualification: { ...ref.qualification, timing: 'recorded' } }])
    assert.throws(() => pipeline(input, [animal(proof)]), TypeError);
});

test('pipeline source contract: emitter forged source or unknown recipient → reject invalid ownership and dropped scores', () => {
  const forged = definition({ emit: activation => ({ effects: [{ ...rules.score(activation, 'source', 'A', 1),
    source: { ...rules.score(activation, 'source', 'A', 1).source, subjectId: 'B' } }], needs: [] }) });
  assert.throws(() => pipeline(saved(), [forged]), TypeError);
  const absent = definition({ emit: activation => ({ effects: [rules.score(activation, 'absent', 'not-in-roster', 1)], needs: [] }) });
  assert.throws(() => pipeline(saved(), [absent]), TypeError);
});

test('pipeline effect-kind contract: a malformed note carrying a nonzero score → rejected instead of changing final totals', () => {
  const animal = definition({ emit: activation => ({ effects: [{ ...rules.note(activation, 'explanation'),
    delta: 1, tags: ['directed'] }], needs: [] }) });
  assert.throws(() => pipeline(saved(), [animal]), TypeError);
});

test('animal context capabilities: undeclared fact or timeline helper dependency → rejected through the same restricted reader', () => {
  for (const read of [ctx => ctx.facts.get('placement.final', { playerId: 'A' }), ctx => ctx.placement.rankOf('A'),
    ctx => ctx.timeline.eliminationRound('A'), ctx => ctx.timeline.finalRound()]) {
    const animal = definition({ emit(_activation, ctx) { read(ctx); return { effects: [], needs: [] }; } });
    assert.throws(() => pipeline(saved(), [animal]), RangeError);
  }
});

test('animal context immutability: declarations, binding and nested decisions → mutation cannot change room or subsequent derivation', () => {
  const target = { id: 'passive', status: 'approved', reviewAuthority: 'human', abilityRef: { playerId: 'A', ownerId: 'A', actorType: 'player', animalKey: 'elephant' } };
  const animal = definition({ emit(_activation, ctx) {
    assert.throws(() => ctx.declarations.push({}), TypeError);
    assert.throws(() => ctx.players.push({ id: 'extra' }), TypeError);
    assert.equal(ctx.decisions.some(row => row.kind === 'adjustment'), false);
    return { effects: [], needs: [] };
  } });
  const input = saved({ decisions: { declarationReviews: [target], scoreAdjustments: { B: 1 } } }), before = structuredClone(input);
  const first = pipeline(input, [animal]), second = pipeline(input, [animal]);
  assert.deepEqual(first, second); assert.deepEqual(input, before);
});

test('pipeline §2.3 effective window: inclusive endpoints score; outside rounds become notes; missing timing requests evidence', () => {
  for (const [round, expectedKind, expectedDelta] of [[8, 'note', 0], [9, 'score', 1], [10, 'score', 1], [11, 'note', 0], [null, null, 0]]) {
    const animal = definition({ window: () => rules.intersect(rules.from(9), rules.until(10)),
      emit: activation => ({ effects: [rules.score(activation, 'window', 'A', 1, { round })], needs: [] }) });
    const result = pipeline(saved(), [animal]);
    assert.equal(result.effects[0]?.kind ?? null, expectedKind);
    assert.equal(result.effects[0]?.delta ?? 0, expectedDelta);
    assert.equal(result.settlement.state, round == null ? 'blocked' : 'ready');
    assert.equal(result.needs.some(row => row.reason === 'effect_round_missing'), round == null);
  }
});

test('pipeline lifecycle contracts: window and resolution callbacks → immutable activation with explicit not-applicable outcome', () => {
  const animal = definition({ key: 'mouse', archetype: 'declaredDeferredTarget',
    present: { catalogKey: 'mouse', formKey: 'target', texts: {} },
    declare: { stages: ['pre'], charges: 1, schema: { type: 'object' } }, window(activation) {
    assert.throws(() => { activation.instance.subject = 'B'; }, TypeError);
    assert.throws(() => { activation.window.from = 99; }, TypeError);
    return rules.whole();
  }, resolve(activation) {
    assert.throws(() => { activation.source.useId = 'fake'; }, TypeError);
    return { state: 'notApplicable', reason: 'kernel-test', refs: [] };
  }, emit() { assert.fail('notApplicable resolution cannot emit effects'); } });
  const input = saved({ picks: { A: 'mouse' }, uses: [submittedUse({ id: 'active', playerId: 'A', animalKey: 'mouse', payload: { targetId: 'B' } })], decisions: { declarationReviews: [{ id: 'active', status: 'approved', reviewAuthority: 'human' }] } });
  const result = pipeline(input, [animal]);
  assert.equal(result.settlement.state, 'ready'); assert.deepEqual(result.effects, []);
});

test('passive context provenance: own Panda ruling alias → available to its instance without sharing another passive request', () => {
  const passive = playerId => ({ id: `passive-${playerId}`, status: 'approved', reviewAuthority: 'human',
    abilityRef: { playerId, ownerId: playerId, actorType: 'player', animalKey: 'panda' }, payload: { simultaneousPlayerIds: ['C'] } });
  const animal = definition({ key: 'panda', present: { catalogKey: 'panda', formKey: null, texts: {} },
    emit(activation, ctx) {
      assert.deepEqual(ctx.resolutions.map(row => row.useId), [`passive-${activation.instance.subject}`]);
      assert.deepEqual(ctx.decisions.filter(row => row.kind === 'pandaRuling').map(row => row.useId), [`passive-${activation.instance.subject}`]);
      return { effects: [], needs: [] };
    } });
  const result = pipeline(saved({ picks: { A: 'panda', B: 'panda' }, decisions: { declarationReviews: [passive('A'), passive('B')] } }), [animal]);
  assert.equal(result.settlement.state, 'ready');
});

test('public deriveScores contract: full kernel adapter wiring → same scores, needs, refs and immutable inputs as explicit pipeline', () => {
  const set = ruleSet([realElephant()]), input = freeze(saved({ physicalPlacements: [...ids.slice(1), ids[0]] }));
  const result = rules.deriveScores(set, input), explicit = pipeline(input, [realElephant()]);
  assert.deepEqual(result.effects, explicit.effects); assert.deepEqual(result.settlement, explicit.settlement);
  assert.deepEqual(result.needs, explicit.needs); assert.equal(result.scoreInputs.activationInputs[0].use, null);
});

test('public elephant pipeline: draft/start/rank actions → native effect keeps real legacy passive alias and no fabricated use', () => {
  const g = publicCombatGame({ picks: { 0: 'elephant' } }); g.start(); g.rankings([...g.ids.slice(1), g.ids[0]]);
  const animal = realElephant();
  // Other selected animals are explicit neutral kernel definitions here; this
  // verifies pipeline wiring rather than claiming their rules are migrated.
  // The God's borrowed ability is a real second instance; give it a neutral
  // definition too, otherwise the kernel correctly reports it as unmigrated.
  const godRole = rules.animalKeyOf(g.room().current.records.draft.godAnimalKey);
  const selected = [...new Set([...Object.values(g.room().current.records.draft.picks).map(value => rules.animalKeyOf(value)),
    ...(godRole ? [godRole] : [])])];
  const animals = selected.map(key => key === animal.key ? animal : definition({ key, present: { catalogKey: key, formKey: null, texts: {} } }));
  const before = structuredClone(g.room()), result = pipeline(g.room(), animals), target = person(result, g.ids[0]);
  // A passive grant has no fabricated skills[] row; its projected instance root is
  // the real request identity (table B: skills[].automatic deleted, projection kept).
  const passive = Object.values(g.room().current.ruleProjection?.executionStates ?? {})
    .find(row => row.animalKey === 'elephant' && row.origin === 'native');
  assert.equal(result.settlement.state, 'ready');
  assert.equal(target.skillScore, result.settlement.preview.find(row => row.rank === target.rank - animal.params.promote).baseScore - target.baseScore);
  assert.equal(target.trace[0].requestId, `instance:${passive.instanceId}`); assert.equal(result.effects[0].source.useId, null);
  assert.deepEqual(g.room(), before);
});

test('interceptor pipeline §3.6: pure aura without emit → ready and one no-trigger note per inactive calculation, never unmigrated', () => {
  const input = saved({ picks: { A: 'bear', B: 'turtle' } });
  const result = pipeline(input, [rules.bear, rules.turtle]);
  assert.equal(result.settlement.state, 'ready'); assert.deepEqual(result.diagnostics, []);
  const notes = result.effects.filter(effect => effect.key.includes('interceptor.no-trigger'));
  assert.equal(notes.length, 2); assert.ok(notes.every(effect => effect.kind === 'note' && effect.delta === 0));
  assert.deepEqual(new Set(notes.map(effect => effect.source.animalKey)), new Set(['bear', 'turtle']));
});

test('interceptor pipeline causal timing: primary query inherited by bounded reflection → ready with original dependency owner and subject reward', () => {
  const animal = definition({ uses: ['eliminationRound'], interactions: {
    targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore', armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  emit: activation => ({ effects: [rules.score(activation, 'timed-share', 'A', 2, { round: null,
    eventTime: { possibleWindow: rules.whole(), query: { kind: 'eliminationRound', key: { playerId: 'A' } } } })], needs: [] }) });
  const input = saved({ eliminationRounds: { A: 10 }, godAnimalKey: 'skunk', god: {
    boundPlayerId: 'B', effectStartRound: rules.KERNEL_PARAMS.symbiosisFirstRound }, uses: [submittedUse({ id: 'god-reflection', actorType: 'god', ownerId: 'GOD', playerId: 'B', animalKey: 'skunk', payload: { targetId: 'A' } })], decisions: { declarationReviews: [{ id: 'god-reflection', status: 'approved', reviewAuthority: 'human' }] } });
  const result = pipeline(input, [animal, rules.skunk]);
  assert.equal(result.settlement.state, 'ready'); assert.equal(person(result).skillScore, -2);
  assert.equal(person(result, 'B').skillScore, -1);
  const primary = result.effects.find(effect => effect.source.animalKey === 'elephant');
  const reward = result.effects.find(effect => effect.tags.includes('derived'));
  assert.equal(reward.parentEffectKey, primary.key);
  assert.equal(reward.eventTime.sourceInstanceId, primary.source.instanceId);
  assert.deepEqual(reward.eventTime.query, primary.eventTime.query);
  assert.equal(reward.source.ownerId, 'GOD'); assert.equal(reward.source.subjectId, 'B'); assert.equal(reward.round, null);
});

test('interceptor pipeline source capability: primary cannot impersonate another ability event-time dependency', () => {
  const animal = definition({ emit: activation => ({ effects: [rules.score(activation, 'forged-time', 'A', 2, {
    eventTime: { possibleWindow: rules.whole(), query: { kind: 'game.terminal', key: { kind: 'rules' } }, sourceInstanceId: 'forged' },
  })], needs: [] }) });
  assert.throws(() => pipeline(saved(), [animal]), /declared fact dependency/);
});
