import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';
import { createServer } from '../../server.mjs';
import { prepareHttpBattleTags } from '../helpers/http-battletag-fixture.mjs';

const DEFAULT_ROLES = [10, 3, 4, 6, 21, 22, 17, 18];

// Public room actions and a controlled shuffle keep each declared role and
// target meaningful; no fixture mutates private skills or phase directly.
function fixture({ engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 }), roles = DEFAULT_ROLES, borrowedRole, plannedRounds = 1 } = {}) {
  const judge = engine.createSession({ name: '魅惑裁判', role: 'judge' });
  const helper = engine.createSession({ name: '辅助裁判', role: 'judge' });
  const outsider = engine.createSession({ name: '未入房裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `云端选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(judge.token, { title: '魅惑知晓回归', plannedRounds });
  const action = (actor, type, payload = {}) => (room = engine.action(room.id, actor.token, { type, ...payload, revision: room.revision }));
  const reject = (actor, type, payload, status) => {
    const before = engine.serialize();
    assert.throws(() => action(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before, 'rejected knowledge actions cannot mutate audit or scores');
  };
  for (const [index, actor] of actors.entries()) action(actor, 'join', { seat: index + 1 });
  action(helper, 'join_judge');
  action(judge, 'begin_ban');
  const all = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1);
  const banned = all.filter(role => !roles.includes(role) && role !== borrowedRole).slice(0, 8);
  for (const [index, actor] of actors.entries()) action(actor, 'ban', { roles: [banned[index]] });
  // First-game draws exclude lion and monkey even in the older draft workflow.
  const available = all.filter(role => role !== 1 && role !== 14 && !banned.includes(role));
  const desired = [...roles, ...available.filter(role => !roles.includes(role))];
  const stream = [8, 7, 6, 5, 4, 3, 2].map(max => max - 1);
  for (let index = available.length - 1; index > 0; index--) {
    const next = available.indexOf(desired[index]);
    stream.push(next);
    [available[index], available[next]] = [available[next], available[index]];
  }
  engine.randomInt = () => stream.shift();
  action(judge, 'advance');
  assert.deepEqual(room.players.map(player => room.current.picks[player.id]), roles);
  action(judge, 'advance');
  if (borrowedRole) action(judge, 'choose_god_role', { roleId: borrowedRole });
  const role = roleId => room.players.find(player => room.current.picks[player.id] === roleId);
  const actorFor = player => actors.find(actor => actor.name === player.name);
  const request = (roleId, payload) => { action(actorFor(role(roleId)), 'request_skill', { payload }); return room.current.skills.at(-1).id; };
  const requestGod = payload => { action(judge, 'request_god_skill', { payload }); return room.current.skills.at(-1).id; };
  const skill = id => room.current.skills.find(item => item.id === id);
  const view = actor => projectRoom(engine.getPrivateRoom(room.id), roomViewer(engine, engine.getPrivateRoom(room.id), actor));
  const approve = id => action(judge, 'resolve_skill', { requestId: id, approved: true });
  const rankings = () => room.players.forEach((player, index) => action(judge, 'rank', { rank: index + 1, playerId: player.id }));
  return { engine, judge, helper, outsider, actors, action, reject, role, actorFor, request, requestGod, skill, view, approve, rankings, get room() { return room; } };
}

function privateSkill(g, actor, id) { return g.view(actor).current.skills.find(item => item.id === id); }

function assertKnowledge(request, target) {
  assert.equal(request.status, 'approved');
  assert.equal(request.collaboration?.mode, 'acknowledgement');
  assert.deepEqual(request.collaboration.playerIds, [target.id]);
  assert.equal(request.collaboration.requireEvidence, false);
  assert.equal(request.collaboration.completedAt, null);
  assert.deepEqual(request.collaboration.acknowledgedPlayerIds, []);
  assert.match(request.collaboration.prompt, /6 个随从/);
}

test('fox declares the next round during play, privately requests target knowledge after approval, and permits exactly three uses', () => {
  const g = fixture(), source = g.role(10), target = g.role(4), actor = g.actorFor(target);
  g.reject(g.actorFor(source), 'request_skill', { payload: { targetId: target.id, gameRound: 1, effectiveRound: 2 } }, 409);
  g.action(g.judge, 'start_game');
  const id = g.request(10, { targetId: target.id, gameRound: 1, effectiveRound: 2 });
  assert.equal(g.skill(id).collaboration, undefined);
  g.approve(id);
  assertKnowledge(g.skill(id), target);
  assert.equal(g.skill(id).payload.effectiveRound, 2);
  const targetView = privateSkill(g, actor, id);
  assert.equal(targetView.visibility, 'collaboration');
  assert.equal(targetView.collaboration.mode, 'acknowledgement');
  assert.ok(targetView.collaboration.prompt.includes(source.name));
  for (const key of ['payload', 'summary', 'targetIds']) assert.equal(targetView[key], undefined);
  const unrelated = privateSkill(g, g.actorFor(g.role(6)), id);
  assert.equal(unrelated.visibility, 'status');
  assert.equal(unrelated.collaboration, undefined);
  assert.equal(unrelated.collaborationPrompt, undefined);
  g.rankings();
  g.reject(g.judge, 'finish_game', {}, 409);
  g.action(actor, 'acknowledge_skill_collaboration', { requestId: id });
  assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, [target.id]);
  assert.deepEqual(g.skill(id).collaboration.completedPlayerIds, [target.id]);
  assert.ok(g.skill(id).collaboration.completedAt);
  for (const gameRound of [2, 3]) {
    const next = g.request(10, { targetId: target.id, gameRound, effectiveRound: gameRound + 1 });
    g.approve(next);
    assertKnowledge(g.skill(next), target);
    g.action(actor, 'acknowledge_skill_collaboration', { requestId: next });
  }
  g.reject(g.actorFor(source), 'request_skill', { payload: { targetId: target.id, gameRound: 4, effectiveRound: 5 } }, 409);
  g.action(g.judge, 'finish_game');
  g.action(g.judge, 'prepare_settlement');
  g.action(g.judge, 'confirm_settlement');
  assert.ok(g.room.rounds[0].skills.find(item => item.id === id).collaboration.completedAt);
});

test('an accepted fox with no recorded pairing preserves scores and settles after restart', () => {
  const g = fixture();
  g.action(g.judge, 'start_game');
  const id = g.request(10, { effectiveRound: 11 });
  g.action(g.judge, 'revise_skill', { requestId: id, payload: { effectiveRound: 16 } });
  assert.equal(g.skill(id).status, 'approved');
  g.rankings();
  g.action(g.judge, 'finish_game');
  g.action(g.judge, 'prepare_settlement');
  const preview = g.room.current.skillResults;
  const restored = new TournamentEngine(g.engine.serialize());
  const room = restored.action(g.room.id, g.judge.token, { type: 'confirm_settlement', revision: g.room.revision });
  assert.equal(room.phase, 'finished');
  const round = room.rounds[0];
  const saved = round.skills.find(skill => skill.id === id);
  assert.deepEqual(saved.payload, { effectiveRound: 16 });
  assert.deepEqual(saved.targetIds, []);
  assert.equal(saved.collaboration, undefined);
  for (const line of preview) {
    const result = round.results.find(entry => entry.playerId === line.playerId);
    assert.equal(result.rank, line.rank);
    assert.equal(result.skillScore, line.skillScore);
  }
});

test('only room judges can register a deferred fox opponent and target, timing and use limits stay validated', () => {
  // The judge-reviewed path; a targetless fox otherwise takes effect at once.
  const g = fixture({ engine: new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2, autoConfirmScoreSkills: false }), roles: [10, 11, 4, 6, 21, 22, 17, 18] });
  g.action(g.judge, 'start_game');
  const id = g.request(10, { gameRound: 1, effectiveRound: 2 });
  g.approve(id);
  assert.equal(g.skill(id).collaboration, undefined, 'nobody is notified before the actual opponent is known');
  const revision = targetId => ({ requestId: id, payload: { targetId } });
  g.reject(g.actorFor(g.role(10)), 'revise_skill', revision(g.role(4).id), 403);
  g.reject(g.actorFor(g.role(4)), 'revise_skill', revision(g.role(4).id), 403);
  g.reject(g.outsider, 'revise_skill', revision(g.role(4).id), 403);
  g.reject(g.judge, 'revise_skill', revision('not-in-this-room'), 400);
  g.reject(g.judge, 'revise_skill', revision(g.role(11).id), 409);
  g.reject(g.judge, 'revise_skill', { requestId: id, payload: { gameRound: 3, effectiveRound: 3 } }, 400);
  g.action(g.helper, 'revise_skill', revision(g.role(4).id));
  assertKnowledge(g.skill(id), g.role(4));
  assert.deepEqual(g.skill(id).payload, { targetId: g.role(4).id, gameRound: 1, effectiveRound: 2 });
  g.action(g.judge, 'revise_skill', revision(g.role(6).id));
  assertKnowledge(g.skill(id), g.role(6));
  assert.equal(g.room.current.skills.filter(request => request.roleId === 10).length, 1, 'registering the opponent never consumes another use');
});

