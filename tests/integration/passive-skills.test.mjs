import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { calcSettlement } from '../../lib/skills.mjs';
import { createServer } from '../../server.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

function game(plannedRounds = 1, autoConfirmScoreSkills = true) {
  const engine = new TournamentEngine({}, { randomInt: max => max - 1, godWorkflowVersion: 1, draftWorkflowVersion: 2, autoConfirmScoreSkills });
  const judge = engine.createSession({ name: '被动验证裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(judge.token, { title: '被动自动生效', plannedRounds });
  const action = (actor, type, payload = {}) => (room = engine.action(room.id, actor.token, { type, ...payload, revision: room.revision }));
  for (const [index, actor] of actors.entries()) action(actor, 'join', { seat: index + 1 });
  return { engine, judge, actors, action, get room() { return room; }, get ids() { return room.players.map(player => player.id); } };
}

// Choose a deterministic Fisher-Yates stream, then use the real BAN/draw path.
function pregame(g, roles, borrowedRole) {
  const all = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1);
  const banned = all.filter(role => !roles.includes(role) && role !== borrowedRole).slice(0, 8);
  g.action(g.judge, 'begin_ban');
  for (const [index, id] of g.ids.entries()) g.action(g.actors[index], 'ban', { roles: [banned[index]] });
  const available = all.filter(role => role !== 1 && role !== 14 && !banned.includes(role));
  const desired = [...roles, ...available.filter(role => !roles.includes(role))];
  const stream = [8, 7, 6, 5, 4, 3, 2].map(max => max - 1);
  for (let index = available.length - 1; index > 0; index--) {
    const next = available.indexOf(desired[index]);
    stream.push(next);
    [available[index], available[next]] = [available[next], available[index]];
  }
  g.engine.randomInt = () => stream.shift();
  g.action(g.judge, 'advance');
  assert.deepEqual(g.ids.map(id => g.room.current.picks[id]), roles);
  g.action(g.judge, 'advance');
  if (borrowedRole) g.action(g.judge, 'choose_god_role', { roleId: borrowedRole });
}

function approve(g, index, payload) {
  g.action(g.actors[index], 'request_skill', { payload });
  const id = g.room.current.skills.at(-1).id;
  g.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  return g.room.current.skills.find(skill => skill.id === id);
}

function settle(g, rankings = g.ids) {
  for (const [index, playerId] of rankings.entries()) g.action(g.judge, 'rank', { rank: index + 1, playerId });
  for (const playerId of g.room.current.timingMissingPlayerIds) g.action(g.judge, 'set_elimination_round', { playerId, gameRound: 30 - rankings.indexOf(playerId) });
  g.action(g.judge, 'finish_game');
  g.action(g.judge, 'prepare_settlement');
  return Object.fromEntries(g.room.current.skillResults.map(result => [result.playerId, result]));
}

function passive(g, index, god = false) {
  return g.room.current.skills.find(skill => skill.status === 'approved' && skill.kind === 'use' && (god ? skill.actorType === 'god' : skill.actorType !== 'god' && skill.playerId === g.ids[index]));
}

test('entering play automatically activates native bear, skunk and panda without any request, including immunity and final history', () => {
  const g = game();
  pregame(g, [11, 20, 6, 17, 7, 4, 21, 19]);
  assert.equal(g.room.current.skills.length, 0);
  g.action(g.judge, 'start_game');
  for (const index of [0, 1, 6]) {
    assert.equal(passive(g, index).automatic, true);
    assert.equal(passive(g, index).status, 'approved');
    assert.throws(() => g.action(g.actors[index], 'request_skill', { payload: {} }), error => error.status === 409);
  }
  const result = settle(g);
  assert.equal(result[g.ids[0]].skillScore, 0, 'bear blocks the panda penalty automatically');
  assert.ok(result[g.ids[0]].trace.some(entry => entry.roleId === 20 && entry.immune && entry.attemptedDelta === -1));
  assert.equal(result[g.ids[1]].finalScore, 7);
  assert.equal(result[g.ids[2]].finalScore, 7, 'players below panda gain one without a panda application');
  const requestIds = g.room.current.skills.map(skill => skill.id);
  g.action(g.judge, 'confirm_settlement');
  assert.deepEqual(g.room.rounds[0].skills.map(skill => skill.id), requestIds);
  assert.equal(g.room.rounds[0].skills.length, 3);
  assert.equal(g.room.rounds[0].results.find(result => result.playerId === g.ids[2]).finalScore, 7);
});

test('automatic native panda awards its first-place bonus and remains adjudicable without reactivation', () => {
  const g = game();
  pregame(g, [20, 11, 6, 17, 7, 4, 21, 19]);
  g.action(g.judge, 'start_game');
  const panda = passive(g, 0);
  g.action(g.judge, 'adjudicate_panda', { requestId: panda.id, payload: { overrides: [{ playerId: g.ids[2], delta: 0, reason: '同时淘汰，裁判确认不加分' }] } });
  const result = settle(g);
  assert.equal(result[g.ids[0]].finalScore, 10);
  assert.equal(result[g.ids[1]].skillScore, 0, 'bear also blocks panda positive points');
  assert.equal(result[g.ids[2]].skillScore, 0);
  assert.equal(g.room.current.skills.filter(skill => skill.id === panda.id).length, 1);
  assert.equal(passive(g, 0).judgeUpdates.at(-1).kind, 'panda_adjudication');
});

test('saved pending passives automatically approve once, retaining original IDs, replies and audit instead of blocking start', () => {
  const g = game();
  pregame(g, [11, 20, 6, 17, 7, 4, 21, 19]);
  g.action(g.actors[0], 'request_skill', { payload: {} });
  const bear = g.room.current.skills.at(-1);
  g.action(g.judge, 'require_skill_evidence', { requestId: bear.id, required: true });
  g.action(g.actors[0], 'reply_skill', { requestId: bear.id, note: '旧版巨型申报记录' });
  g.action(g.actors[1], 'request_skill', { payload: {} });
  const panda = g.room.current.skills.at(-1);
  g.action(g.judge, 'start_game');
  assert.equal(g.room.current.skills.length, 3);
  assert.equal(passive(g, 0).id, bear.id);
  assert.equal(passive(g, 0).createdAt, bear.createdAt);
  assert.equal(passive(g, 0).replies[0].note, '旧版巨型申报记录');
  assert.equal(passive(g, 0).evidenceRequired, true, 'historical evidence rights remain available after the automatic activation');
  assert.deepEqual(passive(g, 0).requiredEvidenceFromIds, [g.ids[0]]);
  assert.equal(passive(g, 0).judgeUpdates.at(-1).previousStatus, 'pending');
  assert.equal(passive(g, 1).id, panda.id);
  const result = settle(g);
  assert.equal(result[g.ids[2]].skillScore, 1, 'pending conversion creates exactly one panda effect');
});

test('existing manual approvals are reused and a legacy pending duplicate is rejected as retained audit', () => {
  const g = game();
  pregame(g, [11, 20, 6, 17, 7, 4, 21, 19]);
  const panda = approve(g, 1, {});
  const privateRoom = g.engine.getPrivateRoom(g.room.id);
  privateRoom.current.skills.push({ ...structuredClone(panda), id: 'legacy-duplicate', status: 'pending', resolvedAt: null, replies: [{ note: '历史重复申请' }] });
  g.action(g.judge, 'start_game');
  assert.equal(passive(g, 1).id, panda.id);
  assert.equal(passive(g, 1).resolvedAt, panda.resolvedAt);
  const duplicate = g.room.current.skills.find(skill => skill.id === 'legacy-duplicate');
  assert.equal(duplicate.status, 'rejected');
  assert.equal(duplicate.replies[0].note, '历史重复申请');
  assert.equal(duplicate.judgeUpdates.at(-1).kind, 'automatic_passive');
  assert.equal(settle(g)[g.ids[2]].skillScore, 1);
});

for (const copiedRole of [11, 20]) test(`parrot copying ${copiedRole} automatically uses the passive on copy approval and cannot submit a duplicate use`, () => {
  const g = game(1, false);
  pregame(g, [7, copiedRole, 6, 17, 10, 4, 21, 19]);
  g.action(g.actors[0], 'request_skill', { payload: { mode: 'copy', targetId: g.ids[1] } });
  const copyId = g.room.current.skills.at(-1).id;
  assert.equal(passive(g, 0), undefined);
  g.action(g.judge, 'resolve_skill', { requestId: copyId, approved: true });
  const copied = passive(g, 0);
  assert.equal(copied.automatic, true);
  assert.equal(copied.roleId, 7);
  assert.equal(copied.payload.copiedRoleId, copiedRole);
  assert.throws(() => g.action(g.actors[0], 'request_skill', { payload: { mode: 'use' } }), error => error.status === 409);
  g.action(g.judge, 'start_game');
  const result = settle(g);
  assert.equal(g.room.current.skills.filter(skill => skill.id === copied.id).length, 1);
  if (copiedRole === 11) assert.equal(result[g.ids[0]].skillScore, 0);
  else {
    assert.equal(result[g.ids[0]].skillScore, 0, 'copied panda +1 win, native panda −1 placement');
    assert.equal(result[g.ids[2]].skillScore, 2, 'both independently automatic pandas give one point');
  }
});

test('first God bear waits for binding and starts immunity at round nine, with automatic declaration retained once', () => {
  const g = game();
  pregame(g, [17, 6, 10, 4, 21, 19, 22, 16], 11);
  approve(g, 0, { targetIds: g.ids.slice(1, 4) });
  g.action(g.judge, 'start_game');
  const declared = passive(g, null, true);
  assert.equal(declared.automatic, true);
  assert.equal(declared.playerId, null);
  assert.equal(declared.effectStatus, 'awaiting_binding');
  assert.equal(declared.effectStartRound, 9);
  g.action(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[1], gameRound: 8, lethal: true });
  g.action(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[2], gameRound: 9, lethal: true });
  g.action(g.judge, 'bind_god', { playerId: g.ids[0], gameRound: 8 });
  assert.equal(passive(g, null, true).id, declared.id);
  assert.equal(passive(g, null, true).playerId, g.ids[0]);
  assert.equal(passive(g, null, true).effectStatus, 'active');
  const result = settle(g, [g.ids[0], ...g.ids.slice(3), g.ids[2], g.ids[1]]);
  assert.equal(result[g.ids[0]].skillScore, 2, 'the eighth-round wolf bonus survives, the ninth-round bonus is immune');
  assert.ok(result[g.ids[0]].trace.some(entry => entry.roleId === 17 && entry.immune && entry.attemptedDelta === 2));
  assert.equal(g.room.current.godResult.finalScore, result[g.ids[0]].finalScore);
});

