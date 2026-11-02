import test from 'node:test';
import assert from 'node:assert/strict';
import { copyOpeningHttpFixture as fixture, copyDeclare, copyRecruit, copyOpening, copyMinions,
  copyTavernWindow, copyAssertNoCopyFacts, copyFinalize, copyEffect } from '../helpers/copy-opening-http-fixture.mjs';

async function battleBeforeDeclaration(g, round) {
  await copyRecruit(g, round); await copyOpening(g, round);
}
async function replayAndRestart(g, frames) {
  const before = structuredClone({ records: g.room().current.formalExecutionEvidence,
    assessments: g.room().current.formalUpgradeAssessments, reports: g.room().current.battleReports,
    penalties: g.room().current.formalExecutionPenalties });
  await g.replay(frames); await g.restart(); await g.replay(frames);
  assert.deepEqual({ records: g.room().current.formalExecutionEvidence,
    assessments: g.room().current.formalUpgradeAssessments, reports: g.room().current.battleReports,
    penalties: g.room().current.formalExecutionPenalties }, before);
  copyAssertNoCopyFacts(g);
}

test('C07 copy cat HTTP freezes identity and two real owners punish only their independently declared windows', async t => {
  const g = await fixture(t, 'cat'), frames = [];
  assert.equal(g.use(1), undefined, 'copying alone cannot execute cat');
  await battleBeforeDeclaration(g, 5);
  const native = await copyDeclare(g, 0, { gameRound: 5, effectiveRound: 6 });
  frames.push(...await copyTavernWindow(g, 6, source => ({ upgraded: source.i === 0 })));
  assert.equal(g.records(0).find(row => row.playerId === g.ids[0]).verdict, 'violation');
  assert.equal(g.records(1).length, 0);
  await battleBeforeDeclaration(g, 7);
  const copied = await copyDeclare(g, 1, { gameRound: 7, effectiveRound: 8 });
  frames.push(...await copyTavernWindow(g, 8, source => ({ upgraded: source.i === 1 })));
  assert(g.records(0).every(row => row.gameRound === 6));
  assert(g.records(1).every(row => row.gameRound === 8));
  assert(g.records(0).some(row => row.playerId === g.ids[1] && row.verdict === 'satisfied'));
  assert(g.records(1).some(row => row.playerId === g.ids[0] && row.verdict === 'satisfied'));
  assert.deepEqual(g.penalties().map(row => ({ playerId: row.playerId, requests: row.sourceRequestIds })), [
    { playerId: g.ids[0], requests: [native.id] }, { playerId: g.ids[1], requests: [copied.id] },
  ]);
  await replayAndRestart(g, frames);
  const history = await copyFinalize(g, { 0: { skillScore: 0, penaltyScore: -3, finalScore: 6 },
    1: { skillScore: 0, penaltyScore: -3, finalScore: 4 } });
  assert.equal(history.skills.find(row => row.id === copied.id).payload.effectiveRound, 8);
});

test('C07 copy rabbit HTTP keeps native violation separate from the copied owners real affordability exception', async t => {
  const g = await fixture(t, 'rabbit'), frames = [];
  assert.equal(g.use(1), undefined, 'copying alone cannot execute rabbit');
  await battleBeforeDeclaration(g, 5);
  const native = await copyDeclare(g, 0, { gameRound: 5, effectiveRound: 6 });
  frames.push(...await copyTavernWindow(g, 6, source => source.i === 0
    ? { upgraded: false, canUpgrade: true } : { upgraded: true }));
  assert(g.records(0).some(row => row.playerId === g.ids[0] && row.verdict === 'violation'));
  assert.equal(g.records(1).length, 0);
  await battleBeforeDeclaration(g, 7);
  const copied = await copyDeclare(g, 1, { gameRound: 7, effectiveRound: 8 });
  frames.push(...await copyTavernWindow(g, 8, source => source.i === 1
    ? { upgraded: false, canUpgrade: false, fromTier: 3 } : { upgraded: true, fromTier: 3 }));
  const exception = g.room().current.formalUpgradeAssessments.find(row => row.requestId === copied.id && row.playerId === g.ids[1]);
  assert.equal(exception.acceptedCannotUpgrade, true); assert.equal(exception.canUpgrade, false);
  const copyRecord = g.records(1).find(row => row.playerId === g.ids[1]);
  assert.equal(copyRecord.verdict, 'satisfied'); assert.equal(copyRecord.details.cannotUpgrade, true);
  assert(g.records(0).every(row => row.gameRound === 6)); assert(g.records(1).every(row => row.gameRound === 8));
  assert.equal(g.penalties().length, 1); assert.deepEqual(g.penalties()[0].sourceRequestIds, [native.id]);
  await replayAndRestart(g, frames);
  await copyFinalize(g, { 0: { skillScore: 0, penaltyScore: -3, finalScore: 6 },
    1: { skillScore: 0, penaltyScore: 0, finalScore: 7 } });
});