test('only the actual target can finish a fox knowledge notice, repeated knowledge and compatibility completion are idempotent', () => {
  const g = fixture(), target = g.role(4), actor = g.actorFor(target);
  g.action(g.judge, 'start_game');
  const id = g.request(10, { targetId: target.id, gameRound: 1, effectiveRound: 2 });
  g.approve(id);
  for (const other of [g.judge, g.helper, g.outsider, g.actorFor(g.role(10)), g.actorFor(g.role(6))]) {
    g.reject(other, 'acknowledge_skill_collaboration', { requestId: id }, 403);
    g.reject(other, 'complete_skill_collaboration', { requestId: id, playerId: target.id }, 403);
  }
  g.reject(actor, 'acknowledge_skill_collaboration', { requestId: id, playerId: g.role(6).id }, 403);
  g.action(actor, 'complete_skill_collaboration', { requestId: id });
  const completed = structuredClone(g.skill(id).collaboration);
  assert.deepEqual(completed.acknowledgedPlayerIds, [target.id]);
  assert.deepEqual(completed.completedPlayerIds, [target.id]);
  assert.ok(completed.completedAt);
  g.action(actor, 'acknowledge_skill_collaboration', { requestId: id });
  g.action(actor, 'acknowledge_skill_collaboration', { requestId: id });
  assert.deepEqual(g.skill(id).collaboration, completed, 'knowledge does not duplicate or rewrite completion audit');
});

