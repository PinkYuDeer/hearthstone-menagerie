import { observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { roomRecords, readRoomRecords, instanceIdFor } from '#server/engine/rules/index.mjs';
import { declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { decisionRecords, executionEvidenceRows } from '#server/engine/rules/shared/decision-records.mjs';
import { declarationReceipt } from '#server/engine/rules/shared/receipt-records.mjs';

// Pure boundary-adapter units use persisted records, not a fabricated running
// engine. Stale saved projections below prove that caches are never inputs.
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
  return observationInputRoom({ id: 'room', roundNumber: 1, players: ['player', 'target', 'other'].map(id => ({ id })),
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

test('checklist 1.6: no persisted records → empty derived record collections', () => {
  assert.deepEqual(roomRecords({}), { declarations: [], decisions: [], locks: [], penalties: [], abilityReferences: [], diagnostics: [], penaltyReviews: [] });
  assert.deepEqual(readRoomRecords(savedRoom()), roomRecords(savedRoom()));
});

test('mouse/checklist 1.6: pending, rejected and withdrawn submissions → all declarations retained', () => {
  const requests = [
    savedUse('mouse', { id: 'pending', payload: { targetId: 'target' } }, {  }),
    savedUse('mouse', { id: 'rejected' }, { status: 'rejected', reviewAuthority: 'human', resolvedAt: at }),
    savedUse('mouse', { id: 'withdrawn', withdrawal: { active: true, at: at, actor: { role: 'player', playerId: 'player' }, reason: 'self' } }, { status: 'rejected' }),
    savedUse('mouse', { id: 'historical-withdrawal', withdrawal: { active: true,  } }, { status: 'rejected', judgeUpdates: [{ kind: 'withdrawal', previousStatus: 'approved', createdAt: at }] }),
  ];
  const records = roomRecords(savedRoom(requests));
  assert.deepEqual(records.declarations.map(use => [use.useId, use.status, use.withdrawn]), [
    ['pending', 'pending', false], ['rejected', 'rejected', false],
    ['withdrawn', 'rejected', true], ['historical-withdrawal', 'rejected', true],
  ]);
  assert.equal(records.declarations[0].instanceId, instanceIdFor('native', 'player', 'mouse'));
  assert.deepEqual(records.declarations[0].payload, { targetId: 'target' });
  assert.deepEqual(records.decisions.filter(item => item.kind === 'review').map(item => item.useId), ['rejected']);
});

test('canonical approvals do not infer authority or approval time from retired flags, resolution time or withdrawal audit', () => {
  for (const legacy of [
    { autoAccepted: true }, { automatic: true },
    { judgeUpdates: [{ kind: 'automatic_acceptance' }] },
    { judgeUpdates: [{ kind: 'withdrawal', previousStatus: 'approved', previousState: { approvedAt: at } }] },
  ]) {
    const request = savedUse('mouse', {}, { status: 'approved', resolvedAt: at, ...legacy });
    const input = savedRoom([request]), before = structuredClone(input), records = roomRecords(input);
    assert.equal(records.declarations[0].approvedAt, null);
    assert.deepEqual(records.decisions.filter(row => row.kind === 'review').map(row => row.authority), [undefined]);
    assert.deepEqual(input, before);
  }
  const explicit = savedUse('mouse', {}, { status: 'approved', reviewAuthority: 'human', approvedAt: null,
    resolvedAt: at, autoAccepted: true, automatic: true });
  const records = roomRecords(savedRoom([explicit]));
  assert.equal(records.decisions.find(row => row.kind === 'review').authority, 'human');
  assert.equal(records.declarations[0].approvedAt, null);
  const withdrawn = savedUse('mouse', { withdrawal: { active: true } }, { status: 'rejected',
    judgeUpdates: [{ kind: 'withdrawal', previousStatus: 'approved', previousState: { approvedAt: at } }] });
  assert.equal(roomRecords(savedRoom([withdrawn])).declarations[0].approvedAt, null);
});

test('koi/checklist 1.6: automatic score-only acceptance of a real submission → declaration and server dice preserved', () => {
  const request = savedUse('koi', { revision: 2, payload: {} }, { status: 'approved', reviewAuthority: 'system', approvedAt: at, resolvedAt: at }, { operationId: 'operation' });
  const records = roomRecords(savedRoom([request], { diceRolls: [{ useId: request.review.id, id: request.execution.operationId, dice: [2, 5],
    authority: 'server', rolledAt: at, source: 'server' }] }));
  assert.equal(records.declarations.length, 1);
  assert.deepEqual(records.declarations[0].payload, {});
  assert.equal(records.declarations[0].approvedAt, at);
  assert.equal(records.declarations[0].revision, request.declaration.revision);
  assert.equal(records.declarations[0].operationId, request.execution.operationId);
  assert.equal(records.decisions[0].authority, 'system');
  assert.deepEqual(records.locks, [{ useId: request.review.id,
    instanceId: instanceIdFor('native', request.declaration.playerId, 'koi'), kind: 'dice',
    id: request.execution.operationId, dice: [2, 5], rolledAt: at, source: 'server', authority: 'server', refs: [{ kind: 'lock.dice',
      identity: { useId: request.review.id, id: request.execution.operationId }, key: { useId: request.review.id }, source: 'server', visibility: 'public' }] }]);
});

test('koi/checklist 1.6: saved dice predates server metadata → preserved as recorded lock without invented server provenance', () => {
  const records = roomRecords(savedRoom([savedUse('koi', {}, { status: 'rejected' })],
    { diceRolls: [{ useId: 'use', dice: [1, 6], authority: 'recorded' }] }));
  assert.deepEqual(records.locks[0].dice, [1, 6]);
  assert.equal(records.locks[0].authority, 'recorded');
  assert.equal(Object.hasOwn(records.locks[0], 'rolledAt'), false);
});

test('panda/pangolin/checklist 1.6: synthesized passive and entry records → no declarations or fabricated approvals', () => {
  const skills = ['elephant', 'turtle', 'bear', 'panda', 'hedgehog', 'rooster', 'pufferfish', 'dog', 'pangolin']
    .map(animalKey => savedAnchor(animalKey, { id: animalKey, status: 'approved', reviewAuthority: 'human' }));
  const records = roomRecords(savedRoom(skills));
  assert.deepEqual(records.declarations, []);
  assert.deepEqual(records.decisions, []);
});

test('panda/checklist 1.6: an automatic passive has human rulings → preserve manual overrides and explicit empty ownership', () => {
  const request = savedAnchor('panda', { status: 'approved', reviewAuthority: 'human', payload: { overrides: [{ playerId: 'stale', delta: 1 }] }, judgeUpdates: [{ id: 'ruling', kind: 'panda_adjudication', createdAt: at,
      payload: { simultaneousPlayerIds: ['target'], overrides: [] } }] });
  const room = savedRoom([request], { picks: { player: 'panda' }, automatic: { ingestSettlementLedger: { scope: { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null }, registrations: {
    'panda:use': { initialized: true, manualOverrides: [], manualSimultaneous: ['target'], withdrawn: false },
  } } } });
  const before = structuredClone(room), records = roomRecords(room);
  assert.deepEqual(records.declarations, []);
  const ruling = records.decisions.find(item => item.kind === 'pandaRuling');
  assert.equal(ruling.authority, 'human');
  assert.deepEqual(ruling.manualOverrides, []);
  assert.deepEqual(ruling.manualSimultaneous, ['target']);
  assert.deepEqual(declarationReview(room, request.review.id), before.current.records.decisions.declarationReviews[0]);
  assert.deepEqual(room, before);
});

test('parrot/checklist 1.6: withdrawn copied use plus a later copy → preserve historical source use and animal identity', () => {
  const first = savedUse('parrot', { id: 'first-copy', kind: 'copy', payload: { targetId: 'target', copiedAnimalKey: 'weasel' }, withdrawal: { active: true, at: at } }, { status: 'rejected' });
  const use = savedUse('parrot', { id: 'copied-use', payload: { copiedAnimalKey: 'weasel', targetId: 'victim' }, withdrawal: { active: true, causeUseId: first.review.id }, sourceUseId: first.review.id }, { status: 'rejected' });
  const next = savedUse('parrot', { id: 'next-copy', kind: 'copy', payload: { targetId: 'other', copiedAnimalKey: 'mouse' } }, { status: 'approved', reviewAuthority: 'human' });
  const records = roomRecords(savedRoom([first, use, next]));
  const copied = records.declarations.find(item => item.useId === use.review.id);
  assert.equal(copied.sourceUseId, first.review.id);
  assert.equal(copied.animalKey, 'weasel');
  assert.equal(copied.instanceId, instanceIdFor('copy', 'player', 'weasel'));
  assert.deepEqual(copied.payload, { copiedAnimalKey: 'weasel', targetId: 'victim' });
  assert.deepEqual(records.declarations[0].payload, { targetId: 'target', copiedAnimalKey: 'weasel' });
});

test('symbiosis/checklist 1.6: God declared before binding → owner identity remains stable with unknown subject', () => {
  const use = savedUse('mouse', { actorType: 'god', ownerId: 'god', playerId: null, submittedPhase: 'pre', beforeBinding: true, payload: { targetId: 'target' } }, {  });
  const records = roomRecords(savedRoom([use], { god: { boundPlayerId: null } }));
  const declaration = records.declarations[0];
  assert.equal(declaration.ownerId, 'god');
  assert.equal(declaration.subjectId, null);
  assert.equal(declaration.instanceId, instanceIdFor('symbiosis', 'god', 'mouse'));
  assert.equal(declaration.declaredBeforeBinding, true);
});

test('viper/stage04: human target withdrawal → declaration keeps exact target coordinates and ownership tombstone', () => {
  const use = savedUse('viper', { payload: { gameRound: 5, targetRank: 2 } }, { status: 'approved', reviewAuthority: 'human', payload: { targetId: 'target' } });
  const records = roomRecords(savedRoom([use], { automatic: { ingestSettlementLedger: { scope: { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null }, registrations: {
    'viper:use:0': { manual: true, withdrawn: true, reviewedDigest: 'reviewed',
      appliedValue: { targetId: 'target', gameRound: 5, targetRank: 2 } },
  } } } }));
  assert.deepEqual(records.declarations[0].payload, { gameRound: 5, targetRank: 2 });
  const decision = records.decisions.find(item => item.kind === 'viperTarget');
  assert.equal(decision.authority, 'human');
  assert.equal(decision.withdrawn, true);
  assert.equal(decision.targetId, 'target');
  assert.equal(decision.reviewedDigest, 'reviewed');
});

test('viper/checklist 1.6: target came from automatic evidence → no fabricated human target decision', () => {
  const use = savedUse('viper', { payload: { gameRound: 5, targetRank: 2 } }, { status: 'approved', reviewAuthority: 'human', payload: { targetId: 'target' } });
  const records = roomRecords(savedRoom([use], { automatic: { ingestSettlementLedger: { scope: { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null }, registrations: {
    'viper:use:0': { automatic: true, appliedValue: { targetId: 'target' } },
  } } } }));
  assert.deepEqual(records.decisions.filter(item => item.kind === 'viperTarget'), []);
});

test('mouse/checklist 1.6: judge revises a submission → revision number and input audit survive without derived targeting caches', () => {
  const use = savedUse('mouse', { revision: 1, payload: { targetId: 'new' } }, { status: 'approved', reviewAuthority: 'human', approvedAt: at, resolvedAt: at, judgeUpdates: [{ id: 'revision', kind: 'request_revision', createdAt: at,
      previousPayload: { targetId: 'old', targetIds: ['cached'] },
      payload: { targetId: 'new', reflected: true } }] }, null, { payload: { targetId: 'new', targetIds: ['derived'], reflected: true }, targetIds: ['derived'], runtimeEffectSignature: 'cached', summary: 'cached' });
  const room = savedRoom([use]), before = structuredClone(room), records = roomRecords(room);
  assert.equal(records.declarations[0].revision, 1);
  assert.deepEqual(records.declarations[0].payload, { targetId: 'new' });
  assert.equal(Object.hasOwn(records.declarations[0], 'targetIds'), false);
  assert.equal(Object.hasOwn(records.declarations[0], 'runtimeEffectSignature'), false);
  const [revision] = declarationReview(room, use.review.id).judgeUpdates;
  assert.deepEqual(revision.previousPayload, { targetId: 'old', targetIds: ['cached'] });
  assert.deepEqual(revision.payload, { targetId: 'new', reflected: true });
  assert.deepEqual(room, before);
});

test('rabbit/checklist 1.6: persisted receipts, completions and judge notification → retain actor ownership, never synthesize missing receipts', () => {
  const use = savedUse('rabbit', { payload: { gameRound: 3, effectiveRound: 4 } }, { evidenceRevision: 2 }, { collaboration: { acknowledgements: [{ playerId: 'player', acknowledgedAt: at, automatic: true, reason: 'own_declaration' },
        { playerId: 'target', acknowledgedAt: at }],
      completions: [{ playerId: 'target', completedAt: at, completedBy: { role: 'judge', name: 'Judge' } }],
      judgeNotificationConfirmation: { confirmedAt: at, confirmedBy: { role: 'player', playerId: 'player' }, missingPlayerIds: ['other'] } } }, { collaboration: { acknowledgedPlayerIds: ['player', 'missing'], completedPlayerIds: ['target', 'missing'],
      acknowledgedAt: at, completedAt: at, receiptWindow: { state: 'active' } } });
  const room = savedRoom([use]), before = structuredClone(room);
  const records = roomRecords(room), receipt = declarationReceipt(room, use.review.id);
  assert.equal(Object.hasOwn(records, 'acks'), false);
  assert.deepEqual(receipt, before.current.records.receipts.declarationReceipts[0]);
  const collaboration = receipt.collaboration;
  assert.deepEqual(collaboration.acknowledgements.map(row => [row.playerId, row.automatic]), [['player', true], ['target', undefined]]);
  assert.equal(collaboration.completions[0].completedBy.role, 'judge');
  assert.equal(collaboration.judgeNotificationConfirmation.confirmedBy.role, 'player');
  assert.equal(Object.hasOwn(collaboration, 'receiptWindow'), false);
  assert.deepEqual(room, before);
});

test('rabbit/checklist 1.6: previous collaboration retired by revision → preserve receipt history under its original evidence revision', () => {
  const use = savedUse('rabbit', {  }, { evidenceRevision: 3, judgeUpdates: [{ id: 'retarget', kind: 'reflection_retarget', previousState: { evidenceRevision: 1,
      collaboration: { acknowledgements: [{ playerId: 'old-target', acknowledgedAt: at }] } } }] }, { replies: [{ id: 'evidence', role: 'player', playerId: 'old-target', attachments: [{ id: 'attachment' }],
      evidenceRevision: 1, createdAt: at }] });
  const room = savedRoom([use]), before = structuredClone(room);
  roomRecords(room);
  const review = declarationReview(room, use.review.id), receipt = declarationReceipt(room, use.review.id);
  assert.equal(review.evidenceRevision, 3);
  assert.deepEqual(review.judgeUpdates, [{ id: 'retarget', kind: 'reflection_retarget', previousState: { evidenceRevision: 1,
    collaboration: { acknowledgements: [{ playerId: 'old-target', acknowledgedAt: at }] } } }]);
  assert.deepEqual(receipt.replies, before.current.records.receipts.declarationReceipts[0].replies);
  assert.equal(receipt.replies[0].evidenceRevision, 1);
  assert.equal(Object.hasOwn(receipt, 'collaboration'), false);
  assert.deepEqual(room, before);
});

test('checklist 1.6: penalty reviewed inactive and zero adjustment → preserve explicit human decisions and source identities', () => {
  const reviews = [{ id: 'review', active: false, reviewedAt: at, reviewedBy: { role: 'judge' } }];
  const penalty = { id: 'penalty', playerId: 'target', animalKey: 'rabbit',
    sourceAnimalKeys: ['rabbit', 'cat'], sourceRequestIds: ['use'],
    source: 'companion', delta: -3, active: false };
  const records = roomRecords(savedRoom([], { automatic: { formalExecutionPenalties: [penalty] }, decisionInputs: {
    scoreAdjustments: { player: 0 }, executionPenaltyReviews: [{ id: penalty.id, active: false, reviewedAt: at, reviews }] } }));
  assert.equal(records.penaltyReviews[0].reviews[0].reviewedBy.role, 'judge');
  assert.equal(records.penalties[0].source, 'companion');
  assert.equal(records.penalties[0].authority, 'ingest_auto');
  assert.equal(records.penalties[0].active, false);
  assert.deepEqual(records.penalties[0].sourceAnimalKeys, ['rabbit', 'cat']);
  assert.deepEqual(records.penaltyReviews[0].reviews, reviews);
  assert.equal(Object.hasOwn(records.penalties[0], 'reviews'), false);
  assert.deepEqual(records.decisions[0], { kind: 'adjustment', playerId: 'player', value: 0, authority: 'human' });
});

test('checklist 1.6: human rulings and companion conclusions remain readable in their original sources', () => {
  const room = savedRoom([], {
    automatic: { formalExecutionEvidence: [{ requestId: 'automatic', source: 'companion', verdict: 'violation' }], ingestSettlementReviews: [{ id: 'pending', status: 'pending', currentValue: { targetId: 'derived' } }] },

    decisionInputs: { observationReviews: { ...createDecisionRecords().observationReviews, formalExecutionEvidence: [{ requestId: 'human', source: 'judge', playerId: 'player', verdict: 'satisfied', details: { upgraded: true } }], ingestSettlementReviews: [{ id: 'resolved', requestId: 'human', decision: 'withdraw', status: 'resolved', reviewedAt: at, reviewedBy: { role: 'judge' } }] }, ruleHistory: [{ requestId: 'human', source: 'judge', verdict: 'satisfied',
      details: { upgraded: true }, reviewedAt: at, reviewedBy: { role: 'judge' } }],
    },
  });
  const before = structuredClone(room), records = roomRecords(room), decisions = decisionRecords(room);
  const original = before.current.records.decisions;
  assert.deepEqual(records.decisions, []);
  assert.deepEqual(decisions.ruleHistory, original.ruleHistory);
  assert.deepEqual(decisions.observationReviews, original.observationReviews);
  assert.deepEqual(executionEvidenceRows(room), [original.observationReviews.formalExecutionEvidence[0],
    { requestId: 'automatic', source: 'companion', verdict: 'violation' }]);
  assert.deepEqual(room, before);
});

test('checklist 1.6: frozen persisted records → deterministic detached projections without room mutation', () => {
  const room = freeze(savedRoom([savedUse('wolf', { payload: { targetIds: ['a', 'b', 'c'] } }, {  }, { collaboration: { acknowledgements: [{ playerId: 'a', acknowledgedAt: at }] } })], {
    decisionInputs: { executionPenaltyReviews: [{ id: 'review', active: false, reviews: [{ active: false }] }] },
  }));
  const before = structuredClone(room), records = roomRecords(room);
  assert.deepEqual(roomRecords(room), records);
  records.declarations[0].payload.targetIds.push('new');
  records.penaltyReviews[0].reviews[0].active = true;
  assert.deepEqual(room, before);
});

// Pure selection identity probes intentionally reuse registered keys with local fake definitions.
const selectedRecord = chosenAnimalKey => ({ animalKey: 'elephant', status: 'confirmed',
  options: ['deer', 'parrot'], chosenAnimalKey });
const localSelectionAnimals = () => {
  const definition = (key, extra = {}) => ({ key, status: 'released', archetype: 'declaredScore',
    interactions: { copy: 'allowed' }, declare: { schema: { type: 'object', properties: { targetId: { type: 'string' } } } },
    ...extra });
  return [definition('elephant', { selection: { excludeSelf: true } }), definition('deer'),
    definition('parrot', { copyProvider: true, grants() {}, interactions: { copy: 'forbidden' } })];
};

test('selection records: confirmed direct form stays native; provider form uses the real copy id and donor confirmed form', () => {
  const animals = localSelectionAnimals();
  const native = savedUse('elephant', { playerId: 'A', payload: { targetId: 'C' } }, { status: 'approved', reviewAuthority: 'human' });
  const room = savedRoom([native], { picks: { A: 'elephant' }, abilitySelections: { A: selectedRecord('deer') } });
  const before = structuredClone(room);
  const direct = roomRecords(room, { animals }).declarations[0];
  assert.equal(direct.animalKey, 'deer');
  assert.equal(direct.origin, 'native');
  assert.equal(direct.instanceId, 'native:A:deer');
  assert.equal(direct.sourceUseId, null);
  assert.deepEqual(room, before);
  const grant = savedUse('elephant', { id: 'selected-copy', playerId: 'A', kind: 'copy', payload: { targetId: 'B', copiedAnimalKey: 'deer' } }, { status: 'approved', reviewAuthority: 'human' });
  const copied = savedUse('elephant', { id: 'selected-use', playerId: 'A', sourceUseId: grant.declaration.id, payload: { targetId: 'C' } }, { status: 'approved', reviewAuthority: 'human' });
  const copyRoom = savedRoom([grant, copied], { picks: { A: 'elephant', B: 'elephant' }, abilitySelections: {
    A: selectedRecord('parrot'), B: selectedRecord('deer'),
  } });
  const result = roomRecords(copyRoom, { animals });
  assert.deepEqual(result.declarations[0].payload, { targetId: 'B', copiedAnimalKey: 'deer' });
  assert.equal(result.declarations[1].animalKey, 'deer');
  assert.equal(result.declarations[1].origin, 'copy');
  assert.equal(result.declarations[1].sourceUseId, grant.review.id);
  assert.equal(result.declarations[1].instanceId, 'copy:A:deer');
});

test('selection records: pending or missing explicit form is rejected without registry fallback', () => {
  const animals = localSelectionAnimals();
  const input = savedRoom([savedUse('elephant', { playerId: 'A', payload: { targetId: 'C' } })], {
    picks: { A: 'elephant' }, abilitySelections: { A: { ...selectedRecord('deer'), status: 'pending' } },
  });
  const rejected = (value, options) => {
    const result = roomRecords(value, options);
    assert.deepEqual(result.declarations, []);
    assert.deepEqual(result.abilityReferences, []);
    assert.deepEqual(result.diagnostics, [{ code: 'invalid_declaration_identity', useId: 'use' }]);
  };
  rejected(input, { animals });
  input.current.records.draft.abilitySelections.A.status = 'confirmed';
  rejected(input, { animals: [animals[0]] });
  rejected(savedRoom([savedUse('mouse', {  }, {  })]), { animals: [] });
});

test('registered ability input: audit entries remain detached decisions with exact source and supersession coordinates', () => {
  const first = { id: 'first', instanceId: 'native:player:mouse', useId: 'use', animalKey: 'mouse', registrationId: 'ballot',
    participant: { id: 'voter', kind: 'player' }, scope: { roomId: 'room', roomRound: 1 }, basis: { voters: ['voter'] },
    payload: { vote: false }, actor: { role: 'judge', id: 'judge' }, recordedAt: at, supersedesId: null,
    projection: { yesCount: 100 }, token: 'must-not-project' };
  const room = freeze(savedRoom([], { factInputs: { abilityInputs: [first, { ...first, id: 'second', payload: { vote: true }, supersedesId: first.id }] } }));
  const records = roomRecords(room), entries = records.decisions.filter(row => row.kind === 'abilityInput');
  assert.equal(entries.length, 2);
  assert.equal(entries[1].supersedesId, entries[0].id);
  assert.equal(entries[0].payload.vote, false);
  assert.equal(entries[1].payload.vote, true);
  assert.equal(entries[0].useId, first.useId);
  assert.equal(entries[0].instanceId, first.instanceId);
  assert.equal(entries[0].authority, 'human');
  assert.equal(entries[0].token, undefined);
  assert.equal(entries[0].projection, undefined);
  entries[0].payload.vote = true;
  assert.equal(room.current.records.facts.abilityInputs[0].payload.vote, false);
});
