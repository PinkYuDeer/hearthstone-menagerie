import test from 'node:test';
import assert from 'node:assert/strict';
import { ui, actions } from '../../dist/js/tournament/runtime.js';
import { lionSurvivorTargetMarkup, submitLionSurvivorBoard } from '../../dist/js/tournament/lion-target.js';
import { formDraftKey } from '../../dist/js/tournament/form-drafts.js';
import { awaitingTargets, skillRequestComplete } from '../../dist/js/tournament/skill-workflow.js';
import { judgePendingWork, collaborationAlertMarkup } from '../../dist/js/tournament/collaboration.js';

function fixture(t, { judge = true, observer = false } = {}) {
  const oldUi = { ...ui }, oldActions = { ...actions }, calls = [], messages = [];
  t.after(() => { for (const key of Object.keys(ui)) delete ui[key]; Object.assign(ui, oldUi);
    for (const key of Object.keys(actions)) delete actions[key]; Object.assign(actions, oldActions); });
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index}`, name: `选手${index}` }));
  Object.assign(ui, { room: { id:'room',roundNumber:1,phase: 'playing', players, demo: { observer } } });
  Object.assign(actions, { isJudge: () => judge, playerName: id => players.find(player => player.id === id)?.name,
    escapeHTML: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
    act: async (...args) => { calls.push(args); return {}; }, clearFormDraft: () => {}, toast: value => messages.push(value) });
  const request = { id: 'lion1', status: 'approved', kind: 'use', lionSelection: 'last_survivor_at_recruit_start',
    lionTargetState: 'awaiting_board', payload: { gameRound: 10, effectiveRound: 11 } };
  ui.room.current={skills:[request]};
  const data = new FormData();
  for (const [index, player] of players.entries()) { data.set(`place:${player.id}`, String(index + 1)); data.set(`health:${player.id}`, String(index < 6 ? 20 - index : 0)); }
  data.set('note', '核对第11回合招募开始的游戏真实榜'); data.set('confirmed', 'on');
  return { request, data, calls, messages, form: { dataset: { request: 'lion1', round: '11', scope:'room:1', digest:'unbound:0' }, reportValidity: () => true } };
}

test('the judge supplies a complete factual board while the server selects the target', t => {
  const { request } = fixture(t), html = lionSurvivorTargetMarkup(request);
  assert.equal((html.match(/name="place:/g) ?? []).length, 8);
  assert.equal((html.match(/name="health:/g) ?? []).length, 8);
  assert.match(html, /第 11 回合招募开始时的真实榜/);
  assert.match(html, /实际执行另行确认/); assert.doesNotMatch(html, /name="targetId"/);
});

test('lion board drafts are isolated by request, room attempt, effect round and current evidence', () => {
  const key = dataset => formDraftKey({ dataset, matches: selector => selector === '.lion-survivor-board-form' });
  const data = { request: 'lion1', scope: 'room:1', round: '11', digest: 'current' }, original = key(data);
  for (const [field, value] of Object.entries({ request: 'lion2', scope: 'room:2', round: '12', digest: 'changed' }))
    assert.notEqual(key({ ...data, [field]: value }), original);
  assert.equal(key({ ...data }), original, 'same semantic evidence preserves a partially entered board');
});
test('owners and read-only demo observers see the state without a judge form', t => {
  const { request } = fixture(t, { judge: false });
  request.lionTargetId = 'p5'; request.lionTargetState = 'bound';
  assert.match(lionSurvivorTargetMarkup(request), /生效回合存活末位：选手5/);
  assert.doesNotMatch(lionSurvivorTargetMarkup(request), /<form/);
  actions.isJudge = () => true; ui.room.demo.observer = true;
  assert.doesNotMatch(lionSurvivorTargetMarkup(request), /<form/);
  ui.room.demo = { mode: 'auto', observer: { view: 'judge' } };
  assert.doesNotMatch(lionSurvivorTargetMarkup(request), /<form/);
  ui.room.demo = { mode: 'test', observer: { view: 'judge' } };
  assert.match(lionSurvivorTargetMarkup(request), /lion-survivor-board-form/);
});

test('waiting lion boards use their own judge reminder and never offer the poison target action', t => {
  const { request } = fixture(t);
  Object.assign(request, { roleId: 1, playerId: 'p0', executionStatus: 'awaiting_target' });
  Object.assign(ui.room, { workflowVersion: 2, roundNumber: 1, current: { skills: [request], rankings: [], god: null } });
  Object.assign(actions, { pendingSkills: () => [], collaborationMissing: () => [], evidenceMissing: () => [],
    missingEliminationPlayers: () => [], isGodSkill: () => false, awaitingTargets, judgePendingWork,
    judgeWorkKnown: () => false, isArmorRequest: () => false });
  assert.deepEqual(awaitingTargets(), []);
  assert.equal(skillRequestComplete(request), false);
  const work = judgePendingWork(); assert.equal(work.total, 1); assert.equal(work.lions[0].id, request.id);
  const html = collaborationAlertMarkup();
  assert.match(html, /狮子生效榜待核对/); assert.match(html, /href="#skill-request-lion1"/);
  assert.doesNotMatch(html, /毒液|confirm-viper-target/);
  request.lionTargetState = 'conflict'; assert.equal(skillRequestComplete(request), false);
  request.lionTargetState = 'not_applicable'; request.executionStatus = 'ineffective'; assert.equal(skillRequestComplete(request), true);
});
test('historical declarations and rounds which never occurred have no new board form', t => {
  const { request } = fixture(t);
  assert.equal(lionSurvivorTargetMarkup({ ...request, lionSelection: undefined }), '');
  request.lionTargetState = 'not_applicable';
  assert.match(lionSurvivorTargetMarkup(request), /本局结束前未到生效回合/);
  assert.doesNotMatch(lionSurvivorTargetMarkup(request), /<form/);
});
test('board submission sends all eight observations and a real confirmation, with no target or provenance injection', async t => {
  const { data, form, calls } = fixture(t); await submitLionSurvivorBoard(form, data);
  assert.equal(calls.length, 1); assert.equal(calls[0][0], 'record_lion_survivor_board');
  const payload = calls[0][1]; assert.equal(payload.gameRound, 11); assert.equal(payload.confirmed, true);
  assert.deepEqual(payload.players[7], { playerId: 'p7', place: 8, health: 0 });
  assert.equal(payload.players.length, 8);
  for (const key of ['targetId', 'source', 'selection', 'evidenceDigest']) assert.equal(Object.hasOwn(payload, key), false);
});
test('missing life is unknown rather than zero, and duplicate ranks cannot be submitted', async t => {
  const { data, form, calls } = fixture(t); data.delete('health:p7');
  await submitLionSurvivorBoard(form, data); assert.equal(calls.length, 0);
  data.set('health:p7', '0'); data.set('place:p7', '7');
  await submitLionSurvivorBoard(form, data); assert.equal(calls.length, 0);
});
test('a retained old form cannot overwrite changed evidence, declaration, scope or effect round', async t => {
  const {request,data,form,calls,messages}=fixture(t);
  request.lionEvidenceDigest='changed';await submitLionSurvivorBoard(form,data);assert.equal(calls.length,0);
  delete request.lionEvidenceDigest;request.payload.effectiveRound=12;await submitLionSurvivorBoard(form,data);assert.equal(calls.length,0);
  request.payload.effectiveRound=11;ui.room.roundNumber=2;await submitLionSurvivorBoard(form,data);assert.equal(calls.length,0);
  ui.room.roundNumber=1;ui.room.current.skills=[];await submitLionSurvivorBoard(form,data);assert.equal(calls.length,0);
  assert.equal(messages.length,4);
});
test('a non-judge, missing confirmation, or invalid form sends no board', async t => {
  const { data, form, calls } = fixture(t, { judge: false });
  await submitLionSurvivorBoard(form, data); actions.isJudge = () => true;
  data.delete('confirmed'); await submitLionSurvivorBoard(form, data); data.set('confirmed', 'on');
  await submitLionSurvivorBoard({ ...form, reportValidity: () => false }, data); assert.equal(calls.length, 0);
});
