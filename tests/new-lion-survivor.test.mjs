import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { calcSettlement, lionEliminationEvidence, runtimeSkillEffect } from '../lib/skills.mjs';
import { isExecutionAbility } from '../lib/execution.mjs';
import { setTrustedTavernRound } from './helpers/rabbit-round-fixture.mjs';

function fixture({ automatic = true } = {}) {
  const engine = new TournamentEngine({}, { formalSettlementGuard: automatic ? () => {} : null,
    autoConfirmScoreSkills: false, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '实际淘汰裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `Lion${i + 1}#100${i + 1}`, role: 'player' }));
  const roomId = engine.createRoom(automatic ? actors[0].token : judge.token, { title: '1013实际淘汰裁决' }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (actor, type, payload = {}, authority) => engine.action(roomId, actor.token,
    { type, ...payload, revision: room().revision }, authority);
  actors.forEach((actor, i) => act(actor, 'join', { seat: i + 1 }));
  const ids = room().players.map(player => player.id);
  room().phase = 'playing';
  room().current.picks = Object.fromEntries(ids.map((id, i) => [id, i ? 3 : 1]));
  // Explicit saved pre-migration request: these tests preserve the historical death-target contract.
  // Current requests are tested through survivor boards in lion-survivor-domain and the run-v2 HTTP suite.
  room().current.skills.push({ id: 'legacy-saved-lion', playerId: ids[0], roleId: 1, kind: 'use',
    executionWorkflowVersion: 2, payload: { gameRound: 10, effectiveRound: 11 }, targetIds: [],
    status: 'pending', summary: '历史末出局裁决', replies: [], evidenceRequired: false, requiredEvidenceFromIds: [] });
  const requestId = room().current.skills.find(request => request.playerId === ids[0]).id;
  if (automatic) assert.deepEqual(engine.acceptFormalDeclarations(roomId).waiting, []);
  else act(judge, 'resolve_skill', { requestId, approved: true });
  return { engine, roomId, judge, actors, ids, requestId, act,
    get room() { return room(); }, get request() { return room().current.skills.find(request => request.id === requestId); },
    internal(payload = {}) { return engine.applyCompanionAction(roomId, { type: 'record_formal_lion_target', requestId,
      gameRound: 11, targetId: ids[6], noElimination: false, ...payload }); },
  };
}

// This is an explicit judge fact, independent of the companion observation.
function registerDeath(g, targetId = g.ids[6], gameRound = 11) { g.room.current.eliminationRounds[targetId] = gameRound; }
function snapshot(g, { round = 11, phase = 'combat', factId = 'actual-death', playerId = 7, eliminated = true } = {}) {
  return { roomId: g.roomId, roundNumber: g.room.roundNumber, ownerPlayerId: g.ids[0],
    boundSessionId: `session-${factId}`, localGamePlayerId: 1, identity: { status: 'verified' },
    bindings: Object.fromEntries(g.ids.map((id, i) => [i + 1, id])), _journal: [{ factId, kind: 'player_outcome', payload: {
      kind: 'player_outcome', sessionId: `session-${factId}`, sequence: 1, gameRound: round, phase, historical: false,
      data: { playerId, eliminated, playState: 'LOST', finalPlacement: 8 },
    } }] };
}
// A trusted recruit-phase round clock; it carries no elimination evidence.
function clock(g, gameRound) {
  return { roomId: g.roomId, roundNumber: g.room.roundNumber, ownerPlayerId: g.ids[0], boundSessionId: 'lion-clock',
    localGamePlayerId: 1, identity: { status: 'verified' }, bindings: { 1: g.ids[0] }, _journal: [{ factId: `lion-clock:${gameRound}`,
      kind: 'round_changed', payload: { kind: 'round_changed', sessionId: 'lion-clock', sequence: 1, gameRound, phase: 'recruit',
        historical: false, data: { round: gameRound } } }] };
}
function observe(g, projections) { g.engine.formalGameProjections = id => id === g.roomId ? projections : []; }
function prepare(g, targetId = g.ids[6]) {
  registerDeath(g, targetId);
  const projection = snapshot(g, { playerId: g.ids.indexOf(targetId) + 1 });
  observe(g, [projection]);
  return projection;
}
function unchangedFailure(g, action, expected) {
  const before = g.engine.serialize();
  assert.throws(action, expected);
  assert.deepEqual(g.engine.serialize(), before);
}
function autoPayload(overrides = {}) { return { source: 'companion', evidenceFactIds: ['actual-death'], ...overrides }; }
function complete(g, playerIndex = 6) {
  g.act(g.actors[playerIndex], 'acknowledge_skill_collaboration', { requestId: g.requestId });
  g.engine.applyCompanionAction(g.roomId, { type: 'complete_skill_collaboration', requestId: g.requestId });
}

test('a trusted actual death audits the authority target without inventing ranks, combat or execution', () => {
  const g = fixture();
  assert.equal(isExecutionAbility(g.room, g.request), false);
  const projection = prepare(g), input = structuredClone(projection), declaration = structuredClone(g.request.payload);
  const proof = lionEliminationEvidence(g.room, [projection], 11);
  assert.equal(proof.targetId, g.ids[6]);
  g.internal(autoPayload());
  assert.deepEqual(projection, input);
  assert.deepEqual(g.request.payload, declaration);
  assert.deepEqual(g.room.current.rankings, Array(8).fill(null));
  assert.deepEqual(g.room.current.eliminationRounds, { [g.ids[6]]: 11 });
  assert.deepEqual(g.room.current.combatEvents, []);
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[6]]);
  assert.equal(isExecutionAbility(g.room, g.request), true);
  assert.equal(g.request.collaboration.mode, 'two_step');
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[6]]);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  assert.notEqual(g.request.executionConfirmed, true);
  const record = g.room.current.formalLionTargets[11].byRequestId[g.requestId];
  assert.equal(record.selection, 'last_actual_elimination');
  assert.equal(record.declaredGameRound, 10); assert.equal(record.effectRound, 11);
  assert.equal(record.source, 'companion');
  assert.deepEqual(record.evidenceFactIds, ['actual-death']);
  assert.deepEqual(record.ownerPlayerIds, [g.ids[0]]);
  const before = g.engine.serialize(); g.internal(autoPayload()); assert.deepEqual(g.engine.serialize(), before);
});

