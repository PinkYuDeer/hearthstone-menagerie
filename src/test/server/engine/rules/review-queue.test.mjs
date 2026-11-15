import { observationInputRoom } from '#test/server/support/observation-inputs.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingReviewBlockers } from '#server/engine/rules/index.mjs';

// Pure projection over persisted review queues. Source: beta-new-engine-20261107 stage 08 cutover
// missing interface (old settlement/combat/lion evidence blockers).
const room = current => ({ id: 'review-room', roundNumber: 1, current: { records: {}, ...current } });

test('review queue: empty room → no blockers', () => {
  const queue = pendingReviewBlockers(room({}));
  assert.deepEqual([queue.settlement.length, queue.combat.length, queue.lion.length, queue.total], [0, 0, 0, 0]);
  assert.equal(Object.isFrozen(queue), true);
});

test('review queue: settlement pending only, panda_order excluded and fields copied', () => {
  const observed = [
    { id: 'a', status: 'pending', requirement: 'upgrade', playerId: 'p1', gameRound: 4, digest: 'd1', currentValue: { tier: 3 } },
    { id: 'b', status: 'pending', requirement: 'panda_order', playerId: 'p2' },
    { id: 'c', status: 'resolved', requirement: 'upgrade' },
  ];
  const queue = pendingReviewBlockers(observationInputRoom(room({}), {
    scope: { roomId: 'review-room', roomRound: 1, attemptId: null, gameUuid: null },
    automatic: { ingestSettlementReviews: observed } }));
  assert.equal(queue.total, 1);
  assert.deepEqual(queue.settlement.map(row => row.id), ['a']);
  assert.equal(queue.settlement[0].currentValue.tier, 3);
  assert.equal(queue.settlement[0].status, 'pending');
});