test('first automatic God panda excludes pre-entry eliminations and allows ninth-round timing adjudication', () => {
  const g = game();
  pregame(g, [17, 6, 10, 4, 21, 19, 22, 16], 20);
  g.action(g.judge, 'start_game');
  const panda = passive(g, null, true);
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[7], gameRound: 7 });
  g.action(g.judge, 'rank', { playerId: g.ids[7], rank: 8 });
  g.action(g.judge, 'bind_god', { playerId: g.ids[0], gameRound: 8 });
  const result = settle(g);
  assert.equal(result[g.ids[7]].skillScore, 0);
  assert.equal(result[g.ids[0]].finalScore, 10);
  assert.equal(result[g.ids[1]].skillScore, 1);
  assert.equal(passive(g, null, true).id, panda.id);
  g.action(g.judge, 'adjudicate_panda', { requestId: panda.id, payload: { overrides: [{ playerId: g.ids[1], delta: 0, reason: '裁判复核同回合淘汰' }] } });
  assert.equal(g.room.current.skillResults.find(result => result.playerId === g.ids[1]).skillScore, 0);
});

for (const copiedRole of [11, 20]) test(`God parrot copies ${copiedRole} before play, binds the passive later, and does not need a second application`, () => {
  const g = game();
  pregame(g, [copiedRole, 6, 10, 4, 21, 19, 22, 16], 7);
  g.action(g.judge, 'request_god_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
  const copyId = g.room.current.skills.at(-1).id;
  g.action(g.judge, 'resolve_skill', { requestId: copyId, approved: true });
  const copied = passive(g, null, true);
  assert.equal(copied.roleId, 7);
  assert.equal(copied.payload.copiedRoleId, copiedRole);
  assert.equal(copied.effectStatus, 'awaiting_binding');
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'bind_god', { playerId: g.ids[1], gameRound: 8 });
  assert.equal(passive(g, null, true).id, copied.id);
  assert.equal(passive(g, null, true).playerId, g.ids[1]);
  assert.throws(() => g.action(g.judge, 'request_god_skill', { payload: { mode: 'use' } }), error => error.status === 409);
  const result = settle(g);
  assert.equal(result[g.ids[1]].skillScore, copiedRole === 20 ? 1 : 0);
  if (copiedRole === 20) assert.equal(result[g.ids[2]].skillScore, 2, 'native and God copied pandas each apply once');
});

