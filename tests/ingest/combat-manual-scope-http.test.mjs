import test from 'node:test';
import assert from 'node:assert/strict';
import { dogHttpFixture } from '../helpers/dog-http-fixture.mjs';
import { combatHttpFixture, terminalCombat, strictCombatFinalize } from '../helpers/combat-http-fixture.mjs';
import { combatManualScopeRequirements } from '../../lib/ingest-combat-manual-scope.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';

const metric = (g, request, name) => g.room().current.ingestCombatLedger.evaluations
  .find(item => item.requestId === request.id && item.metric === name);
const template = (g, request, name) => combatManualScopeRequirements(g.room())
  .find(item => item.requestId === request.id && item.metric === name);
const review = (g, request, name, extra = {}, actor = g.judge, expected = 200) => {
  const current = template(g, request, name);
  assert.ok(current, 'a current raw scope must be available to the real judge action');
  return g.action(actor, 'review_combat_manual_scope', { requestId: request.id, metric: name,
    evidenceDigest: current.evidenceDigest, fromRound: current.fromRound, throughRound: current.throughRound,
    confirmedComplete: true, noTrigger: !current.hasPositiveFacts, decision: 'confirm',
    note: '裁判已逐轮完整核对本范围，并已按真实领域动作补齐全部触发明细', ...extra }, expected);
};
const canonical = g => structuredClone(Object.fromEntries(['combatEvents', 'battleReports', 'damageReports',
  'postgameCombatChecks'].map(field => [field, g.room().current[field]])));
const rawMetric = (g, request, name) => g.room().current.ingestCombatLedger.rawEvaluations
  .find(item => item.requestId === request.id && item.metric === name);
async function judgeFinalOrder(g, round, order = g.ids) {
  for (let rank = 2; rank <= 8; rank++) await g.action(g.judge, 'rank', { rank, playerId: order[rank - 1] });
  assert.deepEqual(g.room().current.rankings, order);
  for (const playerId of order.slice(1)) await g.action(g.judge, 'set_elimination_round', { playerId, gameRound: round });
}

test('G1 judge closes exact dog finite window after canonical survival, without inventing reports for other unknown rounds', async t => {
  const g = await dogHttpFixture(t);
  await g.playDogRound(1, { positive: true, immune: null });
  await g.playDogRound(2, { positive: true, immune: null });
  await g.terminal({ round: 2 });
  const request = g.dogUse();
  await g.action(g.judge, 'record_skill_battle', { skillRequestId: request.id, gameRound: 1,
    opponentId: g.ids[1], killable: true, hasIceBlock: false, survived: true });
  assert.equal(g.liveScore(0).skillScore, 1);
  assert.equal(metric(g, request, 'survival').verdict.state, 'pending_evidence');
  assert.ok(metric(g, request, 'survival').verdict.evidence.missing.some(value => value.startsWith('round:2:')));
  const current = template(g, request, 'survival');
  assert.equal(current.fromRound, 1); assert.equal(current.throughRound, 2);
  await review(g, request, 'survival', {}, g.actors[0], 403);
  await review(g, request, 'survival', { evidenceDigest: '0'.repeat(64) }, g.judge, 409);
  await review(g, request, 'survival', { throughRound: 1 }, g.judge, 409);
  await review(g, request, 'survival', { noTrigger: true }, g.judge, 409);
  await review(g, request, 'survival', { confirmedComplete: false }, g.judge, 400);
  const before = canonical(g);
  await review(g, request, 'survival');
  assert.deepEqual(canonical(g), before, 'scope review must never manufacture a real result');
  assert.equal(metric(g, request, 'survival').verdict.state, 'satisfied');
  assert.equal(metric(g, request, 'survival').authority, 'human');
  assert.equal(g.reports().length, 1);
  await g.restart();
  assert.equal(metric(g, g.dogUse(), 'survival').verdict.state, 'satisfied');
  assert.equal(g.liveScore(0).skillScore, 1);
  await g.finalize({ expected: { 0: 1 } });
});

