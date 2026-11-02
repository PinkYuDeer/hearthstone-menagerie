import test from 'node:test';
import assert from 'node:assert/strict';
import { hawkHttpFixture as fixture, hawkPenalties, hawkRecords, sendHawkPicks } from '../helpers/hawk-http-fixture.mjs';
import { finalOutcomes, prepare, confirm } from '../helpers/settlement-http-fixture.mjs';
import { hawkManualEvidenceDraft } from '../../lib/ingest-hawk-manual.mjs';
import { hawkExecutionSatisfied, hawkEvidenceBlockers } from '../../lib/ingest-hawk-ledger.mjs';
import { hawkRegistrationRequirements } from '../../lib/ingest-hawk-display.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { runtimeSkillEffect } from '../../lib/skills.mjs';

const draft = (g, index = g.target) => hawkManualEvidenceDraft(g.room(), g.hawkUse(), g.ids[index]);
const ledger = g => g.room().current.ingestHawkLedger;
const saved = g => ledger(g).registrations[`execution:${g.hawkUse().id}:${g.ids[g.target]}`];
const body = (g, extra = {}) => ({ ...draft(g), terminalOptions: undefined,
  used: 0, throughRound: 1, windowClosed: false, terminalKind: 'none',
  note: '裁判已逐轮完整核对实际作用人的主动黑赐次数和真实结束边界', ...extra });
const record = (g, payload = {}, actor = g.judge, expected = 200) =>
  g.action(actor, 'record_hawk_manual_evidence', body(g, payload), expected);
const closed = (g, used, throughRound = 3) => record(g, {
  used, throughRound, windowClosed: true, terminalKind: 'player_eliminated',
});
async function terminalWithGap(g, round = 5, death = 3) {
  await g.playRound(2, { gap: [g.target] });
  await g.through(round);
  await finalOutcomes(g, { round, deaths: { [g.target]: death } });
  assert.equal(hawkExecutionSatisfied(g.room(), g.hawkUse()), false);
}
async function outsider(g, name = 'ManualHawkOutsider#2026') {
  const response = await fetch(`${g.websiteOrigin}/api/session`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, role: 'judge' }) });
  assert.equal(response.status, 201); return response.json();
}

for (const used of [0, 1, 2]) test(`G1 Hawk manual ${used} choices closes missing actual window and archives real scores once`, async t => {
  const g = await fixture(t); await terminalWithGap(g);
  assert.equal(hawkEvidenceBlockers(g.room()).length, 1);
  const payload = body(g, { used, throughRound: 3, windowClosed: true, terminalKind: 'player_eliminated' });
  await g.action(g.judge, 'record_hawk_manual_evidence', payload);
  assert.equal(hawkExecutionSatisfied(g.room(), g.hawkUse()), true);
  assert.equal(hawkEvidenceBlockers(g.room()).length, 0);
  assert.equal(saved(g).authority, 'human'); assert.equal(hawkRecords(g)[0].source, 'judge');
  assert.equal(hawkRecords(g)[0].details.used, used);
  assert.equal(g.hawkUse().collaboration.completedAt, null);
  const before = structuredClone(saved(g)), records = structuredClone(hawkRecords(g));
  await g.action(g.judge, 'record_hawk_manual_evidence', payload);
  assert.deepEqual(saved(g), before); assert.deepEqual(hawkRecords(g), records);
  await g.restart(); await g.drain();
  assert.equal(hawkExecutionSatisfied(g.room(), g.hawkUse()), true);
  await g.acknowledge(); await prepare(g); const history = await confirm(g);
  const actual = history.results.find(item => item.playerId === g.ids[g.target]);
  assert.deepEqual([actual.baseScore, actual.skillScore, actual.penaltyScore, actual.finalScore], [5, 0, 0, 5]);
  assert.equal(history.formalExecutionEvidence.filter(item => item.requestId === g.hawkUse().id).length, 1);
  assert.equal(history.formalExecutionEvidence.find(item => item.requestId === g.hawkUse().id).details.windowClosed, true);
});