test('an existing manually notified execution or screenshot requirement is never replaced by an automatic fox notice', () => {
  for (const requireEvidence of [false, true]) {
    const g = fixture(), target = g.role(4), actor = g.actorFor(target);
    g.action(g.judge, 'start_game');
    const id = g.request(10, { targetId: target.id, gameRound: 1, effectiveRound: 2 });
    g.action(g.judge, 'notify_skill', { requestId: id, requireEvidence });
    const original = structuredClone(g.skill(id).collaboration);
    g.approve(id);
    assert.notEqual(g.skill(id).collaboration.mode, 'acknowledgement');
    assert.deepEqual(g.skill(id).collaboration, original);
    g.action(actor, 'acknowledge_skill_collaboration', { requestId: id });
    assert.equal(g.skill(id).collaboration.completedAt, null, 'manual execution remains separate from merely knowing');
    g.rankings(); g.reject(g.judge, 'finish_game', {}, 409);
    if (requireEvidence) g.reject(actor, 'complete_skill_collaboration', { requestId: id }, 409);
    else {
      g.action(actor, 'complete_skill_collaboration', { requestId: id });
      g.action(g.judge, 'finish_game');
    }
  }
});

test('copying fox alone sends no notice, but the parrot actual use notifies its independently selected opponent', () => {
  const g = fixture({ roles: [10, 7, 4, 6, 21, 22, 17, 18] });
  const copy = g.request(7, { mode: 'copy', targetId: g.role(10).id });
  g.approve(copy);
  assert.equal(g.skill(copy).collaboration, undefined);
  g.action(g.judge, 'start_game');
  const target = g.role(4), id = g.request(7, { mode: 'use', targetId: target.id, gameRound: 1, effectiveRound: 2 });
  assert.equal(g.skill(id).collaboration, undefined);
  g.approve(id);
  assert.equal(g.skill(copy).collaboration, undefined);
  assertKnowledge(g.skill(id), target);
  assert.ok(g.skill(id).collaboration.prompt.includes(g.role(7).name));
  assert.ok(!g.skill(id).collaboration.prompt.includes(g.role(10).name));
  assert.equal(privateSkill(g, g.actorFor(g.role(10)), id).collaboration, undefined);
  g.action(g.actorFor(target), 'acknowledge_skill_collaboration', { requestId: id });
  assert.ok(g.skill(id).collaboration.completedAt);
});

