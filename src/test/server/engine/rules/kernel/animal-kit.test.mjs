import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import { stored, withStored } from '#test/server/support/room-builder.mjs';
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
import mouse from '#server/engine/rules/animals/mouse.mjs';
import koi from '#server/engine/rules/animals/koi.mjs';
import { PREGAME_COMMANDS } from '#server/engine/room/commands/pregame.mjs';
import { projectPublicRoom as projectRoom } from '#test/server/engine/rules/kit/public-projection.mjs';
import { RuleScenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { describeAnimal, ANIMAL_CONTRACTS, INTERACTION_CASES } from '#test/server/engine/rules/kit/describe-animal.mjs';
import { scoringRuleSet, scoringInteractionMatrix } from '#test/server/engine/rules/kit/scoring-interactions.mjs';

// Pure kernel harness self-test (§N.1.3), not actual dog scoring or a product flow.
// Authored fixture definitions exercise architecture §15.6 through the real public pipeline.
const policies = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
  armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };
// Toy weights use real physical turns, never a forged kill.reward or a substitute fact reader.
const hitPoints = hit => ({ 8: 4, 9: 4, 10: 1, 11: 2, 12: 4 })[hit.gameRound];
const emitter = (activation, ctx) => {
  const subject = activation.instance.subject;
  const hits = ctx.facts.list('kill', whole(), { killerId: subject });
  if (hits.state !== 'known') {
    const coverage = ctx.facts.coverage('kill', whole(), { playerId: subject });
    if (hits.state === 'unknown' && !hits.items?.length && coverage.state === 'known'
      && coverage.value.closed && coverage.value.complete && coverage.value.noTrigger) return { effects: [], needs: [] };
    return { effects: [], needs: [need(activation, hits, { kind: 'kill', op: 'list' })] };
  }
  return { effects: hits.value.map(hit => score(activation, 'hit', subject,
    hitPoints(hit) * ctx.params.reward, { discriminator: hit.id, round: hit.gameRound })), needs: [] };
};
const animal = (emit = emitter, patch = {}) => defineAnimal({ key: 'dog', status: 'released', catalog: { id: 9001 },
  archetype: 'passiveTrigger', uses: ['kill'], interactions: policies,
  params: { reward: 1 }, paramsSchema: { type: 'object', properties: { reward: { type: 'number' } },
    required: ['reward'], additionalProperties: false }, present: { catalogKey: 'dog', formKey: null, texts: {} }, emit, ...patch });
const ruleSet = (definition, opponents = []) => scoringRuleSet(definition, { opponents });
const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
// Only this file supplies a narrow owner-command seam absent from the generic builder.
// The production command validates and writes the withdrawal; no status is authored here.
class OwnedScenario extends RuleScenario {
  execute(type, data) {
    if (type !== 'withdrawDeclaration') return super.execute(type, data);
    const command = PREGAME_COMMANDS.find(row => row.type === 'withdraw_skill');
    const use = declarationUses(this.input).find(row => row.id === data.id);
    if (!use) throw new RangeError('Unknown declaration');
    const god = use.actorType === 'god', ownerId = god ? use.ownerId : use.playerId;
    const view = stored(this.input);
    const token = `self-test-owner:${ownerId}`, name = god ? ownerId : view.players.find(row => row.id === ownerId).name;
    const room = withStored(this.input, { phase: 'pregame', ...(god ? { god: { ...view.god, name } } : {}),
      players: view.players.map(row => row.id === ownerId ? { ...row, sessionToken: token } : row) });
    let sequence = 0;
    const ctx = { actor: { role: god ? 'judge' : 'player', id: ownerId }, at: this.at,
      session: { role: god ? 'judge' : 'player', token, name }, id: () => `${data.operationId}:${++sequence}` };
    const payload = { type: command.type, requestId: data.id };
    command.validate(room, payload, ctx);
    const { patch } = command.write(room, payload, ctx);
    for (const [path, value] of Object.entries(patch)) {
      assert.ok(command.recordPaths.includes(path));
      const parts = path.split('.');
      let target = this.input;
      for (const part of parts.slice(0, -1)) target = target[part] ??= {};
      target[parts.at(-1)] = structuredClone(value);
    }
  }
}
const scenario = (options = {}) => new OwnedScenario({
  ruleSet: ruleSet(animal(), [parrot, mouse]), ...options });
const withdrawUse = (fixture, id) => fixture.apply({ type: 'withdrawDeclaration', operationId: `owner-withdraw:${id}`,
  data: { id, operationId: `owner-withdraw:${id}` } });
