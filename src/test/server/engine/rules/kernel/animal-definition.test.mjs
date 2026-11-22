import test from 'node:test';
import assert from 'node:assert/strict';
import { defineAnimal, validateAnimalDefinition, animalDefinitionErrors, INTERACTION_POLICIES }
  from '#server/engine/rules/define-animal.mjs';
import { ANIMAL_ARCHETYPES, ARCHETYPE_KEYS, IMPLEMENTED_ARCHETYPES, getArchetype } from '#server/engine/rules/archetypes.mjs';

// Pure definition boundary (§N.1.3): these are authored definitions, not room/current fixtures.
// Rule source: architecture §§5.3,15.4–15.8 / checklist 2.4–2.5a.
const emptyEmission = () => ({ effects: [], needs: [] });
const definition = patch => ({ key: 'elephant', archetype: 'passiveTrigger', status: 'testing',
  uses: ['placement.final'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params: { promote: 2, minRank: 4 },
  paramsSchema: { type: 'object', required: ['promote', 'minRank'], additionalProperties: false,
    properties: { promote: { type: 'integer', minimum: 1 }, minRank: { type: 'integer', minimum: 1 } } },
  present: { catalogKey: 'elephant', formKey: null, texts: {} }, emit: emptyEmission, ...patch });
const reject = value => {
  assert.ok(animalDefinitionErrors(value).length > 0);
  assert.throws(() => validateAnimalDefinition(value), error => error instanceof TypeError
    && error.code === 'animal_definition' && Array.isArray(error.errors) && error.errors.length > 0);
  assert.throws(() => defineAnimal(value), error => error.code === 'animal_definition');
};

test('elephant definition architecture §15: valid authored definition → detached immutable metadata and callbacks', () => {
  const source = definition({ present: { catalogKey: 'elephant', formKey: null, texts: { delta: emptyEmission } } });
  const before = { ...source, params: { ...source.params }, uses: [...source.uses] };
  const result = defineAnimal(source);
  assert.equal(validateAnimalDefinition(source), source);
  assert.deepEqual(animalDefinitionErrors(source), []);
  assert.deepEqual(source, before);
  assert.notEqual(result, source);
  assert.notEqual(result.params, source.params);
  assert.equal(result.emit, source.emit);
  assert.equal(result.present.texts.delta, source.present.texts.delta);
  assert.equal(Object.isFrozen(source), false);
  source.params.promote += 1; source.uses.push('eliminationRound');
  assert.equal(result.params.promote, before.params.promote);
  assert.deepEqual(result.uses, before.uses);
  for (const value of [result, result.params, result.paramsSchema.properties, result.uses,
    result.interactions, result.present, result.present.texts]) assert.equal(Object.isFrozen(value), true);
  assert.throws(() => { result.params.promote += 1; }, TypeError);
});

for (const field of ['key', 'archetype', 'status', 'uses', 'interactions', 'params', 'paramsSchema', 'present'])
  test(`elephant definition architecture §15: missing ${field} → definition rejects without mutation`, () => {
    const source = definition(); delete source[field];
    const keys = Object.keys(source); reject(source); assert.deepEqual(Object.keys(source), keys);
  });

for (const policy of Object.keys(INTERACTION_POLICIES)) {
  test(`elephant definition architecture §15.4: missing ${policy} → no interaction default is inferred`, () => {
    const source = definition(); delete source.interactions[policy];
    reject(source); assert.equal(Object.hasOwn(source.interactions, policy), false);
  });
  test(`elephant definition architecture §15.4: unknown ${policy} → definition rejects`, () => {
    const source = definition(); source.interactions[policy] = 'unregistered'; reject(source);
  });
}

const badMetadata = [
  ['numeric key', { key: 1 }], ['empty key', { key: '' }], ['unstable key', { key: 'Elephant' }],
  ['unknown status', { status: 'enabled' }], ['unknown archetype', { archetype: 'newLifecycle' }],
  ['missing emitter', { emit: null }], ['nonfunction window', { window: true }],
  ['scalar uses', { uses: 'kill' }], ['empty fact kind', { uses: [''] }],
  ['invalid fact kind', { uses: ['kill event'] }], ['duplicate fact kind', { uses: ['kill', 'kill'] }],
  ['sparse uses', { uses: Array(1) }], ['nonrecord params', { params: [] }],
  ['nonfinite params', { params: { promote: Infinity, minRank: 4 } }],
  ['function params', { params: { promote: emptyEmission, minRank: 4 } }],
  ['missing catalog key', { present: { formKey: null, texts: {} } }],
  ['missing form key', { present: { catalogKey: 'elephant', texts: {} } }],
  ['missing texts', { present: { catalogKey: 'elephant', formKey: null } }],
  ['invalid text template', { present: { catalogKey: 'elephant', formKey: null, texts: { delta: [] } } }],
];
for (const [condition, patch] of badMetadata)
  test(`elephant definition architecture §15: ${condition} → definition rejects`, () => reject(definition(patch)));

test('elephant definition architecture §15.2: syntactically valid new fact kind → local validation defers catalog lookup', () => {
  const source = definition({ uses: ['custom.futureFact'] });
  assert.deepEqual(defineAnimal(source).uses, source.uses);
  assert.deepEqual(defineAnimal(definition({ uses: [] })).uses, []);
});

test('elephant definition architecture §15.4: author provides all policy alternatives → values survive unchanged', () => {
  for (const [key, values] of Object.entries(INTERACTION_POLICIES)) for (const value of values) {
    const source = definition(); source.interactions[key] = value;
    assert.deepEqual(defineAnimal(source).interactions, source.interactions);
  }
  const source = definition(); source.interactions.additional = 'none'; reject(source);
  for (const copyProvider of [false, 'copy', 1]) reject(definition({ copyProvider }));
  reject(definition({ copyProvider: true }));
  const provider = definition({ archetype: 'meta', copyProvider: true, grants: () => [],
    present: { catalogKey: 'elephant', formKey: 'copy', texts: {} } });
  delete provider.emit;
  assert.equal(defineAnimal(provider).copyProvider, true);
});

const parameterSchema = { type: 'object', required: ['config', 'weights'], additionalProperties: false, properties: {
  config: { type: 'object', required: ['mode', 'enabled'], additionalProperties: false, properties: {
    mode: { type: 'string', enum: ['bounded', 'open'] }, enabled: { type: 'boolean' },
    limit: { type: ['integer', 'null'], minimum: 1, maximum: 8 },
  } }, weights: { type: 'array', items: { type: 'number', minimum: 0, maximum: 1 } },
} };
const parameters = () => ({ config: { mode: 'bounded', enabled: true, limit: null }, weights: [0, 0.5, 1] });
test('elephant definition architecture §15.5: nested types enum limits items and null union → valid parameters remain detached', () => {
  const source = definition({ params: parameters(), paramsSchema: parameterSchema });
  const result = defineAnimal(source);
  assert.deepEqual(result.params, source.params); assert.deepEqual(result.paramsSchema, parameterSchema);
  assert.notEqual(result.params.config, source.params.config);
  assert.notEqual(result.paramsSchema.properties.config, parameterSchema.properties.config);
});

const invalidParameters = [
  ['required nested value absent', value => { delete value.config.enabled; }],
  ['wrong nested type', value => { value.config.enabled = 1; }],
  ['unknown enum', value => { value.config.mode = 'other'; }],
  ['below minimum', value => { value.config.limit = 0; }],
  ['above maximum', value => { value.config.limit = 9; }],
  ['noninteger union', value => { value.config.limit = 1.5; }],
  ['unknown property', value => { value.extra = 1; }],
  ['unknown nested property', value => { value.config.extra = 1; }],
  ['wrong array item type', value => { value.weights.push('0'); }],
  ['array item exceeds maximum', value => { value.weights.push(2); }],
  ['wrong container type', value => { value.weights = {}; }],
  ['sparse parameter array', value => { value.weights = Array(1); }],
];
for (const [condition, change] of invalidParameters)
  test(`elephant definition architecture §15.5: ${condition} → parameter validation rejects`, () => {
    const params = parameters(); change(params); reject(definition({ params, paramsSchema: parameterSchema }));
  });

const invalidSchemas = [
  null, [], { type: 'float' }, { type: [] }, { type: ['number', 'number'] }, { required: 'value' },
  { required: ['value', 'value'] }, { properties: [] }, { properties: { value: true } },
  { additionalProperties: 1 }, { enum: [] }, { enum: [1, 1] }, { enum: [undefined] },
  { minimum: '0' }, { maximum: Infinity }, { minimum: 2, maximum: 1 }, { items: [] }, { default: 1 },
  { optionLabels: { a: 'A' } }, { enum: ['a'], optionLabels: { b: 'B' } }, { enum: ['a'], optionLabels: { a: '' } },
];
for (const [index, schema] of invalidSchemas.entries())
  test(`elephant definition architecture §15.5: malformed schema variant ${index} → schema validation rejects`, () =>
    reject(definition({ paramsSchema: schema })));

test('elephant definition architecture §15.5: additional-property schema and structural enum → nested data is checked', () => {
  const paramsSchema = { type: 'object', additionalProperties: { type: 'object', enum: [{ reward: 1, enabled: true }] } };
  assert.deepEqual(defineAnimal(definition({ params: { variant: { enabled: true, reward: 1 } }, paramsSchema })).params,
    { variant: { enabled: true, reward: 1 } });
  reject(definition({ params: { variant: { enabled: true, reward: 2 } }, paramsSchema }));
  reject(definition({ paramsSchema: { enum: [{ a: 1, b: 2 }, { b: 2, a: 1 }] } }));
});

for (const archetype of IMPLEMENTED_ARCHETYPES)
  test(`elephant definition architecture §5.3: ${archetype} compatible facets → only lifecycle defaults are filled`, () => {
    const source = definition({ archetype, present: { catalogKey: 'elephant', formKey: 'elephant-form', texts: {} } });
    if (['auraInterceptor', 'declaredInterceptor'].includes(archetype)) {
      source.intercept = { slot: 'immunity', target: activation => activation.instance.subject,
        apply: effect => ({ effect, derived: [] }) };
      if (archetype === 'auraInterceptor') delete source.emit;
    }
    if (archetype === 'passivePlacement') source.placement = { slot: 'placement', apply: () => ({ effects: [], needs: [] }) };
    if (archetype === 'finalizer') source.finalize = { slot: 'share', apply: () => ({ effects: [], needs: [] }) };
    if (archetype === 'meta') { delete source.emit; source.grants = () => []; }
    if (['declaredDeferredTarget', 'timedCommand'].includes(archetype)) source.resolve = () => ({ state: 'bound', value: null });
    if (['timedCommand', 'entryConstraint'].includes(archetype)) source.execution = { rules: ['test.rule'], mode: 'notification', audience: 'affected' };
    const before = { ...source };
    const result = defineAnimal(source);
    assert.deepEqual(source, before);
    assert.deepEqual(result.interactions, source.interactions);
    if (!getArchetype(archetype).declaration) assert.equal(Object.hasOwn(result, 'declare'), false);
    else {
      assert.deepEqual(result.declare, { stages: getArchetype(archetype).declaration.stages, charges: 1 });
      assert.equal(Object.hasOwn(result.declare, 'targets'), false);
      assert.equal(Object.hasOwn(source, 'declare'), false);
    }
  });

test('declaration schema enum with option labels → labels are kept for the page form', () => {
  const schema = { type: 'object', properties: { side: { type: 'string', enum: ['up', 'down'], optionLabels: { up: '上', down: '下' } } } };
  const source = definition({ archetype: 'declaredScore', declare: { stages: ['pre'], charges: 1, schema },
    present: { catalogKey: 'elephant', formKey: 'elephant-form', texts: {} } });
  assert.deepEqual(defineAnimal(source).declare.schema, schema);
});

test('elephant definition architecture §5.3: explicit declaration options → author stages charges and targets are retained', () => {
  const source = definition({ archetype: 'declaredScore', declare: { stages: ['pre'], charges: 2,
    targets: { count: 1, allowSelf: false }, schema: { type: 'object' } },
  present: { catalogKey: 'elephant', formKey: 'elephant-form', texts: {} } });
  assert.deepEqual(defineAnimal(source).declare, source.declare);
});

for (const [condition, patch] of [
  ['passive declaration', { declare: {} }], ['passive resolver', { resolve: emptyEmission }],
  ['interceptor on score prototype', { intercept: { slot: 'armor' } }], ['grant facet on score prototype', { grants: emptyEmission }],
  ['finalizer on score prototype', { finalize: { slot: 'share' } }], ['randomness on passive', { random: { dice: 1 } }],
]) test(`elephant definition architecture §5.3: ${condition} → incompatible facets reject`, () => reject(definition(patch)));

test('elephant definition architecture §5.3: invalid declaration options or missing deferred resolver → definition rejects', () => {
  const source = definition({ archetype: 'declaredScore', present: { catalogKey: 'elephant', formKey: 'elephant-form', texts: {} } });
  for (const declare of [null, { stages: ['during'] }, { stages: [] }, { charges: 0 }, { charges: 1.5 },
    { validate: true }, { targets: [] }, { schema: { type: 'unsupported' } }]) reject({ ...source, declare });
  reject({ ...source, present: { ...source.present, formKey: null } });
  reject({ ...source, archetype: 'declaredDeferredTarget' });
});

test('elephant definition architecture §5.3: postgame random lock metadata → configuration is preserved without drawing', () => {
  const source = definition({ archetype: 'postgameAction', random: { dice: 2 },
    present: { catalogKey: 'elephant', formKey: 'elephant-form', texts: {} } });
  assert.deepEqual(defineAnimal(source).random, source.random);
  reject({ ...source, random: { dice: 0 } });
});

test('elephant definition architecture §5.3: eleven catalogued lifecycles → unimplemented presets are explicit and cannot execute', () => {
  assert.equal(ARCHETYPE_KEYS.length, 11);
  assert.ok(IMPLEMENTED_ARCHETYPES.includes('timedCommand'));
  assert.ok(IMPLEMENTED_ARCHETYPES.includes('entryConstraint'));
  for (const key of ARCHETYPE_KEYS) {
    const metadata = getArchetype(key);
    assert.equal(metadata, ANIMAL_ARCHETYPES[key]);
    assert.equal(Object.isFrozen(metadata), true);
    if (!metadata.implemented) reject(definition({ archetype: key }));
  }
  assert.throws(() => getArchetype('unknown'), error => error.code === 'animal_archetype');
});

test('interceptor definitions architecture §6: known slot, callable target/apply and no reentry → checked before registration', () => {
  const aura = definition({ archetype: 'auraInterceptor', intercept: {
    slot: 'immunity', target: activation => activation.instance.subject, apply: effect => ({ effect, derived: [] }) } });
  delete aura.emit;
  assert.equal(defineAnimal(aura).intercept.slot, 'immunity');
  for (const intercept of [null, {}, { ...aura.intercept, slot: 'emit' }, { ...aura.intercept, apply: null },
    { ...aura.intercept, target: 'A' }, { ...aura.intercept, reenter: 'reflection' }]) reject({ ...aura, intercept });
});

test('elephant definition architecture §15: cyclic or nonplain metadata → validation rejects without recursion or caller mutation', () => {
  const cyclic = definition(); cyclic.params.self = cyclic.params; reject(cyclic);
  const schema = {}; schema.properties = { self: schema }; reject(definition({ paramsSchema: schema }));
  const enumValue = {}; enumValue.self = enumValue; reject(definition({ paramsSchema: { enum: [enumValue] } }));
  reject(definition({ draft: new Map() }));
  const source = definition(); source.params[Symbol('hidden')] = 1; reject(source);
});

test('elephant definition architecture §15: throwing callbacks are authored → validation and freezing never execute them', () => {
  let calls = 0;
  const callback = () => { calls++; throw new Error(); };
  const source = definition({ emit: callback, window: callback,
    present: { catalogKey: 'elephant', formKey: null, texts: { label: callback } } });
  assert.equal(defineAnimal(source).emit, callback); assert.equal(calls, 0);
  assert.equal(Object.isFrozen(callback), false);
});

test('registration declaration: six generic kinds preserve explicit actors, phases and fact schema as immutable input', () => {
  const registrations = [{ id: 'placement', kind: 'fact-record', actors: ['judge'], phases: ['postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'placement.final', when: { activationFromAfter: 1 },
    schema: { type: 'object', properties: { rank: { type: 'integer', minimum: 1, maximum: 8 } }, additionalProperties: false } }];
  const source = definition({ registrations });
  const result = defineAnimal(source);
  assert.deepEqual(result.registrations, registrations);
  assert.notEqual(result.registrations, registrations);
  assert.equal(Object.isFrozen(result.registrations[0].actors), true);
  for (const kind of ['declaration', 'execution', 'battle-record', 'fact-record', 'review', 'settlement']) {
    assert.equal(defineAnimal(definition({ registrations: [{ ...registrations[0], kind }] })).registrations[0].kind, kind);
  }
});

test('registration declaration: malformed kinds, identity, audience, phase, schema or unknown fields are rejected', () => {
  const row = { id: 'placement', kind: 'fact-record', actors: ['judge'], phases: ['postgame'], command: 'record_rule_fact' };
  for (const registrations of [null, {}, [null], [{ ...row, kind: 'elephant-form' }], [{ ...row, id: '' }], [row, row],
    [{ ...row, actors: [] }], [{ ...row, actors: ['spectator'] }], [{ ...row, actors: ['judge', 'judge'] }],
    [{ ...row, phases: [] }], [{ ...row, phases: ['finished'] }], [{ ...row, command: '' }],
    [{ ...row, factKind: 'bad kind' }], [{ ...row, schema: { type: 'unsupported' } }],
    [{ ...row, when: { animalKey: 'elephant' } }], [{ ...row, when: { subjectRank: 0 } }],
    [{ ...row, when: { activationFromAfter: 0 } }], [{ ...row, unsupported: true }],
    [{ ...row, metric: '' }], [{ ...row, command: 'record rule fact' }]]) {
    reject(definition({ registrations }));
  }
  assert.deepEqual(defineAnimal(definition({ registrations: [] })).registrations, []);
});

test('definition-owned input readers and registration validators are callable metadata, never executed while defining', () => {
  let calls = 0;
  const hook = () => { calls++; throw new Error('not during registration'); };
  const source = definition({ records: { payloadInput: hook, decisions: hook, resolutions: hook, requiredTimings: hook },
    registrations: [{ id: 'battle', kind: 'battle-record', actors: ['owner'], phases: ['playing'],
      command: 'record_combat', validate: hook }] });
  const result = defineAnimal(source);
  assert.equal(result.records.payloadInput, hook);
  assert.equal(result.registrations[0].validate, hook);
  assert.equal(calls, 0);
  assert.equal(Object.isFrozen(result.records), true);
  reject(definition({ records: { payloadInput: true } }));
  reject(definition({ records: { unexpected: hook } }));
  reject(definition({ registrations: [{ ...source.registrations[0], validate: null }] }));
});

test('selection contract preserves a generic positive count and explicit policies without executing or adding defaults', () => {
  for (const count of [1, 3, 8]) {
    const selection = { count, excludeSelf: true, ignoreBans: false };
    const result = defineAnimal(definition({ selection }));
    assert.deepEqual(result.selection, selection);
    assert.notEqual(result.selection, selection);
    assert.equal(Object.isFrozen(result.selection), true);
  }
  assert.equal(Object.hasOwn(defineAnimal(definition()), 'selection'), false);
  for (const selection of [null, [], {}, { count: 0, excludeSelf: true, ignoreBans: true },
    { count: 1.5, excludeSelf: true, ignoreBans: true },
    { count: Number.MAX_SAFE_INTEGER + 1, excludeSelf: true, ignoreBans: true },
    { count: 1, excludeSelf: 1, ignoreBans: true }, { count: 1, excludeSelf: true, ignoreBans: 'yes' },
    { count: 1, excludeSelf: true, ignoreBans: true, extra: true }]) reject(definition({ selection }));
});

test('registration input contract retains synchronous authorize and basis callbacks plus explicit visibility without calling them', () => {
  let calls = 0;
  const hook = () => { calls++; throw new Error('must not execute during definition'); };
  const row = { id: 'input', kind: 'fact-record', actors: ['owner', 'judge'], phases: ['postgame'],
    command: 'record_animal_input', authorize: hook, participants: hook, form: hook, basis: hook, validate: data => ({ ...data, normalized: true }) };
  for (const visibility of ['public', 'owner_private', 'judge']) {
    const saved = defineAnimal(definition({ registrations: [{ ...row, visibility }] })).registrations[0];
    for (const key of ['authorize', 'participants', 'form', 'basis']) assert.equal(saved[key], hook);
    assert.equal(saved.validate, row.validate);
    assert.equal(saved.visibility, visibility);
  }
  assert.equal(calls, 0);
  assert.equal(Object.hasOwn(defineAnimal(definition({ registrations: [row] })).registrations[0], 'visibility'), false);
  for (const patch of [{ authorize: null }, { basis: {} }, { authorize: async () => true },
    { basis: function* () { yield 1; } }, { visibility: 'private' }, { visibility: null }])
    reject(definition({ registrations: [{ ...row, ...patch }] }));
});

test('demo contract: four slots retain detached pure opening/lesson data and callbacks without executing any function', () => {
  let calls = 0;
  const callback = () => { calls++; throw new Error('must not run during definition'); };
  const demo = { opening: { stage: 'playing', values: [1, true, null, 'guide'] },
    declarations: callback, plans: callback, lesson: callback };
  const result = defineAnimal(definition({ demo }));
  assert.equal(calls, 0);
  assert.equal(result.demo.declarations, callback);
  assert.equal(result.demo.plans, callback);
  assert.equal(result.demo.lesson, callback);
  assert.notEqual(result.demo.opening, demo.opening);
  assert.equal(Object.isFrozen(result.demo.opening.values), true);
  assert.deepEqual(defineAnimal(definition({ demo: { lesson: { title: 'guide', steps: ['read'] } } })).demo.lesson,
    { title: 'guide', steps: ['read'] });
});

test('demo contract: unknown slots, executable opening, nested callback data or malformed callback slots reject', () => {
  const callback = () => [];
  for (const demo of [null, [], { unsupported: callback }, { opening: callback }, { opening: 'strategy' },
    { opening: { hidden: callback } }, { declarations: [] }, { plans: {} }, { lesson: { hidden: callback } }]) {
    reject(definition({ demo }));
  }
});

test('achievement contract: ordered public metadata and synchronous callbacks stay detached/frozen without execution', () => {
  let calls = 0;
  const callback = () => { calls++; throw new Error('not during achievement definition'); };
  const achievements = { definitions: [{ id: 'probe-award', title: 'Probe', description: 'A defined achievement', order: 3 }],
    roundOrder: 2, perRound: callback, forUse: callback };
  const result = defineAnimal(definition({ achievements }));
  assert.equal(calls, 0);
  assert.deepEqual(result.achievements.definitions, achievements.definitions);
  assert.notEqual(result.achievements.definitions, achievements.definitions);
  assert.equal(Object.isFrozen(result.achievements.definitions[0]), true);
  assert.equal(Object.isFrozen(result.achievements), true);
  assert.equal(result.achievements.roundOrder, 2);
  assert.equal(result.achievements.perRound, callback);
  assert.equal(result.achievements.forUse, callback);
});

test('achievement contract: malformed/unknown fields, duplicate local identities/order and nonsynchronous callbacks reject', () => {
  const row = { id: 'probe-award', title: 'Probe', description: 'A defined achievement', order: 1 };
  for (const achievements of [null, [], {}, { definitions: {} }, { definitions: [null] },
    { definitions: Array(1) }, { definitions: [{ ...row, id: '' }] }, { definitions: [{ ...row, title: '' }] },
    { definitions: [{ ...row, description: '' }] }, { definitions: [{ ...row, order: 0 }] },
    { definitions: [{ ...row, order: 1.5 }] }, { definitions: [{ ...row, order: Number.MAX_SAFE_INTEGER + 1 }] },
    { definitions: [row, { ...row, order: 2 }] }, { definitions: [row, { ...row, id: 'other-award' }] },
    { definitions: [{ ...row, extra: true }] }, { definitions: [row], extra: true },
    { definitions: [row], roundOrder: 0 }, { definitions: [row], roundOrder: 1.5 },
    { definitions: [row], roundOrder: Number.MAX_SAFE_INTEGER + 1 }, { definitions: [row], perRound: null },
    { definitions: [row], forUse: {} }, { definitions: [row], perRound: async () => [] },
    { definitions: [row], forUse: function* () { yield row; } }]) {
    reject(definition({ achievements }));
  }
});

test('suppression metadata: owned rules and explicit observation identities validate without executing behavior', () => {
  const observations = [{ kind: 'placement.final', subjectField: 'playerId' }];
  const source = definition({ suppression: { observations } });
  assert.deepEqual(defineAnimal(source).suppression, { observations });
  const constraint = { rule: 'ability.suppressed', onReflect: { redirect: 'source' },
    compliance: { fact: 'placement.final', check: () => 'satisfied' }, exceptions: [],
    penalty: { requirement: 'suppression', delta: -1 }, notice: 'skip the named round', params: {} };
  const announced = defineAnimal(definition({ constraints: [constraint],
    suppression: { rule: constraint.rule, announce: 'declaration' } }));
  assert.equal(announced.suppression.announce, 'declaration');
  reject(definition({ constraints: [constraint], suppression: { rule: constraint.rule, announce: 'round' } }));
  for (const suppression of [null, {}, { hidden: true }, { rule: 'not.owned' }, { observations: [] },
    { observations: ['placement.final'] }, { observations: [{ kind: 'missing', subjectField: 'playerId' }] },
    { observations: [{ kind: 'placement.final', subjectField: '' }] }, { observations: [...observations, ...observations] },
    { announce: 'declaration' }, { rule: 'not.owned', announce: true }, { observations, announce: 'round' }]) {
    reject(definition({ suppression }));
  }
});

test('elephant definition architecture §15: recursively frozen authored input → defaults and validation need no mutation', () => {
  const freeze = value => {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze); Object.freeze(value);
    }
    return value;
  };
  const source = freeze(definition({ archetype: 'declaredScore', declare: { targets: { allowSelf: false } },
    present: { catalogKey: 'elephant', formKey: 'elephant-form', texts: {} } }));
  const result = defineAnimal(source);
  assert.notEqual(result.declare, source.declare);
  assert.deepEqual(source.declare, { targets: { allowSelf: false } });
  assert.equal(Object.hasOwn(result.declare, 'stages'), true);
  assert.equal(Object.hasOwn(result.declare, 'charges'), true);
  assert.deepEqual(result.interactions, source.interactions);
});