test('ordinary actual completion requires the real recipient receipt and leaves rank registration to the judge', () => {
  const g = fixture(); prepare(g); g.internal(autoPayload());
  unchangedFailure(g, () => g.engine.applyCompanionAction(g.roomId, { type: 'complete_skill_collaboration', requestId: g.requestId }), /本人确认收到/);
  unchangedFailure(g, () => g.act(g.actors[1], 'acknowledge_skill_collaboration', { requestId: g.requestId }), error => error.status === 403);
  unchangedFailure(g, () => g.act(g.actors[6], 'request_skill', { payload: { targetId: g.ids[1] } }), /狮子已发动裁决/);
  complete(g);
  assert.equal(g.request.executionConfirmed, true);
  assert.equal(g.request.executionEliminationId, undefined);
  assert.deepEqual(g.room.current.rankings, Array(8).fill(null));
  assert.deepEqual(g.room.current.eliminationRounds, { [g.ids[6]]: 11 });
  assert.deepEqual(g.room.current.combatEvents, []);
});

test('actual combat order wins over register order, saved living targets and final placements', () => {
  const g = fixture();
  g.room.current.combatEvents = [
    { id: 'first', killerId: g.ids[0], victimId: g.ids[7], gameRound: 11, lethal: true },
    { id: 'last', killerId: g.ids[1], victimId: g.ids[6], gameRound: 11, lethal: true },
  ];
  g.room.current.eliminationRounds = { [g.ids[6]]: 11, [g.ids[7]]: 11 };
  g.room.current.rankings = [...g.ids];
  g.room.current.formalLionTargets = { 11: { byRequestId: { [g.requestId]: { targetId: g.ids[5], selection: 'last_survivor_at_recruit_start' } } } };
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[6]]);
  g.room.current.combatEvents.reverse();
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[7]]);
  unchangedFailure(g, () => g.internal({ targetId: null, noElimination: true }), /不能以无人淘汰/);
  g.room.current.combatEvents = []; g.room.current.eliminationRounds = {};
  assert.equal(runtimeSkillEffect(g.room, g.request).awaitingTarget, true, 'final placements alone do not prove an actual round');
});

