import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { validateDeclaration, validatePassiveGrant } from '#server/engine/rules/kernel/declarations.mjs';

const policies = { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none', copy: 'allowed', symbiosis: 'window' };
const declare = { stages: ['pre'], charges: 1, acceptance: 'auto', targets: { directed: false, count: 0, allowSelf: true },
  schema: { type: 'object', additionalProperties: false }, crossGame: { noRepeatTarget: false } };
function definition(key, { passive = false, symbiosis = 'window', ...extra } = {}) {
  return defineAnimal({ key, archetype: passive ? 'passiveTrigger' : 'declaredScore', status: 'released', uses: [],
    params: {}, paramsSchema: { type: 'object', additionalProperties: false }, interactions: { ...policies, symbiosis },
    present: { catalogKey: key, formKey: passive ? null : 'test', texts: {} },
    ...(passive ? {} : { declare }), ...(extra.archetype === 'meta' ? {} : { emit: () => ({ effects: [], needs: [] }) }), ...extra });
}
const copier = definition('test-copy-provider', { archetype: 'meta', copyProvider: true, declare: { ...declare,
  targets: { directed: false, count: 1, allowSelf: false },
  schema: { type: 'object', required: ['targetId'], properties: { targetId: { type: 'string' } }, additionalProperties: false } },
  grants: ({ choice, state, copies }) => copies.map(copy => ({ animalKey: copy.animalKey, owner: choice.owner,
    subject: choice.subject, origin: choice.origin === 'symbiosis' ? 'symbiosis' : 'copy', state: copy.current ? state : 'revoked',
    grantWindow: choice.window, sourceUseId: copy.useId })) });
const selector = (symbiosis = 'window') => definition('test-selector', { archetype: 'meta', symbiosis,
  selection: { count: 1, excludeSelf: true, ignoreBans: true }, grants: () => [] });
const room = (key, godKey = key) => ({ meta: { phase: 'pregame', gameNumber: 1 }, players: ['SOURCE', 'TARGET', 'DONOR'].map(id => ({ id })),
  roster: { god: { id: 'GOD' } }, current: { records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: { ...createDraftRecords(), picks: { SOURCE: key }, godAnimalKey: godKey } },
    god: { boundPlayerId: 'TARGET' } } });
const forbidden = action => assert.throws(action, error => error.status === 409 && error.code === 'symbiosis_forbidden');
const missingGrant = action => assert.throws(action, error => error.status === 409 && /合法自动授予/.test(error.message));
const god = { actorType: 'god', ownerId: 'GOD', kind: 'use', payload: {} };
const native = { playerId: 'SOURCE', kind: 'use', payload: {} };
function copiedRoom(target, { divine = false } = {}) {
  const input = room(copier.key), owner = divine ? { actorType: 'god', ownerId: 'GOD' } : { playerId: 'SOURCE' };
  input.current.records.draft.picks.DONOR = target.key;
  setDeclarations(input, { uses: [submittedUse({ ...owner, playerId: divine ? 'TARGET' : 'SOURCE', id: 'approved-copy', animalKey: copier.key, kind: 'copy',
    payload: { targetId: 'DONOR', copiedAnimalKey: target.key } })], reviews: [{ id: 'approved-copy', status: 'approved', reviewAuthority: 'human' }] });
  return input;
}

