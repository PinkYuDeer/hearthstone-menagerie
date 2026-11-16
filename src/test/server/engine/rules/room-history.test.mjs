import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { runtimeSkillEffect } from '#server/engine/rules/adapters/archived-effects.mjs';
import { resolveDeclarationIdentity, resolveAbilityReferenceIdentity } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { loadAnimals } from '#server/engine/rules/animal-registry.mjs';

// The retired previousGame projection had no production consumer. These tests
// query exact original confirmed S/J archives instead; no replacement selector
// guesses a previous round, copy grant, current roster or current owner.
const [copyDefinition, donor] = loadAnimals(['parrot', 'deer']);
const provider = { ...copyDefinition, key: 'cat' };
const definitions = { animals: [provider, donor] };
const submitted = (id, kind, payload, sourceUseId) => ({ id, playerId: 'A', ownerId: 'A', actorType: 'player', animalKey: 'cat', kind, payload,
  revision: 0, origin: 'human', withdrawal: { active: false }, ...(sourceUseId == null ? {} : { sourceUseId }) });
function room() {
  return { meta: { gameNumber: 2 }, current: { records: { draft: { ...createDraftRecords(), picks: { A: 'mouse' } } } }, games: [{ number: 1, confirmedAt: '2026-11-11T12:00:00.000Z',
    records: { decisions: { ...createDecisionRecords(), declarationReviews: [{ id: 'grant', status: 'approved', reviewAuthority: 'human' }, { id: 'declaration', status: 'approved', reviewAuthority: 'human' }] },
      draft: { ...createDraftRecords(), picks: { A: 'cat', B: 'deer' } }, declarations: { ...createDeclarationRecords(), uses: [
        submitted('grant', 'copy', { copiedAnimalKey: 'deer' }), submitted('declaration', 'use', { copiedAnimalKey: 'deer', targetId: 'C' }, 'grant'),
      ] } }, god: {}, results: [{ playerId: 'A', finalScore: 999 }] }] };
}
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test('original archive: exact supplied provider/form and S foreign key survive without rewriting saved records/results', () => {
  const input = freeze(room()), before = structuredClone(input), archive = input.games[0];
  const snapshot = { ...input, meta: { ...input.meta, gameNumber: archive.number }, current: archive }, use = archive.records.declarations.uses[1];
  const result = resolveDeclarationIdentity(snapshot, use, definitions);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.identity.animalKey, 'deer');
  assert.equal(result.identity.selectedAnimalKey, 'cat');
  assert.equal(result.identity.origin, 'copy');
  assert.equal(result.identity.grantUseId, 'grant');
  const effect = runtimeSkillEffect(snapshot, use, null, definitions);
  assert.equal(effect.animalKey, 'deer');
  assert.equal(effect.sourceId, 'A');
  assert.deepEqual(effect.targetIds, ['C']);
  assert.deepEqual(input, before);
  assert.deepEqual(archive.results, [{ playerId: 'A', finalScore: 999 }]);
});

test('original archive: missing/ambiguous FK never guesses one of several historical copy grants', () => {
  const input = room(), archive = input.games[0], use = archive.records.declarations.uses[1];
  delete use.sourceUseId;
  archive.records.declarations.uses.push({ ...archive.records.declarations.uses[0], id: 'second-grant' });
  archive.records.decisions.declarationReviews.push({ id: 'second-grant', status: 'approved', reviewAuthority: 'human' });
  const snapshot = { ...input, meta: { ...input.meta, gameNumber: 1 }, current: archive }, missing = resolveDeclarationIdentity(snapshot, use, definitions);
  assert.equal(missing.identity.relationState, 'unknown');
  assert.equal(missing.identity.grantUseId, null);
  assert.deepEqual(missing.diagnostics, [{ code: 'missing_copy_grant', candidateUseIds: [], useId: 'declaration' }]);
  assert.throws(() => runtimeSkillEffect(snapshot, use, null, definitions), { name: 'TypeError', message: 'Archive effects require an exact historical S or J identity' });
  use.sourceUseId = 'grant';
  archive.records.declarations.uses.push({ ...archive.records.declarations.uses[0] });
  const ambiguous = resolveDeclarationIdentity(snapshot, use, definitions);
  assert.equal(ambiguous.identity.relationState, 'conflict');
  assert.deepEqual(ambiguous.diagnostics[0].candidateUseIds, ['grant', 'grant']);
  assert.throws(() => runtimeSkillEffect(snapshot, use, null, definitions), /exact historical S or J identity/);
});

test('original archive: missing definition/provider donor is invalid; explicit definitions never fall back to global registry', () => {
  const input = room(), archive = input.games[0], snapshot = { ...input, meta: { ...input.meta, gameNumber: 1 }, current: archive }, use = archive.records.declarations.uses[1];
  const missing = resolveDeclarationIdentity(snapshot, use, { animals: [provider] });
  assert.equal(missing.identity, null);
  assert.throws(() => runtimeSkillEffect(snapshot, use, null, { animals: [provider] }), /exact historical S or J identity/);
  archive.records.declarations.uses[0].payload.copiedAnimalKey = 'cat';
  use.payload.copiedAnimalKey = 'cat';
  const nested = resolveDeclarationIdentity(snapshot, use, definitions);
  assert.equal(nested.identity, null);
  assert.ok(nested.diagnostics.some(row => row.code === 'invalid_copy_identity'));
  // The deleted history mirror additionally checked donor.copy=forbidden.
  // That write-time rule is not an archive query contract; do not recreate it here.
});

