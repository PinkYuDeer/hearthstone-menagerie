/** Eight executable animal contracts; all nine interaction entries must execute.
 * Source: architecture §15.6 / test-writing-rules §N, 1013/v2, 2026-11-03. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';

export const ANIMAL_CONTRACTS = Object.freeze(['determinism', 'factOrder', 'replay', 'missingEvidence',
  'capabilities', 'interactions', 'privacy', 'withdrawal']);
export const INTERACTION_CASES = Object.freeze(['bear', 'turtle', 'skunk1', 'skunk2', 'skunk3',
  'copy', 'god8', 'god9', 'godLater']);
const data = value => {
  if (Array.isArray(value)) return value.map(data);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .filter(key => !['label', 'note'].includes(key)).map(key => [key, data(value[key])]));
  return value;
};
const sorted = rows => (rows ?? []).map(data).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));

/** Keeps stable identities and numerical provenance; D1 display wording is excluded. */
export function animalSemantics(result) {
  return data({ effects: sorted(result.effects), needs: sorted(result.needs),
    obligations: sorted(result.obligations), diagnostics: sorted(result.diagnostics),
    settlement: result.settlement && { state: result.settlement.state, results: sorted(result.settlement.results),
      preview: sorted(result.settlement.preview), trace: sorted(result.settlement.trace) } });
}

function expectResult(result, expected, label) {
  assert.ok(typeof expected === 'function' || expected && typeof expected === 'object', `${label}: an explicit expectation is required`);
  if (typeof expected === 'function') { expected(result); return; }
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'results') {
      const actual = result.settlement?.results;
      assert.ok(Array.isArray(actual), `${label}: settlement results must be ready`);
      for (const [playerId, fields] of Object.entries(value)) {
        const row = actual.find(item => item.playerId === playerId);
        assert.ok(row, `${label}: player result is missing`);
        for (const [field, amount] of Object.entries(fields)) assert.deepEqual(row[field], amount);
      }
    } else if (key === 'state') assert.equal(result.settlement?.state, value);
    else if (key === 'effects' || key === 'needs') assert.deepEqual(sorted(result[key]), sorted(value));
    else assert.deepEqual(data(result[key]), data(value));
  }
}

const pathValues = (value, segments) => {
  if (!segments.length) return [value];
  const [head, ...tail] = segments;
  if (head === '*') return Object.values(value ?? {}).flatMap(child => pathValues(child, tail));
  return value != null && Object.hasOwn(value, head) ? pathValues(value[head], tail) : [];
};
const replaceDefinition = (input, definition) => ({ ...input,
  ruleSet: { ...input.ruleSet, animals: input.ruleSet.animals.map(row => row.key === definition.key ? definition : row) },
  instances: input.instances.map(instance => instance.animalKey === definition.key ? { ...instance, definition } : instance) });

/** Register node:test cases, or use register:false and suite.run/checks for harness self-tests.
 * baseline() returns RuleScenario; derive(input) must call the real public rule pipeline.
 * privacy project callbacks must call a production projection adapter, not a test redactor.
 * Pure kernel scenarios do not prove public command permissions or product reachability. */