test('later God bear protects first-round events of that game, and both automatic passives survive restores idempotently', () => {
  const g = game(2);
  pregame(g, [22, 2, 3, 4, 5, 6, 7, 8]);
  g.action(g.judge, 'start_game');
  settle(g);
  g.action(g.judge, 'confirm_settlement');
  const roles = [20, 6, 10, 4, 21, 19, 14, 17];
  const banned = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(role => !roles.includes(role) && role !== 11).slice(0, 8);
  for (const [index, id] of g.room.current.banOrder.entries()) g.action(g.judge, 'ban', { playerId: id, roles: banned.slice(index * 4, index * 4 + 4) });
  g.action(g.judge, 'advance');
  for (const [index, id] of g.ids.entries()) g.action(g.judge, 'pick', { playerId: id, roleId: roles[index] });
  g.action(g.judge, 'advance');
  g.action(g.judge, 'choose_god_role', { roleId: 11 });
  const host = g.room.current.god.boundPlayerId;
  assert.equal(host, g.ids[7]);
  approve(g, 7, { targetIds: g.ids.slice(0, 3) });
  g.action(g.judge, 'start_game');
  assert.equal(passive(g, null, true).effectStartRound, 1);
  assert.equal(passive(g, null, true).playerId, host);
  g.action(g.judge, 'record_combat', { killerId: host, victimId: g.ids[2], gameRound: 1, lethal: true });
  const result = settle(g);
  assert.equal(result[host].skillScore, 0, 'second-game God bear blocks panda from the whole game');
  assert.ok(result[host].trace.some(entry => entry.roleId === 17 && entry.immune && entry.attemptedDelta === 2));
  const before = g.engine.serialize();
  const restored = new TournamentEngine(before);
  assert.deepEqual(restored.serialize(), before);
  assert.deepEqual(new TournamentEngine(restored.serialize()).serialize(), before);
});

