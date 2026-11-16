import { observationInputRoom, authorAutomaticField } from '#test/server/support/observation-inputs.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { derive } from '#server/engine/rules/kernel/derive.mjs';
import { prepareAnimalRuntime } from '#server/engine/rules/kernel/activation-runtime.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';

// Stage-04 table B: original S/J and scoped observation inputs, not the retired
// flat adapter. Poisoned saved execution caches must not be read by production.
const at = '2026-11-08T12:00:00.000Z';
const scope = { roomId: 'room', roomRound: 2, attemptId: null, gameUuid: null };
const use = (animalKey, extra = {}, review = {}, execution = null) => {
  const declaration = submittedUse({ id: animalKey, playerId: 'A', animalKey, submittedAt: at, ...extra });
  return { declaration, review: { id: declaration.id, status: 'approved', reviewAuthority: 'human', judgeUpdates: [], ...review }, execution: execution ? { id: declaration.id, ...execution } : null };
};
function input(submissions, { automatic = {}, ...current } = {}) {
  const room = { id: scope.roomId, meta: { phase: 'playing', gameNumber: scope.roomRound }, games: [],
    players: ['A', 'B', 'C', 'D'].map(id => ({ id })), current: { records: { decisions: { ...createDecisionRecords(), declarationReviews: submissions.map(row => row.review) }, declarations: { ...createDeclarationRecords(), uses: submissions.map(row => row.declaration) }, draft: { ...createDraftRecords({ rulesVersion: '1013' }),
      picks: Object.fromEntries(submissions.map(row => [row.declaration.playerId, row.declaration.animalKey])) } },
      skills: submissions.flatMap(row => row.execution ? [row.execution] : []), ...current } };
  return Object.keys(automatic).length ? observationInputRoom(room, { scope, automatic }) : room;
}
const ledger = registrations => ({ scope, registrations });
const viperHit = { gameRound: 10, targetRank: 2, targetId: 'C' };
const runtime = value => prepareAnimalRuntime({ ...derive(RULE_SET, value), constraints: RULE_SET.constraints });
function resolution(value) {
  const prepared = runtime(value), activation = prepared.activations.find(row => row.instance.animalKey === 'viper');
  assert.ok(activation, 'the original accepted viper S must have a production activation');
  return activation.instance.definition.resolve(activation, prepared.contextFor(activation));
}
// A generic immutable snapshot may enumerate original data. Non-enumerable
// sentinels detect forbidden semantic property reads, not snapshot traversal.
const poison = (object, fields) => fields.forEach(field => Object.defineProperty(object, field, {
  enumerable: false, get() { throw new Error(`Read deleted cache: ${field}`); },
}));

test('stage04 lion/fox: saved binding caches → no second target authority beside animal facts', () => {
  const lion = use('lion', { payload: { gameRound: 10, effectiveRound: 11 } });
  const fox = use('fox', { id: 'fox', playerId: 'B', payload: { gameRound: 3, effectiveRound: 4 } });
  lion.execution = { id: lion.declaration.id }; poison(lion.execution, ['lionSelection', 'lionTargetState']);
  fox.execution = { id: fox.declaration.id }; poison(fox.execution, ['foxWindow', 'ingestFoxSuspended', 'ingestFoxManualTarget']);
  const value = input([lion, fox]), graph = derive(RULE_SET, value), prepared = runtime(value);
  assert.deepEqual(graph.observations.registrations, []);
  assert.deepEqual(graph.links.diagnostics, []);
  assert.deepEqual(prepared.activations.map(row => row.instance.animalKey), ['lion', 'fox']);
  for (const activation of prepared.activations) {
    const result = activation.instance.definition.resolve(activation, prepared.contextFor(activation));
    assert.equal(result.state, 'need');
    assert.equal(result.needs[0].state, 'unknown');
    assert.equal(result.needs[0].query.kind, activation.instance.animalKey === 'lion' ? 'lion.board' : 'fox.opponent');
    assert.equal(Object.hasOwn(result, 'value'), false);
  }
  assert.deepEqual(graph.records.decisions.declarationReviews, [lion.review, fox.review]);
});

test('stage04 viper: actual target record → stale execution/suspension caches cannot alter it', () => {
  const request = use('viper', { payload: { gameRound: viperHit.gameRound, targetRank: viperHit.targetRank } }, { payload: { targetId: viperHit.targetId } });
  request.execution = { id: request.declaration.id }; poison(request.execution, ['ingestViperSuspendedHits', 'executionStatus']);
  const result = resolution(input([request]));
  assert.equal(result.state, 'bound');
  assert.equal(result.value.targetId, viperHit.targetId);
  assert.equal(result.value.targetAuthority, 'human');
  assert.equal(Object.hasOwn(result.value, 'executionStatus'), false);
  assert.equal(Object.hasOwn(result.value, 'suspended'), false);
});

test('stage04 viper: original automatic binding is not suspended by its status cache', () => {
  const request = use('viper', { payload: { gameRound: viperHit.gameRound, targetRank: viperHit.targetRank } }, { payload: { targetId: viperHit.targetId } });
  const saved = { automatic: true, status: 'suspended', appliedValue: { requestId: request.declaration.id, hitIndex: 0, ...viperHit } };
  const value = input([request], { automatic: { ingestSettlementLedger: ledger({ 'viper:viper:0': saved }) } }), result = resolution(value);
  assert.equal(result.state, 'bound');
  assert.equal(result.value.targetId, viperHit.targetId);
  assert.equal(result.value.targetAuthority, 'automatic');
  assert.equal(derive(RULE_SET, value).observations.registrations[0].proof.status, 'suspended');
});