test('first-round God fox declares during play after binding and requests knowledge for round nine with the real subject', () => {
  const g = fixture({ roles: [3, 4, 6, 21, 22, 17, 18, 19], borrowedRole: 10 });
  const target = g.role(4), host = g.role(3);
  g.reject(g.judge, 'request_god_skill', { payload: { targetId: target.id, effectiveRound: 9 } }, 409);
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: host.id });
  const id = g.requestGod({ targetId: target.id, gameRound: 8, effectiveRound: 9 });
  assert.equal(g.skill(id).collaboration, undefined);
  assert.equal(privateSkill(g, g.actorFor(target), id).visibility, 'status');
  g.approve(id);
  assertKnowledge(g.skill(id), target);
  const targetView = privateSkill(g, g.actorFor(target), id);
  assert.equal(targetView.roleId, GOD_ROLE_ID);
  assert.equal(targetView.playerId, undefined);
  assert.match(targetView.collaboration.prompt, /第 9 回合/);
  assert.ok(targetView.collaboration.prompt.includes(host.name));
  assert.doesNotMatch(targetView.collaboration.prompt, /待裁判告知/);
  assert.equal(privateSkill(g, g.actorFor(host), id).visibility, 'status', 'the symbiosis host does not learn the secret borrowed ability');
  for (const key of ['payload', 'targetIds', 'summary']) assert.equal(targetView[key], undefined);
  g.action(g.actorFor(target), 'acknowledge_skill_collaboration', { requestId: id });
  assert.ok(g.skill(id).collaboration.completedAt);
});

test('God borrowing parrot and using copied fox obeys the same first-round delay without notifying its copy subject', () => {
  const g = fixture({ roles: DEFAULT_ROLES, borrowedRole: 7 }), host = g.role(3), target = g.role(4);
  const copy = g.requestGod({ mode: 'copy', targetId: g.role(10).id });
  g.approve(copy);
  g.action(g.judge, 'start_game');
  assert.equal(g.skill(copy).collaboration, undefined);
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: host.id });
  const id = g.requestGod({ mode: 'use', targetId: target.id, gameRound: 8, effectiveRound: 9 });
  assert.equal(g.skill(id).collaboration, undefined);
  g.approve(id);
  assertKnowledge(g.skill(id), target);
  assert.ok(g.skill(id).collaboration.prompt.includes(host.name));
  assert.match(g.skill(id).collaboration.prompt, /第 9 回合/);
  assert.equal(g.skill(copy).collaboration, undefined);
  assert.equal(privateSkill(g, g.actorFor(g.role(10)), id).collaboration, undefined);
});

test('a later-round God fox declares the next round during play with the automatically bound total-score host', () => {
  const roles = [3, 4, 6, 21, 22, 17, 18, 19];
  const g = fixture({ roles, borrowedRole: 10, plannedRounds: 2 });
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: g.role(3).id });
  g.rankings(); g.action(g.judge, 'finish_game'); g.action(g.judge, 'prepare_settlement'); g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room.phase, 'ban');
  const excluded = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(role => !roles.includes(role) && role !== 10);
  for (const [index, playerId] of g.room.current.banOrder.entries()) g.action(g.judge, 'ban', { playerId, roles: excluded.slice(index * 4, index * 4 + 4) });
  g.action(g.judge, 'advance');
  const selected = new Map(g.room.players.map((player, index) => [player.id, roles[index]]));
  for (const playerId of g.room.current.pickOrder) g.action(g.judge, 'pick', { playerId, roleId: selected.get(playerId) });
  g.action(g.judge, 'advance');
  g.action(g.judge, 'choose_god_role', { roleId: 10 });
  const host = g.room.players.find(player => player.id === g.room.current.god.boundPlayerId), target = g.role(4);
  assert.ok(host); assert.equal(g.room.current.god.effectStartRound, 1);
  g.action(g.judge, 'start_game');
  const id = g.requestGod({ targetId: target.id, gameRound: 1, effectiveRound: 2 });
  assert.equal(g.skill(id).collaboration, undefined);
  g.approve(id);
  assertKnowledge(g.skill(id), target);
  assert.ok(g.skill(id).collaboration.prompt.includes(host.name));
  assert.doesNotMatch(g.skill(id).collaboration.prompt, /第 9 回合|前 8 回合/);
});