test('G1 Hawk requires real finite boundary and exact current scope; four viewers cannot acquire judge authority', async t => {
  const g = await fixture(t), intruder = await outsider(g), before = structuredClone(g.room());
  for (const actor of [g.actors[g.owner], g.actors[g.target], intruder]) await record(g, {}, actor, 403);
  assert.deepEqual(g.room(), before);
  for (const used of [0, 1, 2]) await record(g, { used }, g.judge, 409);
  await record(g, { windowClosed: true, terminalKind: 'game_ended' }, g.judge, 409);
  for (let rank = 8; rank >= 2; rank--) await g.action(g.judge, 'rank', { rank, playerId: g.ids[rank - 1] });
  assert.equal(g.room().current.rankings.filter(Boolean).length, 8);
  await record(g, { windowClosed: true, terminalKind: 'game_ended' }, g.judge, 409);
  const old = body(g, { used: 3, thirdChoiceRound: 1 });
  await g.playRound(2, { gap: [g.target] });
  await g.action(g.judge, 'record_hawk_manual_evidence', old, 409);
  await record(g, { fromRound: 2, throughRound: 2, used: 3, thirdChoiceRound: 2 }, g.judge, 409);
  await record(g, { playerId: g.ids[1], used: 3, thirdChoiceRound: 1 }, g.judge, 409);
  await record(g, { requestId: 'another-game-request', used: 3, thirdChoiceRound: 1 }, g.judge, 409);
  await record(g, { used: 3, thirdChoiceRound: 1, selected: ['private-payload-injection'] }, g.judge, 400);
  await record(g, { used: 3, thirdChoiceRound: 0 }, g.judge, 400);
  await record(g, { used: 3, throughRound: 2, thirdChoiceRound: 3 }, g.judge, 400);
  assert.equal(hawkPenalties(g).length, 0); assert.equal(hawkRecords(g).length, 0);
});

test('G1 Hawk over-limit evidence penalizes at actual third-choice round immediately, then closes and archives -3 once', async t => {
  const g = await fixture(t); await g.playRound(2, { gap: [g.target] }); await g.through(3);
  const early = body(g, { used: 3, throughRound: 3, thirdChoiceRound: 2 });
  await g.action(g.judge, 'record_hawk_manual_evidence', early);
  assert.equal(hawkPenalties(g).length, 1); assert.equal(hawkPenalties(g)[0].gameRound, 2);
  assert.equal(hawkRecords(g)[0].gameRound, 2); assert.equal(hawkRecords(g)[0].verdict, 'violation');
  assert.equal(hawkExecutionSatisfied(g.room(), g.hawkUse()), false);
  await g.action(g.judge, 'finish_game', {}, 409);
  await g.action(g.judge, 'record_hawk_manual_evidence', early);
  assert.equal(saved(g).manualRevision, 1); assert.equal(hawkPenalties(g).length, 1);
  await g.through(5); await finalOutcomes(g, { round: 5, deaths: { [g.target]: 3 } });
  await record(g, { used: 4, throughRound: 3, thirdChoiceRound: 2,
    windowClosed: true, terminalKind: 'player_eliminated' });
  assert.equal(hawkExecutionSatisfied(g.room(), g.hawkUse()), true);
  await g.restart(); await g.drain(); assert.equal(hawkPenalties(g).length, 1);
  await g.acknowledge(); const history = await confirm(g);
  assert.equal(history.results.find(item => item.playerId === g.ids[g.target]).penaltyScore, -3);
  assert.equal(history.formalExecutionPenalties.filter(item => item.active).length, 1);
  assert.equal(history.skills.find(item => item.id === g.hawkUse().id).collaboration.completedAt, null);
});

test('G1 Hawk winner can close only against complete real game ending, never beyond earliest terminal', async t => {
  const g = await fixture(t); await g.playRound(2, { gap: [g.target] }); await g.through(3);
  const order = [...g.ids]; [order[0], order[g.target]] = [order[g.target], order[0]];
  await finalOutcomes(g, { order, round: 3 });
  assert.deepEqual(draft(g).terminalOptions, [{ kind: 'game_ended', throughRound: 3 }]);
  await record(g, { used: 2, throughRound: 4, windowClosed: true, terminalKind: 'game_ended' }, g.judge, 409);
  await record(g, { used: 2, throughRound: 3, windowClosed: true, terminalKind: 'game_ended' });
  assert.equal(hawkExecutionSatisfied(g.room(), g.hawkUse()), true);
  await g.acknowledge(); const history = await confirm(g);
  assert.equal(history.results.find(item => item.playerId === g.ids[g.target]).baseScore, 9);
});

