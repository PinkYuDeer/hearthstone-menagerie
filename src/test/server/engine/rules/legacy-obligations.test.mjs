import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateLegacyObligations } from '#scripts/dev/rules/legacy-obligations.mjs';
import { RULE_SET, runPipeline, defineObligation, projectCollaboration,
  obligationEvidenceReceipt, recordObligationReceipt, reconcileObligations } from '#server/engine/rules/index.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

// Production commands/readers build the normal instruction. Only the detached
// legacy ledgers below are authored storage inputs for the one-time adapter;
// they are not a room lifecycle, upload authorization or real-game fixture.
function fixture() {
  const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const s = scenario({ ruleSet: RULE_SET }).players(ids).pick('A', 'fox').pick('C', 'skunk').rankings(ids)
    .request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' })
    .request('C', { targetId: 'D' }, { stage: 'pre' })
    .record('opponent.actual', { playerId: 'A', gameRound: 2 }, { opponentId: 'D', ghost: false });
  const input = s.build(RULE_SET), executionInputs = input.scoreInputs.executionInputs.map(row => row.useId === 'use:A'
    ? { ...row, requireEvidence: true, evidenceRevision: 1 } : row);
  const run = recordedObligations => runPipeline({ ...input, recordedObligations,
    scoreInputs: { ...input.scoreInputs, executionInputs } });
  const result = run(), room = structuredClone(s.productRoom());
  const declaration = room.current.records.declarations.uses.find(row => row.id === 'use:A');
  const review = room.current.records.decisions.declarationReviews.find(row => row.id === declaration.id);
  review.evidenceRequired = true; review.evidenceRevision = 1;
  const request = { ...declaration, ...review };
  room.current.skills = [...(room.current.skills ?? []).filter(row => row.id !== request.id), request];
  // This detached old-ledger decoder intentionally receives an authored legacy timing field.
  request.payload = { gameRound: 1, effectiveRound: 2 };
  request.evidenceRequired = true; request.evidenceRevision = 1;
  request.runtimeEffectSignature = JSON.stringify({ targetIds: ['A'], reflectionRequestIds: ['use:C'],
    commandingPlayerId: 'A', effectRound: 2, immune: false, ineffective: false });
  request.collaboration = { playerIds: ['A'], notifiedAt: '2026-11-05T10:00:00Z', mode: 'acknowledgement',
    acknowledgedPlayerIds: ['A'], completedPlayerIds: ['A'], completedAt: '2026-11-05T10:03:00Z',
    acknowledgements: [{ playerId: 'A', acknowledgedAt: '2026-11-05T10:01:00Z' }],
    completions: [{ playerId: 'A', completedAt: '2026-11-05T10:03:00Z', completedBy: { role: 'judge' } }] };
  request.replies = [{ id: 'screenshot', role: 'player', playerId: 'A', evidenceRevision: 1,
    createdAt: '2026-11-05T10:02:00Z', attachments: [{ id: 'attachment' }] }];
  return { room, request, result, run };
}
const evidence = result => result.obligations.find(row => row.kind === 'evidence');

// Modern screenshot proofs start with production declarations and their real Q
// carrier. No old decoder reply, aggregate collaboration or signature is reused.
function modernEvidenceFixture() {
  const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const s = scenario({ ruleSet: RULE_SET }).players(ids).pick('A', 'fox').pick('C', 'skunk').rankings(ids)
    .request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' })
    .request('C', { targetId: 'D' }, { stage: 'pre' })
    .record('opponent.actual', { playerId: 'A', gameRound: 2 }, { opponentId: 'D', ghost: false });
  const input = s.build(RULE_SET), room = structuredClone(s.productRoom());
  const review = room.current.records.decisions.declarationReviews.find(row => row.id === 'use:A');
  review.evidenceRequired = true; review.evidenceRevision = 1;
  const result = runPipeline({ ...input, scoreInputs: { ...input.scoreInputs,
    executionInputs: input.scoreInputs.executionInputs.map(row => row.useId === 'use:A'
      ? { ...row, requireEvidence: true, evidenceRevision: 1 } : row) } });
  const receipt = room.current.records.receipts.declarationReceipts.find(row => row.id === 'use:A');
  receipt.replies = [{ id: 'screenshot', actorId: 'A', playerId: 'A', name: 'A', role: 'player', note: '',
    evidenceForIds: [], evidenceRevision: 1, createdAt: '2026-11-14T00:00:00.000Z', obligationBindings: [],
    attachments: [{ id: 'attachment', name: 'screenshot.png', url: '/attachments/attachment', mimeType: 'image/png',
      size: 1, requestId: receipt.id, uploadedBy: { name: 'A', role: 'player', playerId: 'A' } }] }];
  return { room, result, receipt };
}

