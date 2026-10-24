import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { calcSettlement, lionRoundStartEvidence, runtimeSkillEffect } from '../lib/skills.mjs';
import { isExecutionAbility } from '../lib/execution.mjs';

function fixture({ automatic = true } = {}) {
  const engine = new TournamentEngine({}, { formalSettlementGuard: automatic ? () => {} : null,
    autoConfirmScoreSkills: false, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '存活裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `Survivor${i + 1}#100${i + 1}`, role: 'player' }));
  const roomId = engine.createRoom(automatic ? actors[0].token : judge.token, { title: '存活末位裁决' }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (actor, type, payload = {}, authority) => engine.action(roomId, actor.token,
    { type, ...payload, revision: room().revision }, authority);
  actors.forEach((actor, i) => act(actor, 'join', { seat: i + 1 }));
  const ids = room().players.map(player => player.id);
  room().phase = 'playing';
  room().current.picks = Object.fromEntries(ids.map((id, i) => [id, i ? 3 : 1]));
  act(actors[0], 'request_skill', { payload: { gameRound: 10 } });
  const requestId = room().current.skills.find(request => request.playerId === ids[0]).id;
  if (automatic) assert.deepEqual(engine.acceptFormalDeclarations(roomId).waiting, []);
  else act(judge, 'resolve_skill', { requestId, approved: true });
  return { engine, roomId, judge, actors, ids, requestId, act,
    get room() { return room(); }, get request() { return room().current.skills.find(request => request.id === requestId); },
    internal(payload = {}) { return engine.applyCompanionAction(roomId, { type: 'record_formal_lion_target', requestId,
      gameRound: 11, targetId: ids[6], noElimination: false, ...payload }); },
  };
}

function snapshot(g, { round = 11, phase = 'recruit', boundary = 'round_start', factId = 'living-start',
  dead = [8], placement = [1, 2, 3, 4, 5, 6, 7, 8], extra = {} } = {}) {
  return { roomId: g.roomId, roundNumber: g.room.roundNumber, ownerPlayerId: g.ids[0],
    boundSessionId: `session-${factId}`, localGamePlayerId: 1, identity: { status: 'verified' },
    bindings: Object.fromEntries(g.ids.map((id, i) => [i + 1, id])), _journal: [{ factId, kind: 'player_snapshot', payload: {
      kind: 'player_snapshot', sessionId: `session-${factId}`, sequence: 1, gameRound: round, phase, historical: false,
      data: { boundary, round, players: g.ids.map((_, i) => ({ playerId: i + 1, placement: placement[i],
        health: dead.includes(i + 1) ? 0 : 30 - i, ...extra[i + 1] })) },
    } }] };
}

function observe(g, projections) { g.engine.formalGameProjections = id => id === g.roomId ? projections : []; }
function unchangedFailure(g, action, expected) {
  const before = g.engine.serialize();
  assert.throws(action, expected);
  assert.deepEqual(g.engine.serialize(), before);
}
function autoPayload(overrides = {}) { return { source: 'companion', evidenceFactIds: ['living-start'], ...overrides }; }

test('a living last-place recruit-start target binds during play without any death or final placement', () => {
  const g = fixture(), projection = snapshot(g), input = structuredClone(projection), declaration = structuredClone(g.request.payload);
  observe(g, [projection]);
  const proof = lionRoundStartEvidence(g.room, [projection], 11);
  assert.deepEqual(proof.aliveRankings, g.ids.slice(0, 7));
  assert.equal(proof.targetId, g.ids[6]);
  assert.equal(isExecutionAbility(g.room, g.request), false);
  g.internal(autoPayload());
  assert.deepEqual(projection, input);
  assert.deepEqual(g.request.payload, declaration);
  assert.deepEqual(g.room.current.rankings, Array(8).fill(null));
  assert.deepEqual(g.room.current.eliminationRounds, {});
  assert.deepEqual(g.room.current.combatEvents, []);
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[6]]);
  assert.equal(isExecutionAbility(g.room, g.request), true);
  assert.equal(g.request.collaboration.mode, 'two_step');
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[6]]);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  assert.notEqual(g.request.executionConfirmed, true);
  const record = g.room.current.formalLionTargets[11].byRequestId[g.requestId];
  assert.equal(record.selection, 'last_survivor_at_recruit_start');
  assert.equal(record.declaredGameRound, 10);
  assert.equal(record.effectRound, 11);
  assert.equal(record.phase, 'recruit');
  assert.equal(record.boundary, 'round_start');
  assert.equal(record.source, 'companion');
  assert.deepEqual(record.evidenceFactIds, ['living-start']);
  assert.deepEqual(record.ownerPlayerIds, [g.ids[0]]);
  assert.deepEqual(g.request.judgeUpdates.find(update => update.kind === 'formal_lion_target').aliveRankings, g.ids.slice(0, 7));
  const before = g.engine.serialize();
  g.internal(autoPayload());
  assert.deepEqual(g.engine.serialize(), before);
});