test('symbiosis forbidden direct definitions block God grants and declarations but retain native and ordinary copies', () => {
  for (const passive of [false, true]) {
    const target = definition('test-forbidden', { passive, symbiosis: 'forbidden' }), rules = createRuleSet([target, copier]);
    const input = room(target.key), grants = deriveGrants(input, rules);
    assert.equal(grants.filter(row => row.origin === 'symbiosis').length, 0);
    assert.ok(grants.some(row => row.origin === 'native' && row.animalKey === target.key));
    forbidden(() => validateDeclaration(rules, input, god));
    missingGrant(() => validatePassiveGrant(rules, input, { animalKey: target.key, ownerId: 'GOD', subjectId: 'TARGET', origin: 'symbiosis' }));
    const copied = copiedRoom(target);
    assert.ok(deriveGrants(copied, rules).some(row => row.origin === 'copy' && row.animalKey === target.key));
    if (passive) {
      assert.equal(validatePassiveGrant(rules, input, { animalKey: target.key, ownerId: 'SOURCE', origin: 'native' }).record, false);
      assert.equal(validatePassiveGrant(rules, copied, { animalKey: target.key, ownerId: 'SOURCE', origin: 'copy' }).record, false);
    } else {
      assert.equal(validateDeclaration(rules, input, native).animalKey, target.key);
      assert.equal(validateDeclaration(rules, copied, native).animalKey, target.key);
    }
  }
});

test('symbiosis forbidden applies to both selected form and selector without suppressing their native forms', () => {
  for (const passive of [false, true]) for (const denied of ['selector', 'form']) {
    const form = definition('test-form', { passive, symbiosis: denied === 'form' ? 'forbidden' : 'window' });
    const selecting = selector(denied === 'selector' ? 'forbidden' : 'window'), rules = createRuleSet([selecting, form]);
    const input = room(selecting.key);
    input.current.records.draft.abilitySelections = Object.fromEntries(['SOURCE', 'GOD'].map(owner => [owner,
      { animalKey: selecting.key, status: 'confirmed', options: [form.key], chosenAnimalKey: form.key }]));
    const grants = deriveGrants(input, rules);
    assert.equal(grants.some(row => row.origin === 'symbiosis'), false);
    assert.ok(grants.some(row => row.origin === 'native' && row.animalKey === form.key && row.selectedAnimalKey === selecting.key));
    forbidden(() => validateDeclaration(rules, input, god));
    missingGrant(() => validatePassiveGrant(rules, input, { animalKey: selecting.key, ownerId: 'GOD', subjectId: 'TARGET', origin: 'symbiosis' }));
    if (passive) assert.equal(validatePassiveGrant(rules, input, { animalKey: selecting.key, ownerId: 'SOURCE', origin: 'native' }).animalKey, form.key);
    else assert.equal(validateDeclaration(rules, input, native).animalKey, form.key);
  }
});

test('God borrowed copy provider cannot create or execute a forbidden symbiotic copy while ordinary copying remains allowed', () => {
  for (const passive of [false, true]) {
    const target = definition('test-forbidden', { passive, symbiosis: 'forbidden' }), rules = createRuleSet([copier, target]);
    const input = copiedRoom(target, { divine: true }), grants = deriveGrants(input, rules);
    assert.ok(grants.some(row => row.origin === 'symbiosis' && row.animalKey === copier.key));
    assert.equal(grants.some(row => row.origin === 'symbiosis' && row.animalKey === target.key), false);
    const unapproved = copiedRoom(target, { divine: true }); setDeclarations(unapproved);
    forbidden(() => validateDeclaration(rules, unapproved, { ...god, kind: 'copy', payload: { targetId: 'DONOR' } }));
    forbidden(() => validateDeclaration(rules, input, god));
    missingGrant(() => validatePassiveGrant(rules, input, { animalKey: target.key, ownerId: 'GOD', subjectId: 'TARGET', origin: 'symbiosis' }));
    const ordinary = copiedRoom(target);
    assert.ok(deriveGrants(ordinary, rules).some(row => row.origin === 'copy' && row.animalKey === target.key));
    if (passive) assert.equal(validatePassiveGrant(rules, ordinary, { animalKey: target.key, ownerId: 'SOURCE', origin: 'copy' }).record, false);
    else assert.equal(validateDeclaration(rules, ordinary, native).animalKey, target.key);
    const blank = copiedRoom(target); setDeclarations(blank);
    assert.equal(validateDeclaration(rules, blank, { ...native, kind: 'copy', payload: { targetId: 'DONOR' } }).payload.copiedAnimalKey, target.key);
  }
});
