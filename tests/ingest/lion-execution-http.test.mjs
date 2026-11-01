import test from 'node:test';
import assert from 'node:assert/strict';
import { lionHttpFixture as fixture, lionBoard, lionRecord, lionReviews, assertLionBound,
  executeLion, swap, score, manualLionBoard } from '../helpers/lion-http-fixture.mjs';
import { recruit, finalOutcomes, prepare, confirm } from '../helpers/settlement-http-fixture.mjs';
import { calcSettlement, runtimeSkillEffect } from '../../lib/skills.mjs';

test('L08 a real binding and target receipt alone never grant the reflected non-score reward', async t => {
  const g = await fixture(t, { roles: ['狮子', 'skunk', '小猫', '兔子', '狐狸', '苍鹰', '白狼', '蜘蛛'],
    declarations: ids => [{ index: 1, payload: { targetId: ids[6] } }] });
  await lionBoard(g, { health: { [g.ids[7]]: 0 } }); assertLionBound(g, 6, { actual: 0, reflections: 1 });
  await g.action(g.actors[0], 'acknowledge_skill_collaboration', { requestId: g.lion().id });
  await finalOutcomes(g); assert.notEqual(g.lion().executionConfirmed, true);
  assert.equal(calcSettlement(g.room()).trace.filter(row => row.nonScoreReflection && row.reflectedRequestId === g.lion().id).length, 0);
  await g.action(g.judge, 'finish_game', {}, 409);
});

test('L08 a candidate correction invalidates the former actual target receipt and requires the new actual recipient', async t => {
  const g = await fixture(t); await lionBoard(g); await g.action(g.actors[7], 'acknowledge_skill_collaboration', { requestId: g.lion().id });
  await lionBoard(g, { order: swap(g.ids, 6, 7) }); assert.equal(lionRecord(g).status, 'suspended');
  const review = lionReviews(g)[0]; await g.action(g.judge, 'review_ingest_lion', { reviewId: review.id,
    evidenceDigest: review.evidenceDigest, decision: 'use_current', note: '新对象必须独立收到实际裁决通知' });
  assertLionBound(g, 6); assert.deepEqual(g.lion().collaboration.acknowledgedPlayerIds, []);
  await g.action(g.judge, 'complete_skill_collaboration', { requestId: g.lion().id }, 409);
  await g.action(g.actors[7], 'acknowledge_skill_collaboration', { requestId: g.lion().id }, 403);
  await executeLion(g); await finalOutcomes(g); await confirm(g);
});

test('L06 changed real health on the same selected player still requires the new semantic board digest', async t => {
  const g = await fixture(t); await lionBoard(g); const old = structuredClone(lionRecord(g));
  await lionBoard(g, { health: { [g.ids[7]]: 29 } });
  assert.equal(lionRecord(g).status, 'suspended'); const review = lionReviews(g)[0];
  assert.equal(review.currentTargetId, g.ids[7]); assert.equal(review.previousTargetId, g.ids[7]);
  assert.notEqual(review.evidenceDigest, old.evidenceDigest);
  await g.action(g.judge, 'review_ingest_lion', { reviewId: review.id, evidenceDigest: review.evidenceDigest,
    decision: 'use_current', note: '同对象的新真实边界数值也须核对' }); assertLionBound(g, 7);
});

test('L05 a complete atomic board with no living participants is a conflict instead of a fabricated no-target success', async t => {
  const g = await fixture(t); await lionBoard(g, { health: Object.fromEntries(g.ids.map(id => [id, 0])) });
  assert.equal(lionRecord(g), undefined); assert.notEqual(g.lion().lionTargetState, 'not_applicable');
  assert.equal(runtimeSkillEffect(g.room(), g.lion()).awaitingTarget, true); assert.ok(lionReviews(g).length);
});

test('L04 returning the real lion effect to a God-bear protected caster gives no impossible execution task or skunk reward', async t => {
  const g = await fixture(t, { godAnimal: 'bear', declare: false,
    roles: ['小猫', 'skunk', '兔子', '狐狸', '苍鹰', '白狼', '蜘蛛', '狮子'],
    declarations: ids => [{ index: 1, payload: { targetId: ids[6] } }] });
  assert.equal(g.room().current.god.boundPlayerId, g.ids[7]); await recruit(g, 10); await g.declareLion({ index: 7 });
  await lionBoard(g, { order: swap(g.ids, 6, 7) });
  assertLionBound(g, 6, { actual: 7, reflections: 1, immune: true });
  assert.equal(g.lion().collaboration?.playerIds?.length ?? 0, 0); assert.equal(g.lion().executionStatus, 'immune');
  await finalOutcomes(g); await prepare(g); assert.equal(score(g, 1).skillScore, 0); await confirm(g);
});

test('L04 a skunk targeting itself reflects the lion but does not manufacture a self reflection half-point', async t => {
  const g = await fixture(t, { roles: ['狮子', 'skunk', '小猫', '兔子', '狐狸', '苍鹰', '白狼', '蜘蛛'],
    declarations: ids => [{ index: 1, payload: { targetId: ids[1] } }] });
  await lionBoard(g, { order: [...g.ids.filter((_, index) => index !== 1), g.ids[1]] });
  assertLionBound(g, 1, { actual: 0, reflections: 1 }); await executeLion(g);
  await finalOutcomes(g, { order: [...g.ids.slice(1), g.ids[0]], deaths: { 0: 11 } }); await prepare(g);
  assert.equal(score(g, 1).skillScore, 0);
  assert.equal(score(g, 1).trace.filter(row => row.reflectedRequestId === g.lion().id).length, 0); await confirm(g);
});

for (const completed of [false, true])
  test(`L07 human same-value ownership preserves the real ${completed ? 'completed execution' : 'target receipt'} and current notification`, async t => {
    const g = await fixture(t); await lionBoard(g);
    await g.action(g.actors[7], 'acknowledge_skill_collaboration', { requestId: g.lion().id });
    if (completed) await g.action(g.judge, 'complete_skill_collaboration', { requestId: g.lion().id });
    const previous = structuredClone(g.lion().collaboration), revision = g.lion().evidenceRevision;
    const confirmed = g.lion().executionConfirmed, status = g.lion().executionStatus;
    await manualLionBoard(g); assertLionBound(g, 7); assert.equal(lionRecord(g).authority, 'human');
    assert.deepEqual(g.lion().collaboration, previous); assert.equal(g.lion().evidenceRevision, revision);
    assert.equal(g.lion().executionConfirmed, confirmed); assert.equal(g.lion().executionStatus, status);
    const frames = await lionBoard(g); await g.replay(frames); await g.restart(); await g.replay(frames);
    assert.deepEqual(g.lion().collaboration, previous); assert.equal(g.lion().executionConfirmed, confirmed);
  });