test('automatic evidence requires the same actual death, trusted identity and exact fact IDs', () => {
  for (const options of [{ round: 10 }, { round: 12 }, { playerId: 6 }, { eliminated: false }]) {
    const g = fixture(); registerDeath(g); observe(g, [snapshot(g, options)]);
    unchangedFailure(g, () => g.internal(autoPayload()), /可信实际淘汰证据/);
  }
  for (const mutate of [p => { p._journal[0].payload.historical = true; }, p => { p._journal[0].payload.data.playState = 'PLAYING'; delete p._journal[0].payload.data.finalPlacement; },
    p => { p.identity.status = 'unverified'; }, p => { p.bindings[7] = p.bindings[6]; }, p => { p.roomId = 'foreign'; },
    p => { p._journal[0].payload.sessionId = 'forged'; }, p => { p._journal[0].kind = p._journal[0].payload.kind = 'player_snapshot'; }]) {
    const g = fixture(); registerDeath(g); const p = snapshot(g); mutate(p); observe(g, [p]);
    unchangedFailure(g, () => g.internal(autoPayload()), /可信实际淘汰证据/);
  }
  const g = fixture(); prepare(g);
  for (const payload of [{ evidenceFactIds: [] }, { evidenceFactIds: ['invented'] }, { evidenceFactIds: ['actual-death', 'actual-death'] },
    { gameRound: 10 }, { gameRound: '11' }, { gameRound: 12 }, { targetId: g.ids[5] }, { targetId: g.ids[7] },
    { targetId: 'foreign' }, { aliveRankings: g.ids }, { payload: { effectiveRound: 12 } }]) unchangedFailure(g, () => g.internal(autoPayload(payload)));
});

test('independent death witnesses are deduplicated without choosing a target from capture arrival order', () => {
  const g = fixture(); registerDeath(g);
  const first = snapshot(g), second = snapshot(g, { factId: 'other-death' });
  for (const projections of [[first, second], [second, first]]) {
    observe(g, projections);
    assert.deepEqual(lionEliminationEvidence(g.room, projections, 11).evidenceFactIds, ['actual-death', 'other-death']);
    assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[6]]);
  }
  delete g.room.current.eliminationRounds[g.ids[6]];
  assert.equal(lionEliminationEvidence(g.room, [first, second], 11), null, 'raw evidence cannot impersonate an accepted elimination register');
});

test('judges audit the last actual elimination and cannot select an earlier death or notify early', () => {
  const g = fixture({ automatic: false });
  assert.equal(g.request.collaboration, undefined);
  unchangedFailure(g, () => g.act(g.judge, 'notify_skill', { requestId: g.requestId }), /先确认下一回合/);
  registerDeath(g, g.ids[7], 10); registerDeath(g);
  const payload = { requestId: g.requestId, gameRound: 11, targetId: g.ids[6], noElimination: false };
  unchangedFailure(g, () => g.act(g.judge, 'record_formal_lion_target', { ...payload, targetId: g.ids[7] }), /最后一个真实出局者/);
  unchangedFailure(g, () => g.act(g.judge, 'record_formal_lion_target', { ...payload, source: 'companion' }), /来源无效/);
  g.act(g.judge, 'record_formal_lion_target', payload);
  assert.equal(g.room.current.formalLionTargets[11].byRequestId[g.requestId].source, 'manual');
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[6]]);
  assert.equal(g.room.current.eliminationRounds[g.ids[6]], 11);
  assert.notEqual(g.request.executionConfirmed, true);
});

