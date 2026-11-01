import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { pregamePreparation } from '../lib/pregame.mjs';
import { skillNotices, roleForSkill, runtimeSkillEffect } from '../lib/skills.mjs';

const passiveRoles = [27, 5, 11, 20, 21, 24, 26, 2];
const options = { formalSettlementGuard() {}, betaTestRoomsEnabled: true, fullCompanionTestOnly: true,
  randomInt: () => 0, godWorkflowVersion: 1, autoConfirmScoreSkills: false };

function fixture(roles = passiveRoles) {
  const engine = new TournamentEngine({}, options);
  const judge = engine.createSession({ name: 'RestartJudge#1000', role: 'judge' });
  const outsider = engine.createSession({ name: 'OtherJudge#1000', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `RestartSeat${index + 1}#1000`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: 'Restart isolation', plannedRounds: 3 }).id;
  const action = (actor, type, payload = {}) => engine.action(id, actor.token,
    { type, revision: engine.getPrivateRoom(id).revision, ...payload });
  for (const [index, actor] of actors.entries()) action(actor, 'join', { seat: index + 1 });
  const room = engine.getPrivateRoom(id), ids = room.players.map(player => player.id);
  room.phase = 'pregame';
  Object.assign(room.current, { picks: Object.fromEntries(ids.map((playerId, index) => [playerId, roles[index]])),
    bans: { [ids[0]]: [1] }, banConfirmed: { [ids[0]]: true }, banOrder: ids.slice(0, 3), pickOrder: [...ids],
    draftWorkflowVersion: 3, draftTurnId: 'draft-choice', lockedPickIds: [...ids],
    pickReady: Object.fromEntries(ids.map(playerId => [playerId, true])),
    pickReadinessOverride: { playerIds: [ids[7]], forcedAt: '2026-10-23T09:00:00Z', judgeName: judge.name },
    drawStartedAt: '2026-10-23T08:59:00Z', animalRefreshOpensAt: '2026-10-23T08:59:08Z',
    animalDrawConfirmed: Object.fromEntries(ids.map(playerId => [playerId, { confirmedAt: '2026-10-23T09:00:00Z' }])),
    animalRefreshes: [{ operationId: 'same-draft-operation', playerId: ids[0], fromRoleId: 3, toRoleId: roles[0] }] });
  return { engine, judge, outsider, actors, ids, id, action,
    get room() { return engine.getPrivateRoom(id); },
    restart(payload = {}) { return action(judge, 'restart_beta_game', payload); },
    approve(index, payload) {
      action(actors[index], 'request_skill', { payload });
      const request = engine.getPrivateRoom(id).current.skills.findLast(item => item.playerId === ids[index] && item.status === 'pending');
      assert.ok(request, 'the ordinary request path created a pending declaration');
      action(judge, 'resolve_skill', { requestId: request.id, approved: true });
      return engine.getPrivateRoom(id).current.skills.find(item => item.id === request.id);
    } };
}

function rejectsAtomically(f, actor, payload, status) {
  const before = f.engine.serialize();
  assert.throws(() => f.action(actor, 'restart_beta_game', payload), error => error.status === status);
  assert.deepEqual(f.engine.serialize(), before, 'rejection must not archive, reset, or advance a revision');
}

test('restart is restricted to a room judge and the enabled full companion beta capability', () => {
  const f = fixture();
  rejectsAtomically(f, f.actors[0], {}, 403);
  rejectsAtomically(f, f.outsider, {}, 403);
  for (const field of ['actor', 'authority', 'roundNumber', 'picks', 'companionAttemptId', 'skipPreparation']) {
    rejectsAtomically(f, f.judge, { [field]: field === 'actor' ? { role: 'judge' } : true }, 400);
  }
  for (const change of [
    g => { g.engine.betaTestRoomsEnabled = false; },
    g => { delete g.room.betaTest; },
    g => { g.room.betaTest.enabled = false; },
    g => { g.room.betaTest.fullCompanionTest = false; },
  ]) {
    const g = fixture(); change(g); rejectsAtomically(g, g.judge, {}, 403);
  }
});