test('actual execution requires the actual recipient receipt, then registers a native lion death', () => {
  const g = fixture(); observe(g, [snapshot(g)]); g.internal(autoPayload());
  unchangedFailure(g, () => g.engine.applyCompanionAction(g.roomId, { type: 'complete_skill_collaboration', requestId: g.requestId }), /本人确认收到/);
  unchangedFailure(g, () => g.act(g.actors[1], 'acknowledge_skill_collaboration', { requestId: g.requestId }), error => error.status === 403);
  unchangedFailure(g, () => g.act(g.actors[6], 'request_skill', { payload: { targetId: g.ids[1] } }), /狮子已发动裁决/);
  g.act(g.actors[6], 'acknowledge_skill_collaboration', { requestId: g.requestId });
  assert.deepEqual(g.room.current.eliminationRounds, {});
  assert.notEqual(g.request.executionConfirmed, true);
  g.engine.applyCompanionAction(g.roomId, { type: 'complete_skill_collaboration', requestId: g.requestId });
  assert.equal(g.request.executionConfirmed, true);
  assert.equal(g.request.executionEliminationId, g.ids[6]);
  assert.equal(g.room.current.eliminationRounds[g.ids[6]], 11);
  assert.equal(g.room.current.rankings[7], g.ids[6]);
  assert.deepEqual(g.room.current.combatEvents, [], 'execution is not an invented attributed combat kill');
});

test('death order and final placements never establish a deferred target or a no-target result', () => {
  const g = fixture();
  g.room.current.combatEvents = [
    { id: 'late-death', killerId: g.ids[0], victimId: g.ids[7], gameRound: 11, lethal: true },
    { id: 'early-death', killerId: g.ids[1], victimId: g.ids[6], gameRound: 11, lethal: true },
  ];
  g.room.current.eliminationRounds = { [g.ids[7]]: 11, [g.ids[6]]: 11 };
  assert.equal(runtimeSkillEffect(g.room, g.request).awaitingTarget, true);
  g.room.current.combatEvents.reverse();
  assert.equal(runtimeSkillEffect(g.room, g.request).awaitingTarget, true);
  g.room.current.rankings = [...g.ids];
  unchangedFailure(g, () => g.internal(autoPayload()), /完整存活排序证据/);
  unchangedFailure(g, () => g.internal({ targetId: null, noElimination: true }), /不能以无人淘汰/);
  assert.equal(runtimeSkillEffect(g.room, g.request).awaitingTarget, true);
});

test('automatic evidence must be the same-round recruit start with a complete, unique living ranking', () => {
  for (const options of [{ round: 10 }, { round: 12 }, { phase: 'combat' }, { phase: 'complete' },
    { boundary: 'game_end' }, { placement: [1, 2, 3, 4, 5, 6, 7, 7] },
    { extra: { 7: { health: null } } }, { extra: { 7: { eliminated: true } } },
    { extra: { 8: { eliminated: false } } }]) {
    const g = fixture(); observe(g, [snapshot(g, options)]);
    unchangedFailure(g, () => g.internal(autoPayload()));
  }
  for (const mutate of [projection => { projection._journal[0].payload.historical = true; },
    projection => { projection._journal[0].payload.data.players.pop(); },
    projection => { projection.identity.status = 'unverified'; },
    projection => { projection.bindings[7] = projection.bindings[6]; },
    projection => { projection.roomId = 'foreign'; }]) {
    const g = fixture(), projection = snapshot(g); mutate(projection); observe(g, [projection]);
    unchangedFailure(g, () => g.internal(autoPayload()));
  }
  const g = fixture(); observe(g, [snapshot(g)]);
  for (const payload of [{ evidenceFactIds: [] }, { evidenceFactIds: ['invented'] }, { evidenceFactIds: ['living-start', 'living-start'] },
    { gameRound: 10 }, { gameRound: '11' }, { gameRound: 12 }, { targetId: g.ids[5] }, { targetId: g.ids[7] },
    { targetId: 'foreign' }, { aliveRankings: g.ids }, { payload: { effectiveRound: 12 } }]) {
    unchangedFailure(g, () => g.internal(autoPayload(payload)));
  }
});

