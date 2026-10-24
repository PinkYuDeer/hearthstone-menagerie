import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { calcSettlement, runtimeSkillEffect, skillNotices } from '../lib/skills.mjs';

function fixture() {
  const options = { formalSettlementGuard: () => {}, autoConfirmScoreSkills: false };
  const engine = new TournamentEngine({}, options);
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `Fox${index + 1}#100${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(actors[0].token, { title: '狐狸生命周期', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (index, type, payload = {}, authority) => engine.action(roomId, actors[index].token,
    { type, ...payload, revision: room().revision }, authority);
  actors.forEach((_, index) => act(index, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().phase = 'playing';
  room().current.picks = Object.fromEntries(ids.map((id, index) => [id, index ? 3 : 10]));
  act(0, 'request_skill', { payload: { gameRound: 2, effectiveRound: 3 } });
  const requestId = room().current.skills.find(request => request.playerId === ids[0]).id;
  assert.deepEqual(engine.acceptFormalDeclarations(roomId).waiting, []);
  const internal = (type, payload = {}) => engine.applyCompanionAction(roomId, { type, requestId, ...payload });
  return { engine, options, actors, roomId, ids, act, internal, requestId,
    get room() { return room(); }, get request() { return room().current.skills.find(request => request.id === requestId); } };
}

function clock(g, gameRound, phase = 'recruit') {
  const projection = { roomId: g.roomId, roundNumber: g.room.roundNumber, ownerPlayerId: g.ids[0],
    localGamePlayerId: 1, boundSessionId: 'fox-clock', identity: { status: 'verified' }, bindings: { 1: g.ids[0] },
    _journal: [{ factId: `clock-${gameRound}-${phase}`, kind: 'player_snapshot', payload: {
      kind: 'player_snapshot', sequence: 1, sessionId: 'fox-clock', gameRound, phase, historical: false,
      data: { round: gameRound, boundary: 'round_start' },
    } }] };
  g.engine.formalGameProjections = id => id === g.roomId ? [projection] : [];
  return projection;
}
const bind = (g, requestId = g.requestId, targetId = g.ids[1]) => g.internal('bind_formal_fox_opponent', {
  requestId, targetId, gameRound: 3, source: 'companion', evidenceFactIds: ['pairing-proof'],
});
const evidence = (g, { requestId = g.requestId, playerId = g.ids[1], gameRound = 3, observedCount = 7,
  verdict = observedCount > 6 ? 'violation' : 'satisfied', ...extra } = {}) => g.internal('record_formal_execution_evidence', {
  requestId, playerId, gameRound, requirement: 'maximum_six_minions', verdict,
  details: { observedCount, windowClosed: true }, ...extra,
});
const close = g => g.internal('close_formal_fox_window', { gameRound: 4 });
const unchangedFailure = (g, action, expected) => {
  const before = g.engine.serialize(); assert.throws(action, expected); assert.deepEqual(g.engine.serialize(), before);
};
function completeRankings(g) {
  g.room.current.rankings = [...g.ids];
  g.room.current.eliminationRounds = Object.fromEntries(g.ids.slice(1).map(id => [id, 10]));
}

test('fox accepts declaration, binds at next recruit, judges opening combat and closes at the following recruit without invented receipts', () => {
  const g = fixture(), declaration = structuredClone(g.request.payload);
  assert.equal(g.request.collaboration, undefined);
  clock(g, 2); unchangedFailure(g, () => bind(g), /不能提前绑定/);
  clock(g, 3); bind(g);
  assert.equal(g.request.payload.gameRound, declaration.gameRound);
  assert.equal(g.request.payload.effectiveRound, declaration.effectiveRound);
  assert.equal(g.request.foxWindow.effectRound, 3);
  assert.equal(g.request.foxWindow.closeRound, 4);
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[1]]);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).activeTargetIds, [g.ids[1]]);
  evidence(g);
  assert.equal(g.room.current.formalExecutionPenalties.length, 1);
  assert.equal(g.room.current.formalExecutionPenalties[0].delta, -3);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  clock(g, 3, 'combat'); unchangedFailure(g, () => close(g), /不能提前结束/);
  clock(g, 4); close(g);
  assert.ok(g.request.foxWindow.closedAt);
  assert.equal(g.request.executionStatus, 'window_closed');
  assert.ok(g.request.collaboration.closedAt);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  assert.equal(g.request.collaboration.completedAt, null);
  const effect = runtimeSkillEffect(g.room, g.request);
  assert.equal(effect.windowClosed, true);
  assert.deepEqual(effect.targetIds, [g.ids[1]], 'historical targets remain available for evidence replay');
  assert.deepEqual(effect.activeTargetIds, []);
  assert.equal(skillNotices(g.room).some(notice => notice.requestId === g.requestId), false);
  assert.equal(g.room.current.notices.some(notice => notice.requestId === g.requestId), false);
  unchangedFailure(g, () => g.act(1, 'acknowledge_skill_collaboration', { requestId: g.requestId }), /通知窗口已经结束/);
  unchangedFailure(g, () => g.act(0, 'confirm_skill_notification', { requestId: g.requestId, allPlayersInformed: true }), /通知窗口已经结束/);
  unchangedFailure(g, () => g.internal('complete_skill_collaboration'), /通知窗口已经结束/);
  const before = g.engine.serialize(); close(g); assert.deepEqual(g.engine.serialize(), before);
  evidence(g);
  assert.equal(g.room.current.formalExecutionPenalties.length, 1);
});

test('a complete legal opening board records satisfaction and never adds a penalty', () => {
  for (const observedCount of [0, 6]) {
    const g = fixture(); clock(g, 3); bind(g); evidence(g, { observedCount });
    assert.equal(g.room.current.formalExecutionEvidence[0].verdict, 'satisfied');
    assert.equal(g.room.current.formalExecutionPenalties, undefined);
  }
});

test('fox closes at a proven natural game end in its effective round without waiting for another recruit', () => {
  const g = fixture();clock(g,3);bind(g);evidence(g);
  clock(g,3,'complete');close(g);
  assert.equal(g.request.foxWindow.endedWithGame,true);
  assert.ok(g.request.foxWindow.closedAt);
  assert.deepEqual(runtimeSkillEffect(g.room,g.request).activeTargetIds,[]);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds,[]);
  const saved=g.engine.serialize();close(g);assert.deepEqual(g.engine.serialize(),saved);
});

test('deduplication merges request sources for one actual violation and replay never revives a revoked penalty', () => {
  const g = fixture(); clock(g, 3); bind(g); evidence(g);
  g.room.current.picks[g.ids[2]] = 10;
  g.act(2, 'request_skill', { payload: { gameRound: 2, effectiveRound: 3 } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []);
  const other = g.room.current.skills.find(request => request.playerId === g.ids[2]);
  bind(g, other.id); evidence(g, { requestId: other.id });
  assert.equal(g.room.current.formalExecutionPenalties.length, 1);
  const penalty = g.room.current.formalExecutionPenalties[0];
  assert.deepEqual(penalty.sourceRequestIds.sort(), [g.requestId, other.id].sort());
  g.engine.applyCompanionAction(g.roomId, { type: 'review_formal_fox_penalty', penaltyId: penalty.id, active: false, note: '裁判撤销误判' });
  evidence(g); evidence(g, { requestId: other.id });
  assert.equal(g.room.current.formalExecutionPenalties[0].active, false);
  assert.equal(g.room.current.formalExecutionPenalties[0].reviews.length, 1);
  assert.equal(g.room.current.formalExecutionEvidence.length, 2);
});

test('fox penalties leave judge adjustments intact and bypass turtle, bear, and skunk score transformations', () => {
  const g = fixture(); clock(g, 3); bind(g); evidence(g); completeRankings(g);
  g.room.current.adjustments[g.ids[1]] = 5;
  // These later protections cannot erase an earlier, confirmed rule penalty.
  g.room.current.picks[g.ids[1]] = 5;
  g.room.current.picks[g.ids[2]] = 12;
  g.room.current.skills.push({ id: 'turtle', playerId: g.ids[1], roleId: 5, kind: 'use', status: 'approved', payload: {} },
    { id: 'skunk', playerId: g.ids[2], roleId: 12, kind: 'use', status: 'approved', payload: { targetId: g.ids[1] } });
  const score = () => calcSettlement(g.room).results.find(result => result.playerId === g.ids[1]);
  assert.equal(score().penaltyScore, -3);
  assert.equal(score().adjustment, 5);
  assert.equal(score().skillScore, 0);
  assert.equal(score().finalScore, 7 + 5 - 3);
  assert.equal(g.room.current.adjustments[g.ids[1]], 5);
  assert.equal(calcSettlement(g.room).results.find(result => result.playerId === g.ids[2]).skillScore, 0);
  g.room.current.skills.pop(); g.room.current.skills.pop();
  g.room.current.picks[g.ids[1]] = 11;
  g.room.current.skills.push({ id: 'bear', playerId: g.ids[1], roleId: 11, kind: 'use', status: 'approved', payload: {} });
  assert.equal(score().penaltyScore, -3);
});

test('judges revoke and restore penalties with audit while players and malformed reviews fail atomically', () => {
  const g = fixture(); clock(g, 3); bind(g); evidence(g); completeRankings(g);
  const penaltyId = g.room.current.formalExecutionPenalties[0].id;
  const review = (active, note) => g.engine.applyCompanionAction(g.roomId, { type: 'review_formal_fox_penalty', penaltyId, active, note });
  unchangedFailure(g, () => g.act(1, 'review_formal_fox_penalty', { penaltyId, active: false, note: '撤销' }), error => error.status === 403);
  for (const [active, note] of [[false, ''], [false, ' '], ['false', '复核']]) unchangedFailure(g, () => review(active, note));
  review(false, '撤销错误识别');
  assert.equal(calcSettlement(g.room).results.find(result => result.playerId === g.ids[1]).penaltyScore, 0);
  const before = g.engine.serialize(); review(false, '撤销错误识别'); assert.deepEqual(g.engine.serialize(), before);
  review(true, '重看完整开战证据后恢复');
  const penalty = g.room.current.formalExecutionPenalties[0];
  assert.equal(penalty.active, true); assert.equal(penalty.reviews.length, 2);
  assert.deepEqual(penalty.reviews.map(review => review.active), [false, true]);
  assert.equal(calcSettlement(g.room).results.find(result => result.playerId === g.ids[1]).penaltyScore, -3);
});

test('missing or contradictory board counts, wrong windows and wrong recipients never create a penalty', () => {
  const g = fixture(); clock(g, 3); bind(g);
  for (const payload of [{ gameRound: 2 }, { gameRound: 4 }, { playerId: g.ids[2] },
    { observedCount: 6, verdict: 'violation' }, { observedCount: 7, verdict: 'satisfied' },
    { observedCount: -1 }, { observedCount: 7.5 }, { details: { observedCount: 7 } },
    { details: { observedCount: 7, windowClosed: false } }]) unchangedFailure(g, () => evidence(g, payload));
  assert.equal(g.room.current.formalExecutionPenalties, undefined);
  for (const gameRound of [3, 5, '4']) unchangedFailure(g, () => g.internal('close_formal_fox_window', { gameRound }));
  const data = { requestId: g.requestId, gameRound: 4 };
  for (const authority of [undefined, 'companion authority', Symbol('companion authority'), { internal: true }]) {
    unchangedFailure(g, () => g.act(0, 'close_formal_fox_window', data, authority), error => error.status === 403);
  }
});

test('parrot and symbiotic fox binding use their own real subject and the same bounded lifecycle', () => {
  const g = fixture();
  g.room.current.picks[g.ids[2]] = 7; g.room.phase = 'pregame';
  g.act(2, 'request_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []);
  g.room.phase = 'playing';
  g.act(2, 'request_skill', { payload: { mode: 'use', gameRound: 2, effectiveRound: 3 } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []);
  const parrot = g.room.current.skills.find(request => request.playerId === g.ids[2] && request.kind !== 'copy');
  clock(g, 3); bind(g, parrot.id);
  assert.equal(runtimeSkillEffect(g.room, g.room.current.skills.find(request => request.id === parrot.id)).sourceId, g.ids[2]);
  const h = fixture(), god = { ...structuredClone(h.request), id: 'god-fox', actorType: 'god', ownerId: h.room.god.id,
    playerId: h.ids[3], roleId: 10, payload: { gameRound: 9, effectiveRound: 10 } };
  h.room.current.skills = [god]; h.room.current.picks[h.ids[0]] = 3;
  Object.assign(h.room.current.god, { borrowedRoleId: 10, boundPlayerId: h.ids[3], effectStartRound: 9 });
  clock(h, 10);
  h.internal('bind_formal_fox_opponent', { requestId: god.id, targetId: h.ids[1], gameRound: 10 });
  const bound = h.room.current.skills.find(request => request.id === god.id);
  assert.equal(runtimeSkillEffect(h.room, bound).sourceId, h.ids[3]);
  assert.deepEqual(bound.collaboration.playerIds, [h.ids[1]]);
  assert.deepEqual(bound.collaboration.acknowledgedPlayerIds, []);
  clock(h, 11); h.internal('close_formal_fox_window', { requestId: god.id, gameRound: 11 });
  assert.equal(runtimeSkillEffect(h.room, h.room.current.skills.find(request => request.id === god.id)).windowClosed, true);
});

test('penalty state and closed notifications survive restore and commit to player, symbiosis and historical totals', () => {
  const g = fixture(); clock(g, 3); bind(g); evidence(g); clock(g, 4); close(g); completeRankings(g);
  const judge = g.engine.createSession({ name: '正式狐狸复核裁判', role: 'judge' });
  g.room.judges.push({ id: 'fox-judge', name: judge.name });
  g.room.god.automatic = false; g.room.god.name = judge.name;
  Object.assign(g.room.current.god, { boundPlayerId: g.ids[1], borrowedRoleId: null, effectStartRound: 9 });
  g.room.current.adjustments[g.ids[1]] = 2; g.room.phase = 'settlement';
  const saved = g.engine.serialize(), untouched = structuredClone(saved);
  const restored = new TournamentEngine(saved, g.options);
  assert.deepEqual(saved, untouched);
  const request = restored.getPrivateRoom(g.roomId).current.skills.find(request => request.id === g.requestId);
  assert.deepEqual(request.collaboration.acknowledgedPlayerIds, []);
  assert.equal(runtimeSkillEffect(restored.getPrivateRoom(g.roomId), request).windowClosed, true);
  restored.applyCompanionAction(g.roomId, { type: 'confirm_settlement' });
  const resultRoom = restored.getPrivateRoom(g.roomId), historical = resultRoom.rounds[0];
  const result = historical.results.find(result => result.playerId === g.ids[1]);
  assert.equal(result.adjustment, 2); assert.equal(result.penaltyScore, -3); assert.equal(result.finalScore, 6);
  assert.equal(resultRoom.totals[g.ids[1]], 6);
  assert.equal(historical.godResult.penaltyScore, -3); assert.equal(historical.godResult.finalScore, 6);
  assert.equal(resultRoom.totals[resultRoom.god.id], 6);
  assert.equal(historical.formalExecutionPenalties[0].delta, -3);
  assert.equal(historical.formalExecutionEvidence[0].verdict, 'violation');
  assert.ok(historical.skills.find(request => request.id === g.requestId).foxWindow.closedAt);
});
