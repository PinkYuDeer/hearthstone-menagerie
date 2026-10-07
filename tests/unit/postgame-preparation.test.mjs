import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';

const ordinary = [1, 3, 4, 5, 8, 9, 10, 11];

function state(roleId = 1, borrowedRoleId) {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}` }));
  return {
    id: 'postgame-room', workflowVersion: 2, roundNumber: 1, phase: 'postgame', players,
    god: borrowedRoleId ? { id: 'god', name: '裁判' } : undefined, rounds: [],
    current: {
      picks: Object.fromEntries(players.map((player, index) => [player.id, index === 0 ? roleId : 1])),
      rankings: ['p2', 'p3', 'p4', 'p1', 'p5', 'p6', 'p7', 'p8'], skills: [],
      god: { borrowedRoleId, boundPlayerId: 'p5' }, eliminationRounds: {}, notices: [], combatEvents: [],
    },
  };
}

function addSkill(room, { playerId = 'p1', roleId = room.current.picks[playerId], kind = 'use', status = 'approved', payload = {}, god = false } = {}) {
  const request = { id: `request-${room.current.skills.length}`, playerId, roleId, kind, status, payload, ...(god ? { actorType: 'god', ownerId: room.god.id } : {}) };
  room.current.skills.push(request);
  return request;
}

function entry(room, id = 'p1') { return postgamePreparation(room).participants.find(item => item.id === id); }

test('all twenty-three animals follow actual postgame stages and automatic passives never demand another use', () => {
  for (let roleId = 1; roleId <= 23; roleId++) {
    const room = state(roleId), progress = postgamePreparation(room);
    const active = [2, 6].includes(roleId);
    assert.equal(entry(room).required, active, `animal ${roleId}`);
    assert.equal(entry(room).status, active ? 'waiting' : 'unnecessary', `animal ${roleId}`);
    assert.equal(progress.hasPostgame, active, `animal ${roleId}`);
  }
});

test('elephant is actionable only for final positions four through eight, never for a missing position', () => {
  for (let rank = 0; rank <= 8; rank++) {
    const room = state(2);
    room.current.rankings = Array(8).fill(null);
    if (rank) room.current.rankings[rank - 1] = 'p1';
    assert.equal(entry(room).required, rank >= 4, `position ${rank}`);
    assert.equal(postgamePreparation(room).hasPostgame, rank >= 4, `position ${rank}`);
  }
});

test('waiting, pending, approval, and rejection use separate progress without consuming rejected allowances', () => {
  const room = state(6), request = addSkill(room, { status: 'pending', payload: { targetId: 'private-target' } });
  assert.equal(entry(room).status, 'pending');
  assert.equal(postgamePreparation(room).pendingCount, 1);
  assert.equal(postgamePreparation(room).submittedCount, 1);
  assert.deepEqual(postgamePreparation(room).waitingIds, []);
  request.status = 'rejected';
  assert.equal(entry(room).status, 'waiting');
  assert.deepEqual(postgamePreparation(room).waitingIds, ['p1']);
  request.status = 'approved';
  assert.equal(entry(room).status, 'approved');
  assert.equal(postgamePreparation(room).confirmedCount, 1);
  assert.equal(postgamePreparation(room).hasPostgame, false);
  assert.equal(postgamePreparation(room).ready, true);
  const before = structuredClone(room); postgamePreparation(room); assert.deepEqual(room, before);
});

test('an elephant already used upon elimination has no second postgame allowance', () => {
  const room = state(2); addSkill(room);
  assert.deepEqual(postgamePreparation(room).waitingIds, []);
  assert.equal(entry(room).status, 'approved');
  assert.equal(postgamePreparation(room).hasPostgame, false);
});

test('parrot needs an approved copy, and copying a postgame ability still leaves its separate use waiting', () => {
  const room = state(7); room.current.picks.p2 = 6;
  const copy = addSkill(room, { kind: 'copy', status: 'pending', payload: { targetId: 'p2', copiedRoleId: 6 } });
  assert.equal(entry(room).required, false);
  copy.status = 'rejected'; assert.equal(entry(room).required, false);
  copy.status = 'approved'; assert.equal(entry(room).required, true);
  assert.equal(entry(room).status, 'waiting');
  const use = addSkill(room, { kind: 'use', payload: { copiedRoleId: 6, targetId: 'p3' } });
  assert.equal(entry(room).status, 'approved');
  use.status = 'rejected'; assert.equal(entry(room).status, 'waiting');
});

test('native, copied, and borrowed panda reviews stay optional and contain no skill target or animal payload', () => {
  const room = state(20, 20); room.current.picks.p2 = 7;
  addSkill(room);
  addSkill(room, { playerId: 'p2', roleId: 7, kind: 'copy', payload: { targetId: 'p1', copiedRoleId: 20 } });
  addSkill(room, { playerId: 'p2', roleId: 7, payload: { copiedRoleId: 20 } });
  addSkill(room, { playerId: 'p5', roleId: 20, god: true });
  const result = postgamePreparation(room);
  assert.equal(result.pandaReviewCount, 3);
  assert.equal(result.hasPostgame, true);
  assert.equal(result.requiredCount, 0);
  assert.deepEqual(result.waitingIds, []);
  assert.equal(result.ready, true);
  result.pandaReviews.forEach(review => assert.deepEqual(Object.keys(review).sort(), ['id', 'kind', 'name', 'requestId']));
  assert.equal(entry(room, 'god').required, false);
});

test('first-game borrowed elephant before round nine is unavailable, while later elimination and later games remain actionable', () => {
  const room = state(1, 2);
  assert.equal(entry(room, 'god').required, true, 'unknown first-game timing does not invent an early elimination');
  room.current.eliminationRounds.p5 = 8;
  assert.equal(entry(room, 'god').required, false);
  assert.equal(postgamePreparation(room).hasPostgame, false);
  room.current.eliminationRounds.p5 = 9;
  assert.equal(entry(room, 'god').required, true);
  assert.deepEqual(postgamePreparation(room).waitingIds, ['god']);
  room.current.eliminationRounds.p5 = 2; room.roundNumber = 2;
  assert.equal(entry(room, 'god').required, true);
  room.current.eliminationRounds = {};
  room.roundNumber = 1;
  assert.equal(entry(room, 'god').required, true, 'unknown timing never invents a missed window');
});

test('common postgame progress is identical across viewers and does not disclose private choices', () => {
  const room = state(6, 6);
  const request = addSkill(room, { playerId: 'p5', roleId: 6, god: true, status: 'pending', payload: { targetId: 'secret-target' } });
  Object.assign(request, { targetIds: ['secret-target'], summary: '私密说明', judgeNote: '私密记录' });
  const before = structuredClone(room), expected = postgamePreparation(room);
  for (const viewer of [{ isJudge: true }, { playerId: 'p1' }, { playerId: 'p5' }, {}]) {
    const safe = structuredClone(expected);
    if (!viewer.isJudge) { delete safe.pandaReviewCount; delete safe.pandaReviews; }
    assert.deepEqual(projectRoom(room, viewer).current.postgamePreparation, safe);
  }
  const json = JSON.stringify(expected);
  for (const hidden of ['secret-target', 'roleId', 'targetId', 'payload', 'summary', 'judgeNote', '私密说明']) assert.equal(json.includes(hidden), false, hidden);
  assert.deepEqual(room, before);
  room.phase = 'playing'; assert.equal(projectRoom(room).current.postgamePreparation, undefined);
});

function game({ roles = ordinary, borrowedRole, strict = true, autoConfirm = true } = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2, autoConfirmScoreSkills: autoConfirm, executionWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '局后裁判', role: 'judge' });
  const helper = engine.createSession({ name: '局后辅助', role: 'judge' });
  const outsider = engine.createSession({ name: '外部裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `局后选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(judge.token, { title: '局后阶段验证', plannedRounds: 1, settings: { ...(strict ? { postgameConfirmationVersion: 1 } : {}), injected: true } });
  const action = (actor, type, payload = {}, revision = room.revision) => (room = engine.action(room.id, actor.token, { type, ...payload, revision }));
  const reject = (actor, type, payload = {}, status = 409, revision = room.revision) => {
    const before = engine.serialize();
    assert.throws(() => action(actor, type, payload, revision), error => error.status === status);
    assert.deepEqual(engine.serialize(), before, 'rejected actions commit no partial state');
  };
  for (const [index, actor] of actors.entries()) action(actor, 'join', { seat: index + 1 });
  action(helper, 'join_judge'); action(judge, 'begin_ban');
  const all = Array.from({ length: 23 }, (_, index) => index + 1), banned = all.filter(role => !roles.includes(role) && role !== borrowedRole).slice(0, 8);
  for (const [index, actor] of actors.entries()) action(actor, 'ban', { roles: [banned[index]] });
  const available = all.filter(role => !banned.includes(role)), desired = [...roles, ...available.filter(role => !roles.includes(role))];
  const stream = [8, 7, 6, 5, 4, 3, 2].map(max => max - 1);
  for (let index = available.length - 1; index > 0; index--) {
    const next = available.indexOf(desired[index]); stream.push(next);
    [available[index], available[next]] = [available[next], available[index]];
  }
  engine.randomInt = () => stream.shift(); action(judge, 'advance'); action(judge, 'advance');
  assert.deepEqual(room.players.map(player => room.current.picks[player.id]), roles);
  if (borrowedRole) action(judge, 'choose_god_role', { roleId: borrowedRole });
  const ids = room.players.map(player => player.id);
  const request = (index, payload) => {
    action(actors[index], 'request_skill', { payload });
    return room.current.skills.findLast(item => item.actorType !== 'god' && item.playerId === ids[index] && item.kind === (payload?.mode === 'copy' ? 'copy' : 'use')).id;
  };
  const rankings = (order = ids) => {
    order.forEach((playerId, index) => action(judge, 'rank', { playerId, rank: index + 1 }));
    order.slice(1).forEach((playerId, index) => action(judge, 'set_elimination_round', { playerId, gameRound: 30 - index }));
  };
  const start = () => {
    action(judge, 'start_game');
    if (borrowedRole) action(judge, 'bind_god', { gameRound: 8, alivePlayerIds: ids });
  };
  const view = actor => {
    const privateRoom = engine.getPrivateRoom(room.id);
    return projectRoom(privateRoom, roomViewer(engine, privateRoom, actor));
  };
  return { engine, judge, helper, outsider, actors, ids, action, reject, request, rankings, start, view, get room() { return room; } };
}

