import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { resolveDeclarationIdentity, declarationIdentity, linkDeclarations,
  abilityReferenceInputs } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { RULE_SET } from '#server/engine/rules/index.mjs';
import { derive } from '#server/engine/rules/kernel/derive.mjs';
import { prepareAnimalRuntime } from '#server/engine/rules/kernel/activation-runtime.mjs';

// Pure FK-boundary fixtures: neither a gameplay writer nor a synthetic passive S.
const at = '2026-11-03T12:00:00.000Z';
const use = (id, animalKey = 'mouse', fields = {}) => ({ id, animalKey, playerId: 'A', ownerId: 'A',
  actorType: 'player', kind: 'use', payload: { targetId: 'B' }, revision: 3,
  withdrawal: { active: false }, submittedAt: at, submittedPhase: 'pre', ...fields });
const copy = (id, animalKey = 'mouse', fields = {}) => use(id, 'parrot', { kind: 'copy',
  payload: { copiedAnimalKey: animalKey, targetId: 'B' }, ...fields });
const review = (id, fields = {}) => ({ id, status: 'approved', approvedAt: at, reviewAuthority: 'human', ...fields });
const room = (uses = [], reviews = uses.map(row => review(row.id)), draft = {}) => ({
  id: 'links', roundNumber: 1, meta: { baseScores: [9, 7] }, players: ['A', 'B'].map(id => ({ id })), roster: { god: { id: 'G' } }, rounds: [],
  current: { god: { boundPlayerId: 'B' }, records: {
    draft: { ...createDraftRecords(), picks: { A: 'mouse' }, ...draft },
    declarations: { ...createDeclarationRecords(), uses },
    decisions: { ...createDecisionRecords(), declarationReviews: reviews }, receipts: createReceiptRecords(),
    facts: createFactRecords(), observations: createObservationRecords(),
  } },
});
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const definition = (key, extra = {}) => ({ key, status: 'released', archetype: 'declaredScore',
  interactions: { copy: 'allowed', symbiosis: 'allowed' }, ...extra });
const byId = (linked, id) => linked.links.find(row => row.use.id === id);
const runtimeFor = input => prepareAnimalRuntime({ ...derive(RULE_SET, input), constraints: RULE_SET.constraints });

test('links preserve original S/J references and first-review semantics, exposing coordinates only', () => {
  const original = use('original'), ruling = review(original.id), second = review(original.id, { status: 'rejected' });
  const input = room([original], [ruling, second]), before = structuredClone(input);
  const result = linkDeclarations(input, deriveGrants(input));
  assert.equal(result.links.length, 1); assert.equal(result.links[0].use, original);
  assert.equal(result.links[0].review, ruling); assert.equal(Object.isFrozen(original), false);
  assert.deepEqual(result.links[0].identity, { useId: original.id, instanceId: 'native:A:mouse',
    selectedAnimalKey: 'mouse', animalKey: 'mouse', origin: 'native', actorType: 'player',
    ownerId: 'A', subjectId: 'A', grantUseId: null });
  for (const field of ['payload', 'status', 'withdrawal', 'approvedAt', 'legacyRequestId', 'revision'])
    assert.equal(Object.hasOwn(result.links[0].identity, field), false);
  assert.throws(() => result.links.push({}), TypeError);
  assert.throws(() => { result.links[0].identity.animalKey = 'deer'; }, TypeError);
  assert.throws(() => { result.links[0].review = second; }, TypeError);
  assert.deepEqual(result.diagnostics, []); assert.deepEqual(input, before);
  assert.deepEqual(declarationIdentity(input, original), { useId: original.id, instanceId: 'native:A:mouse',
    animalKey: 'mouse', origin: 'native', ownerId: 'A', subjectId: 'A' });
  freeze(input);
  assert.deepEqual(linkDeclarations(input, deriveGrants(input)).links[0].identity, result.links[0].identity);
});