const closure = (fixture, playerId, { id = `closure:${playerId}`, noTrigger = false } = {}) => fixture.record('kill.coverage',
  { playerId, metric: 'kills', fromRound: 1, throughRound: 100 }, { closed: true, complete: true, noTrigger }, { id });
const hit = (fixture, killerId, victimId, gameRound, id) => fixture.record('kill', { victimId, gameRound },
  { killerId, lethal: true }, { id });
const base = (matchRound = 2) => closure(hit(hit(scenario({ id: 'animal-kit', matchRound }).players(roster)
  .pick('A', 'dog').rankings(roster), 'A', 'G', 10, 'hit-b'), 'A', 'F', 11, 'hit-c'), 'A');
const expected = { state: 'ready', results: { A: { skillScore: 3 } } };
const matrix = () => ({ ...scoringInteractionMatrix({ animalKey: 'dog', baseline: base, recipient: 'A', deltas: [1, 2],
  opponents: { bear, turtle, skunk, parrot } }),
  copy: { status: 'enabled', opponents: [parrot], baseline: () => closure(hit(base().pick('B', 'parrot')
    .request('B', { mode: 'copy', targetId: 'A' }, { id: 'copy:B', stage: 'pre' }), 'B', 'E', 12, 'copy-hit'), 'B'),
    expected: { state: 'ready', results: { A: { skillScore: 3 }, B: { skillScore: 4 } } } },
  god8: { status: 'enabled', baseline: () => hit(base(1).god('dog', { bind: 'A' }), 'A', 'H', 8, 'early'),
    expected: { state: 'ready', results: { A: { skillScore: 10 } } } },
  god9: { status: 'enabled', baseline: () => hit(base(1).god('dog', { bind: 'A' }), 'A', 'H', 9, 'boundary'),
    expected: { state: 'ready', results: { A: { skillScore: 14 } } } },
  godLater: { status: 'enabled', baseline: () => base().god('dog', { bind: 'A' }),
    expected: { state: 'ready', results: { A: { skillScore: 6 } } } },
});
// The target a page shows in the declaration row of one use.
const declaredTarget = (page, useId) => page.registrations
  .find(row => row.subject.useId === useId && row.values?.payload)?.values.payload.targetId;