test('C07 copy fox HTTP binds each real owner to its own scheduled opponent and persists separate penalties', async t => {
  const g = await fixture(t, 'fox'), frames = [];
  assert.equal(g.use(1), undefined, 'copying alone cannot execute fox');
  await battleBeforeDeclaration(g, 5);
  const native = await copyDeclare(g, 0, { gameRound: 5, effectiveRound: 6 });
  frames.push(...await copyRecruit(g, 6));
  assert.equal(g.use(0).payload.targetId, g.ids[2]);
  await g.acknowledge();
  frames.push(...await copyOpening(g, 6, { boards: { 3: copyMinions(3, 7) } }));
  assert.equal(g.records(0)[0].playerId, g.ids[2]); assert.equal(g.records(0)[0].verdict, 'violation');
  await battleBeforeDeclaration(g, 7);
  const copied = await copyDeclare(g, 1, { gameRound: 7, effectiveRound: 8 });
  frames.push(...await copyRecruit(g, 8));
  assert.equal(g.use(1).payload.targetId, g.ids[3]);
  assert.deepEqual(copyEffect(g, 1).targetIds, [g.ids[3]]);
  await g.acknowledge();
  frames.push(...await copyOpening(g, 8, { boards: { 4: copyMinions(4, 7) } }));
  await copyRecruit(g, 9);
  assert.equal(g.records(1)[0].playerId, g.ids[3]); assert.equal(g.records(1)[0].verdict, 'violation');
  assert(g.records(0).every(row => row.playerId === g.ids[2] && row.gameRound === 6));
  assert(g.records(1).every(row => row.playerId === g.ids[3] && row.gameRound === 8));
  assert.deepEqual(g.penalties().map(row => ({ playerId: row.playerId, requests: row.sourceRequestIds })), [
    { playerId: g.ids[2], requests: [native.id] }, { playerId: g.ids[3], requests: [copied.id] },
  ]);
  await replayAndRestart(g, frames);
  await copyFinalize(g, { 0: { skillScore: 0, penaltyScore: 0, finalScore: 9 },
    1: { skillScore: 0, penaltyScore: 0, finalScore: 7 },
    2: { skillScore: 0, penaltyScore: -3, finalScore: 3 }, 3: { skillScore: 0, penaltyScore: -3, finalScore: 2 } });
});

test('C07 copy pangolin HTTP executes two distinct server entry uses and merges only a genuinely shared violation', async t => {
  const g = await fixture(t, 'pangolin'), frames = [];
  const native = g.use(0), copied = g.use(1);
  assert.notEqual(native.id, copied.id);
  assert(!copyEffect(g, 0).targetIds.includes(g.ids[0])); assert(copyEffect(g, 0).targetIds.includes(g.ids[1]));
  assert(!copyEffect(g, 1).targetIds.includes(g.ids[1])); assert(copyEffect(g, 1).targetIds.includes(g.ids[0]));
  frames.push(...await copyRecruit(g, 1));
  frames.push(...await copyOpening(g, 1, { boards: { 1: copyMinions(1, 1), 3: copyMinions(3, 1) } }));
  frames.push(...await copyRecruit(g, 2));
  frames.push(...await copyOpening(g, 2, { boards: { 2: copyMinions(2, 1) } }));
  assert(!g.records(0).some(row => row.playerId === g.ids[0]));
  assert(!g.records(1).some(row => row.playerId === g.ids[1]));
  assert.equal(g.records(0).length, 14); assert.equal(g.records(1).length, 14);
  const ownNativeViolation = g.penalties().find(row => row.playerId === g.ids[0]);
  const ownCopyViolation = g.penalties().find(row => row.playerId === g.ids[1]);
  assert.deepEqual(ownNativeViolation.sourceRequestIds, [copied.id]);
  assert.deepEqual(ownCopyViolation.sourceRequestIds, [native.id]);
  const shared = g.penalties().filter(row => row.playerId === g.ids[2]);
  assert.equal(shared.length, 1); assert.deepEqual(new Set(shared[0].sourceRequestIds), new Set([native.id, copied.id]));
  await replayAndRestart(g, frames);
  await copyFinalize(g, { 0: { skillScore: 0, penaltyScore: -3, finalScore: 6 },
    1: { skillScore: 0, penaltyScore: -3, finalScore: 4 }, 2: { skillScore: 0, penaltyScore: -3, finalScore: 3 } });
});

test('C07 copy peacock HTTP retains distinct declared tribes and rounds through exact owner and opponent score history', async t => {
  const g = await fixture(t, 'peacock'), frames = [];
  assert.deepEqual(g.use(0).payload.tribes, ['龙']); assert.deepEqual(g.use(1).payload.tribes, ['元素']);
  for (const [round, owner, opponent, self, other] of [
    [4, 1, 3, 2, 2], [5, 2, 4, 2, 2], [6, 1, 3, 1, 2],
    [7, 2, 4, 3, 1], [8, 1, 3, 2, 1], [9, 2, 4, 2, 2],
  ]) {
    frames.push(...await copyRecruit(g, round));
    const tribe = owner === 1 ? 'dragon' : 'elemental';
    frames.push(...await copyOpening(g, round, { boards: {
      [owner]: copyMinions(owner, self, tribe), [opponent]: copyMinions(opponent, other, tribe),
    } }));
    const report = g.reports(owner - 1).find(row => row.gameRound === round); assert(report);
    assert.equal(report.playerId, g.ids[owner - 1]); assert.equal(report.opponentId, g.ids[opponent - 1]);
    assert.equal(report.selfCount, self); assert.equal(report.opponentCount, other);
  }
  assert.deepEqual(g.reports(0).map(row => row.gameRound), [4, 6, 8]);
  assert.deepEqual(g.reports(1).map(row => row.gameRound), [5, 7, 9]);
  assert.equal(g.penalties().length, 0);
  await replayAndRestart(g, frames);
  const history = await copyFinalize(g, { 0: { skillScore: 0, penaltyScore: 0, finalScore: 9 },
    1: { skillScore: 2, penaltyScore: 0, finalScore: 9 }, 2: { skillScore: 0, penaltyScore: 0, finalScore: 6 },
    3: { skillScore: 1, penaltyScore: 0, finalScore: 6 } });
  assert.equal(history.battleReports.filter(row => row.skillRequestId === g.use(0).id).length, 3);
  assert.equal(history.battleReports.filter(row => row.skillRequestId === g.use(1).id).length, 3);
});
