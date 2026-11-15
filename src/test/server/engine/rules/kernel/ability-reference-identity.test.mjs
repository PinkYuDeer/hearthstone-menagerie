import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { resolveAbilityReferenceIdentity, resolveDeclarationIdentity, declarationIdentity,
  declarationInputs, abilityReferenceInputs } from '#server/engine/rules/kernel/declaration-inputs.mjs';

// Historical relation queries: original J references are never represented as passive S.
const use = (id, fields = {}) => ({ id, animalKey: 'parrot', playerId: 'A', ownerId: 'A', actorType: 'player',
  kind: 'use', payload: {}, revision: 0, withdrawal: { active: false }, ...fields });
const copy = (id, donor = 'panda', fields = {}) => use(id, { kind: 'copy',
  payload: { copiedAnimalKey: donor, targetId: 'B' }, ...fields });
const review = (id = 'ruling', ref = {}, fields = {}) => ({ id, status: 'approved',
  abilityRef: { animalKey: 'parrot', playerId: 'A', sourceUseId: 'old', ...ref }, ...fields });
const room = (uses = [], reviews = [], draft = {}) => ({ id: 'historical-reference', roundNumber: 1,
  players: ['A', 'B', 'C'].map(id => ({ id })), god: { id: 'G' }, rounds: [],
  current: { god: { boundPlayerId: 'C' }, records: {
    draft: { ...createDraftRecords(), picks: { A: 'parrot' }, ...draft },
    declarations: { ...createDeclarationRecords(), uses },
    decisions: { ...createDecisionRecords(), declarationReviews: reviews }, receipts: createReceiptRecords(),
  } },
});
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const definition = (key, extra = {}) => ({ key, status: 'released', archetype: 'declaredScore',
  interactions: { copy: 'allowed', symbiosis: 'allowed' }, ...extra });
const coordinates = identity => {
  const { reviewId: _reviewId, useId: _useId, ...rest } = identity;
  return rest;
};

test('native J references expose only original coordinates, without S, approval or payload reconstruction', () => {
  const original = review('native-ruling', { animalKey: 'panda', sourceUseId: undefined }, {
    payload: { overrides: [], simultaneousPlayerIds: ['B'] }, pandaRulingProof: { recordId: 'proof' },
    judgeUpdates: [{ id: 'proof', kind: 'panda_adjudication', previousState: { status: 'approved' } }],
  });
  delete original.abilityRef.sourceUseId;
  const input = room([], [original]), before = structuredClone(input);
  const result = resolveAbilityReferenceIdentity(input, original);
  assert.deepEqual(result, { identity: { reviewId: original.id, instanceId: 'native:A:panda',
    selectedAnimalKey: 'panda', animalKey: 'panda', origin: 'native', actorType: 'player',
    ownerId: 'A', subjectId: 'A', grantUseId: null }, diagnostics: [] });
  for (const key of ['useId', 'legacyRequestId', 'payload', 'status', 'withdrawal', 'approvedAt', 'pandaRulingProof'])
    assert.equal(Object.hasOwn(result.identity, key), false);
  assert.equal(Object.hasOwn(original.abilityRef, 'sourceUseId'), false);
  assert.equal(input.current.records.decisions.declarationReviews[0], original);
  assert.deepEqual(input.current.records.declarations.uses, []);
  assert.deepEqual(input, before);
  assert.equal(Object.isFrozen(original), false);
  freeze(input);
  assert.deepEqual(resolveAbilityReferenceIdentity(input, original), result);
});

test('exact historical copy FK ignores rejection, withdrawal, interruption, new copies and array order', () => {
  for (const status of ['pending', 'rejected', 'withdrawn', 'revoked']) {
    const old = copy('old', 'panda', { withdrawal: { active: true } }), current = copy('current', 'elephant');
    const original = review('old-panda', {}, { status, interruption: { original: true },
      payload: { overrides: [], simultaneousPlayerIds: ['B'] } });
    const input = room([current, old], [review(old.id, {}, { status, interruption: { original: true } }), original]);
    const before = structuredClone(input), result = resolveAbilityReferenceIdentity(input, original);
    assert.equal(result.identity.animalKey, 'panda'); assert.equal(result.identity.grantUseId, old.id);
    assert.equal(result.identity.reviewId, original.id); assert.deepEqual(result.diagnostics, []);
    const real = use('real-use', { sourceUseId: old.id });
    const activeInput = room([current, real, old]);
    assert.deepEqual(coordinates(resolveDeclarationIdentity(activeInput, real).identity), coordinates(result.identity));
    assert.equal(resolveDeclarationIdentity(activeInput, old).identity.animalKey, 'parrot');
    input.current.records.declarations.uses.reverse(); input.current.records.decisions.declarationReviews.reverse();
    assert.deepEqual(resolveAbilityReferenceIdentity(input, original), result);
    input.current.records.declarations.uses.reverse(); input.current.records.decisions.declarationReviews.reverse();
    assert.deepEqual(input, before);
  }
  const sameId = copy('same'), original = review('same', { sourceUseId: 'same' });
  assert.equal(resolveAbilityReferenceIdentity(room([sameId], [original]), original).identity.grantUseId, 'same');
});