test('previously approved original and copied fox effects no longer require knowledge when their target later gains bear immunity', () => {
  const g = fixture({ roles: [10, 7, 11, 6, 21, 22, 17, 18] }), target = g.role(11);
  g.engine.getPrivateRoom(g.room.id).current.picks[target.id] = 1;
  const copy = g.request(7, { mode: 'copy', targetId: g.role(10).id }); g.approve(copy);
  g.action(g.judge, 'start_game');
  const fox = g.request(10, { targetId: target.id, effectiveRound: 2 }); g.approve(fox);
  const parrot = g.request(7, { mode: 'use', targetId: target.id, effectiveRound: 2 }); g.approve(parrot);
  g.engine.getPrivateRoom(g.room.id).current.picks[target.id] = 11;
  g.action(g.judge, 'rename_room', { title: g.room.title });
  for (const id of [fox, parrot]) {
    assert.equal(g.skill(id).collaboration.waivedReason, 'immune');
    assert.ok(g.skill(id).collaboration.completedAt, 'the earlier notice remains in audit but no longer blocks finishing');
    assert.deepEqual(g.skill(id).collaboration.acknowledgedPlayerIds, []);
    assert.equal(g.room.current.notices.find(notice => notice.requestId === id).immune, true);
    assert.equal(privateSkill(g, g.actorFor(target), id).collaboration.completed, true);
  }
  g.rankings(); g.action(g.judge, 'finish_game');
});

test('native fox still requires knowledge when God bear only grants immunity from the ninth round', () => {
  const g = fixture({ borrowedRole: 11 }), host = g.role(4);
  g.action(g.judge, 'start_game');
  const id = g.request(10, { targetId: host.id, gameRound: 7, effectiveRound: 8 });
  g.approve(id);
  assertKnowledge(g.skill(id), host);
  const before = structuredClone(g.skill(id).collaboration);
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: host.id });
  assert.equal(g.skill(id).collaboration.notifiedAt, before.notifiedAt);
  assert.equal(g.skill(id).collaboration.mode, 'acknowledgement');
  const notice = g.room.current.notices.find(item => item.requestId === id);
  assert.equal(notice.immune, false); assert.equal(notice.immuneFromRound, 9);
  g.action(g.actorFor(host), 'acknowledge_skill_collaboration', { requestId: id });
  assert.ok(g.skill(id).collaboration.completedAt);
});

test('native and copied fox cannot select the God-bear host for restrictions effective from the ninth round', () => {
  const g = fixture({ roles: [10, 7, 4, 6, 21, 22, 17, 18], borrowedRole: 11 });
  const host = g.role(4);
  const copy = g.request(7, { mode: 'copy', targetId: g.role(10).id });
  g.approve(copy);
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: host.id });
  for (const roleId of [10, 7]) {
    g.reject(g.actorFor(g.role(roleId)), 'request_skill', { payload: { mode: 'use', targetId: host.id, gameRound: 8, effectiveRound: 9 } }, 409);
  }
  assert.equal(g.room.current.skills.some(request => request.roleId === 10 || request.roleId === 7 && request.kind === 'use'), false);
  const bearer = g.room.current.skills.find(request => request.actorType === 'god' && request.roleId === 11);
  assert.equal(bearer.effectStartRound, 9);
  assert.equal(bearer.playerId, host.id);
});

test('pending/rejected fox requests never acquire automatic target notices', () => {
  const g = fixture(), target = g.role(4);
  g.action(g.judge, 'start_game');
  const id = g.request(10, { targetId: target.id, effectiveRound: 2 });
  g.rankings();
  g.reject(g.judge, 'finish_game', {}, 409);
  assert.equal(g.skill(id).collaboration, undefined);
  g.action(g.judge, 'resolve_skill', { requestId: id, approved: false });
  assert.equal(g.skill(id).collaboration, undefined);
  assert.equal(privateSkill(g, g.actorFor(target), id).visibility, 'status');
});