test('public actors cannot fabricate companion authority or actual-death evidence', () => {
  const g = fixture(); prepare(g);
  const payload = { requestId: g.requestId, gameRound: 11, targetId: g.ids[6], noElimination: false, ...autoPayload() };
  for (const authority of [undefined, 'companion authority', Symbol('companion authority'), { internal: true }]) {
    unchangedFailure(g, () => g.act(g.actors[0], 'record_formal_lion_target', payload, authority), error => error.status === 403);
  }
  g.engine.formalSettlementGuard = null;
  unchangedFailure(g, () => g.internal(autoPayload()), error => error.status === 403);
});

test('manual audit cannot move a declaration into a future or already-finished game window', () => {
  const g = fixture(); observe(g, [clock(g, 10)]);
  unchangedFailure(g, () => g.internal(), /不能提前补录/);
  for (const gameRound of [10, 12, '11']) unchangedFailure(g, () => g.internal({ gameRound }));
  observe(g, []); g.room.phase = 'postgame'; g.room.current.rankings = [...g.ids];
  g.room.current.eliminationRounds = Object.fromEntries(g.ids.slice(1).map(id => [id, 10]));
  unchangedFailure(g, () => g.internal({ targetId: g.ids[0] }), /本局结束前未到/);
});

test('saved actual facts and a personal receipt survive restore without implying completed execution or rank', () => {
  const g = fixture(), projection = prepare(g); g.internal(autoPayload());
  g.act(g.actors[6], 'acknowledge_skill_collaboration', { requestId: g.requestId });
  const saved = g.engine.serialize(), untouched = structuredClone(saved);
  const restored = new TournamentEngine(saved, { formalSettlementGuard: () => {}, autoConfirmScoreSkills: false,
    formalGameProjections: id => id === g.roomId ? [projection] : [] });
  assert.deepEqual(saved, untouched);
  const room = () => restored.getPrivateRoom(g.roomId), request = () => room().current.skills.find(item => item.id === g.requestId);
  assert.deepEqual(runtimeSkillEffect(room(), request()).targetIds, [g.ids[6]]);
  assert.deepEqual(request().collaboration.acknowledgedPlayerIds, [g.ids[6]]);
  assert.notEqual(request().executionConfirmed, true);
  assert.deepEqual(room().current.eliminationRounds, { [g.ids[6]]: 11 });
  const before = restored.serialize();
  restored.applyCompanionAction(g.roomId, { type: 'record_formal_lion_target', requestId: g.requestId, gameRound: 11,
    targetId: g.ids[6], noElimination: false, ...autoPayload() });
  assert.deepEqual(restored.serialize(), before);
  restored.applyCompanionAction(g.roomId, { type: 'complete_skill_collaboration', requestId: g.requestId });
  assert.deepEqual(room().current.rankings, Array(8).fill(null));
  assert.equal(request().executionConfirmed, true);
});

test('the applicant may be the last actual elimination and follows the same execution steps', () => {
  const g = fixture(); prepare(g, g.ids[0]); g.internal(autoPayload({ targetId: g.ids[0] }));
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[0]]);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  complete(g, 0);
  assert.equal(g.room.current.eliminationRounds[g.ids[0]], 11);
  assert.deepEqual(g.room.current.rankings, Array(8).fill(null));
});

test('corrected actual death rounds invalidate cached targets instead of preserving a chosen survivor', () => {
  const g = fixture(); registerDeath(g); g.internal();
  g.room.current.eliminationRounds[g.ids[6]] = 12;
  assert.equal(runtimeSkillEffect(g.room, g.request).awaitingTarget, true);
  g.room.current.eliminationRounds[g.ids[6]] = 10;
  assert.equal(runtimeSkillEffect(g.room, g.request).awaitingTarget, true);
  registerDeath(g, g.ids[5]); g.internal({ targetId: g.ids[5] });
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[5]]);
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[5]]);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  assert.equal(g.request.judgeUpdates.findLast(update => update.kind === 'formal_lion_target').previousRecord.targetId, g.ids[6]);
});