test('missing, conflicting, cross-owner/actor and non-copy source FKs remain unresolved with J-anchored diagnostics', () => {
  const original = review();
  for (const [sources, ref, state, candidates] of [
    [[copy('later')], { sourceUseId: undefined }, 'unknown', []],
    [[copy('old')], { sourceUseId: 'missing' }, 'unknown', []],
    [[copy('old'), copy('old')], {}, 'conflict', ['old', 'old']],
    [[copy('old', 'panda', { playerId: 'B', ownerId: 'B' })], {}, 'unknown', []],
    [[copy('old', 'panda', { actorType: 'god', ownerId: 'G' })], {}, 'unknown', []],
    [[use('old')], {}, 'unknown', []],
  ]) {
    const ruling = { ...original, abilityRef: { ...original.abilityRef, ...ref },
      judgeUpdates: [{ original: { sourceUseId: 'old', copiedAnimalKey: 'panda' } }] };
    const input = room(sources, [ruling]), before = structuredClone(input);
    const result = resolveAbilityReferenceIdentity(input, ruling);
    assert.equal(result.identity.relationState, state); assert.equal(result.identity.animalKey, null);
    assert.equal(result.identity.grantUseId, null); assert.equal(result.identity.reviewId, ruling.id);
    assert.deepEqual(result.diagnostics, [{ code: state === 'unknown' ? 'missing_copy_grant' : 'ambiguous_copy_grant',
      candidateUseIds: candidates, reviewId: ruling.id }]);
    assert.equal(result.diagnostics.every(row => !Object.hasOwn(row, 'useId')), true);
    assert.deepEqual(input, before);
  }
});

test('missing FK can never match a missing donor ID through either the S or J wrapper', () => {
  for (const missing of [undefined, null]) {
    const malformed = copy(missing), real = use('real-use', { sourceUseId: missing });
    const ruling = review('reference', { sourceUseId: missing }), input = room([malformed, real], [ruling]);
    const before = structuredClone(input), fromS = resolveDeclarationIdentity(input, real);
    const fromJ = resolveAbilityReferenceIdentity(input, ruling);
    assert.equal(fromS.identity.relationState, 'unknown'); assert.equal(fromJ.identity.relationState, 'unknown');
    assert.equal(fromS.identity.grantUseId, null); assert.equal(fromJ.identity.grantUseId, null);
    assert.deepEqual(fromS.diagnostics, [{ code: 'missing_copy_grant', candidateUseIds: [], useId: real.id }]);
    assert.deepEqual(fromJ.diagnostics, [{ code: 'missing_copy_grant', candidateUseIds: [], reviewId: ruling.id }]);
    assert.throws(() => declarationIdentity(input, real), /Copied declaration needs its explicit source/);
    assert.equal(declarationInputs(input).rows.some(row => row.useId === real.id), false);
    assert.ok(declarationInputs(input).diagnostics.some(row => row.code === 'invalid_declaration_identity' && row.useId === real.id));
    assert.deepEqual(input, before);
  }
});

test('invalid and omitted donor definitions are refused rather than replaced by production animals or provider abilities', () => {
  const provider = definition('parrot', { copyProvider: true });
  for (const [key, options, code] of [
    ['parrot', {}, 'invalid_copy_identity'],
    ['panda', { animals: [provider] }, 'invalid_copy_identity'],
    ['no-such-animal', {}, 'invalid_ability_reference'],
  ]) {
    const original = review(), input = room([copy('old', key)], [original]), before = structuredClone(input);
    assert.deepEqual(resolveAbilityReferenceIdentity(input, original, options), {
      identity: null, diagnostics: [{ code, reviewId: original.id }],
    });
    assert.deepEqual(input, before);
  }
});