test('later automatic God panda includes eliminations in the first eight rounds of that game', () => {
  const g = game(2);
  pregame(g, [22, 2, 3, 4, 5, 6, 7, 8]);
  g.action(g.judge, 'start_game');
  settle(g);
  g.action(g.judge, 'confirm_settlement');
  const roles = [17, 6, 10, 4, 21, 19, 14, 16];
  const banned = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(role => !roles.includes(role) && role !== 20).slice(0, 8);
  for (const [index, id] of g.room.current.banOrder.entries()) g.action(g.judge, 'ban', { playerId: id, roles: banned.slice(index * 4, index * 4 + 4) });
  g.action(g.judge, 'advance');
  for (const [index, id] of g.ids.entries()) g.action(g.judge, 'pick', { playerId: id, roleId: roles[index] });
  g.action(g.judge, 'advance');
  g.action(g.judge, 'choose_god_role', { roleId: 20 });
  g.action(g.judge, 'start_game');
  assert.equal(passive(g, null, true).effectStartRound, 1);
  g.action(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[6], gameRound: 1, lethal: true });
  const result = settle(g);
  assert.equal(result[g.ids[6]].skillScore, -1, 'first-round elimination is included in the second-game panda effect');
  assert.ok(result[g.ids[6]].trace.some(entry => entry.actorType === 'god' && entry.roleId === 20 && entry.delta === -1));
});

