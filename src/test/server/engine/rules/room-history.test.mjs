import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readRoomHistory } from '#server/engine/rules/adapters/room-history.mjs';
import { loadAnimals } from '#server/engine/rules/animal-registry.mjs';

const [copyDefinition, donor] = loadAnimals(['parrot', 'deer']);
const provider = { ...copyDefinition, key: 'cat' };
const definitions = { animals: [provider, donor] };
function room() {
  return { roundNumber: 2, rounds: [{ number: 1, confirmedAt: '2026-11-11T12:00:00.000Z',
    records: { draft: { ...createDraftRecords(), picks: { A: 'cat', B: 'deer' } } }, god: {}, skills: [
      { id: 'grant', playerId: 'A', animalKey: 'cat', kind: 'copy', status: 'approved', payload: { copiedAnimalKey: 'deer' } },
      { id: 'declaration', playerId: 'A', animalKey: 'cat', kind: 'use', status: 'approved',
        payload: { copiedAnimalKey: 'deer', targetId: 'C' } },
    ] }] };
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

test('history retains ambiguous-copy and forbidden-donor diagnostics rather than inventing a grant', () => {
  const input = room();
  input.rounds[0].skills.push({ ...input.rounds[0].skills[0], id: 'second-grant' });
  const ambiguous = readRoomHistory(input, definitions);
  assert.equal(ambiguous.previousGame().declarations.some(row => row.useId === 'declaration'), false);
  assert.ok(ambiguous.diagnostics.some(row => row.code === 'ambiguous_history_copy_grant'));
  const forbidden = { ...donor, interactions: { ...donor.interactions, copy: 'forbidden' } };
  const result = readRoomHistory(room(), { animals: [provider, forbidden] });
  assert.equal(result.previousGame().declarations.some(row => row.useId === 'declaration'), false);
  assert.ok(result.diagnostics.some(row => row.code === 'history_copy_identity_mismatch'));
});