test('restart requires an exact safe revision, a completed draft, and pregame or playing', () => {
  const f = fixture();
  for (const revision of [undefined, null, -1, 1.5, '8', NaN, Infinity, f.room.revision - 1, f.room.revision + 1]) {
    rejectsAtomically(f, f.judge, { revision }, 409);
  }
  for (const phase of ['lobby', 'ban', 'draw', 'pick', 'postgame', 'settlement', 'finished']) {
    const g = fixture(); g.room.phase = phase; rejectsAtomically(g, g.judge, {}, 409);
  }
  const missingPick = fixture(); delete missingPick.room.current.picks[missingPick.ids[7]];
  rejectsAtomically(missingPick, missingPick.judge, {}, 409);
  const missingPlayer = fixture(); missingPlayer.room.players.pop();
  rejectsAtomically(missingPlayer, missingPlayer.judge, {}, 409);
});

test('restart archives the complete old current privately and retains the round, roster, scores and draft', () => {
  const f = fixture([8, 9, 10, 27, 5, 11, 20, 2]);
  f.room.phase = 'playing';
  f.room.rounds = [{ number: 0, results: [], immutableEarlierRound: true }];
  f.room.totals = Object.fromEntries([...f.ids, f.room.god.id].map((id, index) => [id, index - 2]));
  Object.assign(f.room.current, { companionAttemptId: 'original-attempt', rankings: [...f.ids], autoWinnerId: f.ids[0],
    eliminationRounds: { [f.ids[7]]: 7 }, adjustments: { [f.ids[0]]: 5 }, notes: { [f.ids[0]]: 'old private note' },
    skills: [{ id: 'old-during', playerId: f.ids[0], roleId: 8, kind: 'use', status: 'approved', payload: { gameRound: 2, effectiveRound: 3 } },
      { id: 'old-pending', playerId: f.ids[1], roleId: 9, kind: 'use', status: 'pending', payload: {} },
      { id: 'old-rejected', playerId: f.ids[2], roleId: 10, status: 'rejected', privateAudit: { oldScreenshot: true } }],
    combatEvents: [{ id: 'old-combat', killerId: f.ids[0], victimId: f.ids[7] }],
    combatReports: [{ id: 'old-combat-report' }], battleReports: [{ id: 'old-battle-report' }],
    achievementReports: [{ id: 'old-achievement' }], postgameCombatChecks: [{ id: 'old-check' }],
    damageReports: [{ id: 'old-damage' }], notices: [{ id: 'old-notice' }],
    skillResults: [{ id: 'old-result' }], skillTrace: [{ id: 'old-trace' }], godResult: { old: true },
    formalCompanion: { gameUuid: 'old-game', sessionId: 'old-session', revision: 90 },
    formalSkillClock: { gameRound: 18 }, formalExecutionEvidence: [{ private: 'old-proof' }],
    formalExecutionPenalties: [{ private: 'old-penalty' }], formalUpgradeAssessments: [{ old: true }],
    formalLionTargets: { 10: { old: true } }, formalTargetEvidence: [{ old: true }],
    pufferfishPlayerId: f.ids[6], pufferfishResolution: { old: true },
    postgameSkipped: true, referees: [{ old: true }], unknownFuturePrivateRuntime: { nested: ['keep in archive only'] } });
  Object.assign(f.room.current.god, { boundPlayerId: f.ids[7], boundAtGameRound: 8, bindingSource: 'round-eight',
    boundAt: 'old-bound-at', roundEightAliveIds: [...f.ids], privateRuntime: true });
  const old = structuredClone(f.room.current);
  const persistent = structuredClone({ roundNumber: f.room.roundNumber, plannedRounds: f.room.plannedRounds,
    players: f.room.players, rounds: f.room.rounds, totals: f.room.totals, baseScores: f.room.baseScores });
  const revision = f.room.revision, result = f.restart();
  assert.equal(f.room.revision, revision + 1);
  assert.equal(f.room.phase, 'playing');
  assert.deepEqual({ roundNumber: f.room.roundNumber, plannedRounds: f.room.plannedRounds,
    players: f.room.players, rounds: f.room.rounds, totals: f.room.totals, baseScores: f.room.baseScores }, persistent);
  const archive = f.room.betaGameAttempts[0];
  assert.equal(archive.roundNumber, persistent.roundNumber);
  assert.equal(archive.attemptId, 'original-attempt');
  assert.ok(Number.isFinite(Date.parse(archive.archivedAt)));
  assert.deepEqual(archive.current, old);
  for (const field of ['rulesVersion', 'draftWorkflowVersion', 'draftTurnId', 'lockedPickIds', 'bans', 'banConfirmed', 'picks',
    'banOrder', 'pickOrder', 'pickReady', 'pickReadinessOverride', 'drawStartedAt', 'animalRefreshOpensAt', 'animalDrawConfirmed', 'animalRefreshes']) {
    assert.deepEqual(f.room.current[field], old[field], `same draft: ${field}`);
  }
  assert.deepEqual(f.room.current.rankings, Array(8).fill(null));
  assert.equal(f.room.current.autoWinnerId, null);
  for (const field of ['eliminationRounds', 'adjustments', 'notes']) assert.deepEqual(f.room.current[field], {});
  for (const field of ['combatEvents', 'combatReports', 'battleReports', 'achievementReports', 'postgameCombatChecks', 'damageReports', 'skillResults', 'skillTrace']) {
    assert.deepEqual(f.room.current[field], [], `fresh execution: ${field}`);
  }
  for (const field of ['formalCompanion', 'formalSkillClock', 'formalExecutionEvidence', 'formalExecutionPenalties', 'formalUpgradeAssessments',
    'formalLionTargets', 'formalTargetEvidence', 'pufferfishPlayerId', 'pufferfishResolution', 'postgameSkipped', 'referees', 'unknownFuturePrivateRuntime']) {
    assert.equal(Object.hasOwn(f.room.current, field), false, `discarded runtime: ${field}`);
  }
  assert.deepEqual(f.room.current.god, { borrowedRoleId: null, boundPlayerId: null, boundAtGameRound: null, bindingSource: null, effectStartRound: 9 });
  assert.equal(f.room.current.godResult, null);
  assert.ok(f.room.current.skills.every(request => !request.id.startsWith('old-')));
  assert.deepEqual(f.room.current.notices, skillNotices(f.room));
  for (const publicValue of [result, f.engine.getRoom(f.id), f.engine.listRooms()]) {
    const json = JSON.stringify(publicValue);
    assert.equal(json.includes('betaGameAttempts'), false);
    assert.equal(json.includes('old private note'), false);
    assert.equal(json.includes('old-game'), false);
  }
});