test('old playing rooms acquire missing native passives once without changing settled history or totals', () => {
  const g = game();
  pregame(g, [11, 20, 6, 17, 7, 4, 21, 19], 10);
  g.action(g.judge, 'start_game');
  const state = g.engine.serialize();
  const old = state.rooms[g.room.id];
  old.current.skills = [];
  old.current.rankings = g.ids;
  old.rounds = [{ roundNumber: 0, skills: [], achievementReports: [], results: [{ playerId: g.ids[0], finalScore: 4 }] }];
  const history = structuredClone(old.rounds), totals = structuredClone(old.totals);
  const restored = new TournamentEngine(state);
  const view = restored.getRoom(g.room.id);
  assert.equal(view.current.skills.length, 3);
  assert.ok(view.current.skills.every(skill => skill.automatic && skill.status === 'approved'));
  assert.equal(calcSettlement(restored.getPrivateRoom(g.room.id)).results.find(result => result.playerId === g.ids[2]).skillScore, 1);
  assert.deepEqual(view.rounds, history);
  assert.deepEqual(view.totals, totals);
  assert.deepEqual(new TournamentEngine(restored.serialize()).serialize(), restored.serialize());
});

for (const borrowedRole of [11, 20]) test(`old playing God ${borrowedRole} creates a deferred passive on restore and keeps the first-game window`, () => {
  const g = game();
  pregame(g, [17, 6, 10, 4, 21, 19, 22, 16], borrowedRole);
  g.action(g.judge, 'start_game');
  const saved = g.engine.serialize();
  saved.rooms[g.room.id].current.skills = [];
  const restored = new TournamentEngine(saved);
  const view = restored.getRoom(g.room.id);
  const passive = view.current.skills.find(skill => skill.actorType === 'god');
  assert.equal(passive.automatic, true);
  assert.equal(passive.playerId, null);
  assert.equal(passive.effectStatus, 'awaiting_binding');
  assert.equal(passive.effectStartRound, 9);
  const bound = restored.action(view.id, g.judge.token, { type: 'bind_god', playerId: g.ids[0], gameRound: 8, revision: view.revision });
  assert.equal(bound.current.skills.find(skill => skill.id === passive.id).playerId, g.ids[0]);
  assert.equal(bound.current.skills.find(skill => skill.id === passive.id).effectStatus, 'active');
  assert.deepEqual(new TournamentEngine(restored.serialize()).serialize(), restored.serialize());
});

for (const borrowedRole of [11, 20]) test(`automatic first God ${borrowedRole} remains inactive if the actual game ends in the first eight rounds`, () => {
  const g = game();
  pregame(g, [17, 6, 10, 4, 21, 19, 22, 16], borrowedRole);
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'bind_god', { playerId: g.ids[0], gameRound: 8 });
  for (const [index, playerId] of g.ids.slice(1).entries()) g.action(g.judge, 'set_elimination_round', { playerId, gameRound: 8 - index });
  const result = settle(g);
  assert.equal(passive(g, null, true).effectStatus, 'ineffective');
  assert.equal(result[g.ids[0]].skillScore, 0);
  assert.equal(result[g.ids[1]].skillScore, 0);
  assert.equal(g.room.current.godResult.finalScore, 9);
});

test('restoring an old settlement refreshes cached passive deltas before display and commits the same scores without altering history', () => {
  const g = game();
  pregame(g, [11, 20, 6, 17, 7, 4, 21, 19]);
  g.action(g.judge, 'start_game');
  settle(g);
  g.action(g.judge, 'adjust', { playerId: g.ids[2], value: 2, note: '原裁判调整' });
  const saved = g.engine.serialize();
  const old = saved.rooms[g.room.id];
  old.current.skills = [];
  old.current.skillResults = old.current.rankings.map((playerId, index) => ({ playerId, rank: index + 1, baseScore: old.baseScores[index], skillScore: 0, finalScore: old.baseScores[index], trace: [] }));
  old.current.skillTrace = [{ label: '旧版本未启用被动的缓存', delta: 0 }];
  old.current.godResult = { finalScore: 999 };
  const totals = structuredClone(old.totals);
  const restored = new TournamentEngine(saved);
  const view = restored.getRoom(g.room.id);
  assert.equal(view.current.skillResults.find(result => result.playerId === g.ids[2]).skillScore, 1);
  assert.equal(view.current.skillResults.find(result => result.playerId === g.ids[2]).finalScore, 9);
  assert.ok(view.current.skillTrace.every(entry => entry.requestId));
  assert.equal(view.current.godResult.finalScore, 0);
  assert.deepEqual(view.totals, totals, 'an unconfirmed refreshed preview never changes totals');
  const finished = restored.action(view.id, g.judge.token, { type: 'confirm_settlement', revision: view.revision });
  assert.equal(finished.totals[g.ids[2]], 9);
  assert.equal(finished.rounds[0].results.find(result => result.playerId === g.ids[2]).finalScore, 9);
  const completedState = restored.serialize();
  completedState.rooms[view.id].current.skills = [];
  assert.deepEqual(new TournamentEngine(completedState).serialize(), completedState, 'completed history and final totals are not retroactively migrated');
});

