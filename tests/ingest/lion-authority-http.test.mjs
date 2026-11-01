import test from 'node:test';
import assert from 'node:assert/strict';
import { lionHttpFixture as fixture, lionBoard, lionRows, lionRecord, lionReviews, manualLionBoard,
  assertLionBound, swap, executeLion, LION_SELECTION } from '../helpers/lion-http-fixture.mjs';
import { recruit, finalOutcomes } from '../helpers/settlement-http-fixture.mjs';
import { calcSettlement, runtimeSkillEffect } from '../../lib/skills.mjs';

test('L07 the public historical target action cannot claim an internal capability for a new HTTP lion declaration', async t => {
  const g = await fixture(t); await lionBoard(g); const before = structuredClone(g.room());
  await g.action(g.judge, 'record_formal_lion_target', { requestId: g.lion().id, gameRound: 11,
    targetId: g.ids[7], source: 'companion', evidenceFactIds: ['forged-public-proof'] }, 403);
  assert.deepEqual(g.room(), before);
});

for (const field of ['targetId', 'source', 'selection', 'evidence'])
  test(`L07 human full-board HTTP action rejects client ${field} metadata rather than treating it as a capability`, async t => {
    const g = await fixture(t); await lionBoard(g); const before = structuredClone(g.room());
    await manualLionBoard(g, { [field]: field === 'targetId' ? g.ids[2] : 'forged', expected: 400 });
    assert.deepEqual(g.room(), before);
  });

test('L07 a judge cannot submit an unobserved future lion board before the effective boundary', async t => {
  const g = await fixture(t), before = structuredClone(g.room()); await manualLionBoard(g, { expected: 409 });
  assert.deepEqual(g.room(), before);
});

for (const health of [null, '', 1.5]) test(`L05 current semantic HTTP health ${JSON.stringify(health)} produces no accepted atomic lion proof`, async t => {
  const g = await fixture(t), rows = lionRows(g); rows[7].health = health;
  await lionBoard(g, { rows }); assert.equal(lionRecord(g), undefined);
  assert.equal(runtimeSkillEffect(g.room(), g.lion()).awaitingTarget, true);
});

test('L01 an outer client marker cannot downgrade the server strategy on the real new request action', async t => {
  const g = await fixture(t, { declare: false }); await recruit(g, 10);
  await g.action(g.actors[0], 'request_skill', { lionSelection: 'last_actual_elimination', payload: { gameRound: 10 } }, 400);
  assert.equal(g.request(), undefined); await g.declareLion(); assert.equal(g.lion().lionSelection, LION_SELECTION);
});

test('L06 a second reliable correction invalidates an earlier complete-candidate review digest', async t => {
  const g = await fixture(t); await lionBoard(g); await lionBoard(g, { order: swap(g.ids, 6, 7) });
  const previous = structuredClone(lionReviews(g)[0]); assert.ok(previous?.canUseCurrent);
  await lionBoard(g, { order: swap(g.ids, 5, 7) }); const current = lionReviews(g)[0];
  assert.ok(current?.canUseCurrent); assert.notEqual(current.evidenceDigest, previous.evidenceDigest);
  await g.action(g.judge, 'review_ingest_lion', { reviewId: previous.id, evidenceDigest: previous.evidenceDigest,
    decision: 'use_current', note: '不能接受已经被下一次更正替代的候选摘要' }, 409);
  await g.action(g.judge, 'review_ingest_lion', { reviewId: current.id, evidenceDigest: current.evidenceDigest,
    decision: 'use_current', note: '核对当前第三版完整榜' }); assertLionBound(g, 5);
});

test('L07 a real human withdrawal remains owned when the same automatic evidence is transmitted again', async t => {
  const g = await fixture(t); await lionBoard(g); const frames = await lionBoard(g, { order: swap(g.ids, 6, 7) });
  const review = lionReviews(g)[0]; assert.ok(review);
  await g.action(g.judge, 'review_ingest_lion', { reviewId: review.id, evidenceDigest: review.evidenceDigest,
    decision: 'withdraw', note: '人工撤回本项自动绑定，保留空值所有权等待核查' });
  assert.notEqual(lionRecord(g)?.status, 'active'); const before = structuredClone(g.room().current);
  await g.replay(frames); assert.deepEqual(g.room().current, before);
  await lionBoard(g, { order: swap(g.ids, 6, 7), observedAt: '2026-11-01T12:08:00Z' });
  assert.notEqual(lionRecord(g)?.status, 'active'); assert.equal(runtimeSkillEffect(g.room(), g.lion()).awaitingTarget, true);
});

test('L08 correcting an actually executed reflected lion preserves physical audit and suspends its old reward', async t => {
  const g = await fixture(t, { roles: ['狮子', 'skunk', '小猫', '兔子', '狐狸', '苍鹰', '白狼', '蜘蛛'],
    declarations: ids => [{ index: 1, payload: { targetId: ids[6] } }] });
  await lionBoard(g, { health: { [g.ids[7]]: 0 } }); assertLionBound(g, 6, { actual: 0, reflections: 1 });
  await executeLion(g); const actualElimination = structuredClone(g.room().current.eliminationRounds);
  const actualRankings = structuredClone(g.room().current.rankings);
  await lionBoard(g, { order: swap(g.ids, 5, 6), health: { [g.ids[7]]: 0 } });
  assert.equal(lionRecord(g).status, 'suspended'); assert.equal(runtimeSkillEffect(g.room(), g.lion()).awaitingTarget, true);
  assert.deepEqual(g.room().current.rankings, actualRankings); assert.deepEqual(g.room().current.eliminationRounds, actualElimination);
  assert.ok(g.lion().judgeUpdates.some(row => JSON.stringify(row).includes('completedAt')),
    'the actual earlier completion must remain in the private audit history');
  assert.notEqual(g.lion().executionConfirmed, true); assert.ok(!g.lion().collaboration?.completedAt);
  // This read-only scoring evaluation corroborates the suspension boundary;
  // successful final scores/history are exercised through HTTP in variants.
  await finalOutcomes(g, { order: [...g.ids.slice(1), g.ids[0]], deaths: { 0: 11 } });
  assert.equal(calcSettlement(g.room()).trace.filter(row => row.reflectedRequestId === g.lion().id && row.nonScoreReflection).length, 0);
  await g.action(g.judge, 'finish_game', {}, 409);
});
