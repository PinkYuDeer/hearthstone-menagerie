import test from 'node:test';
import assert from 'node:assert/strict';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, need } from '#server/engine/rules/kernel/effects.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { whole } from '#server/engine/rules/kernel/windows.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import turtle from '#server/engine/rules/animals/turtle.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { scenario, scenarioFactCatalog } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal, ANIMAL_CONTRACTS, INTERACTION_CASES } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Pure kernel harness self-test (§N.1.3), not actual dog scoring or a product flow.
// Authored fixture definitions exercise architecture §15.6 through the real public pipeline.
const policies = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore', armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };
const emitter = (activation, ctx) => {
  const hits = ctx.facts.list('kill', whole(), { killerId: activation.instance.subject });
  if (hits.state !== 'known') return { effects: [], needs: [need(activation, hits, { kind: 'kill', op: 'list' })] };
  return { effects: hits.value.map(hit => score(activation, 'hit', activation.instance.subject,
    hit.reward * ctx.params.reward, { discriminator: hit.id, round: hit.gameRound })), needs: [] };
};
const animal = (emit = emitter, patch = {}) => defineAnimal({ key: 'dog', status: 'testing',
  archetype: 'passiveTrigger', uses: ['kill'], interactions: policies,
  params: { reward: 1 }, paramsSchema: { type: 'object', properties: { reward: { type: 'number' } },
    required: ['reward'], additionalProperties: false }, present: { catalogKey: 'dog', formKey: null, texts: {} }, emit, ...patch });
const ruleSet = (definition, opponents = []) => scoringRuleSet(definition, { facts: [], opponents });
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const base = (matchRound = 2) => scenario({ id: 'animal-kit', matchRound }).players(roster).pick('A', 'dog').rankings(roster)
  .fact('kill', { killerId: 'A', victimId: 'B', gameRound: 10 }, { id: 'hit-b', killerId: 'A', victimId: 'B', gameRound: 10, reward: 1 }, { id: 'hit-b' })
  .fact('kill', { killerId: 'A', victimId: 'C', gameRound: 11 }, { id: 'hit-c', killerId: 'A', victimId: 'C', gameRound: 11, reward: 2 }, { id: 'hit-c' });
const expected = { state: 'ready', results: { A: { skillScore: 3 } } };
const matrix = () => ({ ...scoringInteractionMatrix({ animalKey: 'dog', baseline: base, recipient: 'A', deltas: [1, 2],
  opponents: { bear, turtle, skunk, parrot } }),
  copy: { status: 'enabled', opponents: [parrot], baseline: () => base().pick('B', 'parrot').copy('B', 'A').approve('copy:B')
    .fact('kill', { killerId: 'B', gameRound: 12 }, { id: 'copy-hit', killerId: 'B', gameRound: 12, reward: 4 }, { id: 'copy-hit' }),
  expected: { state: 'ready', results: { A: { skillScore: 3 }, B: { skillScore: 4 } } } },
  god8: { status: 'enabled', baseline: () => base(1).god('dog', { bind: 'A' })
    .fact('kill', { killerId: 'A', gameRound: 8 }, { id: 'early', killerId: 'A', gameRound: 8, reward: 4 }, { id: 'early' }),
  expected: { state: 'ready', results: { A: { skillScore: 10 } } } },
  god9: { status: 'enabled', baseline: () => base(1).god('dog', { bind: 'A' })
    .fact('kill', { killerId: 'A', gameRound: 9 }, { id: 'boundary', killerId: 'A', gameRound: 9, reward: 4 }, { id: 'boundary' }),
  expected: { state: 'ready', results: { A: { skillScore: 14 } } } },
  godLater: { status: 'enabled', baseline: () => base().god('dog', { bind: 'A' }),
    expected: { state: 'ready', results: { A: { skillScore: 6 } } } },
});
const options = definition => ({ ruleSet: ruleSet(definition), baseline: base, expected,
  dependencies: [{ kind: 'kill' }], matrix: matrix(), register: false,
  privacy: [{ id: 'other-viewer', project: projectRoom, viewer: { playerId: 'A' },
    baseline: () => base().pick('B', 'mouse').declare('B', { targetId: 'C' }, { id: 'private-use' }),
    forbiddenPaths: ['current.skills.*.payload.targetId'],
    assert: view => assert.deepEqual(view.current.skillResults, []) },
  { id: 'owner', project: projectRoom, viewer: { playerId: 'B' },
    baseline: () => base().pick('B', 'mouse').declare('B', { targetId: 'C' }, { id: 'private-use' }),
    assert: view => assert.equal(view.current.skills.find(row => row.id === 'private-use').payload.targetId, 'C') },
  { id: 'judge', project: projectRoom, viewer: { isJudge: true },
    baseline: () => base().pick('B', 'mouse').declare('B', { targetId: 'C' }, { id: 'private-use' }),
    assert: view => assert.equal(view.current.skills.find(row => row.id === 'private-use').payload.targetId, 'C') }],
  withdrawal: [{ recordId: 'hit-c', expected: { state: 'ready', results: { A: { skillScore: 1 } } } }],
});