test('God references preserve their original subject and exact God owner instead of borrowing the current binding', () => {
  const original = review('god-ruling', { actorType: 'god', ownerId: 'G', playerId: 'B', sourceUseId: 'god-copy' });
  const godCopy = copy('god-copy', 'panda', { actorType: 'god', ownerId: 'G', playerId: 'B' });
  const input = room([godCopy, copy('player-copy')], [original]), before = structuredClone(input);
  const result = resolveAbilityReferenceIdentity(input, original);
  assert.deepEqual(result.identity, { reviewId: original.id, instanceId: 'symbiosis:G:panda',
    selectedAnimalKey: 'parrot', animalKey: 'panda', origin: 'symbiosis', actorType: 'god',
    ownerId: 'G', subjectId: 'B', grantUseId: godCopy.id });
  input.current.god.boundPlayerId = 'A';
  assert.deepEqual(resolveAbilityReferenceIdentity(input, original), result);
  input.current.god.boundPlayerId = before.current.god.boundPlayerId;
  for (const ref of [{ ownerId: 'other' }, { sourceUseId: 'player-copy' }]) {
    const wrong = { ...original, abilityRef: { ...original.abilityRef, ...ref } };
    assert.equal(resolveAbilityReferenceIdentity(input, wrong).identity.relationState, 'unknown');
  }
  assert.deepEqual(input, before);
});

test('reference and source queries share confirmed selection and explicit virtual definition semantics', () => {
  const selected = definition('paper-choice', { selection: { excludeSelf: true } });
  const provider = definition('paper-provider', { copyProvider: true }), donor = definition('paper-passive');
  const animals = [selected, provider, donor], options = { animals };
  const original = review('virtual-ruling', { animalKey: selected.key });
  const grant = use('old', { animalKey: selected.key, kind: 'copy', payload: { copiedAnimalKey: donor.key } });
  const real = use('real', { animalKey: selected.key, sourceUseId: grant.id });
  const input = room([grant, real], [original], { abilitySelections: {
    A: { animalKey: selected.key, status: 'confirmed', options: [provider.key], chosenAnimalKey: provider.key },
  } });
  const before = structuredClone(input), result = resolveAbilityReferenceIdentity(input, original, options);
  assert.equal(result.identity.selectedAnimalKey, selected.key); assert.equal(result.identity.animalKey, donor.key);
  assert.deepEqual(coordinates(resolveDeclarationIdentity(input, real, options).identity), coordinates(result.identity));
  assert.equal(resolveAbilityReferenceIdentity(input, original, { animals: [selected, provider] }).identity, null);
  assert.equal(resolveAbilityReferenceIdentity(input, original, { animals: [provider, donor] }).identity, null);
  input.current.records.draft.abilitySelections.A.status = 'pending';
  assert.deepEqual(resolveAbilityReferenceIdentity(input, original, options), {
    identity: null, diagnostics: [{ code: 'invalid_ability_reference', reviewId: original.id }],
  });
  input.current.records.draft.abilitySelections.A.status = 'confirmed';
  assert.deepEqual(input, before);
  const native = review('native-form', { animalKey: selected.key, sourceUseId: undefined });
  const nativeInput = room([], [native], { abilitySelections: {
    A: { animalKey: selected.key, status: 'confirmed', options: [donor.key], chosenAnimalKey: donor.key },
  } });
  assert.equal(resolveAbilityReferenceIdentity(nativeInput, native, options).identity.animalKey, donor.key);
  assert.deepEqual(nativeInput.current.records.declarations.uses, []);
});

test('invalid J anchors cannot borrow owner, form or FK from current room records or audit snapshots', () => {
  for (const original of [
    { id: 'no-ref' }, { ...review(), id: undefined }, review('null-ref', {}, { abilityRef: null }),
    review('no-subject', { playerId: undefined }), review('no-god-owner', { actorType: 'god' }),
    review('bad-actor', { actorType: 'observer' }),
  ]) {
    const input = room([copy('old')], [original]), before = structuredClone(input);
    assert.deepEqual(resolveAbilityReferenceIdentity(input, original), {
      identity: null, diagnostics: [{ code: 'invalid_ability_reference', reviewId: original.id ?? null }],
    });
    assert.deepEqual(input, before);
  }
});

test('historical queries leave existing runtime abilityReferenceInputs semantics unchanged', () => {
  const original = review(), input = room([copy('old'), copy('current', 'elephant')], [original]);
  const current = { instanceId: 'copy:A:elephant', selectedAnimalKey: 'parrot', animalKey: 'elephant',
    origin: 'copy', owner: 'A', subject: 'A', sourceUseId: 'current' };
  const before = structuredClone(input), runtime = abilityReferenceInputs(input, [current]);
  assert.equal(runtime.rows[0].grantUseId, 'current'); assert.equal(runtime.rows[0].animalKey, 'elephant');
  assert.equal(resolveAbilityReferenceIdentity(input, original).identity.grantUseId, 'old');
  assert.deepEqual(abilityReferenceInputs(input, [current]), runtime);
  assert.deepEqual(abilityReferenceInputs(input, []).diagnostics,
    [{ code: 'missing_ability_reference', useId: original.id }]);
  assert.deepEqual(input, before);
});
