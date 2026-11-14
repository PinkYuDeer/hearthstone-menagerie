import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { roomRecords, readRoomRecords, instanceIdFor } from '#server/engine/rules/index.mjs';

// Pure boundary-adapter units use persisted records, not a fabricated running
// engine. Stale saved projections below prove that caches are never inputs.
const at = '2026-11-03T12:00:00.000Z';
function savedUse(animalKey, input = {}) {
  return { id: 'use', playerId: 'player', animalKey: animalKey, kind: 'use',
    payload: {}, status: 'pending', createdAt: at, ...input };
}
function savedRoom(skills = [], { picks = {}, abilitySelections = {}, ...current } = {}) {
  return { id: 'room', roundNumber: 1,
    current: { records: { draft: { ...createDraftRecords({ rulesVersion: '1013' }), picks, abilitySelections } }, skills, ...current } };
}
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

test('checklist 1.6: no persisted records → five empty record collections', () => {
  assert.deepEqual(roomRecords({}), { declarations: [], decisions: [], locks: [], penalties: [], acks: [] });
  assert.deepEqual(readRoomRecords(savedRoom()), roomRecords(savedRoom()));
});

test('mouse/checklist 1.6: pending, rejected and withdrawn submissions → all declarations retained', () => {
  const requests = [
    savedUse('mouse', { id: 'pending', payload: { targetId: 'target' } }),
    savedUse('mouse', { id: 'rejected', status: 'rejected', resolvedAt: at }),
    savedUse('mouse', { id: 'withdrawn', status: 'rejected', withdrawnAt: at,
      withdrawnBy: { role: 'player', playerId: 'player' }, withdrawalReason: 'self' }),
    savedUse('mouse', { id: 'historical-withdrawal', status: 'rejected',
      judgeUpdates: [{ kind: 'withdrawal', previousStatus: 'approved', createdAt: at }] }),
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

test('koi/checklist 1.6: automatic score-only acceptance of a real submission → declaration and server dice preserved', () => {
  const request = savedUse('koi', { status: 'approved', automatic: true, automaticReason: 'score_only',
    resolvedAt: at, revision: 2, operationId: 'operation', payload: {} });
  const records = roomRecords(savedRoom([request], { locks: { [request.operationId]: [2, 5] } }));
  assert.equal(records.declarations.length, 1);
  assert.deepEqual(records.declarations[0].payload, {});
  assert.equal(records.declarations[0].approvedAt, at);
  assert.equal(records.declarations[0].revision, request.revision);
  assert.equal(records.declarations[0].operationId, request.operationId);
  assert.equal(records.decisions[0].authority, 'system');
  assert.deepEqual(records.locks, [{ useId: request.id,
    instanceId: instanceIdFor('native', request.playerId, 'koi'), kind: 'dice',
    id: request.operationId, dice: [2, 5], rolledAt: at, source: 'server', authority: 'server', refs: [{ kind: 'lock.dice',
      identity: { useId: request.id, id: request.operationId }, key: { useId: request.id }, source: 'server', visibility: 'public' }] }]);
});

test('koi/checklist 1.6: saved dice predates server metadata → preserved as recorded lock without invented server provenance', () => {
  const records = roomRecords(savedRoom([savedUse('koi', { status: 'rejected', payload: { dice: [1, 6] } })]));
  assert.deepEqual(records.locks[0].dice, [1, 6]);
  assert.equal(records.locks[0].authority, 'recorded');
  assert.equal(Object.hasOwn(records.locks[0], 'rolledAt'), false);
});

test('panda/pangolin/checklist 1.6: synthesized passive and entry records → no declarations or fabricated approvals', () => {
  const skills = ['elephant', 'turtle', 'bear', 'panda', 'hedgehog', 'rooster', 'pufferfish', 'dog', 'pangolin']
    .map(animalKey => savedUse(animalKey, { id: animalKey, automatic: true,
      automaticReason: animalKey === 'pangolin' ? 'entry_execution' : 'elimination_passive', status: 'approved' }));
  const records = roomRecords(savedRoom(skills));
  assert.deepEqual(records.declarations, []);
  assert.deepEqual(records.decisions, []);
});

test('panda/checklist 1.6: an automatic passive has human rulings → preserve manual overrides and explicit empty ownership', () => {
  const request = savedUse('panda', { automatic: true, status: 'approved',
    payload: { overrides: [{ playerId: 'stale', delta: 1 }] },
    judgeUpdates: [{ id: 'ruling', kind: 'panda_adjudication', createdAt: at,
      payload: { simultaneousPlayerIds: ['target'], overrides: [] } }] });
  const room = savedRoom([request], { ingestSettlementLedger: { registrations: {
    'panda:use': { initialized: true, manualOverrides: [], manualSimultaneous: ['target'], withdrawn: false },
  } } });
  const records = roomRecords(room);
  assert.deepEqual(records.declarations, []);
  const ruling = records.decisions.find(item => item.kind === 'pandaRuling');
  assert.equal(ruling.authority, 'human');
  assert.deepEqual(ruling.manualOverrides, []);
  assert.deepEqual(ruling.manualSimultaneous, ['target']);
  assert.deepEqual(records.decisions.find(item => item.kind === 'panda_adjudication').payload.overrides, []);
});

test('parrot/checklist 1.6: withdrawn copied use plus a later copy → preserve historical source use and animal identity', () => {
  const first = savedUse('parrot', { id: 'first-copy', kind: 'copy', status: 'rejected', withdrawnAt: at,
    payload: { targetId: 'target', copiedAnimalKey: 'weasel' } });
  const use = savedUse('parrot', { id: 'copied-use', status: 'rejected', withdrawnWithRequestId: first.id,
    payload: { mode: 'use', copiedAnimalKey: 'weasel', targetId: 'victim' } });
  const next = savedUse('parrot', { id: 'next-copy', kind: 'copy', status: 'approved',
    payload: { targetId: 'other', copiedAnimalKey: 'mouse' } });
  const records = roomRecords(savedRoom([first, use, next]));
  const copied = records.declarations.find(item => item.useId === use.id);
  assert.equal(copied.sourceUseId, first.id);
  assert.equal(copied.animalKey, 'weasel');
  assert.equal(copied.instanceId, instanceIdFor('copy', 'player', 'weasel'));
  assert.deepEqual(copied.payload, { targetId: 'victim' });
  assert.deepEqual(records.declarations[0].payload, { targetId: 'target', copiedAnimalKey: 'weasel' });
});

test('symbiosis/checklist 1.6: God declared before binding → owner identity remains stable with unknown subject', () => {
  const use = savedUse('mouse', { actorType: 'god', ownerId: 'god', playerId: null,
    declarationPhase: 'pre', declaredBeforeBinding: true, payload: { targetId: 'target' } });
  const records = roomRecords(savedRoom([use], { god: { boundPlayerId: null } }));
  const declaration = records.declarations[0];
  assert.equal(declaration.ownerId, 'god');
  assert.equal(declaration.subjectId, null);
  assert.equal(declaration.instanceId, instanceIdFor('symbiosis', 'god', 'mouse'));
  assert.equal(declaration.declaredBeforeBinding, true);
});

test('viper/stage04: human target withdrawal → declaration keeps exact target coordinates and ownership tombstone', () => {
  const use = savedUse('viper', { status: 'approved',
    payload: { hits: [{ gameRound: 5, targetRank: 2, targetId: 'target' }] } });
  const records = roomRecords(savedRoom([use], { ingestSettlementLedger: { registrations: {
    'viper:use:0': { manual: true, withdrawn: true, reviewedDigest: 'reviewed',
      appliedValue: { targetId: 'target', gameRound: 5, targetRank: 2 } },
  } } }));
  assert.deepEqual(records.declarations[0].payload, { hits: [{ gameRound: 5, targetRank: 2, targetId: 'target' }] });
  const decision = records.decisions.find(item => item.kind === 'viperTarget');
  assert.equal(decision.authority, 'human');
  assert.equal(decision.withdrawn, true);
  assert.equal(decision.targetId, 'target');
  assert.equal(decision.reviewedDigest, 'reviewed');
});

test('viper/checklist 1.6: target came from automatic evidence → no fabricated human target decision', () => {
  const use = savedUse('viper', { status: 'approved',
    payload: { hits: [{ gameRound: 5, targetRank: 2, targetId: 'target' }] } });
  const records = roomRecords(savedRoom([use], { ingestSettlementLedger: { registrations: {
    'viper:use:0': { automatic: true, appliedValue: { targetId: 'target' } },
  } } }));
  assert.deepEqual(records.decisions.filter(item => item.kind === 'viperTarget'), []);
});

test('mouse/checklist 1.6: judge revises a submission → revision number and input audit survive without derived targeting caches', () => {
  const use = savedUse('mouse', { status: 'approved', resolvedAt: at,
    targetIds: ['derived'], runtimeEffectSignature: 'cached', summary: 'cached',
    payload: { targetId: 'new', targetIds: ['derived'], reflected: true },
    judgeUpdates: [{ id: 'revision', kind: 'request_revision', createdAt: at,
      previousPayload: { targetId: 'old', targetIds: ['cached'] },
      payload: { targetId: 'new', reflected: true } }] });
  const records = roomRecords(savedRoom([use]));
  assert.equal(records.declarations[0].revision, 1);
  assert.deepEqual(records.declarations[0].payload, { targetId: 'new' });
  assert.equal(Object.hasOwn(records.declarations[0], 'targetIds'), false);
  assert.equal(Object.hasOwn(records.declarations[0], 'runtimeEffectSignature'), false);
  const revision = records.decisions.find(item => item.kind === 'request_revision');
  assert.deepEqual(revision.previousPayload, { targetId: 'old' });
  assert.deepEqual(revision.payload, { targetId: 'new' });
});

test('rabbit/checklist 1.6: persisted receipts, completions and judge notification → retain actor ownership, never synthesize missing receipts', () => {
  const use = savedUse('rabbit', { evidenceRevision: 2, payload: { gameRound: 3, effectiveRound: 4 },
    collaboration: { acknowledgedPlayerIds: ['player', 'missing'], completedPlayerIds: ['target', 'missing'],
      acknowledgedAt: at, completedAt: at, receiptWindow: { state: 'active' },
      acknowledgements: [{ playerId: 'player', acknowledgedAt: at, automatic: true, reason: 'own_declaration' },
        { playerId: 'target', acknowledgedAt: at }],
      completions: [{ playerId: 'target', completedAt: at, completedBy: { role: 'judge', name: 'Judge' } }],
      judgeNotificationConfirmation: { confirmedAt: at, confirmedBy: { role: 'player', playerId: 'player' }, missingPlayerIds: ['other'] } } });
  const records = roomRecords(savedRoom([use]));
  assert.deepEqual(records.acks.map(item => [item.kind, item.authority]), [
    ['acknowledge', 'system'], ['acknowledge', 'human'], ['complete', 'human'], ['notificationConfirmation', 'human'],
  ]);
  assert.equal(records.acks.some(item => item.playerId === 'missing'), false);
  assert.equal(records.acks[2].completedBy.role, 'judge');
  assert.equal(records.acks[3].confirmedBy.role, 'player');
  assert.ok(records.acks.every(item => !Object.hasOwn(item, 'receiptWindow')));
});

test('rabbit/checklist 1.6: previous collaboration retired by revision → preserve receipt history under its original evidence revision', () => {
  const use = savedUse('rabbit', { evidenceRevision: 3,
    judgeUpdates: [{ id: 'retarget', kind: 'reflection_retarget', previousState: { evidenceRevision: 1,
      collaboration: { acknowledgements: [{ playerId: 'old-target', acknowledgedAt: at }] } } }],
    replies: [{ id: 'evidence', role: 'player', playerId: 'old-target', attachments: [{ id: 'attachment' }],
      evidenceRevision: 1, createdAt: at }] });
  const records = roomRecords(savedRoom([use]));
  assert.deepEqual(records.acks[0], { useId: use.id, evidenceRevision: 1, retired: true,
    historyId: 'retarget', kind: 'acknowledge', authority: 'human', playerId: 'old-target', acknowledgedAt: at });
  assert.equal(records.acks[1].kind, 'evidence');
  assert.equal(records.acks[1].evidenceRevision, 1);
});

test('checklist 1.6: penalty reviewed inactive and zero adjustment → preserve explicit human decisions and source identities', () => {
  const penalty = { id: 'penalty', playerId: 'target', animalKey: 'rabbit',
    sourceAnimalKeys: ['rabbit', 'cat'], sourceRequestIds: ['use'],
    source: 'companion', delta: -3, active: false, reviewedAt: at,
    reviews: [{ id: 'review', active: false, reviewedAt: at, reviewedBy: { role: 'judge' } }] };
  const records = roomRecords(savedRoom([], { formalExecutionPenalties: [penalty], adjustments: { player: 0 } }));
  assert.equal(records.penalties[0].authority, 'human');
  assert.equal(records.penalties[0].active, false);
  assert.deepEqual(records.penalties[0].sourceAnimalKeys, ['rabbit', 'cat']);
  assert.deepEqual(records.penalties[0].reviews, penalty.reviews);
  assert.deepEqual(records.decisions[0], { kind: 'adjustment', playerId: 'player', value: 0, authority: 'human' });
});

test('checklist 1.6: manual execution ruling shares the ledger with companion conclusions → only human rulings enter decisions', () => {
  const room = savedRoom([], {
    formalExecutionEvidence: [
      { requestId: 'human', source: 'judge', playerId: 'player', verdict: 'satisfied', details: { upgraded: true } },
      { requestId: 'automatic', source: 'companion', verdict: 'violation' },
    ],
    manualRuleHistory: [{ requestId: 'human', source: 'judge', verdict: 'satisfied',
      details: { upgraded: true }, reviewedAt: at, reviewedBy: { role: 'judge' } }],
    ingestSettlementReviews: [{ id: 'resolved', requestId: 'human', decision: 'withdraw',
      status: 'resolved', reviewedAt: at, reviewedBy: { role: 'judge' } },
    { id: 'pending', status: 'pending', currentValue: { targetId: 'derived' } }],
  });
  const records = roomRecords(room);
  assert.deepEqual(records.decisions.map(item => item.kind), ['executionRuling', 'manualRuleHistory', 'settlementReview']);
  assert.ok(records.decisions.every(item => item.authority === 'human'));
  assert.equal(records.decisions[2].decision, 'withdraw');
  assert.equal(records.decisions.some(item => item.requestId === 'automatic'), false);
});

test('checklist 1.6: frozen persisted records → deterministic detached projections without room mutation', () => {
  const room = freeze(savedRoom([savedUse('wolf', { payload: { targetIds: ['a', 'b', 'c'] },
    collaboration: { acknowledgements: [{ playerId: 'a', acknowledgedAt: at }] } })]));
  const before = structuredClone(room), records = roomRecords(room);
  assert.deepEqual(roomRecords(room), records);
  records.declarations[0].payload.targetIds.push('new');
  records.acks[0].playerId = 'edited';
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
  const native = savedUse('elephant', { playerId: 'A', status: 'approved', payload: { targetId: 'C' } });
  const room = savedRoom([native], { picks: { A: 'elephant' }, abilitySelections: { A: selectedRecord('deer') } });
  const before = structuredClone(room);
  const direct = roomRecords(room, { animals }).declarations[0];
  assert.equal(direct.animalKey, 'deer');
  assert.equal(direct.origin, 'native');
  assert.equal(direct.instanceId, 'native:A:deer');
  assert.equal(direct.sourceUseId, null);
  assert.deepEqual(room, before);
  const grant = savedUse('elephant', { id: 'selected-copy', playerId: 'A', kind: 'copy', status: 'approved',
    payload: { targetId: 'B' } });
  const copied = savedUse('elephant', { id: 'selected-use', playerId: 'A', sourceUseId: grant.id, status: 'approved',
    payload: { targetId: 'C' } });
  const copyRoom = savedRoom([grant, copied], { picks: { A: 'elephant', B: 'elephant' }, abilitySelections: {
    A: selectedRecord('parrot'), B: selectedRecord('deer'),
  } });
  const result = roomRecords(copyRoom, { animals });
  assert.deepEqual(result.declarations[0].payload, { targetId: 'B', copiedAnimalKey: 'deer' });
  assert.equal(result.declarations[1].animalKey, 'deer');
  assert.equal(result.declarations[1].origin, 'copy');
  assert.equal(result.declarations[1].sourceUseId, grant.id);
  assert.equal(result.declarations[1].instanceId, 'copy:A:deer');
});

test('selection records: pending or missing explicit form is rejected without registry fallback', () => {
  const animals = localSelectionAnimals();
  const input = savedRoom([savedUse('elephant', { playerId: 'A', payload: { targetId: 'C' } })], {
    picks: { A: 'elephant' }, abilitySelections: { A: { ...selectedRecord('deer'), status: 'pending' } },
  });
  assert.throws(() => roomRecords(input, { animals }), /judge confirmation/);
  input.current.records.draft.abilitySelections.A.status = 'confirmed';
  assert.throws(() => roomRecords(input, { animals: [animals[0]] }), /judge confirmation/);
  assert.throws(() => roomRecords(savedRoom([savedUse('mouse')]), { animals: [] }), /judge confirmation/);
});

test('registered ability input: audit entries remain detached decisions with exact source and supersession coordinates', () => {
  const first = { id: 'first', instanceId: 'native:player:mouse', useId: 'use', animalKey: 'mouse', registrationId: 'ballot',
    participant: { id: 'voter', kind: 'player' }, scope: { roomId: 'room', roomRound: 1 }, basis: { voters: ['voter'] },
    payload: { vote: false }, actor: { role: 'judge', id: 'judge' }, recordedAt: at, supersedesId: null,
    projection: { yesCount: 100 }, token: 'must-not-project' };
  const room = freeze(savedRoom([], { abilityInputs: [first, { ...first, id: 'second', payload: { vote: true }, supersedesId: first.id }] }));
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
  assert.equal(room.current.abilityInputs[0].payload.vote, false);
});