export function describeAnimal(definition, { ruleSet = createRuleSet([definition], { facts: FACT_DEFINITIONS }),
  baseline, expected, dependencies = [], matrix,
  privacy = [], withdrawal = [], derive = runPipeline, register = true, name = definition.key } = {}) {
  if (!ruleSet || !Array.isArray(ruleSet.animals) || typeof baseline !== 'function' || typeof derive !== 'function')
    throw new TypeError('Animal suite requires ruleSet, baseline and a derivation function');
  for (const kind of definition.uses) if (!dependencies.some(row => row.kind === kind))
    throw new TypeError(`Missing fact dependency contract: ${kind}`);
  if (!privacy.length || !withdrawal.length) throw new TypeError('Privacy and withdrawal contracts must be explicit');
  const checks = [];
  const add = (id, category, run) => checks.push(Object.freeze({ id, category, run }));
  const builderFor = row => (row?.baseline ?? baseline)();
  const build = (builder, row) => {
    const definitions = new Map(ruleSet.animals.map(animal => [animal.key, animal]));
    for (const opponent of row?.opponents ?? []) {
      if (!opponent || typeof opponent.key !== 'string') throw new TypeError('Explicit opponent definition required');
      if (!definitions.has(opponent.key)) definitions.set(opponent.key, opponent);
    }
    return builder.build(createRuleSet([...definitions.values()], ruleSet));
  };
  const evaluate = (builder, row) => derive(build(builder, row));

  add('determinism', 'determinism', () => {
    const builder = baseline(), before = builder.persisted(), first = build(builder);
    const snapshot = resolvedObservationRoom(builder.persisted(), builder.observationRepository);
    assert.equal(Object.isFrozen(first.room), true);
    const left = derive(first), right = derive(build(builder));
    assert.deepEqual(animalSemantics(left), animalSemantics(right));
    assert.deepEqual(builder.persisted(), before); assert.deepEqual(first.room, snapshot);
    expectResult(left, expected, 'baseline');
  });
  add('fact-order', 'factOrder', () => {
    const builder = baseline(), original = evaluate(builder), reordered = evaluate(builder.permuteFacts());
    assert.deepEqual(animalSemantics(original), animalSemantics(reordered));
  });
  add('command-replay', 'replay', () => {
    const builder = baseline(), before = builder.persisted(), commands = builder.commands.length;
    const original = evaluate(builder); builder.replay();
    assert.deepEqual(builder.persisted(), before); assert.equal(builder.commands.length, commands);
    assert.deepEqual(animalSemantics(evaluate(builder)), animalSemantics(original));
  });
  for (const dependency of dependencies) add(`missing:${dependency.kind}`, 'missingEvidence', () => {
    assert.ok(definition.uses.includes(dependency.kind), 'Dependency contracts must belong to uses');
    const builder = builderFor(dependency), known = evaluate(builder, dependency);
    // A derived fact or an empty-but-closed list is proved by different ledger kinds.
    const evidenceKinds = dependency.evidenceKinds ?? [dependency.kind];
    assert.ok(evidenceKinds.length && evidenceKinds.every(kind => builder.activeFactRecords(kind).length),
      'Each dependency needs a baseline with actual observations or closure, not an already-missing branch');
    if (dependency.baselineExpected) expectResult(known, dependency.baselineExpected, dependency.kind);
    const without = evidenceKinds.reduce((fixture, kind) => fixture.withoutFacts(kind), builder);
    const missing = evaluate(without, dependency);
    for (const kind of evidenceKinds) assert.equal(without.activeFactRecords(kind).length, 0);
    if (dependency.expected) expectResult(missing, dependency.expected, dependency.kind);
    else assert.ok(missing.needs?.some(row => row.query?.kind === dependency.kind)
      || missing.notApplicable?.some(row => row.kind === dependency.kind), 'Missing evidence must be need or justified notApplicable');
    // An expectation for an irrelevant dependency may prove known/notApplicable,
    // but it must be explicit; no blanket unknown-to-zero fallback is accepted.
    if (!dependency.expected) assert.notEqual(missing.settlement?.state, 'ready');
  });
  add('uses-capabilities', 'capabilities', () => {
    const builder = baseline(), input = build(builder);
    const undeclared = FACT_DEFINITIONS.find(row => !definition.uses.includes(row.kind))?.kind;
    assert.ok(undeclared, 'Capability probe requires at least one undeclared registered fact');
    const probes = [ctx => ctx.facts.get(undeclared), ctx => ctx.facts.list(undeclared),
      ctx => ctx.facts.coverage(undeclared), ctx => ctx.timeline.eliminationRound('A'), ctx => ctx.placement.rankOf('A')];
    for (const read of probes) {
      const forbidden = { ...definition, uses: [], resolve: undefined, window: undefined,
        emit: (_activation, ctx) => { read(ctx); return { effects: [], needs: [] }; } };
      assert.throws(() => runPipeline(replaceDefinition(input, forbidden)), RangeError);
    }
    for (const mutate of [ctx => { ctx.params.__mutated = true; }, ctx => { ctx.players.push({ id: 'forged' }); }]) {
      const forbidden = { ...definition, resolve: undefined, window: undefined,
        emit: (_activation, ctx) => { mutate(ctx); return { effects: [], needs: [] }; } };
      assert.throws(() => runPipeline(replaceDefinition(input, forbidden)), TypeError);
    }
  });
  for (const id of INTERACTION_CASES) {
    const entry = matrix?.[id];
    if (!entry || entry.status !== 'enabled') throw new TypeError(`Interaction case must be enabled: ${id}`);
    add(`interaction:${id}`, 'interactions', () => expectResult(evaluate(builderFor(entry), entry), entry.expected, id));
  }
  for (const [index, entry] of privacy.entries()) add(`privacy:${entry.id ?? index}`, 'privacy', () => {
    assert.equal(typeof entry.project, 'function', 'Privacy contract requires a production projection callback');
    assert.ok(entry.forbiddenPaths?.length || typeof entry.assert === 'function', 'Privacy contract must assert a boundary');
    const builder = builderFor(entry), before = builder.persisted();
    const derivation = evaluate(builder, entry);
    const projection = entry.project(builder.productRoom(), entry.viewer, derivation, builder.ruleSet);
    // A hidden path must be real: the judge's projection of the same room shows it.
    const judge = entry.forbiddenPaths?.length
      ? entry.project(builder.productRoom(), { isJudge: true }, derivation, builder.ruleSet) : null;
    for (const path of entry.forbiddenPaths ?? []) {
      assert.notDeepEqual(pathValues(judge, path.split('.')), [], `the judge sees ${path}`);
      assert.deepEqual(pathValues(projection, path.split('.')), [], path);
    }
    entry.assert?.(projection); assert.deepEqual(builder.persisted(), before);
  });
  for (const [index, entry] of withdrawal.entries()) add(`withdrawal:${entry.id ?? index}`, 'withdrawal', () => {
    const builder = builderFor(entry), before = builder.persisted(), beforeFacts = builder.factHistoryIds();
    evaluate(builder, entry);
    if (typeof entry.apply === 'function') entry.apply(builder);
    else { assert.equal(typeof entry.recordId, 'string'); builder.withdraw(entry.recordId); }
    const after = builder.persisted(), result = evaluate(builder, entry);
    expectResult(result, entry.expected, 'withdrawal');
    assert.deepEqual(after.games, before.games);
    for (const previous of before.current.records.declarations.uses) assert.ok(after.current.records.declarations.uses.some(row => row.id === previous.id), 'Withdrawal must retain declaration history');
    for (const previous of before.current.records.decisions.declarationReviews) assert.ok(after.current.records.decisions.declarationReviews.some(row => row.id === previous.id), 'Withdrawal must retain review history');
    const afterFacts = new Set(builder.factHistoryIds());
    for (const id of beforeFacts) assert.ok(afterFacts.has(id), 'Withdrawal must retain fact history');
    assert.deepEqual(after.current.records.declarations.diceRolls, before.current.records.declarations.diceRolls);
    assert.deepEqual(animalSemantics(evaluate(builder.replay(), entry)), animalSemantics(result));
    entry.history?.(after, before);
  });
  const suite = Object.freeze({ name, checks: Object.freeze(checks), pending: Object.freeze([]),
    categories: ANIMAL_CONTRACTS,
    run() { for (const check of checks) check.run(); return { passed: checks.length, pending: [], skipped: 0 }; },
    register() { for (const check of checks) test(`${name} architecture §15.6: ${check.id} → contract holds`, check.run); return suite; } });
  if (register) suite.register();
  return suite;
}
