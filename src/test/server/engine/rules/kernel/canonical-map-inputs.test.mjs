import test from 'node:test';
import assert from 'node:assert/strict';
import { immutable, isImmutable, canonical, canonicalText, frozenInPlace }
  from '#server/engine/rules/shared/immutable.mjs';
import { draftPick, selectionRecord, resolveSelectedAbility, selectionHolders }
  from '#server/engine/rules/shared/ability-selection.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { validateDeclaration } from '#server/engine/rules/kernel/declarations.mjs';
import { canAdvance } from '#server/engine/rules/kernel/lifecycle.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';

const prototypeIds = ['__proto__', 'constructor', 'toString', 'hasOwnProperty',
  'valueOf', 'toLocaleString', 'isPrototypeOf', 'propertyIsEnumerable'];
const interactions = { targeting: 'notDirected', immunity: 'none', reflection: 'none',
  armor: 'none', copy: 'allowed', symbiosis: 'window' };
const form = (key, id) => ({ key, catalog: { id, name: key }, status: 'released',
  archetype: 'declaredScore', uses: [], interactions,
  declare: { stages: ['pre'], charges: 1, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
    crossGame: {}, schema: { type: 'object', additionalProperties: false, properties: {} } } });
const chooser = { ...form('elephant', 2), selection: { count: 1, excludeSelf: true, ignoreBans: true } };
const deer = form('deer', 4);
const copier = { ...form('parrot', 7), copyProvider: true,
  declare: { ...form('parrot', 7).declare, targets: { count: 1, field: 'targetId', allowSelf: false, directed: false },
    schema: { type: 'object', required: ['targetId'], additionalProperties: false,
      properties: { targetId: { type: 'string' } } } } };
const rules = createRuleSet([chooser, deer, copier]);
const confirmation = () => ({ animalKey: 'elephant', actorType: 'player', options: ['deer'],
  chosenAnimalKey: 'deer', status: 'confirmed' });
function room(ids, picks = {}, abilitySelections = {}) {
  return { id: 'canonical-maps', games: [], meta: { phase: 'pregame', gameNumber: 1,  settings: {} },
    players: ids.map(id => ({ id })), current: { records: {
      draft: { ...createDraftRecords(), picks, abilitySelections }, declarations: createDeclarationRecords(),
      facts: createFactRecords(), decisions: createDecisionRecords(), receipts: createReceiptRecords(),
      observations: createObservationRecords(),
    }, god: {} } };
}
const ownMap = entries => Object.fromEntries(entries);

