import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMAL_KEYS, ANIMAL_RULE_DEPENDENCIES, createEvidenceRuleReader, evaluateAnimalEvidence } from '../../services/ingest/evidence-rules.mjs';

const claim = (kind, value, gameRound = 1, visibility = 'public') => ({ kind, value,
  subjectPlayerId: 'p1', gameRound, visibility, evidenceRefs: [{ eventId: `${kind}:${gameRound}` }] });

function summary(extra = {}) {
  return { captureId: 'capture', throughSeq: 12, context: { gameUuid: 'game' }, gameClaims: [], rounds: {
    1: { round: 1, claims: [claim('battle.result', 'win'), claim('player.tavern_tier', 4), claim('animal.selection', 'owl', 1, 'owner_private')],
      battles: [{ value: { outcome: 'win' } }], activities: [{ value: { action: 'tavern_upgraded' } }],
      affordability: [], selections: [{ value: { selectionId: 'x' } }], ...extra.round },
  }, ...extra };
}

test('every stable animalKey has a declared dependency and no numeric rule key', () => {
  assert.equal(ANIMAL_KEYS.length, 28);
  assert.deepEqual(ANIMAL_KEYS, Object.keys(ANIMAL_RULE_DEPENDENCIES));
  for (const [animalKey, spec] of Object.entries(ANIMAL_RULE_DEPENDENCIES)) {
    assert.match(animalKey, /^[a-z][a-z-]+$/);
    assert.ok(Array.isArray(spec.claimKinds));
    assert.ok(Array.isArray(spec.sections));
    assert.ok(spec.boundary);
  }
});

test('reader queries round summaries and returns copies while hiding private claims by default', () => {
  const reader = createEvidenceRuleReader(summary());
  assert.deepEqual(reader.claims('battle.result').map(item => item.value), ['win']);
  assert.deepEqual(reader.claims('animal.selection'), []);
  assert.equal(reader.section('battles')[0].gameRound, 1);
  const evidence = reader.evidence('owl');
  assert.ok(evidence.evidence.some(item => item.kind === 'battle.result'));
  assert.ok(evidence.missing.includes('battle.result') === false);
  evidence.evidence[0].value = 'mutated';
  assert.equal(reader.claims('battle.result')[0].value, 'win');
});

test('private rule evidence is opt-in and raw journal access is rejected', () => {
  const reader = createEvidenceRuleReader(summary(), { includePrivate: true });
  assert.equal(reader.claims('animal.selection')[0].value, 'owl');
  assert.throws(() => createEvidenceRuleReader({ ...summary(), journal: [] }), /raw journal/);
  assert.throws(() => reader.dependencies('missing-animal'), /unknown animalKey/);
});

test('evaluateAnimalEvidence reports missing summary dependencies without inventing evidence', () => {
  const result = evaluateAnimalEvidence(summary(), 'hedgehog');
  assert.equal(result.ready, false);
  assert.deepEqual(result.missing, ['battle.damage']);
  assert.equal(result.evidence.some(item => item.kind === 'player.health_observed'), false);
});

