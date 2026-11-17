import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveRecordObligations, reconcileObligations } from '#server/engine/rules/kernel/obligations.mjs';
import { linkDeclarations } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';
import { buildRoom, stored } from '#test/server/support/room-builder.mjs';

const phases = ['playing->postgame', 'playing->settlement', 'postgame->settlement', 'pregame->playing', 'settlement->committed'];
const scope = { roomId: 'room', roomRound: 2, attemptId: null, gameUuid: null };
// Pure owner tests author the admitted source protocol directly. Only the raw
// proof resolver sees this original; no legacy body is decoded on a rule read.
const originalSource = { kind: 'legacy_automatic', payload: { scope, field: 'combatReports', value: [
  { id: 'auto-combat', source: 'companion', status: 'pending', gameRound: 9 },
  { id: 'auto-battle', authority: 'ingest_auto', status: 'pending', metric: 'armored_win' },
  { id: 'auto-damage', source: 'ingest_auto', status: 'pending', skillRequestId: 'original-use' },
  { id: 'approved-auto', source: 'companion', status: 'pending' },
  { id: 'not-automatic', status: 'pending' },
  { source: 'companion', status: 'pending' },
  { id: 'versioned-auto', source: 'companion', status: 'pending', version: 0 },
] } };
const originalReference = { kind: originalSource.kind, documentHash: contentHash(originalSource) };
function sourceInput(kind, id, index, { data = {}, coordinates = {}, binding = {}, status = 'pending', reference = {} } = {}) {
  return { kind, origin: { source: originalReference, path: ['payload', 'value', index] }, authority: 'automatic',
    sourceState: { activity: 'active', status, withdrawal: 'live', reportedDispute: 'none' },
    coordinates, binding, reference: { identity: id === undefined ? {} : { id }, key: id === undefined ? {} : { id },
      evidenceRefs: [], ...reference }, missing: [], data };
}
function fixture({ review = { id: 'use-1', status: 'approved', reviewAuthority: 'human', resolvedAt: '2026-11-01',
  judgeNote: 'original note' }, use = {}, facts = {}, reportReviews = {}, sourceInputs = [] } = {}) {
  const declaration = { id: 'use-1', animalKey: 'owl', playerId: 'p1', ownerId: 'p1', actorType: 'player',
    kind: 'use', payload: { gameRound: 3 }, revision: 2, submittedPhase: 'during', withdrawal: { active: false }, ...use };
  const room = buildRoom({ id: 'room', game: 2, declarations: { uses: [declaration], diceRolls: [] }, facts,
    decisions: { declarationReviews: review ? [review] : [], reportReviews },
    extra: { observationInputs: { scope, diagnostics: [], sourceInputs, resolveSourceValue(pointer) {
      assert.deepEqual(pointer.source, originalReference);
      return pointer.path.reduce((value, key) => value[key], originalSource);
    } } } });
  const records = stored(room).records;
  const identity = { useId: declaration.id, instanceId: 'native:p1:owl', animalKey: 'owl', selectedAnimalKey: 'owl',
    origin: 'native', actorType: 'player', ownerId: 'p1', subjectId: 'p1', grantUseId: null };
  const links = { links: [{ use: declaration, review, identity }], abilityReferences: [], diagnostics: [] };
  return { room, records, links, needs: [] };
}

// Frozen before this owner's input switch, from the original derivation. These
// are obligation signatures, not modified production replay expectations.
test('canonical S/J preserves the original review key, digest and exact signed witness', () => {
  const input = fixture();
  input.links.links[0].review.payload = { targetId: 'not-part-of-the-witness' };
  input.links.links[0].review.evidenceRevision = 40;
  input.links.links[0].review.judgeUpdates = [{ at: 'audit-only' }];
  const before = canonicalText(input);
  const [row] = deriveRecordObligations(input);
  assert.equal(row.key, '["use-1","review",["judge"],""]');
  assert.equal(row.digest, '55d08508fa0abeb6633b086c699686ebb787efd6f4cc0983e2f2cc4eb95c6dd4');
  assert.deepEqual(row.content, { animalKey: 'owl', payload: { gameRound: 3 }, revision: 2, stages: ['during'] });
  assert.deepEqual(row.resolution, { useId: 'use-1', instanceId: 'native:p1:owl', kind: 'review',
    status: 'approved', authority: 'human', at: '2026-11-01', judgeNote: 'original note' });
  assert.deepEqual(row.blocks, ['playing->postgame', 'playing->settlement', 'settlement->committed']);
  assert.equal(row.resolved, true);
  assert.equal(canonicalText(input), before);
});