test('fox target knowledge persists across restart without reopening or exposing progress to uninvolved players', () => {
  const g = fixture(), target = g.role(4), actor = g.actorFor(target);
  g.action(g.judge, 'start_game');
  const id = g.request(10, { targetId: target.id, effectiveRound: 2 });
  g.approve(id);
  const original = structuredClone(g.skill(id).collaboration);
  const restored = new TournamentEngine(g.engine.serialize(), { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  let room = restored.getPrivateRoom(g.room.id);
  assert.deepEqual(room.current.skills.find(item => item.id === id).collaboration, original);
  room = restored.action(room.id, actor.token, { type: 'acknowledge_skill_collaboration', requestId: id, revision: room.revision });
  const completed = structuredClone(room.current.skills.find(item => item.id === id).collaboration);
  const again = new TournamentEngine(restored.serialize(), { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  room = again.getPrivateRoom(room.id);
  assert.deepEqual(room.current.skills.find(item => item.id === id).collaboration, completed);
  room = again.action(room.id, actor.token, { type: 'acknowledge_skill_collaboration', requestId: id, revision: room.revision });
  assert.deepEqual(room.current.skills.find(item => item.id === id).collaboration, completed);
  room = again.getPrivateRoom(room.id);
  const targetView = projectRoom(room, roomViewer(again, room, actor)).current.skills.find(item => item.id === id);
  assert.equal(targetView.collaboration.mode, 'acknowledgement');
  assert.equal(targetView.collaboration.acknowledged, true);
  assert.equal(targetView.collaboration.completed, true);
  assert.ok(targetView.collaboration.acknowledgedAt);
  assert.deepEqual(targetView.collaboration.playerIds, [target.id]);
  const other = projectRoom(room, roomViewer(again, room, g.actorFor(g.role(6)))).current.skills.find(item => item.id === id);
  assert.equal(other.collaboration, undefined); assert.equal(other.acknowledgedAt, undefined);
});

test('a saved field-wide notice for a fox still awaiting its opponent is retired on restore', () => {
  // Rooms saved by the short-lived field-wide fox carry an 8-player notice
  // although the opponent is unknown; loading them must not fail or keep it.
  const g = fixture();
  g.action(g.judge, 'start_game');
  const id = g.request(10, { gameRound: 1, effectiveRound: 2 });
  assert.equal(g.skill(id).status, 'approved');
  assert.equal(g.skill(id).collaboration, undefined);
  const saved = g.engine.serialize(), request = saved.rooms[g.room.id].current.skills.find(item => item.id === id);
  const everyone = g.room.players.map(player => player.id);
  request.collaboration = { mode: 'acknowledgement', playerIds: everyone, requireEvidence: false, prompt: '狐狸魅惑', notifiedAt: request.resolvedAt, acknowledgedPlayerIds: [], acknowledgements: [], completedPlayerIds: [], completedAt: null, completions: [] };
  const restored = new TournamentEngine(saved, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  let room = restored.getPrivateRoom(g.room.id);
  const retired = room.current.skills.find(item => item.id === id);
  assert.equal(retired.collaboration, undefined);
  assert.deepEqual(retired.judgeUpdates.at(-1).previousState.collaboration.playerIds, everyone);
  assert.equal(retired.judgeUpdates.at(-1).kind, 'fox_notice_retired');
  room = restored.action(room.id, g.judge.token, { type: 'revise_skill', requestId: id, payload: { targetId: g.role(4).id }, revision: room.revision });
  assertKnowledge(room.current.skills.find(item => item.id === id), g.role(4));
});

async function httpHarness(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-fox-knowledge-'));
  const server = await createServer({ authEnabled: false, dataFile: join(directory, 'rooms.json'), persistenceMode: 'legacy', presenceGraceMs: 1000000, engineOptions: { godWorkflowVersion: 1, draftWorkflowVersion: 2 } });
  const controllers = [];
  // Register cleanup before listening or building the fixture: either can fail.
  t.after(async () => {
    for (const controller of controllers) controller.abort();
    server.closeEventStreams(); server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`, g = fixture({ engine: server.tournamentEngine });
  prepareHttpBattleTags(server.tournamentEngine, [g.judge, g.helper, g.outsider, ...g.actors]);
  Object.assign(g.room, server.tournamentEngine.getRoom(g.room.id));
  let revision = g.room.revision;
  async function action(actor, type, payload = {}, status = 200) {
    const response = await fetch(`${base}/api/rooms/${g.room.id}/actions`, { method: 'POST', signal: AbortSignal.timeout(4000), headers: { Authorization: `Bearer ${actor.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ type, ...payload, revision }) });
    const value = await response.json(); assert.equal(response.status, status, JSON.stringify(value));
    if (value.room) revision = value.room.revision;
    return value;
  }
  async function events(actor) {
    const controller = new AbortController(); controllers.push(controller);
    const setupTimeout = setTimeout(() => controller.abort(), 4000);
    let response;
    try { response = await fetch(`${base}/api/rooms/${g.room.id}/events?token=${encodeURIComponent(actor.token)}`, { signal: controller.signal }); }
    finally { clearTimeout(setupTimeout); }
    const reader = response.body.getReader(), decoder = new TextDecoder(); let pending = '';
    return { async roomAt(minRevision = 0) {
      const timeout = setTimeout(() => controller.abort(), 4000);
      try {
        while (true) {
          const split = pending.indexOf('\n\n');
          if (split >= 0) {
            const event = pending.slice(0, split); pending = pending.slice(split + 2);
            const data = event.split('\n').find(line => line.startsWith('data: '));
            if (data) { const room = JSON.parse(data.slice(6)).room; if (room?.revision >= minRevision) return room; }
          } else { const next = await reader.read(); assert.equal(next.done, false); pending += decoder.decode(next.value, { stream: true }); }
        }
      } finally { clearTimeout(timeout); }
    } };
  }
  return { g, action, events, get revision() { return revision; } };
}

test('HTTP/SSE delivers next-round fox knowledge after in-game approval and acknowledgement reaches source without leaking to others', { timeout: 10000 }, async t => {
  const h = await httpHarness(t), g = h.g, target = g.role(4), actor = g.actorFor(target), source = g.actorFor(g.role(10)), other = g.actorFor(g.role(6));
  await h.action(g.judge, 'start_game');
  const response = await h.action(source, 'request_skill', { payload: { targetId: target.id, gameRound: 1, effectiveRound: 2 } });
  const id = response.room.current.skills.at(-1).id;
  const sourceStream = await h.events(source), targetStream = await h.events(actor), otherStream = await h.events(other);
  const before = (await targetStream.roomAt(h.revision)).current.skills.find(item => item.id === id);
  assert.equal(before.collaboration, undefined);
  await h.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  const entered = (await targetStream.roomAt(h.revision)).current.skills.find(item => item.id === id);
  assert.equal(entered.collaboration.mode, 'acknowledgement');
  assert.equal(entered.collaboration.acknowledged, false);
  assert.equal(entered.payload, undefined); assert.equal(entered.targetIds, undefined);
  const publicBefore = (await otherStream.roomAt(h.revision)).current.skills.find(item => item.id === id);
  assert.equal(publicBefore.collaboration, undefined);
  await h.action(g.judge, 'complete_skill_collaboration', { requestId: id, playerId: target.id }, 403);
  await h.action(other, 'acknowledge_skill_collaboration', { requestId: id }, 403);
  await h.action(actor, 'acknowledge_skill_collaboration', { requestId: id });
  const own = (await targetStream.roomAt(h.revision)).current.skills.find(item => item.id === id);
  assert.equal(own.collaboration.mode, 'acknowledgement');
  assert.equal(own.collaboration.acknowledged, true); assert.ok(own.collaboration.completedAt);
  const owner = (await sourceStream.roomAt(h.revision)).current.skills.find(item => item.id === id);
  assert.deepEqual(owner.collaboration.acknowledgedPlayerIds, [target.id]); assert.ok(owner.collaboration.completedAt);
  const unrelated = (await otherStream.roomAt(h.revision)).current.skills.find(item => item.id === id);
  assert.equal(unrelated.collaboration, undefined); assert.equal(unrelated.acknowledgedAt, undefined);
});