test('each restart has a new attempt, archives survive restoration, and prior archives stay immutable', () => {
  const f = fixture();
  f.restart();
  assert.equal(f.room.betaGameAttempts[0].attemptId, 'legacy');
  const attempt = f.room.current.companionAttemptId;
  assert.match(attempt, /^[0-9a-f-]{36}$/);
  const firstArchive = structuredClone(f.room.betaGameAttempts[0]);
  f.restart();
  assert.notEqual(f.room.current.companionAttemptId, attempt);
  assert.equal(f.room.betaGameAttempts[1].attemptId, attempt);
  assert.equal(f.room.betaGameAttempts[1].current.companionAttemptId, attempt);
  assert.deepEqual(f.room.betaGameAttempts[0], firstArchive);
  const restored = new TournamentEngine(f.engine.serialize(), options);
  assert.deepEqual(restored.getPrivateRoom(f.id).betaGameAttempts, f.room.betaGameAttempts);
  assert.equal(restored.getRoom(f.id).betaGameAttempts, undefined);
  assert.equal(restored.listRooms()[0].betaGameAttempts, undefined);
});

test('approved owl preparation reuses the choice with a fresh identity and no old execution or evidence', () => {
  const f = fixture([23, 27, 5, 11, 20, 21, 24, 2]);
  const old = f.approve(0, { gameRound: 6 });
  Object.assign(old, { replies: [{ playerId: f.ids[1], attachment: 'old-proof' }], judgeNote: 'old judge note',
    acknowledgedAt: 'old-receipt', executionConfirmed: true, evidenceRevision: 4,
    judgeUpdates: [{ kind: 'old-combat-review' }], formalTargetConflicts: [{ private: 'old-conflict' }] });
  f.room.phase = 'playing';
  f.restart();
  const next = f.room.current.skills.find(request => request.playerId === f.ids[0]);
  assert.notEqual(next.id, old.id);
  assert.deepEqual(next.payload, { gameRound: 6 });
  assert.equal(next.status, 'approved');
  assert.equal(next.reusedPregameDeclaration, true);
  assert.equal(next.judgeNote, '');
  assert.deepEqual(next.replies, []);
  for (const field of ['judgeUpdates', 'acknowledgedAt', 'executionConfirmed', 'evidenceRevision', 'formalTargetConflicts']) {
    assert.equal(Object.hasOwn(next, field), false, field);
  }
  assert.equal(f.room.phase, 'playing');
  assert.equal(f.room.current.skills.filter(request => roleForSkill(f.room, request) === 27).length, 1);
  assert.ok(f.room.current.skills.filter(request => request.automatic).every(request => !request.replies.length));
});

