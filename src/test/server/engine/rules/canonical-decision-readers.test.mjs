import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readRoomScoreInputs } from '#server/engine/rules/adapters/room-score-inputs.mjs';
import { roomRecords } from '#server/engine/rules/adapters/room-records.mjs';
import { pendingReviewBlockers } from '#server/engine/rules/adapters/review-queue.mjs';

// Pure persisted-input adapter units: the stage-04 table B boundary, not gameplay
// fixtures. Poisoned caches prove that only original records affect the output.
const at = '2026-11-08T12:00:00.000Z';
const scope = { roomId: 'room', roomRound: 2, attemptId: null, gameUuid: null };
const use = (animalKey, extra = {}) => ({ id: animalKey, playerId: 'A', animalKey: animalKey,
  kind: 'use', status: 'approved', payload: {}, judgeUpdates: [], createdAt: at, ...extra });
function input(skills, current = {}) {
  return { id: scope.roomId, roundNumber: scope.roomRound, phase: 'playing', rounds: [],
    players: ['A', 'B', 'C', 'D'].map(id => ({ id })), current: { records: { draft: { ...createDraftRecords({ rulesVersion: '1013' }),
      picks: Object.fromEntries(skills.map(row => [row.playerId, row.animalKey])) } }, skills, ...current } };
}
const ledger = registrations => ({ scope, registrations });
const viperHit = { gameRound: 10, targetRank: 2, targetId: 'C' };
const resolution = value => readRoomScoreInputs(value).resolutions.find(row => row.kind === 'viperTarget');
const poison = (object, fields) => fields.forEach(field => Object.defineProperty(object, field, {
  enumerable: true, get() { throw new Error(`Read deleted cache: ${field}`); },
}));

test('stage04 lion/fox: saved binding caches → no second target authority beside animal facts', () => {
  const lion = use('lion', { payload: { gameRound: 10, effectiveRound: 11 } });
  const fox = use('fox', { id: 'fox', playerId: 'B', payload: { gameRound: 3, effectiveRound: 4, targetId: 'C' } });
  poison(lion, ['lionSelection', 'lionTargetState']);
  poison(fox, ['foxWindow', 'ingestFoxSuspended', 'ingestFoxManualTarget']);
  const result = readRoomScoreInputs(input([lion, fox]));
  assert.deepEqual(result.resolutions, []);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.activationInputs.map(row => row.animalKey), ['lion', 'fox']);
});

test('stage04 viper: actual target record → stale execution/suspension caches cannot alter it', () => {
  const request = use('viper', { payload: { hits: [{ ...viperHit }] } });
  poison(request, ['ingestViperSuspendedHits', 'executionStatus']);
  const result = resolution(input([request]));
  assert.equal(result.state, 'known');
  assert.equal(result.targetId, viperHit.targetId);
  assert.equal(result.authority, 'human');
  assert.equal(Object.hasOwn(result, 'executionStatus'), false);
  assert.equal(Object.hasOwn(result, 'suspended'), false);
});

test('stage04 viper: current source registration → automatic status cache cannot suspend original coordinates', () => {
  const request = use('viper', { payload: { ...viperHit } });
  const saved = { automatic: true, status: 'suspended', appliedValue: { requestId: request.id, hitIndex: 0, ...viperHit } };
  const result = resolution(input([request], { ingestSettlementLedger: ledger({ 'viper:viper:0': saved }) }));
  assert.equal(result.state, 'known');
  assert.equal(result.targetId, viperHit.targetId);
  assert.equal(result.authority, 'ingest_auto');
  assert.equal(result.provenance.status, saved.status);
});

