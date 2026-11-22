import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateLegacyObligations } from '#scripts/dev/rules/legacy-obligations.mjs';
import { productionRuleSet, runPipeline, defineObligation,
  recordObligationReceipt, reconcileObligations } from '#server/engine/rules/index.mjs';
import { projectCollaboration } from '#server/engine/room/projections/collaboration-projection.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { derive } from '#server/engine/rules/kernel/derive.mjs';
import { cloneObservationRoom } from '#server/engine/room/clone-observation-room.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// Production commands/readers build the normal instruction. Only the detached
// legacy ledgers below are authored storage inputs for the one-time adapter;
// they are not a room lifecycle, upload authorization or real-game fixture.
function fixture() {
  const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const s = scenario({ ruleSet: productionRuleSet() }).players(ids).pick('A', 'fox').pick('C', 'skunk').rankings(ids)
    .request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' })
    .request('C', { targetId: 'D' }, { stage: 'pre' })
    .record('opponent.actual', { playerId: 'A', gameRound: 2 }, { opponentId: 'D', corpse: false });
  const room = cloneObservationRoom(s.build(productionRuleSet()).room);
  const declaration = stored(room).declarations.uses.find(row => row.id === 'use:A');
  const review = stored(room).decisions.declarationReviews.find(row => row.id === declaration.id);
  review.evidenceRequired = true; review.evidenceRevision = 1;
  const run = recordedObligations => runPipeline({ ruleSet: productionRuleSet(), ...derive(productionRuleSet(), room), recordedObligations });
  const result = run();
  const request = { ...declaration, ...review };
  stored(room).live.skills = [...(stored(room).live.skills ?? []).filter(row => row.id !== request.id), request];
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
  const s = scenario({ ruleSet: productionRuleSet() }).players().pick('A', 'cat')
    .request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' });
  const input = s.build(productionRuleSet()), first = runPipeline(input);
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
  const s = scenario({ ruleSet: productionRuleSet() }).players(ids).pick('A', 'cat')
    .request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' });
  for (const playerId of ids) s.record('tavern.upgrade', { playerId, gameRound: 2 },
    { upgraded: false, fromTier: 2, toTier: 2, explicitEvent: false });
  const first = runPipeline(s.build(productionRuleSet()));
  let state = first.obligationState;
  for (const row of first.obligations.filter(row => row.kind === 'notify'))
    state = recordObligationReceipt(state, { id: row.key, key: row.key, digest: row.digest,
      generation: state[row.key].generation, kind: row.kind, actorId: 'delivery', actorRole: 'system', at: 'delivery-time' });
  const result = runPipeline({ ...s.build(productionRuleSet()), recordedObligations: state });
  const projection = projectCollaboration(result.obligationState, 'use:A');
  assert.deepEqual(projection.completedPlayerIds, ids);
  assert.equal(projection.completedAt, null);
  assert.ok(projection.completions.every(row => row.completedAt === null));
  assert.equal(Object.values(result.obligationState).filter(row => row.kind === 'confirmExecution')
    .some(row => row.receipts.length), false);
});

test('§7 partial notification → collaboration contains only delivered recipients', () => {
  const s = scenario({ ruleSet: productionRuleSet() }).players().pick('A', 'cat')
    .request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' });
  const result = runPipeline(s.build(productionRuleSet()));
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

test('§7 legacy field-wide reflection has no per-player digest → preserve audit without promoting ambiguous receipts', () => {
  const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const s = scenario({ ruleSet: productionRuleSet() }).players(ids).pick('A', 'cat').pick('C', 'skunk').rankings(ids)
    .request('A', { gameRound: 1, effectiveRound: 2 }, { stage: 'during' })
    .request('C', { targetId: 'E' }, { stage: 'pre' });
  const result = runPipeline(s.build(productionRuleSet())), room = structuredClone(s.productRoom());
  const declaration = stored(room).declarations.uses[0];
  const request = { ...declaration, ...stored(room).decisions.declarationReviews.find(row => row.id === declaration.id) };
  stored(room).live.skills = [...(stored(room).live.skills ?? []).filter(row => row.id !== request.id), request];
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