test('viper keeps its numeric declaration and drops the old resolved victim and evidence chain', () => {
  const f = fixture([13, 27, 5, 11, 20, 21, 24, 2]);
  const old = f.approve(0, { gameRound: 10, targetRank: 3 });
  f.room.phase = 'playing';
  f.action(f.judge, 'confirm_viper_target', { requestId: old.id, payload: { targetId: f.ids[1] } });
  const resolved = f.room.current.skills.find(request => request.id === old.id);
  Object.assign(resolved, { evidenceRequired: true, requiredEvidenceFromIds: [f.ids[1]], replies: [{ old: true }],
    collaboration: { playerIds: [f.ids[1]], acknowledgedPlayerIds: [f.ids[1]], completedPlayerIds: [f.ids[1]], completedAt: 'old-complete' } });
  f.restart();
  const next = f.room.current.skills.find(request => request.playerId === f.ids[0]);
  assert.notEqual(next.id, old.id);
  assert.deepEqual(next.payload, { hits: [{ gameRound: 10, targetRank: 3 }], gameRound: 10, targetRank: 3 });
  assert.equal(next.executionStatus, 'awaiting_target');
  assert.equal(next.evidenceRequired, true);
  assert.deepEqual(next.requiredEvidenceFromIds, []);
  assert.deepEqual(next.replies, []);
  assert.equal(next.collaboration, undefined);
  assert.equal(f.room.phase, 'playing');
});

test('hawk keeps its pregame approval but requires the new game armor before any recipient is notified', () => {
  const f = fixture([16, 27, 5, 11, 20, 21, 24, 2]);
  const old = f.approve(0, { initialArmorByPlayer: Object.fromEntries(f.ids.map((id, index) => [id, index])) });
  f.room.phase = 'playing';
  Object.assign(old, { evidenceRequired: true, replies: [{ old: true }], executionConfirmed: true });
  f.restart();
  const next = f.room.current.skills.find(request => request.playerId === f.ids[0]);
  assert.deepEqual(next.payload, { armorBased: true, awaitingArmor: true });
  assert.equal(runtimeSkillEffect(f.room, next).awaitingArmor, true);
  assert.equal(next.executionStatus, 'awaiting_armor');
  assert.equal(next.executionConfirmed, undefined);
  assert.equal(next.collaboration, undefined);
  assert.deepEqual(next.requiredEvidenceFromIds, []);
  assert.equal(f.room.phase, 'playing');
});

