import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defineAnimal, INTERACTION_POLICIES } from '#server/engine/rules/define-animal.mjs';
import { defineConstraint, evaluateConstraint } from '#server/engine/rules/constraints/define.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { generatedInteractionEntries } from '#server/engine/rules/catalog/interaction-texts.mjs';
import { publicCatalog } from '#server/engine/rules/catalog/public-catalog.mjs';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
import { createInteractions } from '#server/engine/rules/interactions/registry.mjs';
import { applyImmunity } from '#server/engine/rules/interactions/immunity.mjs';
import { applyReflection } from '#server/engine/rules/interactions/reflection.mjs';
import { applyArmor } from '#server/engine/rules/interactions/armor.mjs';
import { score, constraint } from '#server/engine/rules/kernel/effects.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { runPipeline } from '#server/engine/rules/kernel/pipeline.mjs';
import { contains, whole } from '#server/engine/rules/kernel/windows.mjs';

const defaultPolicies = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
  armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };
function animal(key = 'test-signal', policies = {}, extra = {}) {
  const input = { key, archetype: 'passiveTrigger', status: 'released', uses: [],
    params: {}, paramsSchema: { type: 'object', additionalProperties: false },
    interactions: { ...defaultPolicies, ...policies },
    catalog: { id: 100, name: '虚构信使', skill: '信号', interactions: [], photo: { id: 100, src: 'test.webp' } },
    present: { catalogKey: key, formKey: null, texts: {} }, emit: () => ({ effects: [], needs: [] }), ...extra };
  return defineAnimal(Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)));
}
function interceptor(slot, apply, params, id) {
  return animal(`test-${slot}`, {}, { archetype: 'auraInterceptor',
    catalog: { id, name: `虚构${slot}使`, skill: `测试${slot}`, interactions: [], photo: { id, src: 'test.webp' } },
    params, paramsSchema: { type: 'object' }, emit: undefined,
    intercept: { slot, target: activation => activation.use.payload.targetId, apply } });
}
// All behavior fixtures are independent definitions, not production animals with renamed keys.
const shield = interceptor('immunity', applyImmunity, {}, 101);
const mirror = interceptor('reflection', applyReflection, { nonScoreReward: 0.5, scoreShareDivisor: 2 }, 102);
const plating = interceptor('armor', applyArmor, { bonusDivisor: 4 }, 103);
const players = ['SOURCE', 'TARGET', 'DONOR', 'SHIELD', 'MIRROR', 'ARMOR'].map(id => ({ id }));
function activation(definition, subject = 'SOURCE', origin = 'native', target = 'TARGET', grantWindow = whole()) {
  return { instance: { instanceId: `${origin}:${subject}:${definition.key}`, animalKey: definition.key,
    definition, subject, owner: origin === 'symbiosis' ? 'GOD' : subject, origin, grantWindow, state: 'active' },
  use: { id: `use:${definition.key}:${origin}`, payload: { targetId: target } }, source: {}, window: grantWindow };
}
function runtime(source, interceptors = [], constraints = []) {
  return createInteractions({ activations: [source, ...interceptors], constraints,
    contextFor: () => ({ players, facts: { get: () => ({ state: 'unknown', value: null, refs: [] }) } }) });
}
function text(definition, id, animals = [], constraints = []) {
  return generatedInteractionEntries(definition, { animals: [definition, ...animals], constraints }).find(entry => entry.id === id).text;
}
const effect = (source, delta = 4) => score(source, 'signal', 'TARGET', delta, { round: 9 });
const directed = { stages: ['pre'], charges: 1, acceptance: 'auto', targets: { directed: true, count: 1, allowSelf: false },
  schema: { type: 'object', additionalProperties: false }, crossGame: { noRepeatTarget: false } };
const asDeclared = definition => animal(definition.key, definition.interactions,
  { archetype: 'declaredScore', declare: directed, present: { ...definition.present, formKey: 'signal' } });
const intercepted = (definition, provider, delta = 4) => {
  const source = activation(definition);
  return runtime(source, [activation(provider, provider.key.toUpperCase())]).apply(effect(source, delta));
};

