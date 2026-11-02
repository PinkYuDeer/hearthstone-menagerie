import test from 'node:test';
import assert from 'node:assert/strict';
import { dogHttpFixture } from '../helpers/dog-http-fixture.mjs';
import { assertCombatFinalizeBlocked } from '../helpers/combat-http-fixture.mjs';

const assessment = (g, round = 1) => g.room().current.ingestCombatLedger.proof.dog.rounds
  .find(row => row.playerId === g.ids[g.owner] && row.gameRound === round);
const evaluation = g => g.room().current.ingestCombatLedger.evaluations.find(row => row.requestId === g.dogUse().id);

for (const mode of ['native', 'parrot', 'god', 'god-parrot']) test(`D-H01 dog ${mode} real eight-source survival is a formal +1 and archived history`, async t => {
  const g = await dogHttpFixture(t, { mode });
  const round = mode.startsWith('god') ? 9 : 1;
  await g.playDogRound(round, { positive: true });
  await g.terminal({ round });
  assert.equal(g.effectiveReports().length, 1, JSON.stringify({
    dog: g.room().current.ingestCombatLedger?.proof?.dog?.rounds?.filter(row => row.playerId === g.ids[g.owner] && row.gameRound === round)
      .map(row => ({ classification: row.classification, closed: row.closed, missing: row.missing, conflicts: row.conflicts })),
    evaluations: g.room().current.ingestCombatLedger?.evaluations?.filter(row => row.requestId === g.dogUse().id).map(row => row.verdict),
  }));
  const report = g.effectiveReports()[0]; assert.equal(report.gameRound, round);
  assert.equal(report.killable, true); assert.equal(report.survived, true); assert.equal(report.hasIceBlock, false);
  // The true God hosts retain their native elephant +2 and turtle half-score.
  const expectedScore = mode === 'god' ? 3 : mode === 'god-parrot' ? 0.5 : 1;
  const history = await g.finalize({ expected: { [g.owner]: expectedScore } });
  assert.equal(history.results.find(row => row.playerId === g.ids[g.owner]).skillScore, expectedScore);
});

for (const [label, options] of [
  ['immunity', { immune: true }], ['opening ice block', { iceBlock: true }],
  ['explicit cap below life', { damageCapEnabled: true, damageCap: 9 }],
  ['complete empty opponent board', { positive: false }],
  ['potential below armored life', { health: 11 }],
]) test(`D-H02 dog complete ${label} is finite no_trigger, zero reports and archive0`, async t => {
  const g = await dogHttpFixture(t);
  await g.playDogRound(1, { positive: true, ...options }); await g.terminal({ round: 1 });
  assert.equal(assessment(g).classification, 'proven_not_triggered');
  assert.equal(evaluation(g).verdict.state, 'no_trigger'); assert.equal(g.reports().length, 0);
  await g.finalize({ expected: { 0: 0 } });
});

for (const [label, options] of [
  ['unknown immunity', { immune: null }], ['unknown opening ice block', { iceBlock: null }],
  ['unknown cap enabled', { damageCapEnabled: null }], ['unknown enabled cap', { damageCapEnabled: true, damageCap: null }],
  ['incomplete board', { boardComplete: false }],
]) test(`D-H03 dog ${label} remains pending and blocks real finish or prepare`, async t => {
  const g = await dogHttpFixture(t);
  await g.playDogRound(1, { positive: true, ...options }); await g.terminal({ round: 1 });
  assert.equal(assessment(g).classification, 'pending_evidence');
  assert.equal(evaluation(g).verdict.state, 'pending_evidence'); assert.equal(g.effectiveReports().length, 0);
  await assertCombatFinalizeBlocked(g);
});

test('D-H04 dog one reliable positive never covers another unknown round', async t => {
  const g = await dogHttpFixture(t);
  await g.playDogRound(1, { positive: true }); await g.playDogRound(2, { positive: true, immune: null });
  await g.terminal({ round: 2 });
  assert.equal(g.effectiveReports().length, 1); assert.equal(g.liveScore(0).skillScore, 1);
  assert.equal(evaluation(g).verdict.state, 'pending_evidence'); await assertCombatFinalizeBlocked(g);
});