test('G1 Hawk real terminal correction invalidates human verdict and old digest before accepting corrected actual count', async t => {
  const g = await fixture(t); await terminalWithGap(g);
  const payload = body(g, { used: 3, throughRound: 3, thirdChoiceRound: 3,
    windowClosed: true, terminalKind: 'player_eliminated' });
  await g.action(g.judge, 'record_hawk_manual_evidence', payload);
  assert.equal(hawkPenalties(g).length, 1);
  await g.action(g.judge, 'set_elimination_round', { playerId: g.ids[g.target], gameRound: 2 });
  assert.equal(hawkPenalties(g).length, 0); assert.equal(saved(g).status, 'suspended');
  assert.equal(hawkRecords(g)[0].verdict, 'conflict');
  await g.action(g.judge, 'record_hawk_manual_evidence', payload, 409);
  const review = g.room().current.ingestSettlementReviews.find(item => item.status === 'pending'
    && item.requirement === 'elimination_round' && item.playerId === g.ids[g.target]);
  assert.ok(review);
  await g.action(g.judge, 'review_ingest_settlement', { reviewId: review.id, digest: review.digest,
    decision: 'keep', note: '已核对实际淘汰在第 2 回合，保留人工更正' });
  await closed(g, 2, 2);
  assert.equal(hawkExecutionSatisfied(g.room(), g.hawkUse()), true);
  assert.equal(hawkPenalties(g).length, 0); assert.equal(hawkRecords(g)[0].verdict, 'satisfied');
  await g.acknowledge(); const history = await confirm(g);
  assert.equal(history.results.find(item => item.playerId === g.ids[g.target]).penaltyScore, 0);
});

test('G1 Hawk correcting actual third-choice timing updates the existing unique real penalty', async t => {
  const g = await fixture(t); await g.through(3);
  await record(g, { used: 3, throughRound: 3, thirdChoiceRound: 2 });
  const id = hawkPenalties(g)[0].id;
  await record(g, { used: 3, throughRound: 3, thirdChoiceRound: 3,
    note: '复核实际第 3 次主动黑赐为第 3 回合，更正回合并保留真实违规次数' });
  assert.equal(hawkRecords(g)[0].gameRound, 3);
  assert.equal(hawkPenalties(g).length, 1); assert.equal(hawkPenalties(g)[0].id, id);
  assert.equal(hawkPenalties(g)[0].gameRound, 3);
});

for (const mode of ['parrot', 'god', 'god-parrot']) test(`G1 ${mode} Hawk manual evidence uses its own activation and actual start then archives -3`, async t => {
  const g = await fixture(t, { mode }), fromRound = mode.startsWith('god') ? 9 : 1;
  await g.playRound(fromRound, { gap: [g.target] }); await g.through(fromRound + 1);
  assert.equal(draft(g).fromRound, fromRound);
  if (fromRound > 1) await record(g, { fromRound: 1, throughRound: fromRound + 1,
    used: 3, thirdChoiceRound: fromRound }, g.judge, 409);
  await record(g, { used: 3, throughRound: fromRound + 1, thirdChoiceRound: fromRound });
  assert.equal(hawkPenalties(g).length, 1); assert.equal(hawkPenalties(g)[0].gameRound, fromRound);
  await finalOutcomes(g, { round: fromRound + 1, deaths: { [g.target]: fromRound + 1 } });
  await record(g, { used: 3, throughRound: fromRound + 1, thirdChoiceRound: fromRound,
    windowClosed: true, terminalKind: 'player_eliminated' });
  await g.acknowledge(); const history = await confirm(g);
  assert.equal(history.results.find(item => item.playerId === g.ids[g.target]).penaltyScore, -3);
  assert.equal(history.formalExecutionEvidence.filter(item => item.requestId === g.hawkUse().id).length, 1);
  assert.equal(history.formalExecutionEvidence.some(item => history.skills.some(request =>
    request.kind === 'copy' && request.id === item.requestId)), false);
});