test('invalidating an actual target removes stale personal receipts and reopens target review', () => {
  const g = fixture(); registerDeath(g); g.internal();
  g.act(g.actors[6], 'acknowledge_skill_collaboration', { requestId: g.requestId });
  g.engine.applyCompanionAction(g.roomId, { type: 'set_elimination_round', playerId: g.ids[6], gameRound: 10 });
  assert.equal(runtimeSkillEffect(g.room, g.request).awaitingTarget, true);
  assert.equal(g.request.executionStatus, 'awaiting_target'); assert.equal(g.request.collaboration, undefined);
  assert.notEqual(g.request.executionConfirmed, true);
  registerDeath(g, g.ids[5]); g.internal({ targetId: g.ids[5] });
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[5]]);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
});

test('reflection redirects the actual target and rewards only after actual completion', () => {
  const g = fixture(); g.room.current.picks[g.ids[2]] = 12; g.room.phase = 'pregame';
  g.act(g.actors[2], 'request_skill', { payload: { targetId: g.ids[6] } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []);
  g.room.phase = 'playing'; prepare(g);
  g.room.current.combatEvents.push({ id: 'actual-last', killerId: g.ids[1], victimId: g.ids[6], gameRound: 11, lethal: true });
  g.internal(autoPayload());
  const effect = runtimeSkillEffect(g.room, g.request);
  assert.equal(effect.originalTargetId, g.ids[6]); assert.deepEqual(effect.targetIds, [g.ids[0]]);
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[0]]);
  const preview = () => { const r = structuredClone(g.room); r.current.rankings = [...g.ids.slice(1), g.ids[0]];
    return calcSettlement(r).results.find(result => result.playerId === g.ids[2]).skillScore; };
  assert.equal(preview(), 0); complete(g, 0);
  assert.equal(g.room.current.eliminationRounds[g.ids[0]], 11);
  assert.equal(g.room.current.eliminationRounds[g.ids[6]], 11);
  assert.equal(preview(), 0.5);
});

test('bear immunity preserves the actual death audit without creating a decree completion or rank', () => {
  const g = fixture(); g.room.current.picks[g.ids[6]] = 11;
  g.room.current.skills.push({ id: 'bear-protection', playerId: g.ids[6], roleId: 11, kind: 'use', status: 'approved', payload: {} });
  prepare(g); g.internal(autoPayload()); const effect = runtimeSkillEffect(g.room, g.request);
  assert.equal(effect.originalTargetId, g.ids[6]); assert.equal(effect.immune, true); assert.equal(effect.ineffective, true);
  assert.equal(g.request.executionStatus, 'immune'); assert.equal(g.request.collaboration, undefined);
  assert.notEqual(g.request.executionConfirmed, true);
  assert.deepEqual(g.room.current.eliminationRounds, { [g.ids[6]]: 11 });
  assert.deepEqual(g.room.current.rankings, Array(8).fill(null));
});

