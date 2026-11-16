import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { DemoGuideController } from '#server/tournament/demo-guide.mjs';
import { guideLesson, demoAutomation } from '#server/tournament/demo-lessons.mjs';

// Stage 09 task 3 walkthrough: the judge tutorial stalled on a goshawk lesson. Its dark-gift
// restriction runs until the game end, so its execution stays pending_evidence and the referee
// cannot confirm it during play; the review lesson waited for that confirmation forever.
const guide = new DemoGuideController(null);
const request = { id: 'review', status: 'approved' };
const playing = (executionStatus, acknowledged = ['a', 'b']) => ({ meta: { phase: 'playing' }, current: { ruleProjection: {
  executionStates: { review: { executionStatus, collaboration: { mode: 'two_step', playerIds: ['a', 'b'],
    acknowledgedPlayerIds: acknowledged, completedAt: null } } } } } });

test('demo review lesson: acknowledged mechanical restriction pending until its range closes → ready', () => {
  assert.equal(guide.reviewReady(playing('pending_evidence'), request), true);
});

test('demo review lesson: execution the referee can confirm now, or missing receipts → still waits', () => {
  assert.equal(guide.reviewReady(playing('awaiting_execution'), request), false);
  assert.equal(guide.reviewReady(playing('pending_evidence', ['a']), request), false);
});

test('demo lesson strategies keep second-use data, manual notification review and declaration timing without room writes', () => {
  const room = { id: 'lesson-room', meta: { phase: 'playing', revision: 1, gameNumber: 1 }, players: [
    { id: 'owner', number: 2 }, { id: 'recipient', number: 3 },
  ], current: { records: { decisions: { ...createDecisionRecords(), declarationReviews: [{ id: 'first', status: 'approved' }] }, declarations: { ...createDeclarationRecords(), uses: [submittedUse({ id: 'first', animalKey: 'rabbit', playerId: 'owner', payload: { effectiveRound: 4 } })] }, draft: { ...createDraftRecords(), picks: { owner: 'rabbit' } } } } };
  const controller = { botToken: () => 'bot-token' };
  const driver = new DemoGuideController(controller);
  driver.mode = 'player';
  const state = { scope: 'fixture', serial: 0 };
  const before = structuredClone(room);
  const active = driver.set(state, room, { kind: 'player', playerId: 'owner' });
  assert.equal(active.skillUseNumber, 2);
  assert.equal(active.previousEffectiveRound, 4);
  assert.equal(guideLesson(active, room, 'player'), 'rabbit:second:intro');
  assert.ok(driver.lesson(room, active, null, 'action', { type: 'request_skill', payload: { effectiveRound: 4 } }).error);
  assert.equal(driver.lesson(room, active, null, 'action', { type: 'request_skill', payload: { effectiveRound: 5 } }).error, undefined);
  assert.equal(guideLesson({ kind: 'player', step: 'intro', animalKey: 'weasel' }, room), 'timing:post');
  assert.equal(guideLesson({ kind: 'player', step: 'intro', animalKey: 'lion' }, room), 'timing:during');
  const notificationRoom = { ...room, meta: { ...room.meta, phase: 'pregame' } };
  const notification = { kind: 'review', step: 'intro', animalKey: 'pangolin', number: 8, waiting: false };
  assert.equal(guideLesson(notification, notificationRoom, 'judge'), 'review:notification-intro');
  const entry = { mode: 'judge', session: { token: 'judge-token' }, taught: new Set(),
    guide: { peek: () => notification, manualDraftPlayer: () => null } };
  assert.equal(demoAutomation(entry, notificationRoom).manual, true);
  assert.deepEqual(room, before);
});

test('demo receipt schedule issues real acknowledgement plans only when due and never completes the record itself', () => {
  let now = 1000;
  const room = { id: 'receipt-room', players: [{ id: 'owner', number: 2 }, { id: 'recipient', number: 3 }], current: {
    records: { decisions: { ...createDecisionRecords(), declarationReviews: [{ id: 'notice', status: 'approved' }] },
      declarations: { ...createDeclarationRecords(), uses: [submittedUse({ id: 'notice', playerId: 'owner', animalKey: 'cat' })] } },
    ruleProjection: { executionStates: { notice: { collaboration: {
      playerIds: ['owner', 'recipient'], acknowledgedPlayerIds: ['owner'], completedAt: null,
    } } } },
  } };
  const plans = [];
  const controller = { room: () => room, botToken: (_room, id) => `token:${id}`,
    applyPlan(_roomId, _judgeToken, plan) { plans.push(plan); return { changed: true }; } };
  const driver = new DemoGuideController(controller, { now: () => now, random: () => 0 });
  const state = {};
  driver.states.set(room.id, state);
  driver.sync = () => ({ kind: 'review', requestId: 'notice' });
  const before = structuredClone(room);
  driver.scheduleReceipts(state, room, room.current.records.decisions.declarationReviews[0]);
  driver.tick(room.id, 'judge-token');
  assert.deepEqual(plans, []);
  now += driver.nextReceiptDelay(room.id);
  const result = driver.tick(room.id, 'judge-token');
  assert.equal(result.changed, true);
  assert.deepEqual(plans, [{ token: 'token:recipient', playerId: 'recipient',
    payload: { type: 'acknowledge_skill_collaboration', requestId: 'notice' } }]);
  assert.deepEqual(room, before);
});
