import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

// The chameleon (34) must first take its locked three-way disguise before play.
const activePreRoles = [3, 4, 7, 12, 13, 14, 15, 16, 17, 18, 19, 22, 23, 25, 29, 30, 31, 34];

function room(roleId = 3, borrowedRoleId) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, seat: i + 1 }));
  return {
    id: 'preparation-room', phase: 'pregame', workflowVersion: 2, roundNumber: 1,
    players, god: borrowedRoleId !== undefined ? { id: 'god', name: '裁判' } : undefined,
    current: {
      picks: Object.fromEntries(players.map((p, i) => [p.id, i === 0 ? roleId : 1])),
      skills: [], god: { borrowedRoleId }, rankings: Array(8).fill(null),
      notices: [], combatEvents: [], rounds: [],
    }, rounds: [],
  };
}

function addSkill(state, { playerId = 'p1', roleId = state.current.picks[playerId], kind = roleId === 7 ? 'copy' : 'use', status = 'approved', payload = {}, god = false } = {}) {
  const request = { id: `skill-${state.current.skills.length}`, playerId, roleId, kind, status, payload, ...(god ? { actorType: 'god', ownerId: state.god.id } : {}) };
  state.current.skills.push(request);
  return request;
}

function participant(state, id = 'p1') { return pregamePreparation(state).participants.find(p => p.id === id); }

test('preparation follows all actual declaration stages and excludes automatic passives', () => {
  for (let role = 1; role <= ANIMAL_ROLE_COUNT; role++) {
    const state = room(role), result = pregamePreparation(state);
    const required = activePreRoles.includes(role);
    assert.equal(participant(state).required, required, `role ${role}`);
    assert.equal(participant(state).status, required ? 'waiting' : 'unnecessary', `role ${role}`);
    assert.equal(result.requiredCount, required ? 1 : 0);
    assert.equal(result.ready, !required);
  }
});

test('waiting, pending, rejection and approval update separate submission and confirmation progress without mutation', () => {
  const state = room(3);
  assert.deepEqual(pregamePreparation(state).waitingIds, ['p1']);
  const request = addSkill(state, { status: 'pending', payload: { targetId: 'private-target' } });
  let progress = pregamePreparation(state);
  assert.equal(progress.submittedCount, 1); assert.equal(progress.confirmedCount, 0);
  assert.equal(progress.pendingCount, 1); assert.deepEqual(progress.waitingIds, []); assert.equal(progress.ready, false);
  request.status = 'rejected'; assert.equal(participant(state).status, 'waiting');
  request.status = 'approved'; progress = pregamePreparation(state);
  assert.equal(progress.confirmedCount, 1); assert.equal(progress.pendingCount, 0); assert.equal(progress.ready, true);
  const before = structuredClone(state); pregamePreparation(state); assert.deepEqual(state, before);
});

test('parrot approval still requires a copied pregame use and resets to waiting after rejection', () => {
  const state = room(7); state.current.picks.p2 = 3;
  addSkill(state, { kind: 'copy', payload: { targetId: 'p2', copiedRoleId: 3 } });
  assert.equal(participant(state).status, 'waiting');
  assert.deepEqual(pregamePreparation(state).waitingIds, ['p1', 'p2']);
  const use = addSkill(state, { kind: 'use', status: 'pending', payload: { targetId: 'p3', copiedRoleId: 3 } });
  assert.equal(participant(state).status, 'pending');
  use.status = 'approved'; assert.equal(participant(state).status, 'approved');
  use.status = 'rejected'; assert.equal(participant(state).status, 'waiting');
});

test('pending parrot copying waits for the judge before requesting the separately copied ability', () => {
  const state = room(7); state.current.picks.p2 = 3;
  const copy = addSkill(state, { status: 'pending', payload: { targetId: 'p2', copiedRoleId: 3 } });
  assert.equal(participant(state).status, 'pending');
  assert.equal(pregamePreparation(state).pendingCount, 1);
  copy.status = 'approved';
  assert.equal(participant(state).status, 'waiting');
  assert.equal(pregamePreparation(state).pendingCount, 0);
});