for (const value of INTERACTION_POLICIES.targeting) test(`generated targeting.${value}: text agrees with actual target availability`, () => {
  const definition = asDeclared(animal('test-signal', { targeting: value }));
  const interactions = runtime(activation(definition), [activation(shield, 'SHIELD')]);
  assert.equal(interactions.targetAvailability(definition, 'TARGET', 9).value, value === 'notDirected');
  assert.match(text(definition, `targeting.${value}`, [shield]), value === 'bearBlocks' ? /不能把受虚构immunity使/ : /不以虚构immunity使.*拒绝记录/);
});
test('generated targeting conditions preserve non-directed and deferred target records without promising effect immunity', () => {
  for (const targets of [{ ...directed.targets, directed: false }, { ...directed.targets, deferred: true }]) {
    const definition = defineAnimal({ ...asDeclared(animal('test-signal', { targeting: 'bearBlocks' })),
      declare: { ...directed, targets } });
    assert.equal(runtime(activation(definition), [activation(shield, 'SHIELD')]).targetAvailability(definition, 'TARGET', 9).value, true);
    assert.match(text(definition, 'targeting.bearBlocks', [shield]), /不阻止记录其目标.*实际效果另按免疫/);
    assert.equal(intercepted(definition, shield).effect.delta, 0);
  }
});
for (const value of INTERACTION_POLICIES.immunity) test(`generated immunity.${value}: text agrees with actual recipient immunity`, () => {
  const definition = animal('test-signal', { immunity: value });
  const result = intercepted(definition, shield);
  assert.equal(result.effect.delta, value === 'none' ? 4 : 0);
  assert.equal(result.effect.immune === true, value !== 'none');
  assert.match(text(definition, `immunity.${value}`, [shield]), value === 'none' ? /不经免疫/ : /每名实际作用人.*受保护者不受/);
});
for (const value of ['flipScore', 'none']) test(`generated reflection.${value}: text agrees with actual score and zero handling`, () => {
  const definition = animal('test-signal', { reflection: value });
  const result = intercepted(definition, mirror), source = activation(definition);
  const even = runtime(source, [activation(mirror, 'MIRROR'), activation(mirror, 'ARMOR', 'copy')]).apply(effect(source));
  assert.equal(result.effect.delta, value === 'none' ? 4 : -4);
  assert.equal(even.effect.delta, 4);
  assert.equal(result.effect.recipient, 'TARGET');
  assert.deepEqual(intercepted(definition, mirror, 0).triggered, []);
  assert.match(text(definition, `reflection.${value}`, [mirror]), value === 'none' ? /不经反弹/ : /奇数层反号.*偶数层恢复.*零分不触发/);
});
const localConstraint = (rule, onReflect, notice, options = {}) => defineConstraint({ rule, onReflect, notice,
  compliance: { fact: 'test.observation', check: () => 'satisfied' }, exceptions: [], params: {},
  penalty: { requirement: 'test_requirement', delta: -3 }, ...options });
const originalRule = localConstraint('test.noSignal', { inverse: 'test.mustSignal' }, '不得发出信号');
const inverseRule = localConstraint('test.mustSignal', { inverse: 'test.noSignal' }, '必须发出信号');
test('generated reflection.constraint: actual inverse rule changes once and restores on an even layer', () => {
  const constraints = [originalRule, inverseRule];
  const definition = animal('test-restriction', { reflection: 'constraint' }, {
    execution: { rules: constraints.map(row => row.rule) } });
  const source = activation(definition), first = activation(mirror, 'MIRROR');
  const second = activation(mirror, 'ARMOR', 'copy');
  const original = constraint(source, 'limit', 'TARGET', originalRule.rule, { round: 9 });
  assert.equal(runtime(source, [first], constraints).apply(original).effect.rule, inverseRule.rule);
  assert.equal(runtime(source, [first, second], constraints).apply(original).effect.rule, originalRule.rule);
  assert.match(text(definition, 'reflection.constraint.test.noSignal', [mirror], constraints), /不得发出信号.*奇数层.*必须发出信号.*偶数层恢复/);
});
for (const value of INTERACTION_POLICIES.armor) test(`generated armor.${value}: text agrees with configured divisor and negative immunity`, () => {
  const definition = animal('test-signal', { armor: value });
  assert.equal(intercepted(definition, plating).effect.delta, value === 'none' ? 4 : 1);
  assert.equal(intercepted(definition, plating, -4).effect.delta, value === 'none' ? -4 : 0);
  assert.match(text(definition, `armor.${value}`, [plating]), value === 'none' ? /不经护甲/ : /扣分免除.*1\/4/);
});
const copier = animal('test-copier', { copy: 'forbidden' }, { archetype: 'meta', copyProvider: true, emit: undefined,
  declare: { ...directed, targets: { ...directed.targets, directed: false } },
  present: { catalogKey: 'test-copier', formKey: 'copy', texts: {} },
  catalog: { id: 104, name: '虚构拓印者', skill: '拓印', interactions: [], photo: { id: 104, src: 'test.webp' } },
  grants: ({ choice, state, copies }) => copies.map(copy => ({ animalKey: copy.animalKey, owner: choice.owner,
    subject: choice.subject, origin: choice.origin === 'symbiosis' ? 'symbiosis' : 'copy',
    state: copy.current ? state : 'revoked', grantWindow: choice.window, sourceUseId: copy.useId })) });