test('animal-kit architecture §15.6: authored scenario inputs → real pipeline executes every enabled contract', () => {
  const definition = animal(), config = options(definition), loaded = [];
  config.derive = input => {
    loaded.push(input.ruleSet.animals.map(row => row.key).sort().join(','));
    return runPipeline(input);
  };
  assert.deepEqual(config.ruleSet.animals.map(row => row.key), ['dog']);
  assert.deepEqual(Object.fromEntries(Object.entries(config.matrix).map(([key, row]) =>
    [key, (row.opponents ?? []).map(opponent => opponent.key)])), {
    bear: ['bear'], turtle: ['turtle'], skunk1: ['skunk'], skunk2: ['skunk', 'parrot'],
    skunk3: ['skunk', 'parrot'], copy: ['parrot'], god8: [], god9: [], godLater: [],
  });
  const suite = describeAnimal(definition, config), report = suite.run();
  assert.deepEqual([...new Set(loaded)].sort(), ['bear,dog', 'dog', 'dog,parrot', 'dog,parrot,skunk', 'dog,skunk', 'dog,turtle']);
  const { ruleSet: _ruleSet, ...defaults } = config;
  describeAnimal(definition, defaults).checks.find(row => row.id === 'determinism').run();
  assert.deepEqual(new Set(suite.checks.map(row => row.category)), new Set(ANIMAL_CONTRACTS));
  assert.equal(report.passed, suite.checks.length);
  assert.equal(report.skipped, 0);
  assert.deepEqual(report.pending, []);
  assert.equal(suite.checks.filter(row => row.category === 'interactions').length, INTERACTION_CASES.length);
  assert.equal(suite.checks.some(row => row.id === 'interaction:bear'), true);
});

test('animal-kit architecture §15.6: same operation replay → declarations locks facts and identities are retained once', () => {
  const fixture = base().pick('B', 'parrot').copy('B', 'A', { id: 'copy-grant' }).approve('copy-grant')
    .lock('copy-grant', { kind: 'dice', dice: [1, 2] });
  const before = fixture.persisted(), commands = fixture.commands.length;
  fixture.replay();
  assert.deepEqual(fixture.persisted(), before); assert.equal(fixture.commands.length, commands);
  const built = fixture.build(ruleSet(animal(), [parrot]));
  assert.equal(built.records.declarations.length, 1);
  assert.equal(built.records.locks.length, 1);
  assert.equal(built.instances.filter(row => row.animalKey === 'dog').length, 2);
  assert.equal(built.scoreInputs.activationInputs.filter(row => row.animalKey === 'dog').every(row => row.use === null), true);
  assert.equal(before.current.skills.length, 1);
  assert.throws(() => fixture.copy('B', 'A', { id: 'copy-grant', status: 'approved' }), TypeError);
  assert.throws(() => scenario().players(roster).pick('A', 'dog').request('A'), TypeError);
  const boundRules = ruleSet(animal(emitter, { status: 'released' }), [parrot]), commandDefinitions = [];
  const bound = scenario({ ruleSet: boundRules, commandDefinitions }).players(roster).pick('A', 'dog').pick('B', 'parrot');
  const cloned = bound.clone();
  assert.equal(cloned.ruleSet, boundRules);
  assert.equal(cloned.commandDefinitions, commandDefinitions);
  cloned.request('B', { mode: 'copy', targetId: 'A' }, { id: 'bound-copy', stage: 'pre' });
  assert.equal(cloned.persisted().current.skills[0].status, 'approved');
  assert.deepEqual(bound.persisted().current.skills, []);
  assert.throws(() => cloned.command('not-injected', {}), RangeError);
});

test('animal-kit architecture §15.6: native copy God and God-copy grants → real adapters keep owner source and grant identities distinct', () => {
  const fixture = base().pick('B', 'parrot').copy('B', 'A', { id: 'copy-grant', status: 'approved' })
    .god('parrot', { bind: 'A' }).copy('god', 'A', { id: 'god-copy', status: 'approved' });
  const built = fixture.build(ruleSet(animal(), [parrot])), grants = built.instances.filter(row => row.animalKey === 'dog');
  assert.deepEqual(grants.map(row => [row.origin, row.owner, row.subject, row.sourceUseId]),
    [['native', 'A', 'A', null], ['copy', 'B', 'B', 'copy-grant'], ['symbiosis', 'god', 'A', 'god-copy']]);
  assert.equal(built.records.declarations.length, 2);
  assert.equal(built.records.declarations.every(row => row.kind === 'copy'), true);
  fixture.withdraw('god-copy');
  assert.equal(fixture.build(ruleSet(animal(), [parrot])).instances.find(row => row.sourceUseId === 'god-copy').state, 'revoked');
  assert.equal(fixture.build(ruleSet(animal(), [parrot])).instances.find(row => row.origin === 'native'
    && row.animalKey === 'dog').state, 'active');
});