for (const id of prototypeIds) {
  test(`empty ordinary draft maps: ${id} does not create a choice, selection or grant`, () => {
    const input = room([id]), before = structuredClone(input);
    assert.equal(Object.getPrototypeOf(input.current.records.draft.picks), Object.prototype);
    assert.equal(draftPick(input, id), undefined);
    assert.equal(selectionRecord(input, id), null);
    assert.equal(resolveSelectedAbility(input, { playerId: id }, rules), null);
    assert.deepEqual(selectionHolders(input, rules), []);
    assert.deepEqual(deriveGrants(input, rules), []);
    assert.throws(() => validateDeclaration(rules, input, { playerId: id, payload: {} }),
      { status: 409, message: '请先完成本局动物选择' });
    assert.deepEqual(input, before);
    assert.equal(Object.isFrozen(input), false);
  });

  test(`own ordinary draft key: ${id} retains its real choice through immutable()`, () => {
    const input = room([id], ownMap([[id, 'deer']])), before = structuredClone(input);
    const view = immutable(input);
    assert.equal(Object.hasOwn(view.current.records.draft.picks, id), true);
    assert.equal(Object.getPrototypeOf(view.current.records.draft.picks), Object.prototype);
    assert.equal(draftPick(view, id), 'deer');
    assert.equal(resolveSelectedAbility(view, { playerId: id }, rules), 'deer');
    const grants = deriveGrants(view, rules);
    assert.equal(grants.length, 1);
    assert.equal(grants[0].owner, id);
    assert.equal(grants[0].animalKey, 'deer');
    assert.equal(grants[0].selectedAnimalKey, 'deer');
    assert.equal(validateDeclaration(rules, view, { playerId: id, payload: {} }).animalKey, 'deer');
    assert.deepEqual(input, before);
    assert.equal(Object.isFrozen(input.current.records.draft.picks), false);
  });

  test(`ability selection: ${id} requires an own confirmation, with no synthetic use`, () => {
    const input = room([id], ownMap([[id, 'elephant']]));
    const before = structuredClone(input);
    assert.equal(selectionRecord(input, id), null);
    assert.equal(resolveSelectedAbility(input, { playerId: id }, rules), null);
    assert.deepEqual(deriveGrants(input, rules), []);
    assert.deepEqual(selectionHolders(input, rules), [{ ownerId: id, actorType: 'player',
      playerId: id, selectedAnimalKey: 'elephant' }]);
    assert.deepEqual(input, before);
    const selected = confirmation();
    const confirmed = room([id], ownMap([[id, 'elephant']]), ownMap([[id, selected]]));
    const snapshot = structuredClone(confirmed), view = immutable(confirmed);
    assert.equal(selectionRecord(confirmed, id), selected);
    assert.equal(resolveSelectedAbility(view, { playerId: id }, rules), 'deer');
    assert.equal(deriveGrants(view, rules)[0].animalKey, 'deer');
    assert.equal(validateDeclaration(rules, view, { playerId: id, payload: {} }).selectedAnimalKey, 'elephant');
    assert.deepEqual(confirmed.current.records.declarations.uses, []);
    assert.deepEqual(confirmed.current.records.decisions.declarationReviews, []);
    assert.deepEqual(confirmed, snapshot);
  });

  test(`copy donor: ${id} must have an own choice; valid own donor remains copyable`, () => {
    const input = room(['COPY', id], { COPY: 'parrot' }), before = structuredClone(input);
    const declaration = { playerId: 'COPY', kind: 'copy', payload: { targetId: id } };
    assert.throws(() => validateDeclaration(rules, input, declaration),
      { status: 409, message: '复制目标尚未选择或确认动物形态' });
    assert.deepEqual(input, before);
    const confirmed = room(['COPY', id], ownMap([['COPY', 'parrot'], [id, 'deer']]));
    const snapshot = structuredClone(confirmed);
    assert.equal(validateDeclaration(rules, immutable(confirmed), declaration).payload.copiedAnimalKey, 'deer');
    assert.deepEqual(confirmed, snapshot);
  });
}

test('inherited choice/confirmation values and getters are never treated as own inputs', () => {
  const inheritedPick = { A: 'deer' };
  const picks = Object.create(inheritedPick), input = room(['A'], picks);
  assert.equal(draftPick(input, 'A'), undefined);
  assert.equal(resolveSelectedAbility(input, { playerId: 'A' }, rules), null);
  assert.deepEqual(deriveGrants(input, rules), []);
  assert.equal(Object.getPrototypeOf(picks), inheritedPick);
  assert.deepEqual(Object.keys(picks), []);
  const inheritedSelection = { A: confirmation() };
  const selections = Object.create(inheritedSelection);
  const unconfirmed = room(['A'], { A: 'elephant' }, selections);
  assert.equal(selectionRecord(unconfirmed, 'A'), null);
  assert.equal(resolveSelectedAbility(unconfirmed, { playerId: 'A' }, rules), null);
  assert.deepEqual(deriveGrants(unconfirmed, rules), []);
  assert.equal(Object.getPrototypeOf(selections), inheritedSelection);
  assert.deepEqual(Object.keys(selections), []);
  const throwingPrototype = Object.defineProperty({}, 'A', { get() { throw new Error('Inherited input read'); } });
  assert.equal(draftPick(room(['A'], Object.create(throwingPrototype)), 'A'), undefined);
  assert.equal(selectionRecord(room(['A'], {}, Object.create(throwingPrototype)), 'A'), null);
});