test('stage04 viper: manual revision and explicit withdrawal → preserve exact targets and retirement audit', () => {
  const payload = { ...viperHit, gameRound: 11 };
  const request = use('viper', { payload, judgeUpdates: [{ id: 'revision', kind: 'request_revision', payload }] });
  const saved = { manual: true, appliedValue: { ...viperHit } };
  const value = input([request], { ingestSettlementLedger: ledger({ 'viper:viper:0': saved }) });
  const revised = resolution(value);
  assert.equal(revised.state, 'known');
  assert.equal(revised.gameRound, payload.gameRound);
  assert.equal(revised.provenance.recordId, 'revision');
  assert.deepEqual(roomRecords(value).decisions.find(row => row.kind === 'request_revision').payload,
    { hits: [{ gameRound: payload.gameRound, targetRank: payload.targetRank, targetId: payload.targetId }] });
  saved.withdrawn = true;
  assert.equal(resolution(value).reason, 'withdrawn');
  assert.equal(resolution(value).targetId, null);
  assert.equal(roomRecords(value).decisions.find(row => row.kind === 'viperTarget').withdrawn, true);
  saved.withdrawn = false;
  request.withdrawn = true;
  assert.equal(resolution(value).reason, 'withdrawn');
  assert.equal(roomRecords(value).declarations[0].withdrawn, true);
});

test('stage04 viper: stale scope or changed applied coordinates → no target guessed from old registration', () => {
  const request = use('viper', { payload: { ...viperHit } });
  const saved = { automatic: true, appliedValue: { requestId: request.id, hitIndex: 0, ...viperHit } };
  const data = ledger({ 'viper:viper:0': saved });
  const value = input([request], { ingestSettlementLedger: data });
  data.scope = { ...scope, attemptId: 'old' };
  assert.equal(resolution(value).reason, 'stale_scope');
  data.scope = scope;
  saved.appliedValue.gameRound++;
  assert.equal(resolution(value).reason, 'declaration_changed');
  saved.appliedValue = { ...viperHit, targetId: 'D' };
  assert.equal(resolution(value).state, 'conflict');
});

test('stage04 fox: raw judge binding review → audit retained without legacy manual-target authority', () => {
  const update = { id: 'binding-review', kind: 'formal_fox_opponent_binding', gameRound: 4, targetId: 'C',
    source: 'judge', scope, createdAt: at };
  const request = use('fox', { payload: { gameRound: 3, effectiveRound: 4, targetId: 'C' }, judgeUpdates: [update] });
  poison(request, ['ingestFoxManualTarget']);
  const result = roomRecords(input([request]));
  assert.equal(result.decisions.some(row => row.kind === 'foxOpponent'), false);
  assert.equal(result.decisions.find(row => row.kind === update.kind).targetId, 'C');
  assert.deepEqual(result.decisions.find(row => row.kind === update.kind).scope, scope);
});

test('stage04 penalty: original value and judge review → suppression projections are never copied as inputs', () => {
  const review = { id: 'review', at, actorRole: 'judge', active: true, note: 'reviewed', sources: [] };
  const penalty = { id: 'penalty', playerId: 'B', gameRound: 4, requirement: 'upgrade_tavern', delta: -2,
    active: true, sourceRequestIds: ['rabbit'], source: 'judge', reviewedAt: at,
    reviews: [{ active: true, reviewedAt: at }], obligationReview: review, obligationBindings: [] };
  poison(penalty, ['suppressedByAssessment', 'suppressedByConflict', 'suppressedByTargetConflict', 'suppressedByLionTarget']);
  const result = roomRecords(input([], { formalExecutionPenalties: [penalty] })).penalties[0];
  assert.equal(result.delta, penalty.delta);
  assert.equal(result.active, true);
  assert.deepEqual(result.obligationReview, review);
  assert.notEqual(result.obligationReview, review);
  assert.equal(Object.keys(result).some(key => key.startsWith('suppressedBy')), false);
});

test('stage04 review queue: actual pending review → retained; ledger evaluation cache → never a blocker', () => {
  const value = input([], { ingestCombatReviews: [
    { id: 'pending', version: 1, kind: 'combat_evidence', status: 'pending', requestId: 'use' },
    { id: 'resolved', version: 1, kind: 'combat_evidence', status: 'resolved' },
  ], ingestRuleReviews: [{ id: 'rule', status: 'pending' }], ingestCombatLedger: {} });
  poison(value.current.ingestCombatLedger, ['evaluations']);
  const queue = pendingReviewBlockers(value);
  assert.deepEqual(queue.combat.map(row => row.id), ['pending']);
  assert.deepEqual(queue.rule.map(row => row.id), ['rule']);
  assert.equal(queue.total, 2);
  assert.equal(Object.isFrozen(queue), true);
});