test('G1 reflected Hawk manual proof follows actual subject and rejects original armor target', async t => {
  const g = await fixture(t, { roles: ['苍鹰', '臭鼬', '小猫', '兔子', '狐狸', '狮子', '猫头鹰', '蝮蛇'],
    declarations: ids => [{ index: 1, payload: { targetId: ids[3] } }] });
  assert.equal(draft(g), null); g.target = 0;
  await g.playRound(2, { gap: [g.target] }); await g.through(5);
  const order = [...g.ids]; [order[0], order[4]] = [order[4], order[0]];
  await finalOutcomes(g, { round: 5, order, deaths: { [g.target]: 3 } });
  await record(g, { playerId: g.ids[3], used: 3, throughRound: 3,
    thirdChoiceRound: 3, windowClosed: true, terminalKind: 'player_eliminated' }, g.judge, 409);
  await record(g, { used: 3, throughRound: 3, thirdChoiceRound: 3,
    windowClosed: true, terminalKind: 'player_eliminated' });
  assert.equal(hawkPenalties(g)[0].playerId, g.ids[0]);
  await g.acknowledge(); const history = await confirm(g);
  assert.equal(history.results.find(item => item.playerId === g.ids[0]).penaltyScore, -3);
  assert.equal(history.results.find(item => item.playerId === g.ids[1]).skillScore, 0);
});

test('G1 Hawk missing initial armor uses genuine participant submission and judge approval before manual execution', async t => {
  const g = await fixture(t, { start: false });
  await g.action(g.judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(g.room()).waitingIds });
  assert.equal(g.hawkUse().payload.awaitingArmor, true);
  const requirements = hawkRegistrationRequirements(g.room());
  assert.equal(requirements.find(item => item.skillRequestId === g.hawkUse().id).registrationForms[0].actionType, 'declare_hawk_armor');
  const initialArmorByPlayer = Object.fromEntries(g.ids.map((id, index) => [id, g.armor[index]]));
  const payload = { requestId: g.hawkUse().id, payload: { initialArmorByPlayer } };
  await g.action(g.actors[1], 'declare_hawk_armor', payload, 403);
  await g.action(g.actors[g.owner], 'declare_hawk_armor', payload);
  assert.equal(g.hawkUse().status, 'pending'); assert.equal(g.hawkUse().resolvedAt, null);
  assert.equal(draft(g), null); assert.equal(hawkPenalties(g).length, 0);
  await g.approve();
  assert.equal(g.hawkUse().status, 'approved'); assert.equal(g.hawkUse().ingestHawkArmorAuthority, 'human');
  assert.deepEqual(runtimeSkillEffect(g.room(), g.hawkUse()).targetIds, [g.ids[g.target]]);
  await g.action(g.judge, 'set_elimination_round', { playerId: g.ids[g.target], gameRound: 3 });
  await closed(g, 1);
  assert.equal(hawkExecutionSatisfied(g.room(), g.hawkUse()), true);
  assert.equal(hawkRecords(g)[0].source, 'judge');
  assert.equal(g.hawkUse().collaboration.completedAt, null);
});

test('G1 Hawk manual human evidence survives unrelated capture packets while source-local values cannot replace it', async t => {
  const g = await fixture(t); await terminalWithGap(g); await closed(g, 1);
  const current = structuredClone(saved(g));
  const frames = await sendHawkPicks(g, 3, [{ choiceId: 1 }, { choiceId: 2 }, { choiceId: 3 }]);
  await g.replay(frames); await g.restart(); await g.drain();
  assert.equal(hawkRecords(g)[0].details.used, 1); assert.equal(hawkRecords(g)[0].source, 'judge');
  assert.equal(hawkPenalties(g).length, 0); assert.equal(saved(g).manualRevision, current.manualRevision);
  assert.deepEqual(saved(g).manualEvidence, current.manualEvidence);
});