test('only explicit approved human/system J concludes review; missing leaves stay missing', () => {
  for (const review of [null, { id: 'use-1' }, { id: 'use-1', status: 'pending', reviewAuthority: 'human' },
    { id: 'use-1', status: 'approved' }, { id: 'use-1', status: 'approved', reviewAuthority: 'ingest_auto' }]) {
    const input = fixture({ review }), before = canonicalText(input);
    const [row] = deriveRecordObligations(input);
    assert.equal(row.resolved, false);
    assert.equal(row.resolution, null);
    assert.equal(canonicalText(input), before);
  }
  const [row] = deriveRecordObligations(fixture({ review: { id: 'use-1', status: 'approved', reviewAuthority: 'system' } }));
  assert.deepEqual(row.resolution, { useId: 'use-1', instanceId: 'native:p1:owl', kind: 'review',
    status: 'approved', authority: 'system', at: null });
  assert.equal(Object.hasOwn(row.resolution, 'judgeNote'), false);
});

test('withdrawal, rejection, original interruption and runtime blocking suppress review without editing S/J', () => {
  const candidates = [fixture({ use: { withdrawal: { active: true } } }),
    fixture({ review: { id: 'use-1', status: 'rejected', reviewAuthority: 'human' } }),
    fixture({ review: { id: 'use-1', status: 'approved', reviewAuthority: 'human', interruption: { sourceUseId: 'skunk' } } }),
    { ...fixture(), runtimeState: { blockedUseIds: ['use-1'] } }];
  for (const input of candidates) {
    const before = canonicalText(input);
    assert.deepEqual(deriveRecordObligations(input), []);
    assert.equal(canonicalText(input), before);
  }
});

test('unresolved identity is not repaired and absent phase uses the animal declaration stages', () => {
  const input = fixture({ use: { submittedPhase: undefined } });
  input.animals = [{ key: 'owl', declare: { stages: ['post'] } }];
  const [row] = deriveRecordObligations(input);
  assert.deepEqual(row.content.stages, ['post']);
  assert.deepEqual(row.blocks, ['postgame->settlement', 'settlement->committed']);
  for (const identity of [null, { relationState: 'unknown' }, { instanceId: null, animalKey: 'owl' }]) {
    input.links.links[0].identity = identity;
    assert.deepEqual(deriveRecordObligations(input), []);
  }
});