for (const result of ['win', 'tie', 'loss']) test(`D-H05 actual ${result} survivor earns exactly one real dog point`, async t => {
  const g = await dogHttpFixture(t); g.armor[0] = 2; g.health[0] = 8;
  await g.playDogRound(1, { positive: true, outcome: result, damage: result === 'loss' ? 4 : 0,
    armorLost: result === 'loss' ? 2 : 0 });
  await g.terminal({ round: 1 }); assert.equal(g.effectiveReports().length, 1);
  await g.finalize({ expected: { 0: 1 } });
});

test('D-H06 actual dog death closes an explicit negative without a fabricated survival', async t => {
  const g = await dogHttpFixture(t); g.finalOrder = [...g.ids.slice(1), g.ids[0]];
  await g.playDogRound(1, { positive: true, outcome: 'loss', damage: 10, lethal: true }); await g.terminal({ round: 1 });
  assert.equal(assessment(g).classification, 'proven_not_triggered'); assert.equal(g.reports().length, 0);
  await g.finalize({ expected: { 0: 0 } });
});

test('D-H07 a real dead opponent is a ghost and cannot create a second-round dog survival', async t => {
  const g = await dogHttpFixture(t); g.finalOrder = [g.ids[0], ...g.ids.slice(2), g.ids[1]];
  await g.playDogRound(1, { positive: true, outcome: 'win', damage: 30, lethal: true, immune: true });
  await g.playDogRound(2, { positive: true, outcome: 'win', ghost: true, pairings: [[0, 1], [2, 3], [4, 5], [6, 7]] });
  await g.terminal({ round: 2 }); assert.equal(assessment(g, 2).classification, 'not_applicable');
  assert.equal(g.reports().length, 0); assert.equal(evaluation(g).verdict.state, 'no_trigger');
  await g.finalize({ expected: { 0: 0 } });
});

for (const damageCap of [10, 11]) test(`D-H08 explicit cap${damageCap} retains equality-or-above survival`, async t => {
  const g = await dogHttpFixture(t);
  await g.playDogRound(1, { positive: true, damageCapEnabled: true, damageCap }); await g.terminal({ round: 1 });
  assert.equal(g.effectiveReports().length, 1); await g.finalize({ expected: { 0: 1 } });
});

test('D-H09 real skunk reflects the actual automatic dog +1 and archives both signed scores with the report ID', async t => {
  const g = await dogHttpFixture(t, { roles: ['狗', '臭鼬', '小猫', '兔子', '狐狸', '猴子', '蝮蛇', '狮子'],
    declarations: ids => [{ index: 1, payload: { targetId: ids[0] } }] });
  await g.playDogRound(1, { positive: true }); await g.terminal({ round: 1 });
  assert.equal(g.effectiveReports().length, 1); const report = g.effectiveReports()[0];
  const history = await g.finalize({ expected: { 0: -1, 1: -0.5 } });
  const entry = history.results.find(row => row.playerId === g.ids[0]).trace.find(row => row.battleReportId === report.id);
  assert.equal(entry.originalDelta, 1); assert.equal(entry.reflected, true); assert.equal(entry.delta, -1);
  const reward = history.results.find(row => row.playerId === g.ids[1]).trace.find(row => row.reflectionReward);
  assert.equal(reward.battleReportId, report.id); assert.equal(reward.delta, -0.5);
});

test('D-H10 real native bear immunity suppresses its God dog point while retaining the actual approved survival report', async t => {
  const g = await dogHttpFixture(t, { mode: 'god', roles: ['小猫', '兔子', '狐狸', '猴子', '蝮蛇', '狮子', '大象', '熊'] });
  await g.playDogRound(9, { positive: true }); await g.terminal({ round: 9 });
  assert.equal(g.effectiveReports().length, 1); const report = g.effectiveReports()[0];
  const history = await g.finalize({ expected: { 7: 0 } });
  const entry = history.results.find(row => row.playerId === g.ids[7]).trace.find(row => row.battleReportId === report.id);
  assert.equal(entry.immune, true); assert.equal(entry.attemptedDelta, 1); assert.equal(entry.delta, 0);
});
