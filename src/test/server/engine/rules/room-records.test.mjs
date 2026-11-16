import { observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { derive } from '#server/engine/rules/kernel/derive.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { declarationReview, declarationIsWithdrawn } from '#server/engine/rules/shared/declaration-records.mjs';
import { decisionRecords, executionEvidenceRows } from '#server/engine/rules/shared/decision-records.mjs';
import { declarationReceipt } from '#server/engine/rules/shared/receipt-records.mjs';
import { compileSourceInputs } from '#server/engine/room/records/source-inputs.mjs';
import { sourceValue } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';

// Persisted S/J/F/Q stay separate in the production graph. Saved projections
// below are deliberately stale: none may become another source of authority.
const at = '2026-11-03T12:00:00.000Z';
function savedUse(animalKey, input = {}, review = {}, execution = null, cache = null) {
  const declaration = { id: 'use', playerId: 'player', ownerId: input.ownerId ?? input.playerId ?? 'player',
    actorType: 'player', animalKey, kind: 'use', payload: {}, revision: 0, submittedAt: at,
    submittedPhase: 'pre', withdrawal: { active: false }, origin: 'human', ...input };
  return { declaration, review: { id: declaration.id, status: 'pending', ...review },
    execution: execution ? { id: declaration.id, ...execution } : null, cache: cache ? { id: declaration.id, ...cache } : null };
}
function savedAnchor(animalKey, review = {}, execution = null) {
  return { declaration: null, review: { id: 'use', status: 'approved', reviewAuthority: 'human',
    abilityRef: { playerId: 'player', ownerId: 'player', actorType: 'player', animalKey }, ...review }, execution: execution ? { id: review.id ?? 'use', ...execution } : null };
}
function savedRoom(submissions = [], { picks = {}, abilitySelections = {}, diceRolls = [], factInputs = {}, decisionInputs = {}, automatic = {}, ...current } = {}) {
  return observationInputRoom({ id: 'room', meta: { gameNumber: 1 }, players: ['player', 'target', 'other'].map(id => ({ id })),
    current: { records: { decisions: { ...createDecisionRecords(), ...decisionInputs, declarationReviews: submissions.map(row => row.review) }, draft: { ...createDraftRecords({ rulesVersion: '1013' }), picks, abilitySelections },
      declarations: { ...createDeclarationRecords(), uses: submissions.flatMap(row => row.declaration ? [row.declaration] : []), diceRolls },
      facts: { ...createFactRecords(), ...factInputs }, receipts: { ...createReceiptRecords(), declarationReceipts: submissions.flatMap(row => row.execution ? [row.execution] : []) } },
      ...(submissions.some(row => row.cache) ? { skills: submissions.flatMap(row => row.cache ? [row.cache] : []) } : {}), ...current } }, { scope: { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null }, automatic });
}
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

test('checklist 1.6: empty persisted leaves → no declarations, links or invented adjudications', () => {
  const room = savedRoom(), result = derive(RULE_SET, room);
  assert.deepEqual(result.records, room.current.records);
  assert.deepEqual(result.links, { links: [], abilityReferences: [], diagnostics: [] });
  assert.deepEqual(result.records.decisions.declarationReviews, []);
});

test('mouse/checklist 1.6: pending, rejected and withdrawn submissions → retain every original S and J', () => {
  const requests = [
    savedUse('mouse', { id: 'pending', payload: { targetId: 'target' } }),
    savedUse('mouse', { id: 'rejected' }, { status: 'rejected', reviewAuthority: 'human', resolvedAt: at }),
    savedUse('mouse', { id: 'withdrawn', withdrawal: { active: true, at, actor: { role: 'player', playerId: 'player' }, reason: 'self' } }, { status: 'rejected' }),
    savedUse('mouse', { id: 'historical-withdrawal', withdrawal: { active: true } }, { status: 'rejected', judgeUpdates: [{ kind: 'withdrawal', previousStatus: 'approved', createdAt: at }] }),
  ];
  const { records, links } = derive(RULE_SET, savedRoom(requests));
  assert.deepEqual(links.links.map(({ use, review }) => [use.id, review.status, declarationIsWithdrawn(use)]), [
    ['pending', 'pending', false], ['rejected', 'rejected', false],
    ['withdrawn', 'rejected', true], ['historical-withdrawal', 'rejected', true],
  ]);
  assert.equal(links.links[0].identity.instanceId, instanceIdFor('native', 'player', 'mouse'));
  assert.deepEqual(links.links[0].use.payload, { targetId: 'target' });
  assert.deepEqual(records.declarations.uses, requests.map(row => row.declaration));
  assert.deepEqual(records.decisions.declarationReviews, requests.map(row => row.review));
});

test('canonical approvals never infer authority or time from retired flags, resolution time or withdrawal audit', () => {
  for (const legacy of [
    { autoAccepted: true }, { automatic: true },
    { judgeUpdates: [{ kind: 'automatic_acceptance' }] },
    { judgeUpdates: [{ kind: 'withdrawal', previousStatus: 'approved', previousState: { approvedAt: at } }] },
  ]) {
    const request = savedUse('mouse', {}, { status: 'approved', resolvedAt: at, ...legacy });
    const input = savedRoom([request]), before = structuredClone(input), { review } = derive(RULE_SET, input).links.links[0];
    assert.equal(Object.hasOwn(review, 'approvedAt'), false);
    assert.equal(Object.hasOwn(review, 'reviewAuthority'), false);
    assert.deepEqual(review, request.review);
    assert.deepEqual(input, before);
  }
  const explicit = savedUse('mouse', {}, { status: 'approved', reviewAuthority: 'human', approvedAt: null,
    resolvedAt: at, autoAccepted: true, automatic: true });
  const { review } = derive(RULE_SET, savedRoom([explicit])).links.links[0];
  assert.equal(review.reviewAuthority, 'human');
  assert.equal(review.approvedAt, null);
  const withdrawn = savedUse('mouse', { withdrawal: { active: true } }, { status: 'rejected',
    judgeUpdates: [{ kind: 'withdrawal', previousStatus: 'approved', previousState: { approvedAt: at } }] });
  assert.equal(Object.hasOwn(derive(RULE_SET, savedRoom([withdrawn])).links.links[0].review, 'approvedAt'), false);
});

test('koi/checklist 1.6: system acceptance → preserve S revision, J time, Q operation and original server dice', () => {
  const request = savedUse('koi', { revision: 2 }, { status: 'approved', reviewAuthority: 'system', approvedAt: at, resolvedAt: at }, { operationId: 'operation' });
  const dice = { useId: 'use', id: 'operation', dice: [2, 5], authority: 'server', rolledAt: at, source: 'server' };
  const { records, links } = derive(RULE_SET, savedRoom([request], { diceRolls: [dice] }));
  assert.equal(links.links.length, 1);
  assert.deepEqual(links.links[0].use.payload, {});
  assert.equal(links.links[0].use.revision, 2);
  assert.equal(links.links[0].review.approvedAt, at);
  assert.equal(links.links[0].review.reviewAuthority, 'system');
  assert.equal(records.receipts.declarationReceipts[0].operationId, 'operation');
  assert.deepEqual(records.declarations.diceRolls, [dice]);
});

test('koi/checklist 1.6: recorded dice without server metadata → no invented server provenance', () => {
  const { records } = derive(RULE_SET, savedRoom([savedUse('koi', {}, { status: 'rejected' })],
    { diceRolls: [{ useId: 'use', dice: [1, 6], authority: 'recorded' }] }));
  assert.deepEqual(records.declarations.diceRolls[0].dice, [1, 6]);
  assert.equal(records.declarations.diceRolls[0].authority, 'recorded');
  assert.equal(Object.hasOwn(records.declarations.diceRolls[0], 'rolledAt'), false);
});

test('passive/entry J anchors never synthesize S or fabricate approvals', () => {
  const anchors = ['elephant', 'turtle', 'bear', 'panda', 'hedgehog', 'rooster', 'pufferfish', 'dog', 'pangolin']
    .map(animalKey => savedAnchor(animalKey, { id: animalKey }));
  const { records, links } = derive(RULE_SET, savedRoom(anchors));
  assert.deepEqual(records.declarations.uses, []);
  assert.deepEqual(links.links, []);
  assert.deepEqual(records.decisions.declarationReviews, anchors.map(row => row.review));
});

test('panda/checklist 1.6: explicit empty human ruling remains original J and original registration, not stale payload', () => {
  const request = savedAnchor('panda', { payload: { overrides: [{ playerId: 'stale', delta: 1 }] }, judgeUpdates: [{ id: 'ruling', kind: 'panda_adjudication', createdAt: at,
    payload: { simultaneousPlayerIds: ['target'], overrides: [] } }] });
  const room = savedRoom([request], { picks: { player: 'panda' }, automatic: { ingestSettlementLedger: { scope: { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null }, registrations: {
    'panda:use': { initialized: true, manualOverrides: [], manualSimultaneous: ['target'], withdrawn: false },
  } } } });
  const before = structuredClone(room), result = derive(RULE_SET, room);
  assert.deepEqual(result.records.declarations.uses, []);
  assert.deepEqual(result.observations.registrations[0].input.overrides, []);
  assert.deepEqual(result.observations.registrations[0].input.simultaneousPlayerIds, ['target']);
  assert.deepEqual(declarationReview(room, 'use'), before.current.records.decisions.declarationReviews[0]);
  assert.deepEqual(result.records.decisions.declarationReviews[0].judgeUpdates, request.review.judgeUpdates);
  assert.deepEqual(room, before);
});

test('parrot/checklist 1.6: withdrawn copied use and later grant → historical FK and actual animal stay exact', () => {
  const first = savedUse('parrot', { id: 'first-copy', kind: 'copy', payload: { targetId: 'target', copiedAnimalKey: 'weasel' }, withdrawal: { active: true, at } }, { status: 'rejected' });
  const use = savedUse('parrot', { id: 'copied-use', payload: { copiedAnimalKey: 'weasel', targetId: 'victim' }, withdrawal: { active: true, causeUseId: 'first-copy' }, sourceUseId: 'first-copy' }, { status: 'rejected' });
  const next = savedUse('parrot', { id: 'next-copy', kind: 'copy', payload: { targetId: 'other', copiedAnimalKey: 'mouse' } }, { status: 'approved', reviewAuthority: 'human' });
  const result = derive(RULE_SET, savedRoom([first, use, next])), copied = result.links.links.find(item => item.use.id === 'copied-use');
  assert.equal(copied.use.sourceUseId, 'first-copy');
  assert.equal(copied.identity.grantUseId, 'first-copy');
  assert.equal(copied.identity.animalKey, 'weasel');
  assert.equal(copied.identity.instanceId, instanceIdFor('copy', 'player', 'weasel'));
  assert.deepEqual(copied.use.payload, { copiedAnimalKey: 'weasel', targetId: 'victim' });
  assert.deepEqual(result.links.links[0].use.payload, { targetId: 'target', copiedAnimalKey: 'weasel' });
});

test('symbiosis/checklist 1.6: before-binding declaration retains God ownership and unknown subject', () => {
  const use = savedUse('mouse', { actorType: 'god', ownerId: 'god', playerId: null, beforeBinding: true, payload: { targetId: 'target' } });
  const { use: original, identity } = derive(RULE_SET, savedRoom([use], { god: { boundPlayerId: null } })).links.links[0];
  assert.equal(identity.ownerId, 'god');
  assert.equal(identity.subjectId, null);
  assert.equal(identity.instanceId, instanceIdFor('symbiosis', 'god', 'mouse'));
  assert.equal(original.beforeBinding, true);
});

test('viper/stage04: human target withdrawal preserves exact S coordinates and source ownership tombstone', () => {
  const use = savedUse('viper', { payload: { gameRound: 5, targetRank: 2 } }, { status: 'approved', reviewAuthority: 'human', payload: { targetId: 'target' } });
  const result = derive(RULE_SET, savedRoom([use], { automatic: { ingestSettlementLedger: { scope: { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null }, registrations: {
    'viper:use:0': { manual: true, withdrawn: true, reviewedDigest: 'reviewed', appliedValue: { targetId: 'target', gameRound: 5, targetRank: 2 } },
  } } } }));
  assert.deepEqual(result.links.links[0].use.payload, { gameRound: 5, targetRank: 2 });
  assert.equal(result.links.links[0].review.reviewAuthority, 'human');
  assert.equal(result.observations.registrations[0].withdrawn, true);
  assert.equal(result.observations.registrations[0].applied.targetId, 'target');
  assert.equal(result.observations.registrations[0].proof.reviewedDigest, 'reviewed');
});

test('viper/checklist 1.6: automatic binding never fabricates a new human target record', () => {
  const use = savedUse('viper', { payload: { gameRound: 5, targetRank: 2 } }, { status: 'approved', reviewAuthority: 'human', payload: { targetId: 'target' } });
  const result = derive(RULE_SET, savedRoom([use], { automatic: { ingestSettlementLedger: { scope: { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null }, registrations: {
    'viper:use:0': { automatic: true, appliedValue: { targetId: 'target' } },
  } } } }));
  assert.deepEqual(result.records.decisions.declarationReviews, [use.review]);
  assert.equal(result.observations.registrations[0].source, 'automatic-binding');
  assert.equal(result.observations.registrations[0].proof.automatic, true);
});

test('mouse/checklist 1.6: revision retains S and J audit without copying stale runtime targeting caches', () => {
  const use = savedUse('mouse', { revision: 1, payload: { targetId: 'new' } }, { status: 'approved', reviewAuthority: 'human', approvedAt: at, resolvedAt: at, judgeUpdates: [{ id: 'revision', kind: 'request_revision', createdAt: at,
    previousPayload: { targetId: 'old', targetIds: ['cached'] }, payload: { targetId: 'new', reflected: true } }] }, null,
  { payload: { targetId: 'new', targetIds: ['derived'], reflected: true }, targetIds: ['derived'], runtimeEffectSignature: 'cached', summary: 'cached' });
  const room = savedRoom([use]), before = structuredClone(room), original = derive(RULE_SET, room).links.links[0].use;
  assert.equal(original.revision, 1);
  assert.deepEqual(original.payload, { targetId: 'new' });
  assert.equal(Object.hasOwn(original, 'targetIds'), false);
  assert.equal(Object.hasOwn(original, 'runtimeEffectSignature'), false);
  const [revision] = declarationReview(room, 'use').judgeUpdates;
  assert.deepEqual(revision.previousPayload, { targetId: 'old', targetIds: ['cached'] });
  assert.deepEqual(revision.payload, { targetId: 'new', reflected: true });
  assert.deepEqual(room, before);
});

test('rabbit/checklist 1.6: original receipts retain actor ownership, never synthesize missing receipts', () => {
  const use = savedUse('rabbit', { payload: { gameRound: 3, effectiveRound: 4 } }, { evidenceRevision: 2 }, { collaboration: {
    acknowledgements: [{ playerId: 'player', acknowledgedAt: at, automatic: true, reason: 'own_declaration' }, { playerId: 'target', acknowledgedAt: at }],
    completions: [{ playerId: 'target', completedAt: at, completedBy: { role: 'judge', name: 'Judge' } }],
    judgeNotificationConfirmation: { confirmedAt: at, confirmedBy: { role: 'player', playerId: 'player' }, missingPlayerIds: ['other'] } } },
  { collaboration: { acknowledgedPlayerIds: ['player', 'missing'], completedPlayerIds: ['target', 'missing'], acknowledgedAt: at, completedAt: at, receiptWindow: { state: 'active' } } });
  const room = savedRoom([use]), before = structuredClone(room), result = derive(RULE_SET, room), receipt = declarationReceipt(room, 'use');
  assert.deepEqual(result.records.receipts.declarationReceipts, before.current.records.receipts.declarationReceipts);
  assert.deepEqual(receipt, before.current.records.receipts.declarationReceipts[0]);
  assert.deepEqual(receipt.collaboration.acknowledgements.map(row => [row.playerId, row.automatic]), [['player', true], ['target', undefined]]);
  assert.equal(receipt.collaboration.completions[0].completedBy.role, 'judge');
  assert.equal(receipt.collaboration.judgeNotificationConfirmation.confirmedBy.role, 'player');
  assert.equal(Object.hasOwn(receipt.collaboration, 'receiptWindow'), false);
  assert.deepEqual(room, before);
});

test('rabbit/checklist 1.6: retired collaboration and original evidence revision remain readable independently', () => {
  const use = savedUse('rabbit', {}, { evidenceRevision: 3, judgeUpdates: [{ id: 'retarget', kind: 'reflection_retarget', previousState: { evidenceRevision: 1,
    collaboration: { acknowledgements: [{ playerId: 'old-target', acknowledgedAt: at }] } } }] }, { replies: [{ id: 'evidence', role: 'player', playerId: 'old-target', attachments: [{ id: 'attachment' }], evidenceRevision: 1, createdAt: at }] });
  const room = savedRoom([use]), before = structuredClone(room), result = derive(RULE_SET, room);
  const review = declarationReview(room, 'use'), receipt = declarationReceipt(room, 'use');
  assert.equal(review.evidenceRevision, 3);
  assert.deepEqual(review.judgeUpdates, use.review.judgeUpdates);
  assert.deepEqual(result.records.decisions.declarationReviews[0], review);
  assert.deepEqual(result.records.receipts.declarationReceipts[0], receipt);
  assert.deepEqual(receipt.replies, before.current.records.receipts.declarationReceipts[0].replies);
  assert.equal(receipt.replies[0].evidenceRevision, 1);
  assert.equal(Object.hasOwn(receipt, 'collaboration'), false);
  assert.deepEqual(room, before);
});

test('checklist 1.6: inactive penalty, original judge review and zero adjustment retain separate source identities', () => {
  const reviews = [{ id: 'review', active: false, reviewedAt: at, reviewedBy: { role: 'judge' } }];
  const penalty = { id: 'penalty', playerId: 'target', animalKey: 'rabbit', sourceAnimalKeys: ['rabbit', 'cat'], sourceRequestIds: ['use'], source: 'companion', delta: -3, active: false };
  const result = derive(RULE_SET, savedRoom([], { automatic: { formalExecutionPenalties: [penalty] }, decisionInputs: {
    scoreAdjustments: { player: 0 }, executionPenaltyReviews: [{ id: 'penalty', active: false, reviewedAt: at, reviews }] } }));
  assert.deepEqual(result.records.decisions.executionPenaltyReviews[0].reviews, reviews);
  assert.equal(result.records.decisions.executionPenaltyReviews[0].reviews[0].reviewedBy.role, 'judge');
  assert.deepEqual(result.records.decisions.scoreAdjustments, { player: 0 });
  assert.equal(result.observations.penalties[0].active, false);
  assert.deepEqual(result.observations.penalties[0].sourceAnimalKeys, ['rabbit', 'cat']);
  assert.deepEqual(result.observations.penalties[0].sourceRequestIds, ['use']);
});

test('checklist 1.6: human rulings and companion conclusions stay readable in their original sources', () => {
  const scope = { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null };
  const automatic = [{ requestId: 'automatic', source: 'companion', verdict: 'violation',
    evidenceRefs: [{ digest: 'original-digest', signature: 'original-signature' }] }];
  const sourceDocument = { kind: 'legacy_automatic', payload: { scope, field: 'formalExecutionEvidence', value: automatic } };
  const sourceReference = { kind: sourceDocument.kind, documentHash: contentHash(sourceDocument) };
  const typed = compileSourceInputs({ scope, owner: { kind: 'conversion' }, legacySources: [sourceReference], originals: [sourceReference], inputs: [{
    kind: 'execution-assessment', origin: { source: sourceReference, path: ['payload', 'value', 0] }, authority: 'automatic',
    sourceState: { activity: 'active', status: null, withdrawal: 'live', reportedDispute: 'none' },
    coordinates: {}, binding: { requestId: 'automatic' }, reference: { identity: { requestId: 'automatic' }, key: {},
      evidenceRefs: [{ source: sourceReference, path: ['payload', 'value', 0, 'evidenceRefs', 0] }] }, missing: [],
    data: { scopeClaim: { kind: 'unscoped' }, terminationStatus: null },
  }] }, { resolve: reference => reference.documentHash === sourceReference.documentHash ? sourceDocument : null });
  const room = savedRoom([], {
    automatic: { formalExecutionEvidence: automatic, ingestSettlementReviews: [{ id: 'pending', status: 'pending', currentValue: { targetId: 'derived' } }] },
    decisionInputs: { observationReviews: { ...createDecisionRecords().observationReviews, formalExecutionEvidence: [{ requestId: 'human', source: 'judge', playerId: 'player', verdict: 'satisfied', details: { upgraded: true } }], ingestSettlementReviews: [{ id: 'resolved', requestId: 'human', decision: 'withdraw', status: 'resolved', reviewedAt: at, reviewedBy: { role: 'judge' } }] },
      ruleHistory: [{ requestId: 'human', source: 'judge', verdict: 'satisfied', details: { upgraded: true }, reviewedAt: at, reviewedBy: { role: 'judge' } }] },
  });
  const source = room.observationInputs.sourceInputs.find(row => row.kind === 'execution-assessment');
  assert.deepEqual(source.origin, typed.payload.inputs[0].origin);
  const before = structuredClone(room), result = derive(RULE_SET, room), original = before.current.records.decisions;
  assert.deepEqual(result.records.decisions, original);
  assert.deepEqual(decisionRecords(room).ruleHistory, original.ruleHistory);
  assert.deepEqual(decisionRecords(room).observationReviews, original.observationReviews);
  const rows = executionEvidenceRows(room);
  assert.deepEqual(rows, [{ claim: null, review: null, decision: original.observationReviews.formalExecutionEvidence[0], source: null },
    { claim: null, review: null, source }]);
  assert.equal(rows[0].decision, decisionRecords(room).observationReviews.formalExecutionEvidence[0]);
  assert.equal(rows[1].source, source);
  assert.deepEqual(sourceValue(room, { source: sourceReference, path: ['payload', 'value'] }), automatic);
  assert.ok(room.current.records.observations.sources.some(reference => reference.documentHash === sourceReference.documentHash));
  assert.deepEqual(typed.payload.owner, { kind: 'conversion' });
  assert.deepEqual(typed.payload.legacySources, [sourceReference]);
  assert.deepEqual(typed.payload.originals, [sourceReference]);
  assert.equal(contentHash(sourceDocument), sourceReference.documentHash);
  assert.deepEqual(sourceDocument.payload.value[0].evidenceRefs, [{ digest: 'original-digest', signature: 'original-signature' }]);
  assert.deepEqual(room, before);
});

test('checklist 1.6: frozen originals → deterministic detached immutable canonical graph', () => {
  const room = freeze(savedRoom([savedUse('wolf', { payload: { targetIds: ['a', 'b', 'c'] } }, {}, { collaboration: { acknowledgements: [{ playerId: 'a', acknowledgedAt: at }] } })], {
    decisionInputs: { executionPenaltyReviews: [{ id: 'review', active: false, reviews: [{ active: false }] }] },
  }));
  const before = structuredClone(room), result = derive(RULE_SET, room);
  assert.deepEqual(derive(RULE_SET, room).records, result.records);
  assert.deepEqual(derive(RULE_SET, room).links, result.links);
  assert.notEqual(result.records, room.current.records);
  assert.throws(() => result.links.links[0].use.payload.targetIds.push('new'), TypeError);
  assert.throws(() => { result.records.decisions.executionPenaltyReviews[0].reviews[0].active = true; }, TypeError);
  assert.deepEqual(room, before);
});

const selectedRecord = chosenAnimalKey => ({ animalKey: 'elephant', status: 'confirmed', options: ['deer', 'parrot'], chosenAnimalKey });
const localSelectionAnimals = () => {
  const definition = (key, extra = {}) => ({ key, status: 'released', archetype: 'declaredScore', interactions: { copy: 'allowed' }, declare: { schema: { type: 'object', properties: { targetId: { type: 'string' } } } }, ...extra });
  return [definition('elephant', { selection: { excludeSelf: true } }), definition('deer'), definition('parrot', { copyProvider: true, grants() { return []; }, interactions: { copy: 'forbidden' } })];
};

test('selection identity: confirmed direct form is native; copied use retains exact source and donor form', () => {
  const animals = localSelectionAnimals(), ruleSet = { ...RULE_SET, animals };
  const native = savedUse('elephant', { playerId: 'A', payload: { targetId: 'C' } }, { status: 'approved', reviewAuthority: 'human' });
  const room = savedRoom([native], { picks: { A: 'elephant' }, abilitySelections: { A: selectedRecord('deer') } });
  room.players = ['A', 'B', 'C'].map(id => ({ id }));
  const before = structuredClone(room), direct = derive(ruleSet, room).links.links[0].identity;
  assert.equal(direct.animalKey, 'deer');
  assert.equal(direct.origin, 'native');
  assert.equal(direct.instanceId, 'native:A:deer');
  assert.equal(direct.grantUseId, null);
  assert.deepEqual(room, before);
  const grant = savedUse('elephant', { id: 'selected-copy', playerId: 'A', kind: 'copy', payload: { targetId: 'B', copiedAnimalKey: 'deer' } }, { status: 'approved', reviewAuthority: 'human' });
  const copied = savedUse('elephant', { id: 'selected-use', playerId: 'A', sourceUseId: 'selected-copy', payload: { targetId: 'C' } }, { status: 'approved', reviewAuthority: 'human' });
  const copyRoom = savedRoom([grant, copied], { picks: { A: 'elephant', B: 'elephant' }, abilitySelections: { A: selectedRecord('parrot'), B: selectedRecord('deer') } });
  copyRoom.players = ['A', 'B', 'C'].map(id => ({ id }));
  const result = derive(ruleSet, copyRoom).links.links;
  assert.deepEqual(result[0].use.payload, { targetId: 'B', copiedAnimalKey: 'deer' });
  assert.equal(result[1].identity.animalKey, 'deer');
  assert.equal(result[1].identity.origin, 'copy');
  assert.equal(result[1].identity.grantUseId, 'selected-copy');
  assert.equal(result[1].identity.instanceId, 'copy:A:deer');
});

test('selection identity: pending or missing explicit form stays unresolved without registry fallback or dropping raw S', () => {
  const animals = localSelectionAnimals();
  const input = savedRoom([savedUse('elephant', { playerId: 'A', payload: { targetId: 'C' } })], { picks: { A: 'elephant' }, abilitySelections: { A: { ...selectedRecord('deer'), status: 'pending' } } });
  input.players = ['A', 'B', 'C'].map(id => ({ id }));
  const rejected = (value, definitions) => {
    const result = derive({ ...RULE_SET, animals: definitions }, value);
    assert.equal(result.links.links.length, 1);
    assert.deepEqual(result.links.links[0].use, value.current.records.declarations.uses[0]);
    assert.equal(result.links.links[0].identity, null);
    assert.deepEqual(result.links.abilityReferences, []);
    assert.deepEqual(result.links.diagnostics, [{ code: 'invalid_use_identity', useId: 'use' }]);
  };
  rejected(input, animals);
  input.current.records.draft.abilitySelections.A.status = 'confirmed';
  rejected(input, [animals[0]]);
  rejected(savedRoom([savedUse('mouse')]), []);
});

test('registered ability input: original F audit retains source and supersession coordinates without modifying stored data', () => {
  const first = { id: 'first', instanceId: 'native:player:mouse', useId: 'use', animalKey: 'mouse', registrationId: 'ballot', participant: { id: 'voter', kind: 'player' },
    scope: { roomId: 'room', roomRound: 1 }, basis: { voters: ['voter'] }, payload: { vote: false }, actor: { role: 'judge', id: 'judge' }, recordedAt: at, supersedesId: null,
    projection: { yesCount: 100 }, token: 'original-audit-field' };
  const room = freeze(savedRoom([], { factInputs: { abilityInputs: [first, { ...first, id: 'second', payload: { vote: true }, supersedesId: 'first' }] } }));
  const entries = derive(RULE_SET, room).records.facts.abilityInputs;
  assert.deepEqual(entries, room.current.records.facts.abilityInputs);
  assert.equal(entries.length, 2);
  assert.equal(entries[1].supersedesId, entries[0].id);
  assert.equal(entries[0].payload.vote, false);
  assert.equal(entries[1].payload.vote, true);
  assert.equal(entries[0].useId, 'use');
  assert.equal(entries[0].instanceId, 'native:player:mouse');
  assert.equal(entries[0].actor.role, 'judge');
  assert.throws(() => { entries[0].payload.vote = true; }, TypeError);
  assert.equal(room.current.records.facts.abilityInputs[0].payload.vote, false);
});