test('pregame entry notifications receive fresh acknowledgements and hold the restarted attempt in preparation', () => {
  const f = fixture([15, 27, 5, 11, 20, 21, 24, 2]);
  // Generate and approve the same automatic entry declaration production uses.
  f.action(f.judge, 'join_judge');
  let entry = f.room.current.skills.find(request => request.roleId === 15);
  assert.equal(entry.status, 'pending');
  f.action(f.judge, 'acknowledge_skill', { requestId: entry.id });
  entry = f.room.current.skills.find(request => request.id === entry.id);
  for (const id of entry.collaboration.playerIds) {
    f.action(f.actors[f.ids.indexOf(id)], 'acknowledge_skill_collaboration', { requestId: entry.id });
  }
  entry = f.room.current.skills.find(request => request.id === entry.id);
  assert.deepEqual([...entry.collaboration.acknowledgedPlayerIds].sort(), [...entry.collaboration.playerIds].sort());
  assert.equal(entry.collaboration.completedAt, null, 'real knowledge does not prove either combat opening');
  assert.deepEqual(entry.collaboration.completedPlayerIds, []);
  assert.deepEqual(entry.collaboration.completions, []);
  assert.notEqual(entry.executionConfirmed, true);
  f.room.phase = 'playing';
  f.restart();
  const next = f.room.current.skills.find(request => request.roleId === 15);
  assert.notEqual(next.id, entry.id);
  assert.equal(next.status, 'approved');
  assert.deepEqual(next.collaboration.playerIds, f.ids.slice(1).filter(id => f.room.current.picks[id] !== 11), 'regenerated bear immunity removes its irrelevant notification');
  assert.deepEqual(next.collaboration.acknowledgedPlayerIds, []);
  assert.deepEqual(next.collaboration.acknowledgements, []);
  assert.deepEqual(next.collaboration.completedPlayerIds, []);
  assert.deepEqual(next.collaboration.completions, []);
  assert.equal(next.collaboration.completedAt, null);
  assert.equal(f.room.phase, 'pregame');
  assert.equal(pregamePreparation(f.room).awaitingAcknowledgementCount, 1);
  assert.deepEqual(f.room.current.notices, skillNotices(f.room));
  assert.throws(() => f.action(f.judge, 'start_game'), error => error.status === 409);
  for (const id of next.collaboration.playerIds) {
    f.action(f.actors[f.ids.indexOf(id)], 'acknowledge_skill_collaboration', { requestId: next.id });
  }
  f.action(f.judge, 'start_game');
  assert.equal(f.room.phase, 'playing');
  assert.equal(f.room.current.skills.filter(request => request.roleId === 15).length, 1);
  const playing = f.room.current.skills.find(request => request.roleId === 15);
  assert.deepEqual([...playing.collaboration.acknowledgedPlayerIds].sort(), [...playing.collaboration.playerIds].sort());
  assert.equal(playing.collaboration.completedAt, null);
  assert.deepEqual(playing.collaboration.completedPlayerIds, []);
  assert.notEqual(playing.executionConfirmed, true);
  f.room.current.rankings = [...f.ids];
  assert.throws(() => f.action(f.judge, 'finish_game'), /穿山甲实际适用开场的证据核验/);
  assert.equal(f.room.phase, 'playing', 'restarted knowledge receipts never bypass actual opening evidence');
});

test('missing or invalid pregame declarations require fresh preparation instead of carrying old pending audit', () => {
  for (const status of ['missing', 'pending', 'rejected', 'invalid-approved']) {
    const f = fixture([23, 27, 5, 11, 20, 21, 24, 2]);
    if (status !== 'missing') f.room.current.skills.push({ id: 'old-choice', playerId: f.ids[0], roleId: 23, kind: 'use',
      status: status === 'invalid-approved' ? 'approved' : status, payload: { gameRound: status === 'invalid-approved' ? 2 : 6 } });
    f.room.phase = 'playing';
    f.restart();
    assert.equal(f.room.phase, 'pregame', status);
    assert.ok(pregamePreparation(f.room).waitingIds.includes(f.ids[0]), status);
    assert.ok(!f.room.current.skills.some(request => request.id === 'old-choice'), status);
    f.approve(0, { gameRound: 6 });
    f.action(f.judge, 'start_game');
    assert.equal(f.room.phase, 'playing', status);
  }
});