const room = (definition, { copy = false, roundNumber = 1 } = {}) => ({ players, meta: { gameNumber: roundNumber }, roster: { god: { id: 'GOD' } }, current: {
  records: { decisions: { ...createDecisionRecords(), declarationReviews: copy ? [{ id: 'copy-use', status: 'approved', reviewAuthority: 'human' }] : [] },  declarations: { ...createDeclarationRecords(), uses: copy ? [submittedUse({ id: 'copy-use', playerId: 'SOURCE', animalKey: copier.key, kind: 'copy',
    payload: { targetId: 'DONOR', copiedAnimalKey: definition.key } })] : [] }, draft: { ...createDraftRecords(), picks: { SOURCE: copy ? copier.key : definition.key, DONOR: definition.key },
    godAnimalKey: definition.key } }, god: { boundPlayerId: 'TARGET' },
  } });
for (const value of INTERACTION_POLICIES.copy) test(`generated copy.${value}: text agrees with actual copied grant eligibility`, () => {
  const definition = animal('test-signal', { copy: value });
  const rules = createRuleSet([definition, copier]);
  if (value === 'forbidden') assert.throws(() => deriveGrants(room(definition, { copy: true }), rules), /cannot be copied/);
  else {
    const copied = deriveGrants(room(definition, { copy: true }), rules).find(row => row.origin === 'copy');
    assert.equal(copied.animalKey, definition.key); assert.equal(copied.sourceUseId, 'copy-use');
    const source = activation(definition, copied.subject, copied.origin, 'TARGET', copied.grantWindow);
    assert.equal(runtime(source).apply(effect(source)).effect.delta, 4);
  }
  assert.match(text(definition, `copy.${value}`, [copier]), value === 'allowed' ? /虚构拓印者「拓印」可以复制/ : /虚构拓印者「拓印」不能复制/);
});
for (const value of INTERACTION_POLICIES.symbiosis) test(`generated symbiosis.${value}: text agrees with actual grant and nonretroactive window`, () => {
  const definition = animal('test-signal', { symbiosis: value }, { emit: source => ({ effects: [8, 9].map(round =>
    score(source, `event-${round}`, source.instance.subject, 4, { round })), needs: [] }) });
  const rules = createRuleSet([definition]);
  const grants = deriveGrants(room(definition), rules), god = grants.find(row => row.origin === 'symbiosis');
  const copied = deriveGrants(room(definition, { copy: true }), createRuleSet([definition, copier])).find(row => row.origin === 'copy');
  assert.ok(copied);
  assert.equal(Boolean(god), value === 'window');
  assert.ok(grants.some(row => row.origin === 'native'));
  if (god) {
    assert.equal(contains(god.grantWindow, 8), false); assert.equal(contains(god.grantWindow, 9), true);
    const later = deriveGrants(room(definition, { roundNumber: 2 }), rules).find(row => row.origin === 'symbiosis');
    assert.equal(later.grantWindow.from, 1);
    const run = grant => {
      const source = { ...grant, definition }, facts = { definitions: [], restrict() { return this; },
        get: (kind, key) => ({ state: 'known', value: kind === 'placement.final'
          ? players.findIndex(player => player.id === key.playerId) + 1 : 10, refs: [] }) };
      return runPipeline({ ruleSet: rules, instances: [source], facts,
        records: { declarations: createDeclarationRecords(), decisions: createDecisionRecords(), facts: { abilityInputs: [] } },
        links: { links: [], abilityReferences: [], diagnostics: [] },
        game: { scope: { roomId: 'test', roomRound: 1, attemptId: null, gameUuid: null }, players,
          matchRound: 1, baseScores: players.map(() => 0), binding: null, godId: 'GOD', judgeIds: [], mechanical: false },
        observations: { penalties: [], registrations: [] } });
    };
    const first = run(god), next = run(later);
    assert.equal(first.settlement.preview.find(row => row.playerId === god.subject).skillScore, 4);
    assert.equal(first.effects.find(row => row.round === 8).kind, 'note');
    assert.equal(next.settlement.preview.find(row => row.playerId === later.subject).skillScore, 8);
  }
  assert.match(text(definition, `symbiosis.${value}`), value === 'window' ? /首局默认从第 9 回合.*后续局默认从第 1 回合.*不追溯/ : /不能经共生授予/);
});