test('conflicting independent start snapshots require manual review and ignore arrival order', () => {
  const g = fixture(), first = snapshot(g), second = snapshot(g, { factId: 'other-start', placement: [1, 2, 3, 4, 5, 7, 6, 8] });
  for (const projections of [[first, second], [second, first]]) {
    observe(g, projections);
    assert.equal(lionRoundStartEvidence(g.room, projections, 11), null);
    unchangedFailure(g, () => g.internal(autoPayload()), /完整存活排序证据/);
  }
});

test('judges can manually confirm a still-living target but cannot select an earlier death or notify early', () => {
  const g = fixture({ automatic: false });
  assert.equal(g.request.collaboration, undefined);
  unchangedFailure(g, () => g.act(g.judge, 'notify_skill', { requestId: g.requestId }), /先确认下一回合/);
  g.room.current.eliminationRounds[g.ids[7]] = 10;
  const payload = { requestId: g.requestId, gameRound: 11, targetId: g.ids[6], noElimination: false };
  unchangedFailure(g, () => g.act(g.judge, 'record_formal_lion_target', { ...payload, targetId: g.ids[7] }), /此前已出局/);
  unchangedFailure(g, () => g.act(g.judge, 'record_formal_lion_target', { ...payload, source: 'companion' }), /来源无效/);
  g.act(g.judge, 'record_formal_lion_target', payload);
  assert.equal(g.room.current.formalLionTargets[11].byRequestId[g.requestId].source, 'manual');
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[6]]);
  assert.equal(g.room.current.eliminationRounds[g.ids[6]], undefined);
  assert.notEqual(g.request.executionConfirmed, true);
});

test('public actors cannot fabricate companion authority or live-ranking evidence', () => {
  const g = fixture(); observe(g, [snapshot(g)]);
  const payload = { requestId: g.requestId, gameRound: 11, targetId: g.ids[6], noElimination: false, ...autoPayload() };
  for (const authority of [undefined, 'companion authority', Symbol('companion authority'), { internal: true }]) {
    unchangedFailure(g, () => g.act(g.actors[0], 'record_formal_lion_target', payload, authority), error => error.status === 403);
  }
  g.engine.formalSettlementGuard = null;
  unchangedFailure(g, () => g.internal(autoPayload()), error => error.status === 403);
});

test('manual binding cannot move the original declaration into a future or already-finished game window', () => {
  const g = fixture(); observe(g, [snapshot(g, { round: 10 })]);
  unchangedFailure(g, () => g.internal(), /不能提前补录/);
  for (const gameRound of [10, 12, '11']) unchangedFailure(g, () => g.internal({ gameRound }));
  observe(g, []); g.room.phase = 'postgame'; g.room.current.rankings = [...g.ids];
  g.room.current.eliminationRounds = Object.fromEntries(g.ids.slice(1).map(id => [id, 10]));
  unchangedFailure(g, () => g.internal({ targetId: g.ids[0] }), /本局结束前未到/);
});

test('a saved target and personal receipt survive restore without implying execution or death', () => {
  const g = fixture(), projection = snapshot(g); observe(g, [projection]); g.internal(autoPayload());
  g.act(g.actors[6], 'acknowledge_skill_collaboration', { requestId: g.requestId });
  const saved = g.engine.serialize(), untouched = structuredClone(saved);
  const restored = new TournamentEngine(saved, { formalSettlementGuard: () => {}, autoConfirmScoreSkills: false,
    formalGameProjections: id => id === g.roomId ? [projection] : [] });
  assert.deepEqual(saved, untouched);
  const room = () => restored.getPrivateRoom(g.roomId);
  const request = () => room().current.skills.find(item => item.id === g.requestId);
  assert.deepEqual(runtimeSkillEffect(room(), request()).targetIds, [g.ids[6]]);
  assert.deepEqual(request().collaboration.acknowledgedPlayerIds, [g.ids[6]]);
  assert.notEqual(request().executionConfirmed, true);
  assert.deepEqual(room().current.eliminationRounds, {});
  const before = restored.serialize();
  restored.applyCompanionAction(g.roomId, { type: 'record_formal_lion_target', requestId: g.requestId, gameRound: 11,
    targetId: g.ids[6], noElimination: false, ...autoPayload() });
  assert.deepEqual(restored.serialize(), before);
  restored.applyCompanionAction(g.roomId, { type: 'complete_skill_collaboration', requestId: g.requestId });
  assert.equal(room().current.eliminationRounds[g.ids[6]], 11);
  assert.equal(request().executionConfirmed, true);
});