test('reflection into a protected symbiotic host is immune and earns no completion reward', () => {
  const g = fixture(); g.room.current.picks[g.ids[2]] = 12; g.room.phase = 'pregame';
  g.act(g.actors[2], 'request_skill', { payload: { targetId: g.ids[6] } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []); g.room.phase = 'playing';
  Object.assign(g.room.current.god, { borrowedRoleId: 11, boundPlayerId: g.ids[0], effectStartRound: 9 });
  g.room.current.skills.push({ id: 'god-bear', actorType: 'god', ownerId: g.room.god.id,
    playerId: g.ids[0], roleId: 11, kind: 'use', status: 'approved', payload: {} });
  prepare(g); g.internal(autoPayload()); const effect = runtimeSkillEffect(g.room, g.request);
  assert.deepEqual(effect.targetIds, [g.ids[0]]); assert.equal(effect.reflectionCount, 1); assert.equal(effect.immune, true);
  assert.equal(g.request.executionStatus, 'immune'); assert.equal(g.request.collaboration, undefined);
  assert.deepEqual(g.room.current.eliminationRounds, { [g.ids[6]]: 11 });
  const preview = structuredClone(g.room); preview.current.rankings = [...g.ids];
  preview.current.eliminationRounds = Object.fromEntries(g.ids.slice(1).map(id => [id, 12]));
  assert.equal(calcSettlement(preview).results.find(result => result.playerId === g.ids[2]).skillScore, 0);
});

test('native and parrot lions share the actual target with independent completion chains', () => {
  const g = fixture(); g.room.current.picks[g.ids[1]] = 7; g.room.phase = 'pregame';
  g.act(g.actors[1], 'request_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []); g.room.phase = 'playing';
  g.room.current.skills.push({ id: 'legacy-parrot-lion', playerId: g.ids[1], roleId: 7, kind: 'use', executionWorkflowVersion: 2,
    payload: { mode: 'use', copiedRoleId: 1, gameRound: 10, effectiveRound: 11 }, targetIds: [], status: 'pending',
    summary: '已存历史鹦鹉裁决', replies: [], evidenceRequired: false, requiredEvidenceFromIds: [] });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []);
  const parrot = g.room.current.skills.find(r => r.playerId === g.ids[1] && r.kind !== 'copy'); prepare(g);
  for (const requestId of [g.requestId, parrot.id]) { g.internal(autoPayload({ requestId }));
    const request = g.room.current.skills.find(r => r.id === requestId);
    assert.deepEqual(runtimeSkillEffect(g.room, request).targetIds, [g.ids[6]]);
    assert.deepEqual(request.collaboration.playerIds, [g.ids[6]]); assert.notEqual(request.executionConfirmed, true); }
  assert.equal(Object.keys(g.room.current.formalLionTargets[11].byRequestId).length, 2);
  assert.deepEqual(g.room.current.rankings, Array(8).fill(null));
});

test('a bound symbiotic lion uses the same actual death and its own subject', () => {
  const g = fixture(), god = { ...structuredClone(g.request), id: 'god-lion', actorType: 'god', ownerId: g.room.god.id,
    playerId: g.ids[3], roleId: 1, approvedOrder: 3, judgeUpdates: [], runtimeEffectSignature: undefined };
  g.room.current.skills = [god]; g.room.current.picks[g.ids[0]] = 3;
  Object.assign(g.room.current.god, { borrowedRoleId: 1, boundPlayerId: g.ids[3], effectStartRound: 9 }); prepare(g);
  g.internal(autoPayload({ requestId: god.id })); const request = g.room.current.skills.find(r => r.id === god.id);
  assert.equal(runtimeSkillEffect(g.room, request).sourceId, g.ids[3]);
  assert.deepEqual(runtimeSkillEffect(g.room, request).targetIds, [g.ids[6]]);
  assert.deepEqual(request.collaboration.playerIds, [g.ids[6]]); assert.notEqual(request.executionConfirmed, true);
});

function combatEvidence(g, overrides = {}) { return g.engine.applyCompanionAction(g.roomId, {
  type: 'record_formal_execution_evidence', requestId: g.requestId, playerId: g.ids[6], gameRound: 11,
  requirement: 'surrender_before_combat', verdict: 'satisfied', details: { windowClosed: true, health: 0, eliminated: true }, ...overrides }); }

test('trusted combat-start death cannot replace actual decree completion or a personal receipt', () => {
  const g = fixture(); prepare(g); g.internal(autoPayload());
  unchangedFailure(g, () => combatEvidence(g), /不接受旧开战投降判定/);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  assert.deepEqual(g.request.collaboration.completedPlayerIds, []); assert.equal(g.request.collaboration.completedAt, null);
  assert.equal(g.room.current.formalExecutionEvidence, undefined); assert.equal(g.room.current.formalExecutionPenalties, undefined);
  const saved = g.engine.serialize(), restored = new TournamentEngine(saved, { formalSettlementGuard: () => {} });
  assert.notEqual(restored.getPrivateRoom(g.roomId).current.skills.find(r => r.id === g.requestId).executionConfirmed, true);
});

test('ordinary completion keeps registered death order without generating an attributed combat kill', () => {
  const g = fixture(); prepare(g); g.internal(autoPayload());
  g.room.current.rankings[7] = g.ids[7]; g.room.current.rankings[6] = g.ids[6]; registerDeath(g, g.ids[7], 10);
  const before = structuredClone(g.room.current.rankings); complete(g);
  assert.deepEqual(g.room.current.rankings, before);
  assert.deepEqual(g.room.current.eliminationRounds, { [g.ids[6]]: 11, [g.ids[7]]: 10 });
  assert.deepEqual(g.room.current.combatEvents, []);
});

test('a living combat-start observation creates neither a Lion penalty nor a false death', () => {
  const g = fixture(); prepare(g); g.internal(autoPayload());
  unchangedFailure(g, () => combatEvidence(g, { verdict: 'violation', details: { windowClosed: true, health: 12, eliminated: false } }), /不接受旧开战投降判定/);
  assert.notEqual(g.request.executionConfirmed, true); assert.equal(g.room.current.formalExecutionPenalties, undefined);
  assert.deepEqual(g.room.current.rankings, Array(8).fill(null));
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
});

test('reflected decree needs actual completion instead of the obsolete combat-start proof', () => {
  const g = fixture(); g.room.current.picks[g.ids[2]] = 12; g.room.phase = 'pregame';
  g.act(g.actors[2], 'request_skill', { payload: { targetId: g.ids[6] } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []); g.room.phase = 'playing'; prepare(g); g.internal(autoPayload());
  unchangedFailure(g, () => combatEvidence(g, { playerId: g.ids[0] }), /不接受旧开战投降判定/);
  assert.equal(g.room.current.eliminationRounds[g.ids[0]], undefined);
  complete(g, 0); assert.equal(g.room.current.eliminationRounds[g.ids[0]], 11);
  assert.equal(g.room.current.eliminationRounds[g.ids[6]], 11);
});

test('obsolete nonterminal, contradictory and wrong-window Lion proofs are all atomic rejections', () => {
  const g = fixture(); prepare(g); g.internal(autoPayload());
  for (const payload of [{ gameRound: 10 }, { gameRound: 12 }, { playerId: g.ids[1] }, { verdict: 'violation' },
    { verdict: 'observed_use' }, { details: { windowClosed: false, health: 0, eliminated: true } },
    { details: { windowClosed: true, health: 0, eliminated: false } }, { details: { windowClosed: true, eliminated: true } }]) {
    unchangedFailure(g, () => combatEvidence(g, payload), /不接受旧开战投降判定/);
  }
  unchangedFailure(g, () => g.act(g.actors[0], 'record_formal_execution_evidence', { requestId: g.requestId,
    playerId: g.ids[6], gameRound: 11, requirement: 'surrender_before_combat', verdict: 'satisfied',
    details: { windowClosed: true, health: 0, eliminated: true } }), error => error.status === 403);
  assert.equal(g.room.current.formalExecutionEvidence, undefined); assert.equal(g.room.current.formalExecutionPenalties, undefined);
});

test('repeated native, copied and symbiotic obsolete proofs cannot merge into a false penalty', () => {
  const g = fixture(); prepare(g); g.internal(autoPayload());
  for (const role of ['native', 'copy', 'god']) {
    const request = { ...structuredClone(g.request), id: `old-proof-${role}`,
      ...(role === 'god' ? { actorType: 'god', ownerId: g.room.god.id } : {}) };
    if (role === 'god') {
      g.room.current.skills = [];
      g.room.current.picks[g.ids[0]] = 3;
      Object.assign(g.room.current.god, { borrowedRoleId: 1, boundPlayerId: g.ids[0], effectStartRound: 9 });
    }
    g.room.current.skills.push(request);
    unchangedFailure(g, () => combatEvidence(g, { requestId: request.id, verdict: 'violation', details: { windowClosed: true, health: 20, eliminated: false } }), /不接受旧开战投降判定/);
    assert.notEqual(request.executionConfirmed, true);
  }
  assert.equal(g.room.current.formalExecutionPenalties, undefined); assert.equal(g.room.current.formalExecutionEvidence, undefined);
});