test('§7 current matching legacy ledgers → import exact receipts and screenshot once, then project collaboration', () => {
  const f = fixture(), before = structuredClone(f.room);
  const migrated = migrateLegacyObligations(f.room, f.result.obligations);
  assert.deepEqual(f.room, before); assert.deepEqual(migrated.migration.importedUseIds, ['use:A']);
  const completed = f.run(migrated.obligations);
  assert.equal(completed.effects.filter(row => row.nonScoreReflection).length, 1);
  const projection = projectCollaboration(completed.obligationState, 'use:A', { at: 'observed' });
  assert.deepEqual(projection.playerIds, ['A']); assert.deepEqual(projection.evidencePlayerIds, ['A']);
  assert.deepEqual(projection.acknowledgedPlayerIds, ['A']); assert.deepEqual(projection.completedPlayerIds, ['A']);
  assert.equal(projection.completedAt, '2026-11-05T10:03:00Z'); assert.equal(projection.requireEvidence, true);
  f.room.current.obligations = migrated.obligations; f.room.current.obligationsMigration = migrated.migration;
  assert.deepEqual(migrateLegacyObligations(f.room, f.result.obligations), migrated);
});

test('§7 undelivered obligation → no collaboration; actual acknowledgement → preserve its completion time', () => {
  const s = scenario({ ruleSet: RULE_SET }).players().pick('A', 'cat')
    .request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' });
  const input = s.build(RULE_SET), first = runPipeline(input);
  assert.equal(projectCollaboration(first.obligationState, 'use:A'), null);
  let recorded = first.obligationState;
  for (const row of first.obligations.filter(row => ['notify', 'acknowledge'].includes(row.kind))) {
    const state = recorded[row.key];
    for (const actorId of row.kind === 'notify' ? ['system'] : row.audience)
      recorded = recordObligationReceipt(recorded, { id: `${row.key}:${actorId}`, key: row.key,
        kind: row.kind, digest: row.digest, generation: state.generation, actorId,
        actorRole: row.kind === 'notify' ? 'system' : 'player',
        at: row.kind === 'notify' ? '2026-11-05T10:00:00Z' : '2026-11-05T10:01:00Z' });
  }
  const result = runPipeline({ ...input, recordedObligations: recorded });
  const projection = projectCollaboration(result.obligationState, 'use:A', { at: '2026-11-05T11:00:00Z' });
  assert.equal(projection.completedAt, '2026-11-05T10:01:00Z');
  assert.ok(projection.completions.every(row => row.completedAt === projection.completedAt));
  assert.deepEqual(projection.evidencePlayerIds, projection.playerIds);
  assert.equal(projection.requireEvidence, false);
  assert.equal(result.obligations.some(row => row.kind === 'evidence'), false);
});

test('§7 factual completion without an observed transaction time → project completed state without inventing a timestamp', () => {
  const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const s = scenario({ ruleSet: RULE_SET }).players(ids).pick('A', 'cat')
    .request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' });
  for (const playerId of ids) s.record('tavern.upgrade', { playerId, gameRound: 2 },
    { upgraded: false, fromTier: 2, toTier: 2, explicitEvent: false });
  const first = runPipeline(s.build(RULE_SET));
  let state = first.obligationState;
  for (const row of first.obligations.filter(row => row.kind === 'notify'))
    state = recordObligationReceipt(state, { id: row.key, key: row.key, digest: row.digest,
      generation: state[row.key].generation, kind: row.kind, actorId: 'delivery', actorRole: 'system', at: 'delivery-time' });
  const result = runPipeline({ ...s.build(RULE_SET), recordedObligations: state });
  const projection = projectCollaboration(result.obligationState, 'use:A');
  assert.deepEqual(projection.completedPlayerIds, ids);
  assert.equal(projection.completedAt, null);
  assert.ok(projection.completions.every(row => row.completedAt === null));
  assert.equal(Object.values(result.obligationState).filter(row => row.kind === 'confirmExecution')
    .some(row => row.receipts.length), false);
});

test('§7 partial notification → collaboration contains only delivered recipients', () => {
  const s = scenario({ ruleSet: RULE_SET }).players().pick('A', 'cat')
    .request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' });
  const result = runPipeline(s.build(RULE_SET));
  const row = result.obligations.find(row => row.kind === 'notify' && row.audience.includes('B'));
  const state = recordObligationReceipt(result.obligationState, { id: 'notify-B', key: row.key,
    digest: row.digest, generation: result.obligationState[row.key].generation,
    kind: 'notify', actorRole: 'system', actorId: 'delivery', at: '10:00' });
  const projection = projectCollaboration(state, 'use:A');
  assert.deepEqual(projection.playerIds, ['B']);
  assert.deepEqual(projection.evidencePlayerIds, ['B']);
});