test('fact review owner queries all four F/J collections, including O-only pending rows', () => {
  const facts = { combatClaims: [{ id: 'combat', skillRequestId: 'use-c', playerId: 'p1', gameRound: 3 }],
    battleClaims: [{ id: 'battle', playerId: 'p2', metric: 'courage', gameRound: 4 }],
    damageClaims: [{ id: 'damage', skillRequestId: 'use-d' }],
    settlementClaims: [{ id: 'settlement', playerId: 'p3', fact: { gameRound: 8 }, version: 2 }] };
  const reportReviews = Object.fromEntries(Object.entries(facts).map(([key, rows]) => [key, rows.map(({ id }) => ({ id, status: 'pending' }))]));
  const sourceInputs = [
    sourceInput('combat-claim', 'auto-combat', 0, { coordinates: { gameRound: 9 } }),
    sourceInput('battle-report', 'auto-battle', 1, { data: { metric: 'armored_win' } }),
    sourceInput('damage-report', 'auto-damage', 2, { binding: { requestId: 'original-use' } }),
  ];
  const input = fixture({ facts, reportReviews, sourceInputs });
  input.records.declarations.uses = [];
  input.links.links = [];
  const before = canonicalText(input), rows = deriveRecordObligations(input);
  assert.deepEqual(rows.map(row => row.useId), ['record:combatReports:combat', 'record:combatReports:auto-combat',
    'record:battleReports:battle', 'record:battleReports:auto-battle', 'record:damageReports:damage',
    'record:damageReports:auto-damage', 'record:settlementFacts:settlement']);
  assert.deepEqual(rows[0].content, { kind: 'recordReview', authority: 'human', collection: 'combatReports',
    recordId: 'combat', useId: 'use-c', playerId: 'p1', metric: null, gameRound: 3 });
  assert.deepEqual(rows.at(-1).content, { kind: 'recordReview', authority: 'human', collection: 'settlementFacts',
    recordId: 'settlement', useId: null, playerId: 'p3', metric: null, gameRound: 8, version: 2, blocks: ['settlement->committed'] });
  assert.deepEqual(rows[1].blocks, phases);
  assert.deepEqual(rows.at(-1).blocks, ['settlement->committed']);
  assert.deepEqual(rows[1].content, { kind: 'recordReview', authority: 'human', collection: 'combatReports',
    recordId: 'auto-combat', useId: null, playerId: null, metric: null, gameRound: 9 });
  assert.deepEqual(rows[3].content, { kind: 'recordReview', authority: 'human', collection: 'battleReports',
    recordId: 'auto-battle', useId: null, playerId: null, metric: 'armored_win', gameRound: null });
  assert.equal(rows[4].content.useId, 'use-d');
  assert.equal(rows[5].content.useId, 'original-use');
  assert.equal(Object.hasOwn(rows[1].content, 'version'), false);
  assert.equal(canonicalText(input), before);

  const versioned = fixture({ sourceInputs: [sourceInput('combat-claim', 'versioned-auto', 6, { reference: { version: 0 } })] });
  const versionedBefore = canonicalText(versioned);
  const [pending] = deriveRecordObligations(versioned).filter(row => row.slot === 'record');
  assert.deepEqual(pending.content, { kind: 'recordReview', authority: 'human', collection: 'combatReports',
    recordId: 'versioned-auto', useId: null, playerId: null, metric: null, gameRound: null,
    version: 0, blocks: ['settlement->committed'] });
  assert.deepEqual(pending.blocks, ['settlement->committed']);
  assert.equal(canonicalText(versioned), versionedBefore);
});

test('J qualifies admitted O-only pending reports; unrelated original bodies are not rule inputs', () => {
  const input = fixture({ sourceInputs: [sourceInput('combat-claim', 'approved-auto', 3)],
    reportReviews: { combatClaims: [{ id: 'approved-auto', status: 'approved' }] } });
  assert.equal(deriveRecordObligations(input).some(row => row.slot === 'record'), false);
  // The original also contains a nonautomatic row, but no admitted source input
  // refers to it. An owner must not rescan the original to create that report.
  assert.equal(input.room.observationInputs.resolveSourceValue({ source: originalReference,
    path: ['payload', 'value', 4] }).id, 'not-automatic');
  const missingId = fixture({ sourceInputs: [sourceInput('combat-claim', undefined, 5)] });
  const before = canonicalText(missingId);
  assert.throws(() => deriveRecordObligations(missingId), /Invalid obligation content or completion proof/);
  assert.equal(canonicalText(missingId), before);
});

test('actual declaration links preserve generations on J audit changes, not on revised S content', () => {
  const input = fixture();
  input.links = linkDeclarations(input.room, []);
  const initial = reconcileObligations(deriveRecordObligations(input));
  input.records.decisions.declarationReviews[0].judgeUpdates = [{ id: 'audit', at: 'original' }];
  input.links = linkDeclarations(input.room, []);
  const retained = reconcileObligations(deriveRecordObligations(input), initial);
  const key = Object.keys(initial)[0];
  assert.equal(retained[key].generation, 1);
  input.records.declarations.uses[0].revision++;
  input.links = linkDeclarations(input.room, []);
  const revised = reconcileObligations(deriveRecordObligations(input), retained);
  assert.equal(revised[key].generation, 2);
  assert.equal(revised[key].history[0].state, 'superseded');
});