test('original archive: historical rejected/withdrawn grant identity is not replaced by a later current grant', () => {
  const input = room(), archive = input.games[0], use = archive.records.declarations.uses[1];
  archive.records.declarations.uses[0].withdrawal = { active: true, causeUseId: 'old-source' };
  archive.records.decisions.declarationReviews[0].status = 'rejected';
  archive.records.declarations.uses.push(submitted('later-grant', 'copy', { copiedAnimalKey: 'deer' }));
  const snapshot = { ...input, meta: { ...input.meta, gameNumber: 1 }, current: archive }, before = structuredClone(archive);
  const result = resolveDeclarationIdentity(snapshot, use, definitions);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.identity.grantUseId, 'grant');
  assert.equal(runtimeSkillEffect(snapshot, use, null, definitions).animalKey, 'deer');
  assert.deepEqual(archive, before);
});

test('original archive J reference: exact old copy source/owner is queried without fabricating an S declaration', () => {
  const input = room(), archive = input.games[0];
  archive.records.declarations.uses.splice(1, 1);
  const review = { id: 'passive-alias', status: 'approved', reviewAuthority: 'human', abilityRef: {
    animalKey: 'cat', playerId: 'A', ownerId: 'A', actorType: 'player', sourceUseId: 'grant' } };
  archive.records.decisions.declarationReviews.push(review);
  const snapshot = { ...input, meta: { ...input.meta, gameNumber: 1 }, current: archive }, before = structuredClone(archive);
  const result = resolveAbilityReferenceIdentity(snapshot, review, definitions);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.identity.reviewId, 'passive-alias');
  assert.equal(result.identity.grantUseId, 'grant');
  assert.equal(result.identity.animalKey, 'deer');
  assert.equal(Object.hasOwn(result.identity, 'useId'), false);
  assert.equal(runtimeSkillEffect(snapshot, review, null, definitions).animalKey, 'deer');
  assert.deepEqual(archive, before);
  delete review.abilityRef.sourceUseId;
  assert.equal(resolveAbilityReferenceIdentity(snapshot, review, definitions).identity.relationState, 'unknown');
  assert.throws(() => runtimeSkillEffect(snapshot, review, null, definitions), /exact historical S or J identity/);
});

test('original archive: current choices cannot decode old S and returned effect is detached from later saved payload edits', () => {
  const input = room(), archive = input.games[0], snapshot = { ...input, meta: { ...input.meta, gameNumber: 1 }, current: archive }, use = archive.records.declarations.uses[1];
  input.current.records.draft.picks.A = 'weasel';
  const before = structuredClone(input), result = runtimeSkillEffect(snapshot, use, null, definitions);
  assert.equal(result.animalKey, 'deer');
  assert.deepEqual(input, before);
  use.payload.targetId = 'D';
  assert.deepEqual(result.targetIds, ['C']);
  assert.equal(archive.results[0].finalScore, 999);
  assert.equal(archive.number, 1);
});

test('original archive: God host/owner and copied actual animal use the exact historical context, not current binding', () => {
  const animals = loadAnimals(['parrot', 'mouse']), input = room(), archive = input.games[0];
  archive.god = { boundPlayerId: 'B' };
  archive.records.draft = { ...createDraftRecords(), picks: { A: 'mouse' }, godAnimalKey: 'parrot' };
  const grant = { ...submitted('god-copy', 'copy', { copiedAnimalKey: 'mouse', targetId: 'A' }), animalKey: 'parrot', actorType: 'god', ownerId: 'old-G', playerId: 'B' };
  const use = { ...submitted('god-use', 'use', { copiedAnimalKey: 'mouse', targetId: 'C' }, 'god-copy'), animalKey: 'parrot', actorType: 'god', ownerId: 'old-G', playerId: 'B' };
  archive.records.declarations.uses = [grant, use];
  archive.records.decisions.declarationReviews = [{ id: 'god-copy', status: 'approved', reviewAuthority: 'human' }, { id: 'god-use', status: 'approved', reviewAuthority: 'human' }];
  input.current.god = { boundPlayerId: 'A' };
  const snapshot = { ...input, meta: { ...input.meta, gameNumber: 1 }, current: archive }, before = structuredClone(input), result = resolveDeclarationIdentity(snapshot, use, { animals });
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.identity.ownerId, 'old-G');
  assert.equal(result.identity.subjectId, 'B');
  assert.equal(result.identity.animalKey, 'mouse');
  assert.equal(result.identity.origin, 'symbiosis');
  assert.equal(result.identity.grantUseId, 'god-copy');
  assert.equal(runtimeSkillEffect(snapshot, use, null, { animals }).sourceId, 'B');
  assert.deepEqual(input, before);
});

test('original archive: exact selected snapshot must be confirmed; no previous/legacy-round substitution is introduced', () => {
  const input = room(), archive = input.games[0], use = archive.records.declarations.uses[1], snapshot = { ...input, meta: { ...input.meta, gameNumber: 1 }, current: archive };
  archive.confirmedAt = null;
  assert.throws(() => runtimeSkillEffect(snapshot, use, null, definitions), { name: 'TypeError', message: 'runtimeSkillEffect reads confirmed archive rounds only' });
  // Missing/duplicate archive numbers remain original metadata, not a reason for
  // a query to select an earlier game or assign a new number to a legacy archive.
  delete archive.number;
  assert.equal(Object.hasOwn(archive, 'number'), false);
  assert.equal(input.meta.gameNumber, 2);
  assert.deepEqual(input.games, [archive]);
});