test('restored God panda settlement discards stale cached scores until its new timing requirements can be filled one at a time', () => {
  const g = game();
  pregame(g, [17, 6, 10, 4, 21, 19, 22, 16], 20);
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'bind_god', { playerId: g.ids[0], gameRound: 8 });
  for (const [index, playerId] of g.ids.entries()) g.action(g.judge, 'rank', { playerId, rank: index + 1 });
  const saved = g.engine.serialize();
  const old = saved.rooms[g.room.id];
  Object.assign(old.current, { skills: [], skillResults: [{ playerId: g.ids[0], finalScore: 999 }], skillTrace: [{ delta: 999 }], godResult: { finalScore: 999 } });
  old.phase = 'settlement';
  const restored = new TournamentEngine(saved);
  let view = restored.getRoom(g.room.id);
  assert.deepEqual(view.current.skillResults, []);
  assert.deepEqual(view.current.skillTrace, []);
  assert.equal(view.current.godResult, null);
  assert.deepEqual(view.current.timingMissingPlayerIds, g.ids.slice(1));
  assert.throws(() => restored.action(view.id, g.judge.token, { type: 'confirm_settlement', revision: view.revision }), error => error.status === 409);
  for (const [index, playerId] of g.ids.slice(1).entries()) {
    view = restored.action(view.id, g.judge.token, { type: 'set_elimination_round', playerId, gameRound: 25 - index, revision: view.revision });
    if (index < 6) assert.deepEqual(view.current.skillResults, []);
  }
  assert.deepEqual(view.current.timingMissingPlayerIds, []);
  assert.equal(view.current.skillResults.find(result => result.playerId === g.ids[0]).finalScore, 10);
  const finished = restored.action(view.id, g.judge.token, { type: 'confirm_settlement', revision: view.revision });
  assert.equal(finished.totals[g.ids[0]], 10);
  assert.equal(finished.totals[finished.god.id], 10);
});

test('passive status labels reflect public copied animals while God abilities remain private', () => {
  const g = game();
  pregame(g, [7, 20, 6, 17, 10, 4, 21, 19], 11);
  const publicPre = projectRoom(g.room);
  assert.deepEqual(publicPre.current.skillStates[g.ids[1]], { status: 'unnecessary', label: '无需发动' });
  approve(g, 0, { mode: 'copy', targetId: g.ids[1] });
  g.action(g.judge, 'start_game');
  const judge = projectRoom(g.room, { isJudge: true });
  assert.equal(judge.current.skillStates[g.room.god.id].label, '等待共生');
  assert.equal(judge.current.skillStates[g.ids[0]].label, '已生效');
  const own = projectRoom(g.room, { playerId: g.ids[0] });
  assert.equal(own.current.skillStates[g.ids[0]].label, '已生效');
  const outsider = projectRoom(g.room, { playerId: g.ids[3] });
  assert.deepEqual(outsider.current.skillStates[g.ids[0]], { status: 'approved', label: '已生效' });
  assert.equal(outsider.current.skills.find(skill => skill.playerId === g.ids[0] && skill.kind === 'copy').copiedRoleId, 20);
  assert.deepEqual(outsider.current.skillStates[g.ids[1]], { status: 'approved', label: '已生效' });
  assert.equal(outsider.current.skills.find(skill => skill.playerId === g.ids[0] && skill.kind === 'use').payload, undefined);
  g.action(g.judge, 'bind_god', { playerId: g.ids[2], gameRound: 8 });
  assert.equal(projectRoom(g.room, { isJudge: true }).current.skillStates[g.room.god.id].label, '已生效');
  assert.equal(projectRoom(g.room).current.skillStates[g.room.god.id].label, '已经发动');
});