test('animal-kit architecture §15.6: real declaration approval withdrawal and lock → records retain auditable source without passive use', () => {
  const fixture = scenario().players(roster).pick('A', 'mouse').rankings(roster)
    .declare('A', { targetId: 'B' }, { id: 'real-use' }).approve('real-use').lock('real-use', { kind: 'choice', targetId: 'B' });
  const definition = animal(() => ({ effects: [], needs: [] }), { key: 'mouse', archetype: 'declaredScore',
    present: { catalogKey: 'mouse', formKey: 'mouse', texts: {} } });
  const before = fixture.build(ruleSet(definition));
  assert.equal(before.scoreInputs.activationInputs[0].use.useId, 'real-use');
  fixture.withdraw('real-use');
  const after = fixture.build(ruleSet(definition));
  assert.equal(after.records.declarations[0].withdrawn, true);
  assert.equal(after.scoreInputs.activationInputs.length, 0);
  assert.deepEqual(after.records.locks, before.records.locks);
  assert.throws(() => base().declare('A'), TypeError);
});

test('animal-kit architecture §15.6: copy grant is withdrawn and regranted → old accepted use stays retired', () => {
  const fixture = scenario().players(roster).pick('A', 'mouse').pick('B', 'parrot').rankings(roster)
    .copy('B', 'A', { id: 'old-grant' }).approve('old-grant')
    .declare('B', { targetId: 'C' }, { id: 'old-use' }).approve('old-use')
    .withdraw('old-grant').copy('B', 'A', { id: 'new-grant' }).approve('new-grant');
  const definition = animal(() => ({ effects: [], needs: [] }), { key: 'mouse', archetype: 'declaredScore',
    present: { catalogKey: 'mouse', formKey: 'mouse', texts: {} } });
  const built = fixture.build(ruleSet(definition, [parrot]));
  const old = built.records.declarations.find(row => row.useId === 'old-use');
  assert.equal(old.withdrawn, true); assert.equal(old.sourceUseId, 'old-grant');
  assert.equal(built.instances.find(row => row.origin === 'copy').sourceUseId, 'new-grant');
  assert.equal(built.scoreInputs.activationInputs.some(row => row.useId === 'old-use'), false);
  assert.throws(() => fixture.approve('old-use', { operationId: 'resurrect-use' }), TypeError);
});

test('animal-kit architecture §15.6: fact withdrawal removes active input → retained identity yields need rather than zero', () => {
  const fixture = base(); fixture.withdraw('hit-b').withdraw('hit-c');
  const result = runPipeline(fixture.build(ruleSet(animal())));
  assert.equal(result.settlement.state, 'blocked');
  assert.equal(result.needs.some(row => row.query.kind === 'kill'), true);
  assert.equal(fixture.persisted().current.scenarioFacts.filter(row => row.kind === 'kill' && row.withdrawn).length, 2);
});

test('animal-kit architecture §15.6: fact removal → all observations and closure sources disappear together', () => {
  const fixture = base().fact('kill', { killerId: 'A' }, { closed: true, fromRound: 1, throughRound: 100 }, { id: 'closure', op: 'coverage' });
  assert.equal(fixture.withoutFacts('kill').persisted().current.scenarioFacts.some(row => row.kind === 'kill'), false);
  const built = fixture.withoutFacts('kill').build(ruleSet(animal()));
  assert.equal(built.facts.coverage('kill', whole(), { killerId: 'A' }).state, 'unknown');
  assert.equal(built.facts.list('kill', whole(), { killerId: 'A' }).state, 'unknown');
});

test('animal-kit architecture §15.6: complete empty closure differs from missing observations → known zero is independently provable', () => {
  const fixture = base().withoutFacts('kill').fact('kill', { killerId: 'A' },
    { closed: true, fromRound: 1, throughRound: 100 }, { id: 'zero-proof', op: 'coverage' });
  const built = fixture.build(ruleSet(animal()));
  assert.equal(built.facts.list('kill', whole(), { killerId: 'A' }).state, 'known');
  assert.deepEqual(built.facts.list('kill', whole(), { killerId: 'A' }).value, []);
  assert.equal(runPipeline(built).settlement.results.find(row => row.playerId === 'A').skillScore, 0);
  fixture.withdraw('zero-proof');
  assert.equal(runPipeline(fixture.build(ruleSet(animal()))).settlement.state, 'blocked');
});