test('the applicant may be the last living player in the ranking and must follow the same execution steps', () => {
  const g = fixture();
  observe(g, [snapshot(g, { placement: [7, 1, 2, 3, 4, 5, 6, 8] })]);
  g.internal(autoPayload({ targetId: g.ids[0] }));
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[0]]);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  assert.equal(g.room.current.eliminationRounds[g.ids[0]], undefined);
  g.act(g.actors[0], 'acknowledge_skill_collaboration', { requestId: g.requestId });
  g.engine.applyCompanionAction(g.roomId, { type: 'complete_skill_collaboration', requestId: g.requestId });
  assert.equal(g.room.current.eliminationRounds[g.ids[0]], 11);
});

test('past deaths invalidate stale target records, while later deaths do not rewrite the chosen survivor', () => {
  const g = fixture(); g.internal();
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[6]]);
  g.room.current.eliminationRounds[g.ids[6]] = 12;
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[6]]);
  g.room.current.eliminationRounds[g.ids[6]] = 10;
  assert.equal(runtimeSkillEffect(g.room, g.request).awaitingTarget, true);
  g.internal({ targetId: g.ids[5] });
  assert.deepEqual(runtimeSkillEffect(g.room, g.request).targetIds, [g.ids[5]]);
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[5]]);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  assert.equal(g.request.judgeUpdates.findLast(update => update.kind === 'formal_lion_target').previousRecord.targetId, g.ids[6]);
});

test('an invalidated living target removes the old receipt chain and reopens target review', () => {
  const g = fixture(); g.internal();
  g.act(g.actors[6], 'acknowledge_skill_collaboration', { requestId: g.requestId });
  g.engine.applyCompanionAction(g.roomId, { type: 'set_elimination_round', playerId: g.ids[6], gameRound: 10 });
  assert.equal(runtimeSkillEffect(g.room, g.request).awaitingTarget, true);
  assert.equal(g.request.executionStatus, 'awaiting_target');
  assert.equal(g.request.collaboration, undefined);
  assert.notEqual(g.request.executionConfirmed, true);
  g.internal({ targetId: g.ids[5] });
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[5]]);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
});