test('own missing/null/empty values are not defaulted or borrowed from the prototype', () => {
  const picks = ownMap([['__proto__', null], ['constructor', undefined], ['toString', '']]);
  const input = room(prototypeIds, picks);
  assert.equal(draftPick(input, '__proto__'), null);
  assert.equal(draftPick(input, 'constructor'), undefined);
  assert.equal(draftPick(input, 'toString'), '');
  assert.equal(draftPick(input, 'hasOwnProperty'), undefined);
  assert.equal(Object.hasOwn(picks, 'constructor'), true);
  assert.equal(Object.hasOwn(picks, 'hasOwnProperty'), false);
  const selections = ownMap([['__proto__', null], ['constructor', undefined]]);
  assert.equal(selectionRecord(room([], {}, selections), '__proto__'), null);
  assert.equal(selectionRecord(room([], {}, selections), 'constructor'), null);
  assert.deepEqual(Object.keys(picks), ['__proto__', 'constructor', 'toString']);
});

test('draft -> pregame requires eight own choices even when all player names are prototype keys', () => {
  const input = room(prototypeIds); input.meta.phase = 'pick';
  const before = structuredClone(input), state = { obligationState: {} };
  const blocked = canAdvance(input, state, 'draft', 'pregame');
  assert.equal(blocked.ok, false);
  assert.deepEqual(blocked.blockers.map(row => row.code), ['roster']);
  assert.deepEqual(input, before);
  const partial = room(prototypeIds, ownMap(prototypeIds.slice(0, -1).map(id => [id, 'deer'])));
  partial.meta.phase = 'pick';
  assert.equal(canAdvance(partial, state, 'draft', 'pregame').ok, false);
  const complete = room(prototypeIds, ownMap(prototypeIds.map(id => [id, 'deer'])));
  complete.meta.phase = 'pick';
  const snapshot = structuredClone(complete);
  assert.equal(canAdvance(immutable(complete), state, 'draft', 'pregame').ok, true);
  assert.deepEqual(complete, snapshot);
  complete.current.records.draft.picks.constructor = null;
  assert.equal(canAdvance(complete, state, 'draft', 'pregame').ok, false);
});

test('immutable retains nested own prototype keys as ordinary, detached, deeply frozen data', () => {
  const input = JSON.parse('{"z":{"__proto__":{"proof":1},"constructor":"record","toString":"text"},"__proto__":{"nested":[{"__proto__":null}]},"a":0}');
  const before = structuredClone(input), prototypeBefore = Object.getOwnPropertyDescriptors(Object.prototype);
  const view = immutable(input);
  assert.deepEqual(view, before);
  assert.notEqual(view, input);
  assert.notEqual(view.__proto__, input.__proto__);
  for (const value of [view, view.z, view.z.__proto__, view.__proto__, view.__proto__.nested,
    view.__proto__.nested[0]]) assert.equal(Object.isFrozen(value), true);
  for (const value of [view, view.z, view.__proto__.nested[0]]) {
    assert.equal(Object.getPrototypeOf(value), Object.prototype);
    assert.equal(Object.hasOwn(value, '__proto__'), true);
    assert.equal(Object.getOwnPropertyDescriptor(value, '__proto__').enumerable, true);
    assert.equal(Object.getOwnPropertyDescriptor(value, '__proto__').writable, false);
  }
  assert.equal(immutable(view), view);
  assert.equal(isImmutable(view), true);
  assert.equal(isImmutable(input), false);
  assert.equal(Object.isFrozen(input), false);
  assert.equal(Object.isFrozen(input.__proto__), false);
  assert.throws(() => { view.z.__proto__.proof = 2; }, TypeError);
  assert.deepEqual(input, before);
  assert.deepEqual(Object.getOwnPropertyDescriptors(Object.prototype), prototypeBefore);
});