const privateInput = () => base().pick('B', 'mouse').request('B', { targetId: 'C' }, { id: 'private-use', stage: 'pre' });
const options = definition => ({ ruleSet: ruleSet(definition), baseline: base, expected,
  dependencies: [{ kind: 'kill', evidenceKinds: ['kill', 'kill.coverage'] }], matrix: matrix(), register: false,
  privacy: [{ id: 'other-viewer', project: projectRoom, viewer: { playerId: 'A' }, opponents: [mouse],
    baseline: privateInput, forbiddenPaths: ['registrations.*.values.payload.targetId'] },
  { id: 'owner', project: projectRoom, viewer: { playerId: 'B' }, opponents: [mouse], baseline: privateInput,
    assert: view => assert.equal(declaredTarget(view, 'private-use'), 'C') },
  { id: 'judge', project: projectRoom, viewer: { isJudge: true }, opponents: [mouse], baseline: privateInput,
    assert: view => assert.equal(declaredTarget(view, 'private-use'), 'C') }],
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
    skunk3: ['skunk', 'parrot', 'chameleon'], copy: ['parrot'], god8: [], god9: [], godLater: [],
  });
  const suite = describeAnimal(definition, config), report = suite.run();
  assert.deepEqual([...new Set(loaded)].sort(), ['bear,dog', 'chameleon,dog,parrot,skunk', 'dog', 'dog,mouse', 'dog,parrot', 'dog,parrot,skunk', 'dog,skunk', 'dog,turtle']);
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
  const fixture = base().pick('B', 'parrot').request('B', { mode: 'copy', targetId: 'A' }, { id: 'copy-grant', stage: 'pre' });
  const before = fixture.persisted(), commands = fixture.commands.length;
  fixture.replay();
  assert.deepEqual(fixture.persisted(), before); assert.equal(fixture.commands.length, commands);
  const built = fixture.build(ruleSet(animal(), [parrot]));
  assert.equal(built.records.declarations.uses.length, 1);
  assert.equal(built.instances.filter(row => row.animalKey === 'dog').length, 2);
  assert.equal(runPipeline(built).activations.filter(row => row.instance.animalKey === 'dog').every(row => row.use === null), true);
  assert.equal(stored(before).decisions.declarationReviews.length, 1);
  // A copied passive grant cannot own dice. Only an actual random declaration creates this lock.
  const lockedRules = ruleSet(koi);
  const locked = scenario({ ruleSet: lockedRules }).players(roster).pick('A', 'koi')
    .request('A', {}, { id: 'real-dice', stage: 'post', randomValues: [0, 1] });
  const lockedBefore = locked.persisted(); locked.replay();
  assert.deepEqual(locked.persisted(), lockedBefore);
  assert.equal(locked.build(lockedRules).records.declarations.diceRolls.length, 1);
  assert.deepEqual(stored(lockedBefore).declarations.diceRolls.map(row => row.dice), [[1, 2]]);
  assert.throws(() => fixture.request('B', { mode: 'copy', targetId: 'A' }, { id: 'another-copy', stage: 'pre' }));
  assert.throws(() => scenario({ ruleSet: null }).players(roster).pick('A', 'dog').request('A'), TypeError);
  const boundRules = ruleSet(animal(), [parrot]), commandDefinitions = [], judges = [{ id: 'fixture-judge', name: 'Judge' }];
  assert.equal(stored(fixture.input).judges, undefined);
  const bound = scenario({ ruleSet: boundRules, commandDefinitions, judges }).players(roster).pick('A', 'dog').pick('B', 'parrot');
  assert.deepEqual(stored(bound.input).judges, judges);
  assert.notEqual(stored(bound.input).judges, judges); assert.notEqual(stored(bound.input).judges[0], judges[0]);
  const cloned = bound.clone();
  assert.deepEqual(stored(cloned.input).judges, judges); assert.notEqual(stored(cloned.input).judges, stored(bound.input).judges);
  const replacement = [{ id: 'replacement-judge' }], branched = bound.clone({ judges: replacement });
  assert.deepEqual(stored(branched.input).judges, replacement); assert.notEqual(stored(branched.input).judges, replacement);
  assert.deepEqual(stored(bound.input).judges, judges);
  assert.deepEqual(stored(bound.clone({ judges: [] }).input).judges, []);
  assert.equal(stored(fixture.clone().input).judges, undefined);
  assert.equal(cloned.ruleSet, boundRules);
  assert.equal(cloned.commandDefinitions, commandDefinitions);
  cloned.request('B', { mode: 'copy', targetId: 'A' }, { id: 'bound-copy', stage: 'pre' });
  assert.equal(stored(cloned.persisted()).decisions.declarationReviews[0].status, 'approved');
  assert.equal(stored(cloned.persisted()).decisions.declarationReviews[0].reviewAuthority, 'system');
  assert.equal(Object.hasOwn(stored(cloned.persisted()).decisions.declarationReviews[0], 'autoAccepted'), false);
  assert.deepEqual(stored(bound.persisted()).decisions.declarationReviews, []);
  assert.throws(() => cloned.command('not-injected', {}), RangeError);
});

test('animal-kit architecture §15.6: native copy God and God-copy grants → real adapters keep owner source and grant identities distinct', () => {
  const fixture = base().pick('B', 'parrot').request('B', { mode: 'copy', targetId: 'A' }, { id: 'copy-grant', stage: 'pre' })
    .god('parrot', { bind: 'A' }).request('god', { mode: 'copy', targetId: 'A' }, { id: 'god-copy', stage: 'pre' });
  const built = fixture.build(ruleSet(animal(), [parrot])), grants = built.instances.filter(row => row.animalKey === 'dog');
  assert.deepEqual(grants.map(row => [row.origin, row.owner, row.subject, row.sourceUseId]),
    [['native', 'A', 'A', null], ['copy', 'B', 'B', 'copy-grant'], ['symbiosis', 'god', 'A', 'god-copy']]);
  assert.equal(built.records.declarations.uses.length, 2);
  assert.equal(built.records.declarations.uses.every(row => row.kind === 'copy'), true);
  withdrawUse(fixture, 'god-copy');
  assert.equal(fixture.build(ruleSet(animal(), [parrot])).instances.find(row => row.sourceUseId === 'god-copy').state, 'revoked');
  assert.equal(fixture.build(ruleSet(animal(), [parrot])).instances.find(row => row.origin === 'native'
    && row.animalKey === 'dog').state, 'active');
});

test('animal-kit architecture §15.6: real declaration withdrawal and server lock → records retain auditable source without passive use', () => {
  const rules = ruleSet(koi);
  const fixture = scenario({ ruleSet: rules }).players(roster).pick('A', 'koi').rankings(roster)
    .request('A', {}, { id: 'real-use', stage: 'post', randomValues: [0, 1] });
  const before = fixture.build(rules);
  assert.equal(runPipeline(before).activations[0].use.id, 'real-use');
  fixture.withdraw('real-use');
  const after = fixture.build(rules);
  assert.equal(after.records.declarations.uses[0].withdrawal.active, true);
  assert.equal(runPipeline(after).activations.length, 0);
  assert.deepEqual(after.records.declarations.diceRolls, before.records.declarations.diceRolls);
  assert.throws(() => base().request('A'));
});

