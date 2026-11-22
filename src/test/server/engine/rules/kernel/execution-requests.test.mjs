import test from 'node:test';
import assert from 'node:assert/strict';
import { productionRuleSet, defineObligation, reconcileObligations, recordObligationReceipt,
  collaborationAwaitingAcknowledgement, isExecutionRequest, isGlobalNotificationRequest, isTwoStepRequest }
  from '#server/engine/rules/index.mjs';

// Stage04: animal definitions and the executor's current projection are authority.
const definition = key => productionRuleSet().animals.find(row => row.key === key);
test('execution requests: metadata declares execution work → accepted; copying the grant itself is never work', () => {
  for (const animal of productionRuleSet().animals)
    assert.equal(isExecutionRequest(animal, { kind: 'use' }), !!animal.execution, animal.key);
  assert.equal(isExecutionRequest(definition('lion'), { kind: 'copy' }), false);
  assert.equal(isExecutionRequest(definition('lion'), { kind: 'copy', payload: {} }), false);
  assert.equal(isExecutionRequest(definition('deer'), { kind: 'use' }), false);
  assert.equal(isExecutionRequest({ key: 'future', execution: { mode: 'two_step' } }, { kind: 'use' }), true);
});

test('execution requests: global notification follows metadata → no animal-name or cached target inference', () => {
  for (const animal of productionRuleSet().animals) assert.equal(isGlobalNotificationRequest(animal, { kind: 'use' }),
    !!animal.execution && animal.execution.notice?.targets === 'global', animal.key);
  assert.equal(isGlobalNotificationRequest({ key: 'future', execution: { notice: { targets: 'global' } } }, { kind: 'use' }), true);
  assert.equal(isGlobalNotificationRequest(definition('goshawk'), { kind: 'use', payload: {} }), false);
  assert.equal(isGlobalNotificationRequest(definition('lion'), { kind: 'use', payload: {} }), false);
});

test('execution requests: two-step follows animal execution mode → workflow and old collaboration flags have no effect', () => {
  for (const animal of productionRuleSet().animals) assert.equal(isTwoStepRequest(animal, { kind: 'use' }),
    !!animal.execution && animal.execution.mode === 'two_step', animal.key);
  const old = { kind: 'use', collaboration: { mode: 'two_step' } };
  assert.equal(isTwoStepRequest(definition('deer'), old), false);
  assert.equal(isTwoStepRequest({ key: 'future', execution: { mode: 'two_step' } }, { kind: 'use' }), true);
});

test('execution requests: current open acknowledgement → waiting; real completion/retirement removes it without old flag fallback', () => {
  const row = defineObligation({ useId: 'use', instanceId: 'native:A:cat', kind: 'acknowledge', slot: 'execution:one',
    audience: ['A', 'B'], receiptRole: 'audience', content: { mode: 'two_step' } });
  let obligations = reconcileObligations([row]);
  const request = { id: 'use', collaboration: { completedAt: 'old', closedAt: 'old',
    judgeNotificationConfirmation: { at: 'old' }, receiptWindow: { receiptRequired: false } } };
  assert.equal(collaborationAwaitingAcknowledgement(request, obligations), true);
  for (const actorId of ['A', 'B']) obligations = recordObligationReceipt(obligations, { id: actorId, key: row.key,
    digest: row.digest, generation: obligations[row.key].generation, kind: 'acknowledge', at: 'recorded', actorId, actorRole: 'player' });
  assert.equal(collaborationAwaitingAcknowledgement(request, obligations), false);
  assert.equal(collaborationAwaitingAcknowledgement(request, reconcileObligations([], obligations)), false);
  assert.equal(collaborationAwaitingAcknowledgement({ id: 'other' }, reconcileObligations([row])), false);
  assert.equal(collaborationAwaitingAcknowledgement({}), false);
});