test('generated constraint redirect reads the supplied real declaration, including configured notice parameters', () => {
  const declaration = localConstraint('test.maximum', { redirect: 'source' }, '最多 {maximum} 次', { params: { maximum: 3 } });
  const definition = animal('test-restriction', { reflection: 'constraint' }, { execution: { rules: [declaration.rule] } });
  const source = activation(definition), original = constraint(source, 'limit', 'TARGET', declaration.rule, { round: 9 });
  assert.equal(runtime(source, [activation(mirror, 'MIRROR')], [declaration]).apply(original).effect.recipient, 'SOURCE');
  assert.match(text(definition, 'reflection.constraint.test.maximum', [mirror], [declaration]), /最多 3 次.*奇数层.*发动者.*偶数层恢复原作用人/);
});
test('generated constraint exemption describes actual notApplicable behavior, never an invented opposite obligation', () => {
  const restricted = localConstraint('test.sleep', { inverse: 'test.exempt' }, '不得操作');
  const exempt = localConstraint('test.exempt', { inverse: 'test.sleep' }, '免除操作限制', { exempt: true });
  const definition = animal('test-restriction', { reflection: 'constraint' }, { constraints: [restricted, exempt], execution: { rules: [restricted.rule] } });
  const source = activation(definition), reflected = runtime(source, [activation(mirror, 'MIRROR')], definition.constraints)
    .apply(constraint(source, 'limit', 'TARGET', restricted.rule, { round: 9 })).effect;
  assert.equal(reflected.rule, exempt.rule);
  assert.equal(evaluateConstraint(exempt, { get: () => assert.fail('Exemption cannot request compliance evidence') }, {}).state, 'notApplicable');
  assert.match(text(definition, 'reflection.constraint.test.sleep', [mirror]), /免除操作限制.*豁免，不要求进行相反操作/);
});
test('loaded copy provider declaration excludes a selector even when both expose grant functions', () => {
  const selector = animal('test-selector', {}, { archetype: 'meta', emit: undefined,
    declare: { ...directed, targets: { ...directed.targets, directed: false } },
    present: { catalogKey: 'test-selector', formKey: 'selection', texts: {} },
    selection: { count: 1, excludeSelf: true, ignoreBans: true }, grants: () => [],
    catalog: { id: 105, name: '虚构变形者', skill: '改形', interactions: [], photo: { id: 105, src: 'test.webp' } } });
  const definition = animal(), line = text(definition, 'copy.allowed', [copier, selector]);
  assert.match(line, /虚构拓印者「拓印」/); assert.equal(line.includes(selector.catalog.name), false);
  const copied = deriveGrants(room(definition, { copy: true }), createRuleSet([definition, copier, selector]));
  assert.equal(copied.filter(row => row.origin === 'copy').length, 1);
});
test('custom symbiosis default text follows the same explicit parameter as the actual grant window', () => {
  const definition = animal(), params = { symbiosisFirstRound: 6 }, rules = createRuleSet([definition], { params });
  const god = deriveGrants(room(definition), rules).find(row => row.origin === 'symbiosis');
  assert.equal(god.grantWindow.from, 6); assert.equal(contains(god.grantWindow, 5), false);
  assert.match(generatedInteractionEntries(definition, { animals: [definition], params }).find(row => row.id === 'symbiosis.window').text,
    /首局默认从第 6 回合/);
});
test('public catalog combines generated text and authored supplements with only six policy values and four plain display flags', () => {
  const definition = animal('test-signal', {}, { catalog: { id: 100, name: '虚构信使', skill: '信号',
    interactions: ['补充：本能力仍需真实证据。'], photo: { id: 100, src: 'test.webp' } } });
  const role = publicCatalog({ animals: [definition, shield, mirror, plating, copier] }).roles.find(row => row.id === 100);
  assert.deepEqual(role.interactionPolicies, defaultPolicies);
  assert.deepEqual(role.interactionTags, { immunity: true, reflection: true, copy: true, armor: true });
  assert.equal(role.interactions.at(-1), definition.catalog.interactions[0]);
  assert.match(role.interactions.join(' '), /虚构immunity使「测试immunity」/);
  assert.equal(JSON.stringify(role).includes('params'), false);
  role.interactionPolicies.copy = 'changed'; assert.equal(definition.interactions.copy, 'allowed');
});
test('every loaded animal alone produces final interaction text without the name of any unloaded animal', () => {
  const animals = loadAllAnimals();
  for (const definition of animals) {
    const generated = publicCatalog({ animals: [definition] }).roles[0].interactions.join('\n');
    for (const other of animals.filter(row => row.key !== definition.key))
      assert.equal(generated.includes(other.catalog.name), false, `${definition.key} mentions unloaded ${other.key}`);
  }
});