test('no available postgame skill immediately calculates scoring and enters settlement, with ordinary judge permissions', () => {
  const g = game(); g.start(); g.rankings();
  g.reject(g.actors[0], 'finish_game', {}, 403);
  g.reject(g.outsider, 'finish_game', {}, 403);
  g.action(g.helper, 'finish_game');
  assert.equal(g.room.phase, 'settlement'); assert.equal(g.room.current.postgameSkipped, true);
  assert.equal(g.room.current.skillResults.length, 8);
  assert.deepEqual(g.room.current.skillResults.map(item => item.finalScore), [9, 7, 6, 5, 4, 3, 2, 1]);
  g.action(g.judge, 'prepare_settlement');
  g.action(g.judge, 'confirm_settlement'); assert.equal(g.room.phase, 'finished');
});

test('unused eligible elephant stays postgame, but an already used elephant skips the empty postgame step', () => {
  for (const used of [false, true]) {
    const g = game({ roles: [1, 3, 4, 2, 8, 9, 10, 11] }); g.start(); g.rankings();
    if (used) g.request(3, {});
    g.action(g.judge, 'finish_game');
    assert.equal(g.room.phase, used ? 'settlement' : 'postgame');
    if (!used) assert.deepEqual(g.room.current.postgamePreparation.waitingIds, [g.ids[3]]);
    else assert.equal(g.room.current.skillResults.find(item => item.playerId === g.ids[3]).finalScore, 7);
  }
});