test('explicit old copy FK survives reordered S/J and cannot be revived by a new same-animal approval', () => {
  for (const retired of ['rejected', 'withdrawn']) {
    const old = copy('old', 'mouse', { withdrawal: { active: retired === 'withdrawn', at } });
    const current = copy('current'), oldUse = use('old-use', 'parrot', { sourceUseId: old.id,
      payload: { copiedAnimalKey: 'mouse', targetId: 'B' } });
    const currentUse = { ...oldUse, id: 'current-use', sourceUseId: current.id };
    const reviews = [review(old.id, { status: retired === 'rejected' ? 'rejected' : 'approved' }),
      review(current.id), review(oldUse.id), review(currentUse.id)];
    const input = room([currentUse, current, oldUse, old], reviews, { picks: { A: 'parrot' } });
    const before = structuredClone(input), instances = deriveGrants(input), linked = linkDeclarations(input, instances);
    assert.equal(byId(linked, oldUse.id).identity.grantUseId, old.id);
    assert.equal(byId(linked, currentUse.id).identity.grantUseId, current.id);
    assert.equal(byId(linked, oldUse.id).review, reviews[2]);
    assert.deepEqual(linked.diagnostics, []);
    const derived = derive(RULE_SET, input);
    const runtime = prepareAnimalRuntime({ ...derived, constraints: RULE_SET.constraints });
    assert.equal(runtime.activations.some(row => row.use?.id === oldUse.id), false);
    const activation = runtime.activations.find(row => row.use?.id === currentUse.id);
    assert.equal(activation.use, derived.records.declarations.uses.find(row => row.id === currentUse.id));
    assert.equal(activation.review, derived.records.decisions.declarationReviews.find(row => row.id === currentUse.id));
    assert.equal(activation.identity.grantUseId, current.id);
    assert.equal(runtime.activations.every(row => row.source.legacyRequestId === row.use.id), true);
    input.current.records.declarations.uses.reverse(); input.current.records.decisions.declarationReviews.reverse();
    const reordered = linkDeclarations(input, instances);
    assert.deepEqual(byId(reordered, oldUse.id).identity, byId(linked, oldUse.id).identity);
    assert.deepEqual(prepareAnimalRuntime({ ...derive(RULE_SET, input), instances: derived.instances,
      constraints: RULE_SET.constraints }).activations, runtime.activations);
    input.current.records.declarations.uses.reverse(); input.current.records.decisions.declarationReviews.reverse();
    assert.deepEqual(input, before);
  }
});

test('missing, mismatched, self-id and ambiguous copy FK retain unknown/conflict coordinates without replacement', () => {
  const first = copy('first'), duplicate = copy('first'), other = copy('other');
  for (const [fields, sources, state, candidates] of [
    [{}, [first, other], 'unknown', []],
    [{ sourceUseId: first.id, payload: { copiedAnimalKey: 'deer' } }, [first, other], 'unknown', []],
    [{ sourceUseId: first.id }, [copy(first.id, 'mouse', { playerId: 'B', ownerId: 'B' })], 'unknown', []],
    [{ sourceUseId: 'self' }, [copy('self')], 'unknown', []],
    [{ sourceUseId: first.id }, [first, duplicate, other], 'conflict', ['first', 'first']],
  ]) {
    const original = use(fields.sourceUseId === 'self' ? 'self' : 'linked', 'parrot', {
      payload: { copiedAnimalKey: 'mouse' }, ...fields });
    const input = room([...sources, original], undefined, { picks: { A: 'parrot' } }), before = structuredClone(input);
    const result = resolveDeclarationIdentity(input, original), linked = linkDeclarations(input, []);
    assert.equal(result.identity.relationState, state); assert.equal(result.identity.grantUseId, null);
    assert.deepEqual(result.diagnostics.find(row => row.code.endsWith('_copy_grant')).candidateUseIds, candidates);
    assert.equal(linked.links.find(row => row.use === original).identity.relationState, state);
    assert.throws(() => declarationIdentity(input, original), /Copied declaration needs its explicit source/);
    assert.equal(runtimeFor(input).activations.some(row => row.use?.id === original.id), false);
    assert.ok(linked.diagnostics.some(row => row.code.endsWith('_copy_grant') && row.useId === original.id));
    assert.deepEqual(input, before);
  }
  const original = use('unbound', 'parrot', { payload: {} }), input = room([copy('approved'), original]);
  const unresolved = resolveDeclarationIdentity(input, original).identity;
  assert.equal(unresolved.instanceId, null); assert.equal(unresolved.animalKey, null);
  assert.equal(byId(linkDeclarations(input, []), original.id).use, original);
});

