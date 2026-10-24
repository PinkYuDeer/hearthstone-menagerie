import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { TournamentEngine } from '../lib/tournament.mjs';
import { createFormalAutomation } from '../lib/formal-automation.mjs';
import { setTrustedTavernRound } from './helpers/rabbit-round-fixture.mjs';

function fixture(t, roleId, { requireEvidence = false } = {}) {
  const engine = new TournamentEngine({}, { formalSettlementGuard: () => {}, autoConfirmScoreSkills: false,
    attachmentResolver: (_room, _actor, _request, ids) => ids.map(id => ({ id, mime: 'image/png', name: `${id}.png` })) });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `闭环选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(actors[0].token, { title: '无采集人工完成闭环', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (index, type, payload = {}) => engine.action(id, actors[index].token, { type, ...payload, revision: room().revision });
  actors.forEach((_, index) => act(index, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  setTrustedTavernRound(engine, id, 3);
  room().phase = 'playing';
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, index ? 5 : roleId]));
  act(0, 'request_skill', { payload: { gameRound: 2, effectiveRound: 3 } });
  const requestId = room().current.skills.find(item => item.playerId === ids[0]).id;
  room().current.skills.find(item => item.id === requestId).evidenceRequired = requireEvidence;
  assert.deepEqual(engine.acceptFormalDeclarations(id).waiting, []);
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const automation = createFormalAutomation({ engine, db, projections: () => [] });
  engine.formalSettlementGuard = current => automation.guard(current);
  const input = () => ({ roomId: id, state: { projections: [] } });
  const persist = result => { result.persistExtra(); return result; };
  const viewer = index => ({ playerId: ids[index] });
  const requirements = index => automation.visible(id, viewer(index), { projections: [] }).requirements.filter(item => item.skillRequestId === requestId);
  const pending = (index, kind) => {
    const requirement = requirements(index).find(item => item.kind === kind);
    assert.ok(requirement, `${kind} belongs to player ${index + 1}`);
    return requirement;
  };
  const complete = (index, requirement, reportType, values, extraViewer = {}) => persist(automation.complete(input(),
    { ...viewer(index), ...extraViewer }, { requirementKey: requirement.key, reportType, values, complete: true }));
  persist(automation.run(input()));
  return { engine, actors, ids, id, db, automation, input, persist, viewer, act, requirements, pending, complete, requestId,
    get room() { return room(); }, get request() { return room().current.skills.find(item => item.id === requestId); },
    acknowledgeAll() { ids.forEach((_, index) => act(index, 'acknowledge_skill_collaboration', { requestId })); },
    screenshot(index) { act(index, 'reply_skill', { requestId, attachments: [`actual-player-${index}-screen`] }); },
    execution(index) { return complete(index, pending(index, 'execution'), 'execution', { requestId, playerId: ids[index], completed: true }); },
    state() { return db.prepare('SELECT body FROM formal_automation_states WHERE room_id=? AND round_number=1').get(id)?.body; },
  };
}

function noMutation(g, action, expected) {
  const before = { engine: g.engine.serialize(), state: g.state() };
  assert.throws(action, expected);
  assert.deepEqual({ engine: g.engine.serialize(), state: g.state() }, before);
}

function finishAndReview(g) {
  g.room.current.rankings = [...g.ids];
  const result = g.persist(g.automation.run(g.input()));
  assert.deepEqual(result.output.requirements, []);
  assert.equal(g.room.phase, 'postgame');
  for (let index = 0; index < 7; index++) g.persist(g.automation.confirm(g.input(), g.viewer(index)));
  assert.equal(g.room.phase, 'postgame');
  assert.equal(g.room.rounds.length, 0);
  g.persist(g.automation.confirm(g.input(), g.viewer(7)));
  assert.equal(g.room.phase, 'finished');
  assert.equal(g.room.rounds.length, 1);
  assert.deepEqual(g.room.judges, []);
}

test('fox owner completes its missing original-round opponent through SQLite coordinator, then only target native acknowledgement clears the task', t => {
  const g = fixture(t, 10), sessions = structuredClone(g.engine.sessions);
  const requirement = g.pending(0, 'manual_fox_opponent');
  g.complete(0, requirement, 'fox_opponent', { targetId: g.ids[1], gameRound: 3 });
  assert.equal(g.request.payload.gameRound, 2);
  assert.equal(g.request.payload.effectiveRound, 3);
  assert.equal(g.request.payload.targetId, g.ids[1]);
  assert.deepEqual(g.requirements(0), []);
  const acknowledgement = g.pending(1, 'acknowledgement');
  assert.deepEqual(acknowledgement.registrationForms, []);
  assert.equal(g.request.collaboration.completedAt, null);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  const receipts = g.automation.visible(g.id, g.viewer(0)).manualReceipts;
  assert.equal(receipts.find(item => item.reportType === 'fox_opponent').source, 'manual');
  assert.equal(receipts.find(item => item.reportType === 'fox_opponent').submittedBy, g.ids[0]);
  noMutation(g, () => g.act(0, 'acknowledge_skill_collaboration', { requestId: g.requestId }), error => error.status === 403);
  noMutation(g, () => g.complete(1, acknowledgement, 'execution', { requestId: g.requestId, playerId: g.ids[1], completed: true }), /对应的补录表单/);
  g.act(1, 'acknowledge_skill_collaboration', { requestId: g.requestId });
  assert.deepEqual(g.requirements(1), []);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, [g.ids[1]]);
  assert.deepEqual(g.engine.sessions, sessions);
  finishAndReview(g);
});

test('fox coordinator rejects another participant, judge impersonation and a changed effective round before writing state', t => {
  const g = fixture(t, 10), requirement = g.pending(0, 'manual_fox_opponent');
  const values = { targetId: g.ids[1], gameRound: 3 };
  noMutation(g, () => g.complete(1, requirement, 'fox_opponent', values), error => error.status === 403);
  noMutation(g, () => g.complete(0, requirement, 'fox_opponent', values, { isJudge: true }), error => error.status === 403);
  noMutation(g, () => g.complete(0, requirement, 'fox_opponent', { ...values, gameRound: 4 }), /不能修改时机/);
  noMutation(g, () => g.complete(0, requirement, 'fox_opponent', { ...values, payload: { effectiveRound: 4 } }), /未声明字段/);
  assert.equal(g.request.payload.targetId, undefined);
  assert.equal(g.request.collaboration, undefined);
  assert.ok(g.pending(0, 'manual_fox_opponent'));
});

test('each rabbit participant completes their own real execution through SQLite coordinator and all eight review the result', t => {
  const g = fixture(t, 9, { requireEvidence: true }); g.acknowledgeAll();
  for (let index = 0; index < 8; index++) {
    g.screenshot(index);
    const result = g.execution(index);
    assert.deepEqual(g.requirements(index), []);
    assert.equal(g.request.collaboration.completedPlayerIds.length, index + 1);
    if (index < 7) {
      assert.equal(g.request.collaboration.completedAt, null);
      assert.notEqual(g.request.executionConfirmed, true);
      assert.ok(result.output.requirements.some(item => item.kind === 'execution'));
    }
  }
  assert.ok(g.request.collaboration.completedAt);
  assert.equal(g.request.executionConfirmed, true);
  const state = JSON.parse(g.state());
  const receipts = Object.values(state.resolved).filter(item => item.reportType === 'execution');
  assert.equal(receipts.length, 8);
  assert.deepEqual(receipts.map(item => item.submittedBy).sort(), [...g.ids].sort());
  finishAndReview(g);
});

test('rabbit execution cannot be delegated or completed without its own required screenshot, independent of other receipts', t => {
  const g = fixture(t, 9, { requireEvidence: true }), requirement = g.pending(1, 'execution');
  const values = { requestId: g.requestId, playerId: g.ids[1], completed: true };
  noMutation(g, () => g.complete(0, requirement, 'execution', values), error => error.status === 403);
  noMutation(g, () => g.complete(1, requirement, 'execution', values, { isJudge: true }), error => error.status === 403);
  noMutation(g, () => g.complete(1, requirement, 'execution', { ...values, playerId: g.ids[2] }), /补录确认值不符/);
  noMutation(g, () => g.complete(1, requirement, 'execution', { ...values, completed: false }), /尚未实际执行/);
  g.act(1, 'acknowledge_skill_collaboration', { requestId: g.requestId });
  noMutation(g, () => g.complete(1, requirement, 'execution', values), /请先上传该选手的合法截图/);
  noMutation(g, () => g.execution(2), /请先上传该选手的合法截图/);
  assert.deepEqual(g.request.collaboration.completedPlayerIds, []);
  assert.equal(g.request.collaboration.completedAt, null);
});

test('rabbit upgrade exception requires the actual player current screenshot independently of receipts, then preserves remaining evidence requirements', t => {
  const g = fixture(t, 9, { requireEvidence: true }), requirement = g.pending(1, 'execution');
  const values = { playerId: g.ids[1], gameRound: 3, cannotUpgrade: true, availableCoins: 0, upgradeCost: 6 };
  noMutation(g, () => g.complete(0, requirement, 'upgrade_exception', values), error => error.status === 403);
  noMutation(g, () => g.complete(1, requirement, 'upgrade_exception', values, { isJudge: true }), error => error.status === 403);
  noMutation(g, () => g.complete(1, requirement, 'upgrade_exception', { ...values, playerId: g.ids[2] }), /补录确认值不符/);
  g.act(1, 'acknowledge_skill_collaboration', { requestId: g.requestId });
  noMutation(g, () => g.complete(1, requirement, 'upgrade_exception', values), /该选手上传/);
  g.act(1, 'reply_skill', { requestId: g.requestId, note: '本回合确实无法升级' });
  noMutation(g, () => g.complete(1, requirement, 'upgrade_exception', values), /该选手上传/);
  g.screenshot(1);
  g.request.evidenceRevision = 1;
  noMutation(g, () => g.complete(1, requirement, 'upgrade_exception', values), /该选手上传/);
  g.screenshot(1);
  const result = g.complete(1, requirement, 'upgrade_exception', values);
  assert.deepEqual(g.request.collaboration.verifiedCannotUpgradePlayerIds, [g.ids[1]]);
  assert.deepEqual(g.request.collaboration.completedPlayerIds, [g.ids[1]]);
  assert.deepEqual(g.requirements(1), []);
  assert.equal(result.output.requirements.filter(item => item.kind === 'execution').length, 7);
  const receipt = g.automation.visible(g.id, g.viewer(1)).manualReceipts.find(item => item.reportType === 'upgrade_exception');
  assert.equal(receipt.source, 'manual');
  assert.equal(receipt.submittedBy, g.ids[1]);
  assert.deepEqual(receipt.values, values);
  assert.notEqual(g.request.executionConfirmed, true);
  assert.equal(g.request.collaboration.completedAt, null);
  for (let index = 0; index < 8; index++) if (index !== 1) { g.screenshot(index); g.execution(index); }
  assert.ok(g.request.collaboration.completedAt);
  finishAndReview(g);
});

test('an ordinary rabbit notice adds no completion requirement, while a voluntary screenshot opens only its real exception form', t => {
  const g = fixture(t, 9);
  assert.deepEqual(g.requirements(1), []);
  g.screenshot(1);
  const requirement = g.pending(1, 'execution');
  assert.deepEqual(requirement.registrationForms.map(form => form.reportType), ['upgrade_exception']);
  noMutation(g, () => g.complete(1, requirement, 'execution', { requestId: g.requestId, playerId: g.ids[1], completed: true }), /对应的补录表单/);
  g.room.phase = 'postgame';
  g.complete(1, requirement, 'upgrade_exception', { playerId: g.ids[1], gameRound: 3, cannotUpgrade: true, availableCoins: 0, upgradeCost: 6 });
  assert.deepEqual(g.requirements(1), []);
  assert.deepEqual(g.request.collaboration.verifiedCannotUpgradePlayerIds, [g.ids[1]]);
  assert.equal(g.request.collaboration.acknowledgedPlayerIds.includes(g.ids[1]), false, 'the exception does not manufacture a receipt');
});

test('corrected elimination or game-ending time removes an inapplicable voluntary rabbit screenshot task', t => {
  const g = fixture(t, 9); g.screenshot(1);
  assert.ok(g.pending(1, 'execution'));
  g.engine.applyCompanionAction(g.id, { type: 'set_elimination_round', playerId: g.ids[1], gameRound: 2 });
  assert.deepEqual(g.requirements(1), []);
  assert.ok(g.request.replies.some(reply => reply.playerId === g.ids[1]), 'screenshot audit remains');
  const ended = fixture(t, 9); ended.screenshot(1);
  ended.room.current.rankings = [...ended.ids];
  ended.room.current.eliminationRounds = Object.fromEntries(ended.ids.slice(1).map(id => [id, 2]));
  ended.room.phase = 'postgame';
  assert.deepEqual(ended.requirements(1), []);
});