test('§7 multi-person work → retain each real acknowledgement and the latest required evidence time', () => {
  // Pure projection-boundary input: one continuous instruction can change its
  // audience across segments, so one logical group may contain two people.
  const common = { instanceId: 'source', useId: 'use', slot: 'execution:continuous', audience: ['A', 'D'],
    content: { mode: 'notification', mechanical: false, requireEvidence: true, evidenceRevision: 0 } };
  const wanted = [defineObligation({ ...common, kind: 'notify', receiptRole: 'system' }),
    defineObligation({ ...common, kind: 'acknowledge', receiptRole: 'audience' }),
    defineObligation({ ...common, kind: 'confirmExecution', receiptRole: 'judge' }),
    ...common.audience.map(playerId => defineObligation({ ...common, audience: [playerId],
      kind: 'evidence', receiptRole: 'evidence' }))];
  let state = reconcileObligations(wanted);
  const add = (kind, actorId, actorRole, at) => {
    const row = wanted.find(row => row.kind === kind && (kind !== 'evidence' || row.audience.includes(actorId)));
    state = recordObligationReceipt(state, { id: `${kind}:${actorId}`, kind, actorId, actorRole, at,
      key: row.key, digest: row.digest, generation: state[row.key].generation,
      ...(kind === 'evidence' ? { evidence: { replyId: actorId, evidenceRevision: 0, attachmentRefs: ['image'] } } : {}) });
  };
  add('notify', 'system', 'system', '10:00');
  add('acknowledge', 'A', 'player', '10:01'); add('acknowledge', 'D', 'player', '10:02');
  add('confirmExecution', 'judge', 'judge', '10:03');
  add('evidence', 'A', 'player', '10:04'); add('evidence', 'D', 'player', '10:05');
  const projection = projectCollaboration(state, 'use');
  assert.deepEqual(projection.acknowledgements, [
    { playerId: 'A', acknowledgedAt: '10:01' }, { playerId: 'D', acknowledgedAt: '10:02' }]);
  assert.equal(projection.completedAt, '10:05');
  assert.deepEqual(projection.completions, [
    { playerId: 'A', completedAt: '10:04' }, { playerId: 'D', completedAt: '10:05' }]);
});

test('§7 changed target/round/reflection signature or withdrawal → no stale legacy receipt promotion', () => {
  for (const change of [request => { request.collaboration.playerIds = ['D']; },
    request => { request.payload.effectiveRound = 3; }, request => { request.runtimeEffectSignature = '{}'; },
    request => { request.withdrawn = true; }, request => { request.evidenceRevision = 2; }]) {
    const f = fixture(); change(f.request);
    const result = migrateLegacyObligations(f.room, f.result.obligations);
    assert.deepEqual(result.migration.importedUseIds, []); assert.deepEqual(result.migration.skippedUseIds, ['use:A']);
    assert.ok(Object.values(result.obligations).every(row => row.receipts.length === 0));
  }
});

test('§7 aggregate legacy flags and retired receipts → no fabricated execution or acknowledgement', () => {
  const f = fixture();
  f.request.collaboration.acknowledgements = []; f.request.collaboration.completions = [];
  f.request.executionConfirmed = true;
  f.request.judgeUpdates = [{ previousState: { collaboration: { acknowledgements: [{ playerId: 'A', acknowledgedAt: 'old' }] } } }];
  const migrated = migrateLegacyObligations(f.room, f.result.obligations);
  const current = f.run(migrated.obligations);
  assert.deepEqual(current.effects.filter(row => row.nonScoreReflection), []);
  const projection = projectCollaboration(current.obligationState, 'use:A', { at: 'observed' });
  assert.deepEqual(projection.acknowledgedPlayerIds, []); assert.deepEqual(projection.completedPlayerIds, []);
});

test('§7 completed migration then changed requirement → fresh generation, never reimport the previous ledger', () => {
  const f = fixture(), first = migrateLegacyObligations(f.room, f.result.obligations);
  f.room.current.obligations = first.obligations; f.room.current.obligationsMigration = first.migration;
  const changed = f.result.obligations.map(row => defineObligation({ ...row,
    content: { ...row.content, evidenceRevision: 2 } }));
  const next = migrateLegacyObligations(f.room, changed);
  assert.ok(Object.values(next.obligations).every(row => row.state === 'open' && row.receipts.length === 0 && row.generation === 2));
});

