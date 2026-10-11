import { hawkArmorAction } from '../helpers/hawk-armor-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { roleForSkill } from '../../lib/skills.mjs';
import { projectRoom, roomViewer, canCollaborate } from '../../lib/visibility.mjs';

function fixture(roleId = 16, options = {}) {
  const engine = new TournamentEngine({}, options);
  const god = engine.createSession({ name: '撤回测试上帝', role: 'judge' });
  const helper = engine.createSession({ name: '撤回测试辅助裁判', role: 'judge' });
  const outsider = engine.createSession({ name: '房外裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `撤回选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(god.token, { title: '赛前可重新选择', settings: { pregameConfirmationVersion: 1 } }).id;
  const room = () => engine.getPrivateRoom(id);
  const action = (actor, type, payload = {}) => engine.action(id, actor.token, hawkArmorAction(room(), actor, { type, revision: room().revision, ...payload }));
  const reject = (actor, type, payload = {}, status = 409) => {
    const before = engine.serialize();
    assert.throws(() => action(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before, 'a rejected withdrawal or stale confirmation does not mutate state');
  };
  actors.forEach((actor, index) => action(actor, 'join', { seat: index + 1 }));
  action(helper, 'join_judge');
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(room().players.map((player, index) => [player.id, [roleId, 11, 20, 21, 1, 2, 6, 8][index]]));
  room().current.god.borrowedRoleId = 9;
  const ids = room().players.map(player => player.id);
  const skill = requestId => room().current.skills.find(request => request.id === requestId);
  const request = (actor, payload, type = 'request_skill') => {
    const oldIds = new Set(room().current.skills.map(item => item.id));
    action(actor, type, { payload });
    return room().current.skills.find(item => !oldIds.has(item.id) && item.kind === (payload.mode ?? 'use')).id;
  };
  const view = actor => projectRoom(engine.getRoom(id), roomViewer(engine, room(), actor));
  return { engine, id, god, helper, outsider, actors, ids, action, reject, skill, request, view, get room() { return room(); } };
}

test('a player withdraws a pending pregame declaration and submits a fresh target with a separate audit identity', () => {
  const g = fixture(), oldId = g.request(g.actors[0], { targetId: g.ids[5] });
  assert.equal(g.skill(oldId).status, 'pending');
  assert.equal(pregamePreparation(g.room).participants.find(item => item.id === g.ids[0]).status, 'pending');
  g.action(g.actors[0], 'withdraw_skill', { requestId: oldId });
  const withdrawn = g.skill(oldId);
  assert.equal(withdrawn.status, 'rejected');
  assert.ok(withdrawn.withdrawnAt);
  assert.deepEqual(withdrawn.withdrawnBy, { name: g.actors[0].name, role: 'player', playerId: g.ids[0] });
  assert.equal(withdrawn.withdrawalReason, 'self');
  assert.equal(withdrawn.payload.initialArmorByPlayer[g.ids[5]], 10, 'the old armor declaration remains in its private audit');
  assert.equal(pregamePreparation(g.room).participants.find(item => item.id === g.ids[0]).status, 'waiting');
  const newId = g.request(g.actors[0], { targetId: g.ids[6] });
  assert.notEqual(newId, oldId);
  assert.equal(g.skill(newId).status, 'pending');
  assert.equal(g.skill(newId).payload.initialArmorByPlayer[g.ids[6]], 10);
  g.reject(g.god, 'resolve_skill', { requestId: oldId, approved: true });
  g.reject(g.god, 'acknowledge_skill', { requestId: oldId });
  g.reject(g.actors[0], 'withdraw_skill', { requestId: oldId });
});

test('automatically approved scoring declarations can be withdrawn, removing their public binding and cached result', () => {
  const g = fixture(19), oldId = g.request(g.actors[0], { targetId: g.ids[5] });
  assert.equal(g.skill(oldId).status, 'approved');
  assert.equal(g.skill(oldId).automaticReason, 'score_only');
  assert.equal(g.view(g.actors[5]).current.duckBindings.length, 1);
  g.room.current.skillResults = [{ playerId: g.ids[0], skillScore: 10 }];
  g.room.current.skillTrace = [{ requestId: oldId }];
  g.room.current.godResult = { finalScore: 99 };
  g.action(g.actors[0], 'withdraw_skill', { requestId: oldId });
  assert.deepEqual(g.room.current.skillResults, []);
  assert.deepEqual(g.room.current.skillTrace, []);
  assert.equal(g.room.current.godResult, null);
  assert.equal(g.view(g.actors[5]).current.duckBindings.length, 0);
  assert.equal(pregamePreparation(g.room).participants.find(item => item.id === g.ids[0]).status, 'waiting');
  const newId = g.request(g.actors[0], { targetId: g.ids[6] });
  assert.equal(g.skill(newId).status, 'approved');
  assert.equal(g.view(g.actors[5]).current.duckBindings.length, 0);
  assert.deepEqual(g.view(g.actors[6]).current.duckBindings[0].playerIds, [g.ids[0], g.ids[6]]);
});

test('withdrawing a received and acknowledged declaration clears target warnings, evidence rights and stale confirmations', () => {
  const g = fixture(), oldId = g.request(g.actors[0], { targetId: g.ids[5] });
  g.action(g.god, 'require_skill_evidence', { requestId: oldId, required: true });
  g.action(g.god, 'acknowledge_skill', { requestId: oldId });
  g.action(g.actors[5], 'acknowledge_skill_collaboration', { requestId: oldId });
  assert.equal(pregamePreparation(g.room).ready, true);
  const oldCollaboration = structuredClone(g.skill(oldId).collaboration);
  g.action(g.actors[0], 'withdraw_skill', { requestId: oldId });
  assert.equal(g.skill(oldId).collaboration, undefined);
  assert.equal(g.skill(oldId).executionStatus, undefined);
  assert.deepEqual(g.skill(oldId).requiredEvidenceFromIds, []);
  assert.equal(canCollaborate(g.skill(oldId), roomViewer(g.engine, g.room, g.actors[5])), false);
  assert.deepEqual(g.skill(oldId).judgeUpdates.at(-1).previousState.collaboration, oldCollaboration);
  assert.equal(g.view(g.actors[5]).current.skills.find(item => item.id === oldId).collaboration, undefined);
  assert.equal(g.view(g.actors[5]).current.skills.find(item => item.id === oldId).judgeUpdates, undefined);
  assert.equal(g.room.current.notices.some(item => item.requestId === oldId), false);
  assert.equal(pregamePreparation(g.room).ready, false);
  assert.deepEqual(pregamePreparation(g.room).waitingIds, [g.ids[0]]);
  g.reject(g.god, 'start_game');
  g.reject(g.god, 'notify_skill', { requestId: oldId });
  g.reject(g.god, 'complete_skill_collaboration', { requestId: oldId });
  g.reject(g.actors[5], 'acknowledge_skill_collaboration', { requestId: oldId }, 403);
  const newId = g.request(g.actors[0], { targetId: g.ids[6] });
  g.action(g.god, 'acknowledge_skill', { requestId: newId });
  assert.deepEqual(g.skill(newId).collaboration.acknowledgedPlayerIds, []);
  assert.deepEqual(g.skill(newId).collaboration.playerIds, [g.ids[6]]);
  assert.equal(pregamePreparation(g.room).awaitingAcknowledgementCount, 1);
  g.action(g.actors[6], 'acknowledge_skill_collaboration', { requestId: newId });
  g.action(g.god, 'start_game');
  assert.equal(g.room.phase, 'playing');
});

test('withdrawal requires current player ownership, protects other players and rejects stale room revisions', () => {
  const g = fixture(), requestId = g.request(g.actors[0], { targetId: g.ids[5] });
  for (const actor of [g.actors[1], g.god, g.helper, g.outsider]) g.reject(actor, 'withdraw_skill', { requestId }, 403);
  const duplicate = g.engine.createSession({ name: g.actors[0].name, role: 'player' });
  g.reject(duplicate, 'withdraw_skill', { requestId }, 403);
  g.reject(g.actors[0], 'withdraw_skill', { requestId, revision: g.room.revision - 1 });
  g.reject(g.actors[0], 'withdraw_skill', { requestId: 'missing-request' }, 400);
  g.action(g.actors[0], 'withdraw_skill', { requestId });
});

test('a declaration cannot be withdrawn after final game entry or during later phases', () => {
  const g = fixture(3), requestId = g.request(g.actors[0], { targetId: g.ids[5] });
  g.action(g.god, 'start_game');
  assert.equal(g.room.phase, 'playing');
  g.reject(g.actors[0], 'withdraw_skill', { requestId });
  for (const phase of ['postgame', 'settlement', 'finished', 'draw', 'lobby']) {
    g.room.phase = phase;
    g.reject(g.actors[0], 'withdraw_skill', { requestId });
  }
});

test('withdrawing a parrot copy also cancels its copied pregame use while keeping unrelated declarations', () => {
  const g = fixture(7);
  g.room.current.picks[g.ids[1]] = 16;
  const nativeId = g.request(g.actors[1], { targetId: g.ids[5] });
  g.action(g.god, 'acknowledge_skill', { requestId: nativeId });
  const copyId = g.request(g.actors[0], { mode: 'copy', targetId: g.ids[1] });
  g.action(g.god, 'resolve_skill', { requestId: copyId, approved: true });
  const useId = g.request(g.actors[0], { mode: 'use', targetId: g.ids[6] });
  g.action(g.god, 'acknowledge_skill', { requestId: useId });
  g.action(g.actors[6], 'acknowledge_skill_collaboration', { requestId: useId });
  g.action(g.actors[0], 'withdraw_skill', { requestId: copyId });
  assert.equal(g.skill(copyId).status, 'rejected');
  assert.equal(g.skill(useId).status, 'rejected');
  assert.equal(g.skill(useId).withdrawalReason, 'copy_withdrawn');
  assert.equal(g.skill(useId).withdrawnWithRequestId, copyId);
  assert.equal(g.skill(useId).collaboration, undefined);
  assert.equal(g.skill(nativeId).status, 'approved');
  assert.equal(g.skill(nativeId).collaboration.playerIds[0], g.ids[5]);
  assert.equal(pregamePreparation(g.room).participants.find(item => item.id === g.ids[0]).status, 'waiting');
  const newCopy = g.request(g.actors[0], { mode: 'copy', targetId: g.ids[2] });
  assert.equal(g.skill(newCopy).status, 'approved', 'the new passive copy is automatically accepted');
  assert.equal(roleForSkill(g.room, g.skill(useId)), 16, 'the canceled use retains its original copied ability in audit');
  const restarted = new TournamentEngine(g.engine.serialize());
  assert.equal(restarted.getRoom(g.id).current.skills.find(item => item.id === useId).status, 'rejected');
});

test('withdrawal of a passive copy cancels its automatic use and prevents reactivation until a new copy is chosen', () => {
  const g = fixture(7), copyId = g.request(g.actors[0], { mode: 'copy', targetId: g.ids[1] });
  assert.equal(g.skill(copyId).status, 'approved');
  const passive = g.room.current.skills.find(item => item.playerId === g.ids[0] && item.kind === 'use' && item.status === 'approved');
  assert.equal(passive.automatic, true);
  assert.equal(roleForSkill(g.room, passive), 11);
  g.reject(g.actors[0], 'withdraw_skill', { requestId: passive.id });
  g.action(g.actors[0], 'withdraw_skill', { requestId: copyId });
  assert.equal(g.skill(passive.id).status, 'rejected');
  g.action(g.god, 'rename_room', { title: '被动撤回后' });
  assert.equal(g.room.current.skills.some(item => item.playerId === g.ids[0] && item.status === 'approved'), false);
  const newCopy = g.request(g.actors[0], { mode: 'copy', targetId: g.ids[3] });
  assert.equal(g.skill(newCopy).status, 'approved');
  const active = g.room.current.skills.find(item => item.playerId === g.ids[0] && item.kind === 'use' && item.status === 'approved');
  assert.notEqual(active.id, passive.id);
  assert.equal(roleForSkill(g.room, active), 21);
});

test('a withdrawn bear copy reopens another skill requirement whose collaboration was waived by immunity', () => {
  const g = fixture(15);
  g.room.current.picks[g.ids[1]] = 7;
  g.room.current.picks[g.ids[2]] = 11;
  const requestId = g.request(g.actors[0], { targetId: g.ids[1] });
  g.action(g.god, 'acknowledge_skill', { requestId });
  assert.equal(g.skill(requestId).collaboration.completedAt, null);
  const copyId = g.request(g.actors[1], { mode: 'copy', targetId: g.ids[2] });
  assert.equal(g.skill(requestId).executionStatus, 'immune');
  assert.equal(g.skill(requestId).collaboration.waivedReason, 'immune');
  assert.ok(g.skill(requestId).collaboration.completedAt);
  g.action(g.actors[1], 'withdraw_skill', { requestId: copyId });
  assert.equal(g.skill(requestId).executionStatus, 'awaiting_execution');
  assert.equal(g.skill(requestId).collaboration.completedAt, null);
  assert.equal(g.skill(requestId).collaboration.waivedReason, undefined);
  assert.equal(pregamePreparation(g.room).awaitingAcknowledgementCount, 1);
  g.reject(g.god, 'start_game');
});

test('withdrawing only the copied use keeps the approved copy and allows choosing a new use target', () => {
  const g = fixture(7);
  g.room.current.picks[g.ids[1]] = 3;
  const copyId = g.request(g.actors[0], { mode: 'copy', targetId: g.ids[1] });
  const useId = g.request(g.actors[0], { mode: 'use', targetId: g.ids[5] });
  g.action(g.actors[0], 'withdraw_skill', { requestId: useId });
  assert.equal(g.skill(copyId).status, 'approved');
  assert.equal(pregamePreparation(g.room).participants.find(item => item.id === g.ids[0]).status, 'waiting');
  const newId = g.request(g.actors[0], { mode: 'use', targetId: g.ids[6] });
  assert.equal(g.skill(newId).status, 'approved');
  assert.equal(g.skill(newId).payload.copiedRoleId, 3);
});

test('only the current God can withdraw a symbiosis declaration and then choose a new borrowed animal', () => {
  const g = fixture(15);
  g.action(g.god, 'choose_god_role', { roleId: 3 });
  const requestId = g.request(g.helper, { targetId: g.ids[5] }, 'request_god_skill');
  assert.equal(g.skill(requestId).status, 'approved');
  g.reject(g.helper, 'withdraw_skill', { requestId }, 403);
  g.reject(g.outsider, 'withdraw_skill', { requestId }, 403);
  g.reject(g.actors[5], 'withdraw_skill', { requestId }, 403);
  g.action(g.god, 'withdraw_skill', { requestId });
  assert.equal(pregamePreparation(g.room).participants.find(item => item.kind === 'god').status, 'waiting');
  g.action(g.god, 'choose_god_role', { roleId: 4 });
  const newId = g.request(g.god, { targetId: g.ids[6] }, 'request_god_skill');
  assert.equal(g.skill(newId).roleId, 4);
  assert.equal(g.skill(newId).status, 'approved');
});

test('God parrot withdrawal cancels its passive dependency without breaking audit projection after a different copy', () => {
  const g = fixture(15);
  g.action(g.god, 'choose_god_role', { roleId: 7 });
  const copyId = g.request(g.god, { mode: 'copy', targetId: g.ids[1] }, 'request_god_skill');
  const passive = g.room.current.skills.find(item => item.actorType === 'god' && item.kind === 'use' && item.status === 'approved');
  assert.equal(roleForSkill(g.room, passive), 11);
  g.action(g.god, 'withdraw_skill', { requestId: copyId });
  assert.equal(g.skill(passive.id).status, 'rejected');
  assert.doesNotThrow(() => g.engine.getRoom(g.id));
  const newCopy = g.request(g.god, { mode: 'copy', targetId: g.ids[0] }, 'request_god_skill');
  g.action(g.god, 'resolve_skill', { requestId: newCopy, approved: true });
  const useId = g.request(g.god, { mode: 'use', targetId: g.ids[5] }, 'request_god_skill');
  assert.equal(g.skill(useId).status, 'pending');
  assert.equal(roleForSkill(g.room, g.skill(passive.id)), 11);
  assert.doesNotThrow(() => g.view(g.god));
  assert.doesNotThrow(() => new TournamentEngine(g.engine.serialize()).getRoom(g.id));
});