test('HTTP UUID white-wolf three-target declarations and automatic bear survive save/restart with correct privacy and no duplicate approval', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-passive-api-'));
  const dataFile = join(directory, 'rooms.json');
  let server, base;
  async function start() {
    server = await createServer({ authEnabled: false, dataFile, persistenceMode: 'legacy', engineOptions: { randomInt: () => 0, godWorkflowVersion: 1, draftWorkflowVersion: 2 } });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() { server.closeEventStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  await start();
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  async function api(path, actor, body, status = 200) {
    const response = await fetch(`${base}${path}`, { method: body ? 'POST' : 'GET', headers: { ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  const judge = await api('/api/session', null, { name: 'API 裁判#1000', role: 'judge' }, 201);
  const actors = [];
  for (let index = 0; index < 8; index++) actors.push(await api('/api/session', null, { name: `API 选手${index}#1000`, role: 'player' }, 201));
  let { room } = await api('/api/rooms', judge, { title: '白狼三目标与自动被动', plannedRounds: 1 }, 201);
  async function action(actor, type, payload = {}, status = 200) {
    const result = await api(`/api/rooms/${room.id}/actions`, actor, { type, revision: room.revision, ...payload }, status);
    if (result.room) ({ room } = await api(`/api/rooms/${room.id}`, judge));
    return result;
  }
  for (const [index, actor] of actors.entries()) await action(actor, 'join', { seat: index + 1 });
  await action(judge, 'begin_ban');
  // Keep this HTTP fixture focused on hunting and automatic bear activation;
  // the separate entry-notice suite exercises pangolin's preparation gate.
  for (const [index, actor] of actors.entries()) await action(actor, 'ban', { roles: [[1, 2, 3, 4, 5, 6, 7, 15][index]] });
  await action(judge, 'advance');
  await action(judge, 'advance');
  const wolf = room.players.find(player => room.current.picks[player.id] === 17);
  const bear = room.players.find(player => room.current.picks[player.id] === 11);
  const targets = room.players.filter(player => player.id !== wolf.id && player.id !== bear.id).slice(0, 3).map(player => player.id);
  const wolfActor = actors[wolf.seat - 1];
  const submitted = await action(wolfActor, 'request_skill', { payload: { targetIds: targets } });
  const wolfRequest = submitted.room.current.skills.find(skill => skill.playerId === wolf.id);
  assert.deepEqual(wolfRequest.payload.targetIds, targets);
  assert.deepEqual(wolfRequest.targetIds, targets);
  await action(judge, 'resolve_skill', { requestId: wolfRequest.id, approved: true });
  await action(judge, 'start_game');
  const bearSkill = room.current.skills.find(skill => skill.playerId === bear.id);
  assert.equal(bearSkill.automatic, true);
  const outsiderView = (await api(`/api/rooms/${room.id}`, actors[0])).room;
  const privateWolf = outsiderView.current.skills.find(skill => skill.id === wolfRequest.id);
  assert.equal(privateWolf.visibility, 'status');
  assert.equal(privateWolf.payload, undefined);
  const saved = JSON.parse(await readFile(dataFile, 'utf8'));
  saved.rooms[room.id].current.skills = saved.rooms[room.id].current.skills.filter(skill => skill.id !== bearSkill.id);
  // Restore through the actual server loader rather than constructing a fake score.
  const { writeFile } = await import('node:fs/promises');
  await stop();
  await writeFile(dataFile, JSON.stringify(saved));
  await start();
  ({ room } = await api(`/api/rooms/${room.id}`, judge));
  assert.equal(room.current.skills.filter(skill => skill.playerId === bear.id && skill.status === 'approved').length, 1);
  assert.deepEqual(room.current.skills.find(skill => skill.id === wolfRequest.id).payload.targetIds, targets);
  await action(actors[bear.seat - 1], 'request_skill', { payload: {} }, 409);
  await action(judge, 'record_combat', { killerId: wolf.id, victimId: targets[0], gameRound: 12, lethal: true });
  for (const [index, player] of room.players.entries()) await action(judge, 'rank', { playerId: player.id, rank: index + 1 });
  await action(judge, 'finish_game');
  await action(judge, 'prepare_settlement');
  assert.equal(room.current.skillResults.find(result => result.playerId === wolf.id).skillScore, 2);
  await action(judge, 'confirm_settlement');
  assert.equal(room.rounds[0].skills.filter(skill => skill.playerId === bear.id && skill.status === 'approved').length, 1);
});