test('G1 explicit no-trigger can be withdrawn and corrected canonical facts invalidate a prior complete scope', async t => {
  const g = await dogHttpFixture(t);
  await g.playDogRound(1, { positive: true, immune: null }); await g.terminal({ round: 1 });
  const request = g.dogUse();
  const before = canonical(g);
  await review(g, request, 'survival', { noTrigger: true });
  assert.equal(metric(g, request, 'survival').verdict.state, 'no_trigger');
  assert.deepEqual(canonical(g), before);
  const historyCount = g.room().current.ingestCombatLedger.manualScopeHistory.length;
  await review(g, request, 'survival', { noTrigger: true });
  assert.equal(g.room().current.ingestCombatLedger.manualScopeHistory.length, historyCount, 'same confirmation is idempotent');
  await review(g, request, 'survival', { decision: 'withdraw', note: '撤回整窗人工确认，重新核对实际触发' });
  assert.equal(metric(g, request, 'survival').verdict.state, 'pending_evidence');
  await review(g, request, 'survival', { noTrigger: true });
  await g.action(g.judge, 'record_skill_battle', { skillRequestId: request.id, gameRound: 1,
    opponentId: g.ids[1], killable: true, hasIceBlock: false, survived: true });
  assert.equal(metric(g, request, 'survival').verdict.state, 'pending_evidence', 'changed canonical fact reopens old scope');
  assert.equal(template(g, request, 'survival').confirmed, false);
  await review(g, request, 'survival', { noTrigger: true }, g.judge, 409);
  await review(g, request, 'survival', { noTrigger: false });
  const reportId = g.effectiveReports()[0].id;
  await g.action(g.judge, 'remove_skill_battle', { reportId });
  assert.equal(metric(g, request, 'survival').verdict.state, 'pending_evidence');
  assert.equal(template(g, request, 'survival').confirmed, false);
  assert.equal(g.liveScore(0).skillScore, 0);
});

test('G1 manual owl facts close only their exact current scope and carry real scores through strict settlement history', async t => {
  const g = await combatHttpFixture(t, { animal: 'owl' });
  await g.playRound(1, { omit: [0, 1] }); await g.playRound(2, { omit: [0, 1] });
  await terminalCombat(g, { round: 2 });
  const request = g.combatUse();
  await review(g, request, 'battles', { noTrigger: false }, g.judge, 409);
  await g.action(g.judge, 'record_skill_battle', { skillRequestId: request.id, gameRound: 1,
    opponentId: g.ids[1], outcome: 'loss' });
  assert.equal(metric(g, request, 'battles').verdict.state, 'pending_evidence');
  const before = canonical(g);
  await review(g, request, 'battles', { noTrigger: false });
  assert.deepEqual(canonical(g), before);
  assert.equal(metric(g, request, 'battles').verdict.state, 'satisfied');
  assert.equal(g.liveScore(0).skillScore, -0.5);
  assert.equal(postgamePreparation(g.room()).settlementReady, true);
  const frames = g.combatFrames;
  await g.replay(frames);
  assert.equal(metric(g, request, 'battles').verdict.state, 'satisfied');
  await strictCombatFinalize(g, { expected: { 0: -0.5 } });
});

test('G1 pending player reports cannot certify a whole scope; source correction invalidates the exact old digest', async t => {
  const g = await dogHttpFixture(t);
  await g.playDogRound(1, { positive: true, immune: null }); await g.terminal({ round: 1 });
  const request = g.dogUse();
  await g.action(g.actors[0], 'record_skill_battle', { skillRequestId: request.id, gameRound: 1,
    opponentId: g.ids[1], killable: true, hasIceBlock: false, survived: true });
  assert.equal(template(g, request, 'survival').canConfirm, false);
  await review(g, request, 'survival', { noTrigger: true }, g.judge, 409);
  const pending = g.reports().find(item => item.status === 'pending');
  await g.action(g.judge, 'resolve_skill_battle', { reportId: pending.id, approved: true });
  await review(g, request, 'survival', { noTrigger: false });
  const old = template(g, request, 'survival');
  await g.correctDog(1, { protectionPatch: payload => { for (const row of payload.players) if (row.playerId === 1) row.immune = true; } });
  const raw = g.room().current.ingestCombatLedger.rawEvaluations.find(item => item.requestId === request.id && item.metric === 'survival');
  assert.notEqual(raw.evidenceDigest, old.evidenceDigest);
  assert.notEqual(metric(g, request, 'survival').verdict.reason, 'combat_human_complete_window_confirmed');
  await g.action(g.judge, 'review_combat_manual_scope', { requestId: request.id, metric: 'survival',
    evidenceDigest: old.evidenceDigest, fromRound: old.fromRound, throughRound: old.throughRound,
    confirmedComplete: true, noTrigger: false, decision: 'confirm', note: '旧摘要确认必须被拒绝' }, 409);
});