test('new rooms require an exact explicit omission list, while old rooms retain their confirmed transition', () => {
  const g = game({ roles: [6, 1, 3, 2, 8, 9, 10, 11] }); g.start(); g.rankings(); g.action(g.judge, 'finish_game');
  assert.equal(g.room.settings.postgameConfirmationVersion, 1); assert.equal(g.room.settings.injected, undefined);
  const omitted = g.room.current.postgamePreparation.waitingIds; assert.deepEqual(omitted, [g.ids[0], g.ids[3]]);
  for (const skipPostgamePlayerIds of [undefined, null, [], omitted.slice(0, 1), [...omitted, omitted[0]], [...omitted, 'other'], 'bad']) g.reject(g.judge, 'prepare_settlement', { skipPostgamePlayerIds });
  g.action(g.helper, 'prepare_settlement', { skipPostgamePlayerIds: [...omitted].reverse() }); assert.equal(g.room.phase, 'settlement');
  const legacy = game({ roles: [6, ...ordinary.slice(1)], strict: false }); legacy.start(); legacy.rankings(); legacy.action(legacy.judge, 'finish_game');
  assert.equal(legacy.room.settings.postgameConfirmationVersion, undefined);
  legacy.action(legacy.judge, 'prepare_settlement'); assert.equal(legacy.room.phase, 'settlement');
});