test('stage04 viper: manual revision and explicit withdrawals retain exact targets, proof and retirement audit', () => {
  const payload = { ...viperHit, gameRound: 11 }, update = { id: 'revision', kind: 'request_revision', payload };
  const request = use('viper', { payload: { gameRound: payload.gameRound, targetRank: payload.targetRank } },
    { payload: { targetId: payload.targetId }, judgeUpdates: [update], viperTargetProof: { explicitTargetHistory: true, lastRevision: { recordId: update.id, binding: { ...payload } } } });
  const saved = { manual: true, appliedValue: { ...viperHit } };
  const value = input([request], { automatic: { ingestSettlementLedger: ledger({ 'viper:viper:0': saved }) } }), before = structuredClone(value);
  const revised = resolution(value);
  assert.equal(revised.state, 'bound');
  assert.equal(revised.value.gameRound, 11);
  assert.ok(revised.value.refs.some(ref => ref.identity.recordId === 'revision' && ref.source === 'human'));
  assert.deepEqual(declarationReview(value, request.declaration).judgeUpdates, [{ id: 'revision', kind: 'request_revision', payload: { gameRound: 11, targetRank: 2, targetId: 'C' } }]);
  assert.deepEqual(value, before);
  saved.withdrawn = true;
  authorAutomaticField(value, 'ingestSettlementLedger', ledger({ 'viper:viper:0': saved }), scope);
  const withdrawn = resolution(value);
  assert.equal(withdrawn.state, 'need');
  assert.equal(withdrawn.needs[0].state, 'unknown');
  assert.equal(withdrawn.needs[0].reason, 'withdrawn');
  assert.equal(Object.hasOwn(withdrawn, 'value'), false);
  assert.equal(derive(RULE_SET, value).observations.registrations[0].withdrawn, true);
  saved.withdrawn = false;
  authorAutomaticField(value, 'ingestSettlementLedger', ledger({ 'viper:viper:0': saved }), scope);
  value.current.records.declarations.uses[0].withdrawal.active = true;
  assert.deepEqual(runtime(value).activations, []);
  assert.equal(derive(RULE_SET, value).links.links[0].use.withdrawal.active, true);
});

test('stage04 viper: stale scope or changed applied coordinates → strict failure, unknown or conflict, never guessed target', () => {
  const request = use('viper', { payload: { gameRound: viperHit.gameRound, targetRank: viperHit.targetRank } }, { payload: { targetId: viperHit.targetId } });
  const saved = { automatic: true, appliedValue: { requestId: request.declaration.id, hitIndex: 0, ...viperHit } }, data = ledger({ 'viper:viper:0': saved });
  const value = input([request], { automatic: { ingestSettlementLedger: data } });
  assert.equal(resolution(value).state, 'bound');
  value.current.records.observations.scope = { ...scope, attemptId: 'old' };
  assert.throws(() => resolution(value), { name: 'TypeError', message: 'Registration inputs are invalid' });
  value.current.records.observations.scope = { ...scope };
  saved.appliedValue.gameRound++;
  authorAutomaticField(value, 'ingestSettlementLedger', data, scope);
  assert.equal(resolution(value).needs[0].reason, 'declaration_changed');
  saved.appliedValue = { ...viperHit, targetId: 'D' };
  authorAutomaticField(value, 'ingestSettlementLedger', data, scope);
  const conflict = resolution(value);
  assert.equal(conflict.state, 'need');
  assert.equal(conflict.needs[0].state, 'conflict');
  assert.equal(conflict.needs[0].reason, 'target_mismatch');
});

test('stage04 fox: raw judge binding review retains audit without a second legacy target authority', () => {
  const update = { id: 'binding-review', kind: 'formal_fox_opponent_binding', gameRound: 4, targetId: 'C', source: 'judge', scope, createdAt: at };
  const request = use('fox', { payload: { gameRound: 3, effectiveRound: 4 } }, { judgeUpdates: [update] });
  request.execution = { id: request.declaration.id }; poison(request.execution, ['ingestFoxManualTarget']);
  const value = input([request]), expected = structuredClone(update), result = derive(RULE_SET, value);
  assert.deepEqual(result.observations.registrations, []);
  assert.deepEqual(result.records.decisions.declarationReviews[0].judgeUpdates, [expected]);
  assert.deepEqual(declarationReview(value, request.declaration).judgeUpdates, [expected]);
});

test('stage04 penalty: original value and judge review → suppression caches never become production inputs', () => {
  const review = { id: 'review', at, actorRole: 'judge', active: true, note: 'reviewed', sources: [] };
  const penalty = { id: 'penalty', playerId: 'B', gameRound: 4, requirement: 'upgrade_tavern', delta: -2, active: true, sourceRequestIds: ['rabbit'], source: 'judge', obligationBindings: [] };
  const value = input([], { automatic: { formalExecutionPenalties: [penalty] } });
  value.current.formalExecutionPenalties = [{ ...penalty }];
  poison(value.current.formalExecutionPenalties[0], ['suppressedByAssessment', 'suppressedByConflict', 'suppressedByTargetConflict', 'suppressedByLionTarget']);
  value.current.records.decisions.executionPenaltyReviews = [{ id: 'penalty', active: true, reviewedAt: at, reviews: [{ active: true, reviewedAt: at }], obligationReview: review }];
  const graph = derive(RULE_SET, value), result = graph.observations.penalties[0], adjudication = graph.records.decisions.executionPenaltyReviews[0];
  assert.equal(result.delta, -2);
  assert.equal(result.active, true);
  assert.deepEqual(adjudication.obligationReview, review);
  assert.notEqual(adjudication.obligationReview, review);
  assert.equal(Object.hasOwn(result, 'obligationReview'), false);
  assert.equal(Object.keys(result).some(key => key.startsWith('suppressedBy')), false);
});
