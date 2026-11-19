import test from 'node:test';
import assert from 'node:assert/strict';
import { projectCollaboration } from '#server/engine/room/projections/collaboration-projection.mjs';
import { defineObligation, reconcileObligations, recordObligationReceipt } from '#server/engine/rules/kernel/obligations.mjs';

// Pure DTO boundary: canonical receipts/events, no command or business state fabrication.
const scope = { roomId: 'room', roomRound: 1, attemptId: null, gameUuid: null };
function setup() {
  const common = { useId: 'use', instanceId: 'native:A:goshawk', audience: ['A', 'D'], slot: 'execution:D',
    content: { mode: 'two_step', mechanical: false, requireEvidence: false, evidenceRevision: 0,
      instructions: [{ playerId: 'D', rule: 'darkGift.maxUses', gameRound: 1 }] } };
  const wanted = ['notify', 'acknowledge', 'confirmExecution'].map(kind => defineObligation({ ...common, kind,
    receiptRole: kind === 'notify' ? 'system' : kind === 'acknowledge' ? 'audience' : 'judge' }));
  let state = reconcileObligations(wanted);
  const notify = Object.values(state).find(row => row.kind === 'notify');
  state = recordObligationReceipt(state, { id: 'delivery', key: notify.key, digest: notify.digest, generation: 1,
    kind: 'notify', actorId: 'system', actorRole: 'system', at: 'delivery-time', sourceDeliveryId: 'server-delivery' });
  return { state, common };
}
test('canonical DTO: independent all-informed confirmation does not invent personal clicks', () => {
  const { state } = setup(), ack = Object.values(state).find(row => row.kind === 'acknowledge');
  const confirmation = { kind: 'notificationConfirmation', at: 'confirmation-time', actor: { role: 'judge', id: 'judge' } };
  const recorded = { ...state, [ack.key]: { ...ack, state: 'completed', resolved: true, resolution: confirmation } };
  const before = structuredClone(recorded), dto = projectCollaboration(recorded, 'use');
  assert.deepEqual(dto.playerIds, ['A', 'D']); assert.deepEqual(dto.acknowledgedPlayerIds, []);
  assert.deepEqual(dto.acknowledgements, []); assert.deepEqual(dto.completedPlayerIds, []);
  assert.equal(dto.judgeNotificationConfirmation.confirmedAt, 'confirmation-time');
  assert.equal(dto.deliveryId, 'server-delivery'); assert.deepEqual(recorded, before);
});
test('canonical DTO: exact active partial execution event shows one actor; wrong scope/generation is excluded', () => {
  const { state } = setup(), execution = Object.values(state).find(row => row.kind === 'confirmExecution');
  const event = { id: 'event', kind: 'executionConfirmation', useId: execution.useId, instanceId: execution.instanceId,
    key: execution.key, digest: execution.digest, generation: execution.generation, scope, audience: ['A', 'D'],
    playerIds: ['D'], actor: { role: 'judge', id: 'judge' }, at: 'execution-time', state: 'active', source: 'complete_skill_collaboration' };
  const project = events => projectCollaboration(state, 'use', { roomScope: scope, judgeIds: ['judge'], executionConfirmations: events });
  assert.deepEqual(project([event]).completedPlayerIds, ['D']); assert.equal(project([event]).completedAt, null);
  for (const changed of [{ generation: 2 }, { scope: { ...scope, roomRound: 2 } }, { state: 'superseded' },
    { actor: { role: 'judge', id: 'outsider' } }, { playerIds: ['H'] }])
    assert.deepEqual(project([{ ...event, ...changed }]).completedPlayerIds, []);
});

test('a player acknowledgement keeps its own receipt time when a later command resolves the instruction', () => {
  const useId = 'projection-use-0001';
  const key = kind => JSON.stringify([useId, kind, ['A'], 'execution:"A"']);
  const row = (kind, extra = {}) => ({ kind, key: key(kind), digest: `${kind}-digest`, generation: 1, useId,
    instanceId: 'native:A:fox', slot: 'execution:"A"', audience: ['A'], state: 'completed', receipts: [],
    visibility: ['judge', 'A'], blocks: [], receiptRole: kind === 'acknowledge' ? 'audience' : 'judge',
    content: { mode: 'acknowledgement' }, ...extra });
  const receipt = at => ({ id: `receipt-${at}`, kind: 'acknowledge', at, actorId: 'A', actorRole: 'player',
    key: key('acknowledge'), digest: 'acknowledge-digest', generation: 1, useId,
    instanceId: 'native:A:fox', scope: { roomId: 'room', roomRound: 2, attemptId: null, gameUuid: null } });
  const acknowledgedAt = '2026-11-09T00:00:02.000Z', laterResolution = '2026-11-09T00:00:10.000Z';
  const recorded = {
    [key('notify')]: row('notify', { receipts: [{ ...receipt('2026-11-09T00:00:01.000Z'), kind: 'notify' }] }),
    [key('acknowledge')]: row('acknowledge', { receipts: [receipt(acknowledgedAt)],
      resolution: { kind: 'notificationConfirmation', at: laterResolution, actor: { role: 'judge', id: 'J' },
        key: key('acknowledge'), digest: 'acknowledge-digest' } }),
    [key('confirmExecution')]: row('confirmExecution', {
      resolution: { kind: 'acknowledgement', key: key('acknowledge'), digest: 'acknowledge-digest' } }),
  };
  const collaboration = projectCollaboration(recorded, useId, {
    at: '2026-11-09T00:00:20.000Z', judgeIds: ['J'], roomScope: { roomId: 'room', roomRound: 2, attemptId: null, gameUuid: null } });
  assert.deepEqual(collaboration.acknowledgedPlayerIds, ['A']);
  assert.deepEqual(collaboration.acknowledgements.map(item => item.acknowledgedAt), [acknowledgedAt]);
});