test('§7 evidence must match revision and covered player; judge may attach an actual screenshot for that player', () => {
  const f = modernEvidenceFixture(), row = evidence(f.result), reference = { key: row.key, digest: row.digest,
    generation: f.result.obligationState[row.key].generation, replyId: 'screenshot' };
  const scope = { roomId: f.room.id, roomRound: f.room.roundNumber, attemptId: null, gameUuid: null };
  f.room.judges = [{ id: 'J', name: 'Evidence judge' }];
  const reply = f.receipt.replies[0];
  reply.actorId = 'A';
  reply.obligationBindings = [{ key: reference.key, digest: reference.digest, generation: reference.generation,
    useId: row.useId, instanceId: row.instanceId, scope, audience: [...row.audience] }];
  assert.equal(obligationEvidenceReceipt(f.room, f.result.obligationState, reference).actorId, 'A');
  for (const change of [reply => { reply.evidenceRevision = 0; }, reply => { reply.playerId = 'D'; },
    reply => { reply.attachments = []; }, reply => { reply.attachments = [{}]; }]) {
    const room = structuredClone(f.room); change(room.current.records.receipts.declarationReceipts.find(carrier => carrier.id === f.receipt.id).replies[0]);
    assert.throws(() => obligationEvidenceReceipt(room, f.result.obligationState, reference), TypeError);
  }
  reply.role = 'judge'; reply.actorId = 'J'; reply.playerId = null; reply.evidenceForIds = ['A'];
  const receipt = obligationEvidenceReceipt(f.room, f.result.obligationState, reference);
  assert.equal(receipt.actorId, 'J');
  assert.equal(receipt.useId, row.useId); assert.equal(receipt.instanceId, row.instanceId);
  assert.deepEqual(receipt.scope, scope); assert.deepEqual(receipt.audience, row.audience);
  const map = recordObligationReceipt(f.result.obligationState, receipt);
  assert.equal(map[row.key].state, 'completed');
  assert.throws(() => obligationEvidenceReceipt(f.room, map, { ...reference, digest: 'previous' }), /stale/);
});

test('§7 changed instruction with unchanged evidence revision → old screenshot cannot bind itself to the new digest', () => {
  const f = modernEvidenceFixture(), row = evidence(f.result), old = f.result.obligationState[row.key];
  f.receipt.replies[0].actorId = 'A';
  f.receipt.replies[0].obligationBindings = [{ key: row.key, digest: old.digest, generation: old.generation,
    useId: row.useId, instanceId: row.instanceId, audience: [...row.audience],
    scope: { roomId: f.room.id, roomRound: f.room.roundNumber, attemptId: null, gameUuid: null } }];
  assert.equal(obligationEvidenceReceipt(f.room, f.result.obligationState, { key: row.key, digest: old.digest,
    generation: old.generation, replyId: 'screenshot' }).evidence.replyId, 'screenshot');
  const revised = defineObligation({ ...row, content: { ...row.content, instructions: [{ changed: true }] } });
  const map = reconcileObligations([revised], f.result.obligationState), next = map[row.key];
  assert.throws(() => obligationEvidenceReceipt(f.room, map, { key: next.key, digest: next.digest,
    generation: next.generation, replyId: 'screenshot' }), /instruction/);
});

test('§7 legacy field-wide reflection has no per-player digest → preserve audit without promoting ambiguous receipts', () => {
  const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const s = scenario({ ruleSet: RULE_SET }).players(ids).pick('A', 'cat').pick('C', 'skunk').rankings(ids)
    .request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' })
    .request('C', { targetId: 'E' }, { stage: 'pre' });
  const result = runPipeline(s.build(RULE_SET)), room = structuredClone(s.productRoom());
  const declaration = room.current.records.declarations.uses[0];
  const request = { ...declaration, ...room.current.records.decisions.declarationReviews.find(row => row.id === declaration.id) };
  room.current.skills = [...(room.current.skills ?? []).filter(row => row.id !== request.id), request];
  // This old signature is identical whether C previously protected D or E;
  // neither the aggregate target set nor the reflector ID identifies the swap.
  request.runtimeEffectSignature = JSON.stringify({ targetIds: ids, reflectionRequestIds: ['use:C'],
    effectRound: 2, immune: false, ineffective: false });
  request.collaboration = { playerIds: ids, notifiedAt: 'notified',
    acknowledgements: ids.map(playerId => ({ playerId, acknowledgedAt: 'acknowledged' })),
    completions: ids.map(playerId => ({ playerId, completedAt: 'completed', completedBy: { role: 'judge' } })) };
  const before = structuredClone(room), migrated = migrateLegacyObligations(room, result.obligations);
  assert.deepEqual(migrated.migration.importedUseIds, []);
  assert.deepEqual(migrated.migration.skippedUseIds, ['use:A']); assert.deepEqual(room, before);
  assert.ok(Object.values(migrated.obligations).every(row => row.receipts.length === 0));
});