test('G1 a revised declaration permanently retires its prior confirmation even when restored to the earlier payload', async t => {
  const g = await combatHttpFixture(t, { animal: 'owl' });
  await g.playRound(1, { omit: [0, 1] }); await terminalCombat(g, { round: 1 });
  const request = g.combatUse();
  await review(g, request, 'battles', { noTrigger: true });
  assert.equal(template(g, request, 'battles').confirmed, true);
  await g.action(g.judge, 'revise_skill', { requestId: request.id, payload: { gameRound: 7 } });
  assert.equal(template(g, request, 'battles').confirmed, false);
  await g.action(g.judge, 'revise_skill', { requestId: request.id, payload: { gameRound: 6 } });
  assert.equal(template(g, request, 'battles').confirmed, false, 'a reverted payload cannot restore retired human authority');
  assert.ok(g.room().current.ingestCombatLedger.manualScopeHistory.some(item => item.decision === 'invalidated'));
  await review(g, request, 'battles', { noTrigger: true });
  assert.equal(template(g, request, 'battles').confirmed, true);
});

test('G1 canonical wolf kill preserves its actual reward and requires explicit full-window authority', async t => {
  const g = await combatHttpFixture(t, { animal: 'wolf' });
  await g.playRound(1, { omit: [0, 1] }); await terminalCombat(g, { round: 1 });
  const request = g.combatUse();
  await g.action(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[6], gameRound: 1, lethal: true });
  assert.equal(g.liveScore(0).skillScore, 2);
  assert.equal(metric(g, request, 'kills').verdict.state, 'pending_evidence');
  await review(g, request, 'kills', { noTrigger: true }, g.judge, 409);
  const before = canonical(g);
  await review(g, request, 'kills', { noTrigger: false });
  assert.deepEqual(canonical(g), before);
  await strictCombatFinalize(g, { expected: { 0: 2 } });
});

test('G1 hedgehog damage without an actual round cannot certify a finite range or masquerade as no trigger', async t => {
  const g = await combatHttpFixture(t, { animal: 'hedgehog' });
  await g.playRound(1, { omit: [0, 1] }); await terminalCombat(g, { round: 1 });
  const request = g.combatUse();
  await g.action(g.judge, 'report_skunk_damage', { skillRequestId: request.id, entries: [{ killerId: g.ids[1], damage: 10 }] });
  assert.equal(g.liveScore(1).skillScore, -1);
  assert.equal(template(g, request, 'damage').canConfirm, false);
  await review(g, request, 'damage', { noTrigger: true }, g.judge, 409);
  await review(g, request, 'damage', { noTrigger: false }, g.judge, 409);
});