test('newly submitted skills invalidate stale omission lists and stale revisions, without approving or skipping pending requests', () => {
  const g = game({ roles: [6, ...ordinary.slice(1)], autoConfirm: false }); g.start(); g.rankings(); g.action(g.judge, 'finish_game');
  const missing = g.room.current.postgamePreparation.waitingIds, revision = g.room.revision;
  const requestId = g.request(0, { targetId: g.ids[1] });
  assert.equal(g.room.current.postgamePreparation.pendingCount, 1);
  g.reject(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: missing }, 409, revision);
  g.reject(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: missing });
  g.reject(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: [] });
  g.action(g.judge, 'resolve_skill', { requestId, approved: false });
  assert.deepEqual(g.room.current.postgamePreparation.waitingIds, missing, 'rejected skills can be submitted again');
  const retry = g.request(0, { targetId: g.ids[2] }); g.action(g.judge, 'resolve_skill', { requestId: retry, approved: true });
  g.reject(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: missing });
  g.reject(g.actors[0], 'prepare_settlement', {}, 403);
  g.reject(g.outsider, 'prepare_settlement', {}, 403);
  g.action(g.judge, 'prepare_settlement');
  assert.equal(g.room.current.skillResults.find(item => item.playerId === g.ids[0]).finalScore, 10);
});

test('automatic panda preserves an optional review step without reactivation, and simultaneous-place adjudication persists into scores and history', () => {
  const g = game({ roles: [20, ...ordinary.slice(1)] }); g.start();
  const passive = g.room.current.skills.find(item => item.playerId === g.ids[0]);
  assert.equal(passive.automatic, true); g.rankings([g.ids[1], g.ids[2], g.ids[3], g.ids[0], ...g.ids.slice(4)]);
  g.action(g.judge, 'finish_game'); assert.equal(g.room.phase, 'postgame');
  assert.equal(g.room.current.postgamePreparation.pandaReviewCount, 1);
  assert.deepEqual(g.room.current.postgamePreparation.waitingIds, []);
  g.reject(g.actors[0], 'adjudicate_panda', { requestId: passive.id, payload: { simultaneousPlayerIds: [g.ids[4]] } }, 403);
  g.action(g.helper, 'adjudicate_panda', { requestId: passive.id, payload: { simultaneousPlayerIds: [g.ids[4]] } });
  g.action(g.judge, 'prepare_settlement');
  assert.equal(g.room.current.skillResults.find(item => item.playerId === g.ids[4]).skillScore, 0);
  assert.equal(g.room.current.skillResults.find(item => item.playerId === g.ids[5]).skillScore, 1);
  g.action(g.judge, 'confirm_settlement');
  assert.deepEqual(g.room.rounds[0].skills.find(item => item.id === passive.id).payload.simultaneousPlayerIds, [g.ids[4]]);
});

test('copied panda stays an optional review and copied weasel stays an independently required postgame use', () => {
  for (const copiedRole of [20, 6]) {
    const g = game({ roles: [7, copiedRole, ...ordinary.filter(role => role !== copiedRole).slice(0, 6)] });
    g.request(0, { mode: 'copy', targetId: g.ids[1] }); g.start(); g.rankings(); g.action(g.judge, 'finish_game');
    const own = g.room.current.postgamePreparation.participants.find(item => item.id === g.ids[0]);
    if (copiedRole === 20) {
      assert.equal(own.required, false); assert.equal(g.room.current.postgamePreparation.pandaReviewCount, 2);
      g.action(g.judge, 'prepare_settlement');
    } else {
      assert.equal(own.status, 'waiting'); assert.equal(own.required, true);
      g.request(0, { mode: 'use', targetId: g.ids[2] });
      g.action(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: [g.ids[1]] });
      assert.equal(g.room.current.skillResults.find(item => item.playerId === g.ids[0]).skillScore, 1);
    }
  }
});

test('God borrowed panda stays optional, while God borrowed weasel waits under its owner ID without exposing its chosen target', () => {
  for (const borrowedRole of [20, 6]) {
    const g = game({ borrowedRole }); g.start(); g.rankings(); g.action(g.judge, 'finish_game');
    assert.equal(g.room.phase, 'postgame');
    const progress = g.room.current.postgamePreparation, godId = g.room.god.id;
    if (borrowedRole === 20) { assert.deepEqual(progress.waitingIds, []); assert.equal(progress.pandaReviewCount, 1); }
    else {
      assert.deepEqual(progress.waitingIds, [godId]);
      g.action(g.judge, 'request_god_skill', { payload: { targetId: g.ids[0] } });
      for (const actor of g.actors) {
        const current = g.view(actor).current;
        assert.deepEqual(current.postgamePreparation.waitingIds, []);
        assert.equal(current.skills.find(item => item.actorType === 'god').payload, undefined);
      }
    }
    g.action(g.judge, 'prepare_settlement');
    assert.equal(g.room.current.godResult.finalScore, g.room.current.skillResults.find(item => item.playerId === g.room.current.god.boundPlayerId).finalScore);
  }
});