test('parrot copying a during, post or passive ability completes its pregame declaration without a second use', () => {
  for (const copiedRole of [1, 2, 6, 8, 9, 11, 21, 20]) {
    const state = room(7); state.current.picks.p2 = copiedRole;
    addSkill(state, { payload: { targetId: 'p2', copiedRoleId: copiedRole } });
    if ([2, 11, 21, 20].includes(copiedRole)) addSkill(state, { kind: 'use', status: 'pending', payload: {} });
    assert.equal(participant(state).status, 'approved', `copied ${copiedRole}`);
    assert.equal(participant(state).required, true, 'copy remains part of completed pregame progress');
  }
});

test('native automatic passive pending records do not require a player declaration', () => {
  for (const role of [2, 11, 21, 20]) {
    const state = room(role); addSkill(state, { status: 'pending' });
    assert.equal(participant(state).status, 'unnecessary');
    assert.equal(pregamePreparation(state).pendingCount, 0);
  }
});

test('first-game God must declare early ineffective abilities and poison numbers without awaiting in-game targets', () => {
  for (const role of [15, 13]) {
    const state = room(1, role);
    assert.equal(participant(state, 'god').status, 'waiting');
    const request = addSkill(state, { playerId: null, roleId: role, god: true, payload: { gameRound: 7, targetRank: 2 } });
    Object.assign(request, { effectStatus: 'ineffective', executionStatus: 'awaiting_target', awaitingBinding: true });
    assert.equal(participant(state, 'god').status, 'approved');
    assert.equal(pregamePreparation(state).ready, true);
  }
});

test('God parrot copies before play, requires copied pregame use and keeps the subject separate from the owning God', () => {
  const state = room(3, 7);
  addSkill(state, { payload: { targetId: 'p3' } });
  addSkill(state, { playerId: null, roleId: 7, god: true, payload: { copiedRoleId: 3, targetId: 'p1' } });
  assert.equal(participant(state, 'god').status, 'waiting');
  assert.equal(participant(state).status, 'approved');
  addSkill(state, { playerId: null, roleId: 7, kind: 'use', god: true, payload: { copiedRoleId: 3, targetId: 'p2' } });
  assert.equal(participant(state, 'god').status, 'approved');
});

test('missing God choice blocks final readiness without fabricating a missing skill', () => {
  const state = room(1, null), result = pregamePreparation(state);
  assert.equal(result.godMissing, true); assert.equal(result.ready, false);
  assert.deepEqual(result.waitingIds, []); assert.equal(result.requiredCount, 0);
  assert.equal(participant(state, 'god').status, 'waiting');
});

test('HTTP projection exposes the same safe progress to every viewer without any role or target details', () => {
  const state = room(7, 3);
  addSkill(state, { payload: { targetId: 'p2', copiedRoleId: 3 } });
  const request = addSkill(state, { playerId: null, roleId: 3, god: true, status: 'pending', payload: { targetId: 'private-target' } });
  Object.assign(request, { targetIds: ['private-target'], summary: '私密技能说明', judgeNote: '裁判记录' });
  const before = structuredClone(state);
  const views = [{ isJudge: true }, { playerId: 'p1' }, { playerId: 'p2' }, {}].map(viewer => projectRoom(state, viewer).current.preparation);
  views.forEach(progress => assert.deepEqual(progress, pregamePreparation(state)));
  const json = JSON.stringify(views[0]);
  for (const field of ['private-target', 'copiedRoleId', 'roleId', 'targetId', 'payload', 'summary', 'judgeNote', '私密技能说明']) assert.equal(json.includes(field), false, field);
  assert.deepEqual(state, before);
});