test('reflection redirects the living target and rewards only after actual execution', () => {
  const g = fixture();
  g.room.current.picks[g.ids[2]] = 12;
  g.room.phase = 'pregame';
  g.act(g.actors[2], 'request_skill', { payload: { targetId: g.ids[6] } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []);
  g.room.phase = 'playing'; observe(g, [snapshot(g)]); g.internal(autoPayload());
  const effect = runtimeSkillEffect(g.room, g.request);
  assert.equal(effect.originalTargetId, g.ids[6]);
  assert.deepEqual(effect.targetIds, [g.ids[0]]);
  assert.deepEqual(g.request.collaboration.playerIds, [g.ids[0]]);
  const preview = () => {
    const room = structuredClone(g.room); room.current.rankings = [...g.ids.slice(1), g.ids[0]];
    return calcSettlement(room).results.find(result => result.playerId === g.ids[2]).skillScore;
  };
  assert.equal(preview(), 0);
  g.act(g.actors[0], 'acknowledge_skill_collaboration', { requestId: g.requestId });
  assert.equal(preview(), 0);
  g.engine.applyCompanionAction(g.roomId, { type: 'complete_skill_collaboration', requestId: g.requestId });
  assert.equal(g.room.current.eliminationRounds[g.ids[0]], 11);
  assert.equal(g.room.current.eliminationRounds[g.ids[6]], undefined);
  assert.equal(preview(), 0.5);
});

test('bear immunity protects the living last-place target without creating an execution or death', () => {
  const g = fixture();
  g.room.current.picks[g.ids[6]] = 11;
  g.room.current.skills.push({ id: 'bear-protection', playerId: g.ids[6], roleId: 11, kind: 'use', status: 'approved', payload: {} });
  observe(g, [snapshot(g)]); g.internal(autoPayload());
  const effect = runtimeSkillEffect(g.room, g.request);
  assert.equal(effect.originalTargetId, g.ids[6]);
  assert.equal(effect.immune, true);
  assert.equal(effect.ineffective, true);
  assert.equal(g.request.executionStatus, 'immune');
  assert.equal(g.request.collaboration, undefined);
  assert.notEqual(g.request.executionConfirmed, true);
  assert.deepEqual(g.room.current.eliminationRounds, {});
});

test('reflection back into a protected symbiotic host is immune and earns no execution reward', () => {
  const g = fixture();
  g.room.current.picks[g.ids[2]] = 12;
  g.room.phase = 'pregame';
  g.act(g.actors[2], 'request_skill', { payload: { targetId: g.ids[6] } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []);
  g.room.phase = 'playing';
  Object.assign(g.room.current.god, { borrowedRoleId: 11, boundPlayerId: g.ids[0], effectStartRound: 9 });
  g.room.current.skills.push({ id: 'god-bear', actorType: 'god', ownerId: g.room.god.id,
    playerId: g.ids[0], roleId: 11, kind: 'use', status: 'approved', payload: {} });
  observe(g, [snapshot(g)]); g.internal(autoPayload());
  const effect = runtimeSkillEffect(g.room, g.request);
  assert.deepEqual(effect.targetIds, [g.ids[0]]);
  assert.equal(effect.reflectionCount, 1);
  assert.equal(effect.immune, true);
  assert.equal(g.request.executionStatus, 'immune');
  assert.equal(g.request.collaboration, undefined);
  assert.deepEqual(g.room.current.eliminationRounds, {});
  const preview = structuredClone(g.room); preview.current.rankings = [...g.ids];
  preview.current.eliminationRounds = Object.fromEntries(g.ids.slice(1).map(id => [id, 12]));
  assert.equal(calcSettlement(preview).results.find(result => result.playerId === g.ids[2]).skillScore, 0);
});

test('native and parrot lions share the recruit-start target with their own execution chain', () => {
  const g = fixture();
  g.room.current.picks[g.ids[1]] = 7; g.room.phase = 'pregame';
  g.act(g.actors[1], 'request_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []);
  g.room.phase = 'playing';
  g.act(g.actors[1], 'request_skill', { payload: { mode: 'use', gameRound: 10 } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []);
  const parrot = g.room.current.skills.find(request => request.playerId === g.ids[1] && request.kind !== 'copy');
  observe(g, [snapshot(g)]);
  for (const requestId of [g.requestId, parrot.id]) {
    g.internal(autoPayload({ requestId }));
    const request = g.room.current.skills.find(item => item.id === requestId);
    assert.deepEqual(runtimeSkillEffect(g.room, request).targetIds, [g.ids[6]]);
    assert.deepEqual(request.collaboration.playerIds, [g.ids[6]]);
    assert.notEqual(request.executionConfirmed, true);
  }
  assert.equal(Object.keys(g.room.current.formalLionTargets[11].byRequestId).length, 2);
  assert.deepEqual(g.room.current.eliminationRounds, {});
});

test('a bound symbiotic lion uses the same living proof and independent execution workflow', () => {
  const g = fixture();
  const god = { ...structuredClone(g.request), id: 'god-lion', actorType: 'god', ownerId: g.room.god.id,
    playerId: g.ids[3], roleId: 1, approvedOrder: 3, judgeUpdates: [], runtimeEffectSignature: undefined };
  g.room.current.skills = [god];
  g.room.current.picks[g.ids[0]] = 3;
  Object.assign(g.room.current.god, { borrowedRoleId: 1, boundPlayerId: g.ids[3], effectStartRound: 9 });
  observe(g, [snapshot(g)]);
  g.internal(autoPayload({ requestId: god.id }));
  const request = g.room.current.skills.find(item => item.id === god.id);
  assert.equal(runtimeSkillEffect(g.room, request).sourceId, g.ids[3]);
  assert.deepEqual(runtimeSkillEffect(g.room, request).targetIds, [g.ids[6]]);
  assert.deepEqual(request.collaboration.playerIds, [g.ids[6]]);
  assert.notEqual(request.executionConfirmed, true);
  assert.deepEqual(g.room.current.eliminationRounds, {});
});

function combatEvidence(g, { requestId = g.requestId, playerId = g.ids[6], gameRound = 11, health = 0,
  verdict = health <= 0 ? 'satisfied' : 'violation', ...extra } = {}) {
  return g.engine.applyCompanionAction(g.roomId, { type: 'record_formal_execution_evidence', requestId, playerId,
    gameRound, requirement: 'surrender_before_combat', verdict,
    details: { windowClosed: true, health, eliminated: health <= 0 }, ...extra });
}

test('trusted combat death completes lion execution without another player receipt or invented combat kill', () => {
  const g = fixture(); observe(g, [snapshot(g)]); g.internal(autoPayload());
  combatEvidence(g);
  assert.equal(g.request.executionConfirmed, true);
  assert.equal(g.request.executionStatus, 'confirmed');
  assert.equal(g.request.executionEliminationId, g.ids[6]);
  assert.equal(g.room.current.eliminationRounds[g.ids[6]], 11);
  assert.equal(g.room.current.rankings[7], g.ids[6]);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  assert.deepEqual(g.request.collaboration.completedPlayerIds, []);
  assert.equal(g.request.collaboration.completedAt, null);
  assert.deepEqual(g.room.current.combatEvents, []);
  assert.equal(g.room.current.formalExecutionPenalties, undefined);
  const rankings = [...g.room.current.rankings]; combatEvidence(g);
  assert.deepEqual(g.room.current.rankings, rankings);
  assert.equal(g.room.current.formalExecutionEvidence.length, 1);
  const saved = g.engine.serialize(), restored = new TournamentEngine(saved, { formalSettlementGuard: () => {} });
  const request = restored.getPrivateRoom(g.roomId).current.skills.find(item => item.id === g.requestId);
  assert.equal(request.executionStatus, 'confirmed');
  assert.deepEqual(request.collaboration.acknowledgedPlayerIds, []);
});

test('lion combat evidence keeps an already recorded death and its real elimination order', () => {
  const g = fixture(); observe(g, [snapshot(g)]); g.internal(autoPayload());
  g.room.current.rankings[7] = g.ids[7]; g.room.current.rankings[6] = g.ids[6];
  g.room.current.eliminationRounds = { [g.ids[7]]: 10, [g.ids[6]]: 11 };
  const before = structuredClone(g.room.current.rankings);
  combatEvidence(g, { health: -2 });
  assert.deepEqual(g.room.current.rankings, before);
  assert.deepEqual(g.room.current.eliminationRounds, { [g.ids[7]]: 10, [g.ids[6]]: 11 });
  assert.deepEqual(g.room.current.combatEvents, []);
});

test('a living lion target at combat start receives one reviewed penalty, no death and no lasting operation freeze', () => {
  const g = fixture(); observe(g, [snapshot(g)]); g.internal(autoPayload());
  combatEvidence(g, { health: 12 });
  assert.equal(g.request.executionStatus, 'violation');
  assert.notEqual(g.request.executionConfirmed, true);
  assert.deepEqual(g.room.current.eliminationRounds, {});
  assert.deepEqual(g.room.current.rankings, Array(8).fill(null));
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
  const penalty = g.room.current.formalExecutionPenalties[0];
  assert.equal(penalty.roleId, 1); assert.deepEqual(penalty.sourceRoleIds, [1]); assert.equal(penalty.delta, -3);
  g.room.current.picks[g.ids[6]] = 10;
  g.act(g.actors[6], 'request_skill', { payload: { gameRound: 11, effectiveRound: 12 } });
  combatEvidence(g, { health: 12 });
  assert.equal(g.room.current.formalExecutionPenalties.length, 1);
  g.engine.applyCompanionAction(g.roomId, { type: 'review_formal_execution_penalty', penaltyId: penalty.id,
    active: false, note: '复核真实开战时点后撤销' });
  combatEvidence(g, { health: 12 });
  assert.equal(g.room.current.formalExecutionPenalties[0].active, false);
});

test('lion combat proof follows reflection, rewards actual surrender and does not affect the original recipient', () => {
  const g = fixture(); g.room.current.picks[g.ids[2]] = 12; g.room.phase = 'pregame';
  g.act(g.actors[2], 'request_skill', { payload: { targetId: g.ids[6] } });
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting, []);
  g.room.phase = 'playing'; observe(g, [snapshot(g)]); g.internal(autoPayload());
  unchangedFailure(g, () => combatEvidence(g), /不属于实际作用人/);
  combatEvidence(g, { playerId: g.ids[0] });
  assert.equal(g.room.current.eliminationRounds[g.ids[0]], 11);
  assert.equal(g.room.current.eliminationRounds[g.ids[6]], undefined);
  const preview = structuredClone(g.room); preview.current.rankings = [...g.ids.slice(1), g.ids[0]];
  assert.equal(calcSettlement(preview).results.find(result => result.playerId === g.ids[2]).skillScore, 0.5);
  assert.deepEqual(g.request.collaboration.acknowledgedPlayerIds, []);
});

test('lion rejects nonterminal, contradictory and wrong-window combat proofs atomically', () => {
  const g = fixture(); observe(g, [snapshot(g)]); g.internal(autoPayload());
  for (const payload of [{ gameRound: 10 }, { gameRound: 12 }, { playerId: g.ids[1] },
    { verdict: 'violation' }, { health: 10, verdict: 'satisfied' }, { verdict: 'observed_use' },
    { details: { windowClosed: false, health: 0, eliminated: true } },
    { details: { windowClosed: true, health: 0, eliminated: false } },
    { details: { windowClosed: true, eliminated: true } }]) unchangedFailure(g, () => combatEvidence(g, payload));
  unchangedFailure(g, () => g.act(g.actors[0], 'record_formal_execution_evidence', { requestId: g.requestId,
    playerId: g.ids[6], gameRound: 11, requirement: 'surrender_before_combat', verdict: 'satisfied',
    details: { windowClosed: true, health: 0, eliminated: true } }), error => error.status === 403);
  assert.equal(g.room.current.formalExecutionEvidence, undefined);
  assert.equal(g.room.current.formalExecutionPenalties, undefined);
});

test('native and copied lions judge the same living target independently while a symbiotic lion uses its actual subject', () => {
  const g=fixture();
  g.room.current.picks[g.ids[1]]=7;g.room.phase='pregame';
  g.act(g.actors[1],'request_skill',{payload:{mode:'copy',targetId:g.ids[0]}});
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting,[]);
  g.room.phase='playing';g.act(g.actors[1],'request_skill',{payload:{mode:'use',gameRound:10}});
  assert.deepEqual(g.engine.acceptFormalDeclarations(g.roomId).waiting,[]);
  const parrot=g.room.current.skills.find(item=>item.playerId===g.ids[1] && item.kind!=='copy');
  observe(g,[snapshot(g)]);
  for (const requestId of [g.requestId,parrot.id]) {
    g.internal(autoPayload({requestId}));combatEvidence(g,{requestId,health:20});
    const request=g.room.current.skills.find(item=>item.id===requestId);
    assert.equal(request.executionStatus,'violation');
    assert.deepEqual(request.collaboration.acknowledgedPlayerIds,[]);
    assert.equal(request.collaboration.completedAt,null);
  }
  assert.equal(g.room.current.formalExecutionPenalties.length,1);
  assert.equal(g.room.current.formalExecutionPenalties[0].sourceRequestIds.length,2);
  assert.equal(g.room.current.eliminationRounds[g.ids[6]],undefined);
  const h=fixture(),god={...structuredClone(h.request),id:'automatic-god-lion',actorType:'god',ownerId:h.room.god.id,
    playerId:h.ids[3],roleId:1,runtimeEffectSignature:undefined,judgeUpdates:[]};
  h.room.current.skills=[god];h.room.current.picks[h.ids[0]]=3;
  Object.assign(h.room.current.god,{borrowedRoleId:1,boundPlayerId:h.ids[3],effectStartRound:9});
  observe(h,[snapshot(h)]);h.internal(autoPayload({requestId:god.id}));combatEvidence(h,{requestId:god.id});
  const actual=h.room.current.skills.find(item=>item.id===god.id);
  assert.equal(runtimeSkillEffect(h.room,actual).sourceId,h.ids[3]);
  assert.equal(actual.executionConfirmed,true);
  assert.deepEqual(actual.collaboration.acknowledgedPlayerIds,[]);
});