test('restored old rooms keep optional panda adjudication and new rooms persist the strict postgame gate', () => {
  const g = game({ roles: [20, 6, ...ordinary.slice(2)] }); g.start(); g.rankings(); g.action(g.judge, 'finish_game');
  const restored = new TournamentEngine(g.engine.serialize(), { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const room = restored.getRoom(g.room.id);
  assert.deepEqual(room.current.postgamePreparation, g.room.current.postgamePreparation);
  assert.equal(room.settings.postgameConfirmationVersion, 1);
  assert.throws(() => restored.action(room.id, g.judge.token, { type: 'prepare_settlement', revision: room.revision }), error => error.status === 409);
  assert.equal(restored.action(room.id, g.judge.token, { type: 'prepare_settlement', revision: room.revision, skipPostgamePlayerIds: room.current.postgamePreparation.waitingIds }).phase, 'settlement');
});

test('confirmed omission cannot bypass pending kill registrations, damage reports, or required collaborator completion', () => {
  const g = game({ roles: [6, 17, 21, 16, 8, 9, 10, 11], autoConfirm: false });
  const wolf = g.request(1, { targetIds: [g.ids[2], g.ids[3], g.ids[4]] });
  const skunk = g.request(2, {}), turtle = g.request(3, { targetId: g.ids[4] });
  for (const requestId of [wolf, skunk, turtle]) g.action(g.judge, 'resolve_skill', { requestId, approved: true });
  g.start(); g.rankings(); g.action(g.judge, 'finish_game');
  const skipped = g.room.current.postgamePreparation.waitingIds;
  g.action(g.actors[1], 'record_combat', { skillRequestId: wolf, killerId: g.ids[1], victimId: g.ids[2], gameRound: 30 });
  g.action(g.actors[2], 'report_skunk_damage', { entries: [{ killerId: g.ids[4] }] });
  g.action(g.judge, 'notify_skill', { requestId: turtle });
  g.reject(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: skipped });
  g.action(g.judge, 'resolve_combat_report', { reportId: g.room.current.combatReports[0].id, approved: true });
  g.reject(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: skipped });
  g.action(g.judge, 'resolve_skunk_damage', { reportId: g.room.current.damageReports[0].id, approved: true });
  g.reject(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: skipped });
  g.action(g.actors[4], 'complete_skill_collaboration', { requestId: turtle });
  assert.equal(g.action(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: skipped }).phase, 'settlement');
});

test('first-game borrowed elephant actually skips if its bound player leaves in round eight, and waits after round nine', () => {
  for (const gameRound of [8, 9]) {
    const g = game({ borrowedRole: 2 }); g.start(); g.rankings();
    const hostId = g.room.current.god.boundPlayerId;
    g.action(g.judge, 'set_elimination_round', { playerId: hostId, gameRound });
    g.action(g.judge, 'finish_game');
    assert.equal(g.room.phase, gameRound === 8 ? 'settlement' : 'postgame');
    if (gameRound === 9) assert.deepEqual(g.room.current.postgamePreparation.waitingIds, [g.room.god.id]);
  }
});

test('only judges can inspect optional panda reviews, especially for the secret God ability and its request ID', () => {
  const g = game({ borrowedRole: 20 }); g.start(); g.rankings(); g.action(g.judge, 'finish_game');
  const progress = g.view(g.judge).current.postgamePreparation;
  assert.equal(progress.pandaReviewCount, 1);
  assert.equal(progress.pandaReviews[0].id, g.room.god.id);
  assert.equal(progress.pandaReviews[0].requestId, g.room.current.skills.find(item => item.actorType === 'god').id);
  const participants = progress.participants;
  for (const actor of [...g.actors, g.outsider]) {
    const hidden = g.view(actor).current.postgamePreparation;
    assert.equal(hidden.pandaReviewCount, undefined);
    assert.equal(hidden.pandaReviews, undefined);
    assert.deepEqual(hidden.participants, participants);
    assert.equal(JSON.stringify(hidden).includes('requestId'), false);
    assert.deepEqual(Object.keys(hidden.participants[0]).sort(), ['id', 'kind', 'name', 'required', 'status']);
  }
  assert.deepEqual(g.view(g.helper).current.postgamePreparation, progress);
});
