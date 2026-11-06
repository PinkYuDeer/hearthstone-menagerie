import test from 'node:test';
import assert from 'node:assert/strict';
import { EXECUTION_ANIMAL_KEYS, GLOBAL_NOTIFICATION_ANIMAL_KEYS, collaborationAwaitingAcknowledgement,
  isExecutionRequest, isGlobalNotificationRequest, isTwoStepRequest } from '#server/engine/rules/index.mjs';

// Request-level execution queries replacing engine/execution.mjs.
// Source: 02-engine-switch step 1 missing interface.
test('execution requests: only the five workflow animals and never copies', () => {
  assert.deepEqual([...EXECUTION_ANIMAL_KEYS], ['lion', 'cat', 'rabbit', 'pangolin', 'goshawk']);
  for (const animal of EXECUTION_ANIMAL_KEYS) assert.equal(isExecutionRequest(animal, { kind: 'use' }), true, animal);
  assert.equal(isExecutionRequest('lion', { kind: 'copy' }), false);
  assert.equal(isExecutionRequest('lion', { payload: { mode: 'copy' } }), false);
  assert.equal(isExecutionRequest('deer', { kind: 'use' }), false);
});

test('execution requests: global notification only for untargeted cat/rabbit/pangolin', () => {
  assert.deepEqual([...GLOBAL_NOTIFICATION_ANIMAL_KEYS], ['cat', 'rabbit', 'pangolin']);
  assert.equal(isGlobalNotificationRequest('cat', { kind: 'use', payload: {} }), true);
  assert.equal(isGlobalNotificationRequest('rabbit', { kind: 'use', payload: {} }), true);
  assert.equal(isGlobalNotificationRequest('pangolin', { kind: 'use', payload: {} }), true);
  assert.equal(isGlobalNotificationRequest('cat', { kind: 'use', payload: { targetId: 'p1' } }), false);
  assert.equal(isGlobalNotificationRequest('goshawk', { kind: 'use', payload: {} }), false);
  assert.equal(isGlobalNotificationRequest('lion', { kind: 'use', payload: {} }), false);
});

test('execution requests: two-step execution requires either saved collaboration or v2 workflow', () => {
  assert.equal(isTwoStepRequest('lion', { kind: 'use', collaboration: { mode: 'two_step' } }), true);
  assert.equal(isTwoStepRequest('cat', { kind: 'use', executionWorkflowVersion: 2 }), true);
  assert.equal(isTwoStepRequest('deer', { kind: 'use', executionWorkflowVersion: 2 }), false);
  assert.equal(isTwoStepRequest('cat', { kind: 'use' }), false);
});

test('execution requests: collaboration acknowledgement rules', () => {
  const base = { mode: 'two_step', playerIds: ['a', 'b'], acknowledgedPlayerIds: ['b'] };
  assert.equal(collaborationAwaitingAcknowledgement({ collaboration: base }), true);
  assert.equal(collaborationAwaitingAcknowledgement({ collaboration: { ...base, acknowledgedPlayerIds: ['a', 'b'] } }), false);
  assert.equal(collaborationAwaitingAcknowledgement({ collaboration: { ...base, completedAt: 't' } }), false);
  assert.equal(collaborationAwaitingAcknowledgement({ collaboration: { ...base, closedAt: 't' } }), false);
  assert.equal(collaborationAwaitingAcknowledgement({ collaboration: { ...base, judgeNotificationConfirmation: { at: 't' } } }), false);
  assert.equal(collaborationAwaitingAcknowledgement({ collaboration: { ...base,
    receiptWindow: { kind: 'rabbit_upgrade', receiptRequired: false } } }), false);
  assert.equal(collaborationAwaitingAcknowledgement({}), false);
});