test('animal-kit architecture §15.6: missing evidence incorrectly becomes zero → generated missing-evidence check fails', () => {
  const bad = animal((activation, ctx) => {
    const hits = ctx.facts.list('kill', whole(), { killerId: activation.instance.subject });
    return hits.state === 'known' ? emitter(activation, ctx) : { effects: [], needs: [] };
  });
  const suite = describeAnimal(bad, options(bad));
  assert.throws(() => suite.checks.find(row => row.id === 'missing:kill').run(), assert.AssertionError);
});

test('animal-kit architecture §15.6: animal reads undeclared fact → actual pipeline and generated check reject access', () => {
  const bad = animal((activation, ctx) => { ctx.timeline.eliminationRound(activation.instance.subject); return emitter(activation, ctx); });
  const suite = describeAnimal(bad, options(bad));
  assert.throws(() => suite.checks.find(row => row.id === 'determinism').run(), RangeError);
  suite.checks.find(row => row.id === 'uses-capabilities').run();
});

test('animal-kit architecture §15.6: array index used as effect identity → reordered facts fail identity contract', () => {
  const bad = animal((activation, ctx) => {
    const hits = ctx.facts.list('kill', whole(), { killerId: activation.instance.subject });
    if (hits.state !== 'known') return { effects: [], needs: [need(activation, hits, { kind: 'kill' })] };
    return { effects: hits.value.map((hit, index) => score(activation, 'hit', activation.instance.subject,
      hit.reward, { discriminator: index, round: hit.gameRound })), needs: [] };
  });
  const suite = describeAnimal(bad, options(bad));
  assert.throws(() => suite.checks.find(row => row.id === 'fact-order').run(), assert.AssertionError);
});

test('animal-kit architecture §15.6: withdrawn evidence reused from animal cache → generated withdrawal check fails', () => {
  let cached;
  const bad = animal((activation, ctx) => {
    cached ??= emitter(activation, ctx); return cached;
  });
  const suite = describeAnimal(bad, options(bad));
  assert.throws(() => suite.checks.find(row => row.category === 'withdrawal').run(), assert.AssertionError);
});

test('animal-kit architecture §15.6: absent copy God privacy or withdrawal contract → suite refuses silent omissions', () => {
  const definition = animal(), config = options(definition);
  const missingCopy = { ...config, matrix: { ...config.matrix } }; delete missingCopy.matrix.copy;
  assert.throws(() => describeAnimal(definition, missingCopy), TypeError);
  assert.throws(() => describeAnimal(definition, { ...config, privacy: [] }), TypeError);
  assert.throws(() => describeAnimal(definition, { ...config, withdrawal: [] }), TypeError);
  assert.throws(() => describeAnimal(definition, { ...config, dependencies: [] }), TypeError);
  for (const id of INTERACTION_CASES) assert.throws(() => describeAnimal(definition, { ...config,
    matrix: { ...config.matrix, [id]: { status: 'pending', reason: 'unimplemented is not a passing contract' } } }), TypeError);
});

test('animal-kit architecture §15.6: privacy callback leaks production private declaration → generated privacy check fails', () => {
  const definition = animal(), config = options(definition);
  config.privacy = [{ project: projectRoom, viewer: { isJudge: true },
    baseline: () => base().pick('B', 'mouse').declare('B', { targetId: 'C' }, { id: 'private-use' }),
    forbiddenPaths: ['current.skills.*.payload.targetId'] }];
  const suite = describeAnimal(definition, config);
  assert.throws(() => suite.checks.find(row => row.category === 'privacy').run(), assert.AssertionError);
});

test('animal-kit architecture §15.6: conflicting observations and stable fact refs → real fact facade returns conflict and retains both identities', () => {
  const fixture = base().fact('kill', { killerId: 'A', victimId: 'B', gameRound: 10 },
    { id: 'hit-b', killerId: 'A', victimId: 'B', gameRound: 10, reward: 5 }, { id: 'conflicting-hit' });
  const built = fixture.build(ruleSet(animal()));
  const result = built.facts.get('kill', { killerId: 'A', victimId: 'B', gameRound: 10 });
  assert.equal(result.state, 'conflict'); assert.equal(result.refs.length, 2);
  assert.equal(built.facts.list('kill', whole(), { killerId: 'A' }).state, 'conflict');
  assert.equal(scenarioFactCatalog(fixture.persisted()).some(row => row.kind === 'kill'), true);
});