test('G1 missing game-ended and terminal boundary close only after canonical final facts and explicit complete human review', async t => {
  const g = await dogHttpFixture(t);
  await g.playDogRound(1, { positive: true, immune: null });
  await g.playDogRound(2, { positive: true, immune: null });
  const request = g.dogUse();
  await g.action(g.judge, 'record_skill_battle', { skillRequestId: request.id, gameRound: 1,
    opponentId: g.ids[1], killable: true, hasIceBlock: false, survived: true });
  assert.equal(rawMetric(g, request, 'survival').privateDependencies.coverage.terminalRound, null);
  assert.equal(template(g, request, 'survival').canConfirm, false, 'observed round 2 is not a final boundary');
  await review(g, request, 'survival', {}, g.judge, 409);
  // A runner-up death without a complete final order cannot establish the
  // still-living winner's final boundary.
  await g.action(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound: 3 });
  assert.equal(template(g, request, 'survival').canConfirm, false);
  await g.action(g.judge, 'rank', { rank: 2, playerId: g.ids[1] });
  assert.equal(template(g, request, 'survival').canConfirm, false, 'a partial rank table cannot establish the winner\'s full-game terminal');
  await judgeFinalOrder(g, 3);
  assert.equal(g.liveScore(0).skillScore, 1);
  const current = template(g, request, 'survival');
  assert.equal(current.canConfirm, true); assert.equal(current.throughRound, 3);
  assert.equal(current.confirmed, false, 'one positive report never implies complete coverage');
  assert.equal(metric(g, request, 'survival').verdict.state, 'pending_evidence');
  assert.equal(rawMetric(g, request, 'survival').verdict.window.throughRound, 3);
  const raw = structuredClone(rawMetric(g, request, 'survival'));
  const before = canonical(g);
  await review(g, request, 'survival', { throughRound: 2 }, g.judge, 409);
  await review(g, request, 'survival', { noTrigger: false });
  assert.deepEqual(canonical(g), before);
  assert.deepEqual(rawMetric(g, request, 'survival'), raw, 'human terminal never edits raw proof');
  assert.equal(metric(g, request, 'survival').authority, 'human');
  assert.equal(metric(g, request, 'survival').verdict.window.throughRound, 3);
  assert.equal(g.reports().length, 1, 'unobserved rounds receive no fabricated survival reports');
  assert.equal(g.room().current.ingestCombatLedger.proof.ruleTerminalRound, 3,
    'existing proof derives its cached rule terminal from canonical finishedGameRoundFor');
  assert(!g.combatFrames.flatMap(frame => frame.frame.events).some(event => event.kind === 'game_ended'
    || event.payload?.boundary === 'game_end'));
  await g.restart();
  assert.equal(template(g, g.dogUse(), 'survival').confirmed, true);
  const history = await g.finalize({ expected: { 0: 1 } });
  assert.equal(history.results.find(row => row.playerId === g.ids[0]).skillScore, 1);
});

test('G1 actual subject death bounds its human window without assuming a final game round', async t => {
  const g = await dogHttpFixture(t);
  await g.playDogRound(1, { positive: true, immune: null });
  await g.playDogRound(4, { positive: true, immune: null });
  const request = g.dogUse();
  await g.action(g.judge, 'set_elimination_round', { playerId: g.ids[0], gameRound: 2 });
  assert.equal(g.room().current.rankings.filter(Boolean).length, 0);
  const current = template(g, request, 'survival');
  assert.equal(current.canConfirm, true); assert.equal(current.throughRound, 2);
  await review(g, request, 'survival', { throughRound: 4 }, g.judge, 409);
  await review(g, request, 'survival', { noTrigger: true });
  assert.equal(metric(g, request, 'survival').authority, 'human');
  assert.equal(metric(g, request, 'survival').verdict.window.throughRound, 2);
  assert.equal(rawMetric(g, request, 'survival').privateDependencies.coverage.terminalRound, null);
  assert.equal(rawMetric(g, request, 'survival').verdict.window.throughRound, 4);
});

test('G1 canonical final-boundary correction and restoration permanently retire old full-window confirmation', async t => {
  const g = await dogHttpFixture(t);
  await g.playDogRound(1, { positive: true, immune: null });
  const request = g.dogUse();
  await judgeFinalOrder(g, 2);
  await review(g, request, 'survival', { noTrigger: true });
  const savedId = g.room().current.ingestCombatLedger.manualScopeConfirmations[`${request.id}:survival`].id;
  await g.action(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound: 3 });
  assert.equal(template(g, request, 'survival').throughRound, 3);
  assert.equal(template(g, request, 'survival').confirmed, false);
  await g.action(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound: 2 });
  assert.equal(template(g, request, 'survival').throughRound, 2);
  assert.equal(template(g, request, 'survival').confirmed, false);
  const ledger = g.room().current.ingestCombatLedger;
  assert(ledger.manualScopeConfirmations[`${request.id}:survival`].invalidatedAt);
  assert(ledger.manualScopeHistory.some(item => item.id === savedId && item.decision === 'invalidated'));
  await review(g, request, 'survival', { noTrigger: true });
  assert.notEqual(g.room().current.ingestCombatLedger.manualScopeConfirmations[`${request.id}:survival`].id, savedId);
  await g.finalize({ expected: { 0: 0 } });
});