test('invalid donor identities and missing definitions are refused by the same resolver, exact query and canonical link boundary', () => {
  const provider = definition('parrot', { copyProvider: true });
  for (const [donorKey, options, code] of [
    ['parrot', {}, 'invalid_copy_identity'],
    ['mouse', { animals: [provider] }, 'invalid_copy_identity'],
    ['not-an-animal', {}, 'invalid_use_identity'],
  ]) {
    const grant = copy('grant', donorKey), original = use('linked', 'parrot', { sourceUseId: grant.id, payload: {} });
    const input = room([grant, original]), before = structuredClone(input);
    const result = resolveDeclarationIdentity(input, original, options), linked = linkDeclarations(input, [], options);
    assert.equal(result.identity, null); assert.deepEqual(result.diagnostics, [{ code, useId: original.id }]);
    assert.equal(byId(linked, original.id).identity, null); assert.equal(byId(linked, original.id).use, original);
    assert.throws(() => declarationIdentity(input, original, options), RangeError);
    assert.equal(linked.links.some(row => row.use.id === original.id && row.identity != null), false);
    assert.deepEqual(input, before);
  }
});

test('native, copy and God coordinates join only their exact owner, subject and original grant', () => {
  const native = use('native'), grant = copy('player-grant'), copied = use('copied', 'parrot', { sourceUseId: grant.id });
  const godGrant = copy('god-grant', 'mouse', { actorType: 'god', ownerId: 'G', playerId: 'A' });
  const godUse = use('god-use', 'parrot', { actorType: 'god', ownerId: 'G', playerId: 'A', sourceUseId: godGrant.id });
  const wrong = { ...godUse, id: 'wrong-owner', sourceUseId: grant.id };
  const input = room([wrong, godUse, godGrant, copied, grant, native]);
  const linked = linkDeclarations(input, []);
  assert.deepEqual([native, copied, godUse].map(row => {
    const id = byId(linked, row.id).identity;
    return [id.origin, id.ownerId, id.subjectId, id.grantUseId, id.instanceId];
  }), [['native', 'A', 'A', null, 'native:A:mouse'], ['copy', 'A', 'A', grant.id, 'copy:A:mouse'],
    ['symbiosis', 'G', 'B', godGrant.id, 'symbiosis:G:mouse']]);
  assert.equal(byId(linked, wrong.id).identity.relationState, 'unknown');
  assert.equal(byId(linked, grant.id).identity.animalKey, 'parrot');
  assert.equal(byId(linked, grant.id).identity.grantUseId, null);
});

test('explicit definition sets flow through selected, copied and unresolved animal identities without registry filling', () => {
  const selected = definition('paper-choice', { selection: { excludeSelf: true } });
  const provider = definition('paper-provider', { copyProvider: true }), donor = definition('paper-donor');
  const animals = [selected, provider, donor], options = { animals };
  const grant = use('grant', selected.key, { kind: 'copy', payload: { copiedAnimalKey: donor.key } });
  const original = use('selected-use', selected.key, { sourceUseId: grant.id, payload: { copiedAnimalKey: donor.key } });
  const unresolved = { ...original, id: 'unresolved', sourceUseId: 'missing' };
  const input = room([grant, original, unresolved], undefined, { picks: { A: selected.key }, abilitySelections: {
    A: { animalKey: selected.key, status: 'confirmed', options: [provider.key], chosenAnimalKey: provider.key },
  } });
  const before = structuredClone(input), linked = linkDeclarations(input, [], options);
  assert.equal(byId(linked, original.id).identity.selectedAnimalKey, selected.key);
  assert.equal(byId(linked, original.id).identity.animalKey, donor.key);
  assert.equal(byId(linked, original.id).identity.instanceId, `copy:A:${donor.key}`);
  assert.equal(byId(linked, unresolved.id).identity.animalKey, donor.key);
  assert.equal(byId(linked, unresolved.id).identity.relationState, 'unknown');
  const derived = derive({ ...RULE_SET, animals }, input);
  assert.deepEqual(byId(derived.links, original.id).identity, byId(linked, original.id).identity);
  assert.equal(resolveDeclarationIdentity(input, original, { animals: [selected, provider] }).identity, null);
  input.current.records.draft.abilitySelections.A.status = 'pending';
  assert.equal(resolveDeclarationIdentity(input, original, options).identity, null);
  input.current.records.draft.abilitySelections.A.status = 'confirmed';
  assert.deepEqual(input, before);
});