function engineFixture({ strict = true } = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '赛前确认裁判', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `确认选手${i + 1}`, role: 'player' }));
  const created = engine.createRoom(judge.token, { title: '赛前确认验证', settings: strict ? { pregameConfirmationVersion: 1, injectedField: true } : {} });
  for (const [i, actor] of players.entries()) engine.action(created.id, actor.token, { type: 'join', seat: i + 1, revision: engine.getPrivateRoom(created.id).revision });
  const current = engine.getPrivateRoom(created.id);
  current.phase = 'pregame';
  current.current.picks = Object.fromEntries(current.players.map((p, i) => [p.id, [3, 4, 11, 20, 1, 2, 6, 8][i]]));
  current.current.god.borrowedRoleId = 9;
  const action = (actor, type, payload = {}, revision = engine.getPrivateRoom(created.id).revision) => engine.action(created.id, actor.token, { type, ...payload, revision });
  return { engine, judge, players, id: created.id, action, get room() { return engine.getPrivateRoom(created.id); } };
}

test('only explicitly enabled new rooms enforce a judge-confirmed exact omission list', () => {
  const g = engineFixture(), omitted = pregamePreparation(g.room).waitingIds;
  assert.equal(g.room.settings.pregameConfirmationVersion, 1);
  assert.equal(g.room.settings.injectedField, undefined);
  assert.equal(omitted.length, 2);
  const before = g.engine.serialize();
  for (const skipped of [undefined, null, [], omitted.slice(0, 1), [...omitted, omitted[0]], [...omitted, 'someone-else'], omitted.map(() => 'someone-else')]) {
    assert.throws(() => g.action(g.judge, 'start_game', skipped === undefined ? {} : { skipPregamePlayerIds: skipped }), error => error.status === 409);
    assert.deepEqual(g.engine.serialize(), before, 'failed gate commits neither passive activation nor a phase change');
  }
  const started = g.action(g.judge, 'start_game', { skipPregamePlayerIds: [...omitted].reverse() });
  assert.equal(started.phase, 'playing');
  assert.equal(started.current.skills.filter(request => request.automatic).length, 3);
  const elephant = started.current.skills.find(request => request.roleId === 2);
  assert.equal(elephant.status, 'approved'); assert.equal(elephant.automaticReason, 'elimination_passive');
  const legacy = engineFixture({ strict: false });
  assert.equal(legacy.action(legacy.judge, 'start_game').phase, 'playing');
});

test('the omission override cannot bypass pending confirmation, player permissions or stale revisions', () => {
  const g = engineFixture();
  const originalRevision = g.room.revision, originalMissing = pregamePreparation(g.room).waitingIds;
  assert.throws(() => g.action(g.players[0], 'start_game', { skipPregamePlayerIds: originalMissing }), error => error.status === 403);
  const subject = g.room.players[0];
  g.action(g.players[0], 'request_skill', { payload: { targetId: g.room.players[4].id } });
  assert.throws(() => g.action(g.judge, 'start_game', { skipPregamePlayerIds: originalMissing }, originalRevision), error => error.status === 409 && /房间已更新/.test(error.message));
  assert.throws(() => g.action(g.judge, 'start_game', { skipPregamePlayerIds: originalMissing }), error => error.status === 409, 'old omissions cannot overwrite a newly approved declaration');
  assert.equal(g.room.current.skills.find(request => request.playerId === subject.id).status, 'approved');
  const updatedMissing = pregamePreparation(g.room).waitingIds;
  assert.equal(updatedMissing.length, 1);
  const pending = { id: 'pending-pregame', playerId: g.room.players[1].id, roleId: 4, kind: 'use', status: 'pending', payload: { targetId: g.room.players[4].id } };
  g.room.current.skills.push(pending);
  assert.throws(() => g.action(g.judge, 'start_game', { skipPregamePlayerIds: updatedMissing }), error => error.status === 409 && /待确认技能/.test(error.message));
});

test('a previously confirmed omission list is rejected when nobody is now missing', () => {
  const g = engineFixture(), oldMissing = pregamePreparation(g.room).waitingIds;
  for (const [i, target] of [[0, 4], [1, 5]]) g.action(g.players[i], 'request_skill', { payload: { targetId: g.room.players[target].id } });
  assert.deepEqual(pregamePreparation(g.room).waitingIds, []);
  assert.throws(() => g.action(g.judge, 'start_game', { skipPregamePlayerIds: oldMissing }), error => error.status === 409);
  assert.equal(g.action(g.judge, 'start_game').phase, 'playing');
});