test('animal-kit architecture §15.6: copy grant is withdrawn and regranted → old accepted use stays retired', () => {
  const rules = ruleSet(mouse, [parrot]);
  const fixture = scenario({ ruleSet: rules }).players(roster).pick('A', 'mouse').pick('B', 'parrot').rankings(roster)
    .request('B', { mode: 'copy', targetId: 'A' }, { id: 'old-grant', stage: 'pre' })
    .request('B', { mode: 'use', targetId: 'C' }, { id: 'old-use', stage: 'pre' });
  withdrawUse(fixture, 'old-grant');
  fixture.request('B', { mode: 'copy', targetId: 'A' }, { id: 'new-grant', stage: 'pre' });
  const built = fixture.build(rules);
  const old = built.records.declarations.uses.find(row => row.id === 'old-use');
  assert.equal(old.withdrawal.active, true); assert.equal(old.sourceUseId, 'old-grant');
  assert.equal(built.instances.find(row => row.origin === 'copy').sourceUseId, 'new-grant');
  assert.equal(runPipeline(built).activations.some(row => row.use?.id === 'old-use'), false);
  assert.throws(() => withdrawUse(fixture, 'old-use'));
});

test('animal-kit architecture §15.6: fact withdrawal removes active input → retained identity yields need rather than zero', () => {
  const fixture = base(); fixture.withdraw('hit-b').withdraw('hit-c').withdraw('closure:A');
  const result = runPipeline(fixture.build(ruleSet(animal())));
  assert.equal(result.settlement.state, 'blocked');
  assert.equal(result.needs.some(row => row.query.kind === 'kill'), true);
  assert.equal(stored(fixture.persisted()).facts.entries.filter(row => row.kind === 'kill' && row.status === 'withdrawn').length, 2);
});

test('animal-kit architecture §15.6: fact removal → observations and closure are independent production sources', () => {
  const fixture = base(), without = fixture.withoutFacts('kill').withoutFacts('kill.coverage');
  assert.equal(without.activeFactRecords('kill').length, 0);
  assert.equal(without.activeFactRecords('kill.coverage').length, 0);
  const built = without.build(ruleSet(animal()));
  assert.equal(built.facts.coverage('kill', whole(), { killerId: 'A' }).state, 'unknown');
  assert.equal(built.facts.list('kill', whole(), { killerId: 'A' }).state, 'unknown');
});

test('animal-kit architecture §15.6: complete empty closure differs from missing observations → known zero is independently provable', () => {
  const fixture = closure(scenario({ id: 'animal-kit-zero' }).players(roster).pick('A', 'dog').rankings(roster),
    'A', { id: 'zero-proof', noTrigger: true });
  const built = fixture.build(ruleSet(animal()));
  assert.equal(built.facts.coverage('kill', whole(), { playerId: 'A' }).state, 'known');
  assert.deepEqual(built.facts.list('kill', whole(), { killerId: 'A' }).items, []);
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
      hitPoints(hit), { discriminator: index, round: hit.gameRound })), needs: [] };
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
    opponents: [mouse], baseline: privateInput,
    forbiddenPaths: ['registrations.*.values.payload.targetId'] }];
  const suite = describeAnimal(definition, config);
  assert.throws(() => suite.checks.find(row => row.category === 'privacy').run(), assert.AssertionError);
});

test('animal-kit architecture §15.6: duplicate human observations reject and corrections preserve the fact identity and history', () => {
  const fixture = base(), before = fixture.persisted();
  assert.throws(() => hit(fixture, 'D', 'G', 10, 'conflicting-hit'), /相同坐标已有事实/);
  assert.deepEqual(fixture.persisted(), before);
  fixture.revise('hit-b', { victimId: 'G', gameRound: 10 }, { killerId: 'D', lethal: true });
  const built = fixture.build(ruleSet(animal()));
  const result = built.facts.get('kill', { victimId: 'G', gameRound: 10 });
  assert.equal(result.state, 'known'); assert.equal(result.value.killerId, 'D');
  const corrected = stored(fixture.persisted()).facts.entries.find(row => row.id === 'hit-b');
  assert.equal(corrected.history.length, 2);
  assert.deepEqual(corrected.history.map(row => row.value.killerId), ['A', 'D']);
  assert.ok(result.refs.some(row => row.identity.factId === 'hit-b' && row.identity.version === 2));
});