test('duplicate or absent S IDs keep every original reference and coordinate with diagnostics, never arbitrary activation', () => {
  const first = use('duplicate'), second = { ...first, payload: { targetId: 'C' } }, absent = use(undefined);
  const ruling = review(first.id), input = room([first, second, absent], [ruling]);
  const before = structuredClone(input), linked = linkDeclarations(input, deriveGrants(input));
  assert.deepEqual(linked.links.map(row => row.use), [first, second, absent]);
  assert.equal(linked.links[0].use, first); assert.equal(linked.links[1].use, second);
  assert.equal(linked.links[0].review, ruling); assert.equal(linked.links[1].review, ruling);
  assert.equal(linked.links[2].review, null);
  assert.deepEqual(linked.diagnostics, [{ code: 'ambiguous_use_id', useId: first.id },
    { code: 'ambiguous_use_id', useId: second.id }, { code: 'ambiguous_use_id', useId: null }]);
  assert.equal(linked.links.every(row => row.identity.animalKey === 'mouse'), true);
  const duplicates = room([first, second], [ruling]);
  assert.deepEqual(runtimeFor(duplicates).activations, []);
  assert.deepEqual(input, before);
});

test('passive J anchors remain references with unchanged 0/1/many diagnostics and execution roots, never synthetic S', () => {
  for (const count of [0, 1, 2]) {
    const reviews = Array.from({ length: count }, (_, index) => review(`passive-${index}`, {
      abilityRef: { animalKey: 'elephant', playerId: 'A', ownerId: 'A', actorType: 'player' },
    }));
    const input = freeze(room([], reviews, { picks: { A: 'elephant' } })), before = structuredClone(input);
    const instances = deriveGrants(input), linked = linkDeclarations(input, instances), runtime = runtimeFor(input);
    assert.deepEqual(linked.links, []); assert.deepEqual(linked.diagnostics, []);
    assert.deepEqual(linked.abilityReferences, abilityReferenceInputs(input, instances).rows);
    assert.equal(linked.abilityReferences.length, count);
    const activation = runtime.activations[0];
    assert.equal(activation.use, null); assert.equal(activation.source.useId, null);
    assert.equal(activation.source.legacyRequestId, count === 1 ? reviews[0].id : null);
    assert.equal((activation.source.useId ?? activation.source.legacyRequestId ?? activation.source.instanceId) === 'native:A:elephant', count !== 1);
    assert.equal(runtime.projectPlacement().diagnostics.some(row => row.code === 'ambiguous_passive_alias'), count > 1);
    assert.deepEqual(input.current.records.declarations.uses, []); assert.deepEqual(input, before);
    if (count === 1) {
      const missing = linkDeclarations(input, []);
      assert.deepEqual(missing.diagnostics, [{ code: 'missing_ability_reference', useId: reviews[0].id }]);
      const ambiguous = linkDeclarations(input, [...instances, ...instances]);
      assert.deepEqual(ambiguous.diagnostics, [{ code: 'ambiguous_ability_reference', useId: reviews[0].id }]);
      assert.deepEqual(ambiguous.abilityReferences, []);
    }
  }
});
