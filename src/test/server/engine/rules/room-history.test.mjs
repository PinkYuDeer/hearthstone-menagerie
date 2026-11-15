import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readRoomHistory } from '#server/engine/rules/adapters/room-history.mjs';
import { loadAnimals } from '#server/engine/rules/animal-registry.mjs';

const [copyDefinition, donor] = loadAnimals(['parrot', 'deer']);
const provider = { ...copyDefinition, key: 'cat' };
const definitions = { animals: [provider, donor] };
const submitted = (id, kind, payload, sourceUseId) => ({ id, playerId: 'A', ownerId: 'A', actorType: 'player',
  animalKey: 'cat', kind, payload, revision: 0, origin: 'human', withdrawal: { active: false },
  ...(sourceUseId == null ? {} : { sourceUseId }) });
function room() {
  return { roundNumber: 2, rounds: [{ number: 1, confirmedAt: '2026-11-11T12:00:00.000Z',
    records: { decisions: { ...createDecisionRecords(), declarationReviews: [{ id: 'grant', status: 'approved', reviewAuthority: 'human' }, { id: 'declaration', status: 'approved', reviewAuthority: 'human' }] },  draft: { ...createDraftRecords(), picks: { A: 'cat', B: 'deer' } },
      declarations: { ...createDeclarationRecords(), uses: [
        submitted('grant', 'copy', { copiedAnimalKey: 'deer' }),
        submitted('declaration', 'use', { copiedAnimalKey: 'deer', targetId: 'C' }, 'grant'),
      ] } }, god: {} }] };
}

test('history copy origin uses the supplied provider definition and retains selection without rewriting an archive', () => {
  const input = room(), before = structuredClone(input);
  const result = readRoomHistory(input, definitions);
  const use = result.previousGame().declarations.find(row => row.useId === 'declaration');
  assert.equal(use.animalKey, 'deer');
  assert.equal(use.selectedAnimalKey, 'cat');
  assert.equal(use.origin, 'copy');
  assert.equal(use.grantUseId, 'grant');
  assert.deepEqual(input, before);
});

test('history rejects missing copy foreign keys and forbidden donors rather than inventing a grant', () => {
  const input = room();
  delete input.rounds[0].records.declarations.uses[1].sourceUseId;
  input.rounds[0].records.declarations.uses.push({ ...input.rounds[0].records.declarations.uses[0], id: 'second-grant' });
  input.rounds[0].records.decisions.declarationReviews.push({ id: 'second-grant', status: 'approved', reviewAuthority: 'human' });
  const missing = readRoomHistory(input, definitions);
  assert.equal(missing.previousGame().declarations.some(row => row.useId === 'declaration'), false);
  assert.ok(missing.diagnostics.some(row => row.code === 'missing_history_copy_grant'));
  const forbidden = { ...donor, interactions: { ...donor.interactions, copy: 'forbidden' } };
  const result = readRoomHistory(room(), { animals: [provider, forbidden] });
  assert.equal(result.previousGame().declarations.some(row => row.useId === 'declaration'), false);
  assert.ok(result.diagnostics.some(row => row.code === 'history_copy_identity_mismatch'));
});
