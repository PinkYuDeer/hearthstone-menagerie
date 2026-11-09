import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingReviewBlockers } from '#server/engine/rules/index.mjs';

// Pure projection over persisted review queues. Source: beta-new-engine-20261107 stage 08 cutover
// missing interface (old settlement/combat/lion evidence blockers).
const room = current => ({ current });

test('review queue: empty room → no blockers', () => {
  const queue = pendingReviewBlockers(room({}));
  assert.deepEqual([queue.settlement.length, queue.combat.length, queue.lion.length, queue.total], [0, 0, 0, 0]);
  assert.equal(Object.isFrozen(queue), true);
});

test('review queue: settlement pending only, panda_order excluded and fields copied', () => {
  const current = { ingestSettlementReviews: [
    { id: 'a', status: 'pending', requirement: 'upgrade', playerId: 'p1', gameRound: 4, digest: 'd1', currentValue: { tier: 3 } },
    { id: 'b', status: 'pending', requirement: 'panda_order', playerId: 'p2' },
    { id: 'c', status: 'resolved', requirement: 'upgrade' },
  ] };
  const queue = pendingReviewBlockers(room(current));
  assert.equal(queue.total, 1);
  assert.deepEqual(queue.settlement.map(row => row.id), ['a']);
  assert.equal(queue.settlement[0].currentValue.tier, 3);
  assert.equal(queue.settlement[0].status, 'pending');
});

test('stage04 review queue: actual pending combat reviews → blockers; cached evaluations never add work', () => {
  const current = {
    ingestCombatReviews: [
      { id: 'c1', version: 1, kind: 'combat_evidence', status: 'pending', requestId: 'r1' },
      { id: 'c2', version: 1, kind: 'combat_evidence', status: 'approved', requestId: 'r2' },
      { id: 'c3', version: 2, kind: 'combat_evidence', status: 'pending', requestId: 'r3' },
    ],
    ingestCombatLedger: { evaluations: [
      { requestId: 'r4', playerId: 'p1', animalKey: 'wolf', metric: 'kills', verdict: { state: 'pending_evidence', reason: 'waiting' }, evidenceDigest: 'd4' },
      { requestId: 'r5', playerId: 'p2', animalKey: 'wolf', metric: 'kills', verdict: { state: 'conflict', reason: 'disagree' } },
      { requestId: 'r6', playerId: 'p3', animalKey: 'wolf', metric: 'kills', verdict: { state: 'known' } },
    ] },
  };
  const queue = pendingReviewBlockers(room(current));
  assert.deepEqual(queue.combat, [current.ingestCombatReviews[0]]);
  assert.notEqual(queue.combat[0], current.ingestCombatReviews[0]);
  assert.equal(queue.total, 1);
  current.ingestCombatLedger.evaluations.reverse();
  assert.deepEqual(pendingReviewBlockers(room(current)), queue);
  current.ingestCombatReviews[0].status = 'resolved';
  assert.equal(pendingReviewBlockers(room(current)).total, 0);
});

test('review queue: lion pending reviews are safe-projected and resolved rows ignored', () => {
  const current = { ingestLionReviews: [
    { id: 'l1', status: 'pending', requestId: 'r1', playerId: 'p1', gameRound: 10, state: 'pending',
      currentTargetId: 'p3', previousTargetId: 'p2', evidenceDigest: 'd1', authority: 'ingest_auto', secret: 'x' },
    { id: 'l2', status: 'approved', requestId: 'r2', playerId: 'p1' },
  ] };
  const queue = pendingReviewBlockers(room(current));
  assert.equal(queue.total, 1);
  assert.deepEqual(Object.keys(queue.lion[0]).sort(), ['authority', 'currentTargetId', 'evidenceDigest', 'gameRound',
    'id', 'playerId', 'previousTargetId', 'requestId', 'state'].sort());
  assert.equal(queue.lion[0].secret, undefined);
});

test('review queue: pending battle/rule conclusions remain explicit blockers, resolved rows do not', () => {
  const value = room({ ingestBattleReviews: [{ id: 'battle', status: 'pending', reason: 'changed' }, { id: 'old', status: 'resolved' }],
    ingestRuleReviews: [{ id: 'rule', status: 'pending', reason: 'conflict' }] });
  const before = structuredClone(value), queue = pendingReviewBlockers(value);
  assert.deepEqual(queue.battle.map(row => row.id), ['battle']);
  assert.deepEqual(queue.rule.map(row => row.id), ['rule']);
  assert.equal(queue.total, 2); assert.deepEqual(value, before);
});