test('null-prototype and caller-frozen inputs are copied to ordinary output without taking ownership', () => {
  const input = Object.assign(Object.create(null), ownMap([['__proto__', { value: 1 }], ['constructor', 'saved']]));
  const view = immutable(input), output = canonical(input);
  assert.equal(Object.getPrototypeOf(input), null);
  for (const copy of [view, output]) {
    assert.equal(Object.getPrototypeOf(copy), Object.prototype);
    assert.deepEqual(Object.entries(copy).sort(), Object.entries(input).sort());
    assert.equal(Object.hasOwn(copy, '__proto__'), true);
    assert.notEqual(copy.__proto__, input.__proto__);
  }
  assert.equal(Object.isFrozen(input), false);
  assert.equal(Object.isFrozen(input.__proto__), false);
  const callerFrozen = Object.freeze(ownMap([['__proto__', { stillOwned: true }]]));
  const detached = immutable(callerFrozen);
  assert.notEqual(detached, callerFrozen);
  assert.notEqual(detached.__proto__, callerFrozen.__proto__);
  assert.equal(isImmutable(callerFrozen), false);
  assert.equal(Object.isFrozen(callerFrozen.__proto__), false);
});

test('canonical/canonicalText keep special keys, functions, omission, arrays, mutable results and cache agreement', () => {
  const operation = function addOne(value) { return value + 1; };
  const input = ownMap([['z', [undefined, operation, { constructor: 'row' }]],
    ['__proto__', ownMap([['toString', 'saved'], ['__proto__', { value: 7 }]])],
    ['missing', undefined], ['callback', operation], ['a', 0]]);
  const expected = ownMap([['__proto__', ownMap([['__proto__', { value: 7 }], ['toString', 'saved']])],
    ['a', 0], ['callback', { functionSource: operation.toString() }],
    ['z', [undefined, { functionSource: operation.toString() }, { constructor: 'row' }]]]);
  const snapshot = immutable(input), output = canonical(input), text = canonicalText(input);
  assert.deepEqual(output, expected);
  assert.deepEqual(Object.keys(output), ['__proto__', 'a', 'callback', 'z']);
  assert.equal(Object.getPrototypeOf(output), Object.prototype);
  assert.equal(Object.hasOwn(output, 'missing'), false);
  assert.equal(Object.getOwnPropertyDescriptor(output, '__proto__').writable, true);
  assert.equal(text, JSON.stringify(expected));
  assert.equal(canonicalText(snapshot), text);
  assert.equal(canonicalText(snapshot), text);
  assert.equal(snapshot.callback, operation);
  assert.equal(Object.isFrozen(operation), false);
  output.__proto__.__proto__.value = 99;
  assert.deepEqual(canonical(input), expected);
  assert.equal(input.__proto__.__proto__.value, 7);
  input.__proto__.__proto__.value = 8;
  assert.notEqual(canonicalText(input), text, 'mutable caller objects are not cached');
  assert.equal(canonicalText(snapshot), text, 'detached immutable cached value stays unchanged');
  assert.equal(Object.hasOwn(input, 'missing'), true);
});

test('existing array, primitive, function and frozenInPlace contracts remain intact', () => {
  const operation = () => 'value', input = [undefined, null, operation, { value: 2 }];
  const copy = immutable(input);
  assert.deepEqual(copy, input);
  assert.notEqual(copy, input);
  assert.notEqual(copy[3], input[3]);
  assert.equal(copy[2], operation);
  assert.equal(Object.isFrozen(input), false);
  assert.equal(immutable(copy), copy);
  assert.equal(canonicalText(copy), JSON.stringify(canonical(input)));
  for (const value of [null, undefined, false, true, '', 0, -0, 1.25]) assert.equal(immutable(value), value);
  const owned = ownMap([['__proto__', { value: 1 }]]);
  assert.equal(frozenInPlace(owned), owned);
  assert.equal(immutable(owned), owned);
  assert.equal(Object.isFrozen(owned.__proto__), true);
  assert.equal(canonicalText(owned), JSON.stringify(canonical(owned)));
  assert.throws(() => canonicalText(1n), { name: 'TypeError', message: 'Do not know how to serialize a BigInt' });
});