test('parrot copy is rebuilt before its use, including a regenerated copied passive', () => {
  for (const copied of [23, 27]) {
    const f = fixture([7, copied, 5, 11, 20, 21, 24, 2]);
    const copy = f.approve(0, { mode: 'copy', targetId: f.ids[1] });
    let use;
    if (copied === 23) {
      use = f.approve(0, { mode: 'use', gameRound: 6 });
      f.approve(1, { gameRound: 7 });
      // Storage order need not be declaration order after prior migrations.
      f.room.current.skills.reverse();
    }
    f.room.phase = 'playing';
    f.restart();
    const own = f.room.current.skills.filter(request => request.playerId === f.ids[0]);
    assert.equal(own.length, 2);
    const nextCopy = own.find(request => request.kind === 'copy'), nextUse = own.find(request => request.kind !== 'copy');
    assert.notEqual(nextCopy.id, copy.id);
    assert.equal(nextCopy.payload.copiedRoleId, copied);
    assert.equal(roleForSkill(f.room, nextUse), copied);
    if (use) { assert.notEqual(nextUse.id, use.id); assert.equal(nextUse.payload.gameRound, 6); }
    else assert.equal(nextUse.automatic, true);
    assert.equal(f.room.phase, 'playing');
  }
});

test('God pregame choice is retained with a fresh first-game binding and later rounds bind from the same totals', () => {
  const f = fixture();
  f.room.settings.godWorkflowVersion = 2;
  f.action(f.judge, 'choose_god_role', { roleId: 23 });
  f.action(f.judge, 'request_god_skill', { payload: { gameRound: 10 } });
  const old = f.room.current.skills.find(request => request.actorType === 'god');
  f.action(f.judge, 'resolve_skill', { requestId: old.id, approved: true });
  Object.assign(f.room.current.god, { boundPlayerId: f.ids[7], boundAtGameRound: 8, bindingSource: 'round-eight', boundAt: 'old-binding' });
  f.room.phase = 'playing';
  f.restart();
  const next = f.room.current.skills.find(request => request.actorType === 'god');
  assert.equal(f.room.current.god.borrowedRoleId, 23);
  assert.equal(f.room.current.god.boundPlayerId, null);
  assert.equal(f.room.current.god.boundAt, undefined);
  assert.equal(next.playerId, null);
  assert.equal(next.declaredBeforeBinding, true);
  assert.equal(next.declarationPhase, 'pre');
  assert.notEqual(next.id, old.id);
  assert.deepEqual(next.payload, { gameRound: 10 });
  assert.equal(f.room.phase, 'playing');
  f.room.roundNumber = 2;
  f.room.totals[f.ids[3]] = -20;
  const totals = structuredClone(f.room.totals);
  f.restart();
  assert.equal(f.room.current.god.boundPlayerId, f.ids[3]);
  assert.equal(f.room.current.god.effectStartRound, 1);
  assert.equal(f.room.current.god.bindingSource, 'total-score');
  assert.deepEqual(f.room.totals, totals);
  assert.equal(f.room.current.skills.find(request => request.actorType === 'god').playerId, f.ids[3]);
});

test('restart drops the discarded game live companion projection so the room waits to start again', () => {
  const f = fixture();
  f.room.phase = 'playing';
  f.room.formalCompanion = { enabled: true, version: 2, roomRound: 1, gameUuid: 'agent-old',
    rosterStatus: { gameRound: 9, players: [{ playerId: f.ids[0], health: 12 }] }, gameOver: { at: '2026-10-28T07:10:12Z' } };
  f.restart();
  assert.equal(f.room.formalCompanion, undefined);
});

test('a restart names its bots again from the new game and records when the attempt began', () => {
  const f = fixture();
  const bots = f.room.players.slice(6);
  for (const [index, bot] of bots.entries()) Object.assign(bot, { testBot: true, name: `EarlierGame${index}#1000`,
    betaPlaceholderName: `人机${index + 1}`, betaIdentityRound: f.room.roundNumber });
  f.room.betaTest.identityRound = f.room.roundNumber;
  f.restart();
  assert.deepEqual(bots.map(bot => f.room.players.find(player => player.id === bot.id).name), ['人机1', '人机2']);
  assert(bots.every(bot => f.room.players.find(player => player.id === bot.id).betaIdentityRound === undefined));
  assert.match(f.room.current.companionAttemptStartedAt, /^\d{4}-\d{2}-\d{2}T/);
});
