import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { bearImmunityWindows, skillTargetImmunePlayerIds, calcSettlement, skillNotices, runtimeSkillEffect, activatePassiveSkills, pendingViperTargets } from '../../lib/skills.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

function fixture(roleId = 19) {
  const engine = new TournamentEngine({}, { autoConfirmScoreSkills: false });
  const judge = engine.createSession({ name: '免疫测试裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `免疫选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '熊不可选测试' }).id;
  const room = () => engine.getPrivateRoom(id);
  const action = (actor, type, payload = {}) => engine.action(id, actor.token, { type, revision: room().revision, ...payload });
  actors.forEach((actor, index) => action(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, [roleId, 11, 7, 1, 4, 6, 8, 21][index]]));
  const request = (actor, payload) => {
    const previous = new Set(room().current.skills.map(skill => skill.id));
    action(actor, 'request_skill', { payload });
    return room().current.skills.find(skill => !previous.has(skill.id) && skill.actorType !== 'god' && skill.playerId === ids[actors.indexOf(actor)] && skill.kind === (payload.mode ?? 'use'));
  };
  const reject = (actor, type, payload) => {
    const before = engine.serialize();
    assert.throws(() => action(actor, type, payload), error => error.status === 409 && /免疫保护/.test(error.message));
    assert.deepEqual(engine.serialize(), before, 'invalid target choices are atomic');
  };
  return { engine, judge, actors, ids, action, request, reject, get room() { return room(); } };
}

const cases = [
  [3, 'pregame', targetId => ({ targetId })], [4, 'pregame', targetId => ({ targetId })],
  [6, 'postgame', targetId => ({ targetId })],
  [10, 'playing', targetId => ({ targetId, effectiveRound: 4 })],
  [12, 'pregame', targetId => ({ targetId })],
  [16, 'pregame', targetId => ({ targetId })],
  [17, 'pregame', (targetId, ids) => ({ targetIds: [targetId, ids[3], ids[4]] })],
  [18, 'pregame', targetId => ({ targetId })], [19, 'pregame', targetId => ({ targetId })],
];

for (const [roleId, phase, payload] of cases) test(`role ${roleId} cannot submit a new directed effect against native bear`, () => {
  const g = fixture(roleId); g.room.phase = phase;
  assert.equal(g.room.current.skills.some(skill => skill.playerId === g.ids[1] && skill.status === 'approved'), false);
  g.reject(g.actors[0], 'request_skill', { payload: payload(g.ids[1], g.ids) });
});

test('lion declares without a target and still cannot execute against a real bear victim', () => {
  const g = fixture(1); g.room.phase = 'playing';
  const request = g.request(g.actors[0], { gameRound: 10 });
  assert.equal(request.payload.targetId, undefined);
  assert.equal(runtimeSkillEffect(g.room, request).awaitingTarget, true);
  g.action(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  const ordered = g.ids.filter(id => id !== g.ids[1]).concat(g.ids[1]);
  g.action(g.judge, 'record_lion_survivor_board', { requestId: request.id, gameRound: 11,
    players: ordered.map((playerId, index) => ({ playerId, place: index + 1, health: 20 })),
    confirmed: true, note: '已核对第11轮招募开始完整八人真实榜' });
  const effect = runtimeSkillEffect(g.room, g.room.current.skills.find(skill => skill.id === request.id));
  assert.equal(effect.immune, true);
  assert.equal(effect.ineffective, true);
  assert.deepEqual(effect.targetIds, [g.ids[1]], 'the real victim stays in the audit while immunity makes execution ineffective');
});

for (const roleId of [8, 9, 15]) test(`global role ${roleId} excludes native bear while affecting its eligible participants`, () => {
  const g = fixture(roleId); g.room.phase = roleId === 15 ? 'pregame' : 'playing';
  const request = g.request(g.actors[0], roleId === 15 ? {} : { effectiveRound: 4 });
  assert.equal(request.payload.targetId, undefined);
  assert.deepEqual(skillTargetImmunePlayerIds(g.room, roleId), [], 'global declarations do not select one target');
  const effect = runtimeSkillEffect(g.room, request);
  assert.equal(effect.targetIds.includes(g.ids[1]), false);
  assert.equal(effect.targetIds.includes(g.ids[3]), true);
  assert.equal(effect.targetIds.includes(g.ids[0]), roleId !== 15, 'pangolin excludes its own subject');
});

test('turtle passive needs no player target and does not direct an effect at bear', () => {
  const g = fixture(5);
  assert.throws(() => g.request(g.actors[0], {}), /自动生效/);
  activatePassiveSkills(g.room, { enteringGame: true });
  const request = g.room.current.skills.find(skill => skill.playerId === g.ids[0] && skill.roleId === 5);
  assert.equal(request.status, 'approved');
  assert.deepEqual(request.targetIds, []);
  assert.equal(request.payload.targetId, undefined);
  assert.deepEqual(skillTargetImmunePlayerIds(g.room, 5), []);
});

test('copying bear is permitted; its pending copy is selectable until approval, then new effects cannot target the copied bear', () => {
  const g = fixture();
  const copy = g.request(g.actors[2], { mode: 'copy', targetId: g.ids[1] });
  assert.equal(copy.payload.copiedRoleId, 11);
  assert.equal(skillTargetImmunePlayerIds(g.room, 19).includes(g.ids[2]), false);
  const duck = g.request(g.actors[0], { targetId: g.ids[2] });
  g.action(g.judge, 'resolve_skill', { requestId: duck.id, approved: true });
  g.action(g.judge, 'resolve_skill', { requestId: copy.id, approved: true });
  assert.equal(skillTargetImmunePlayerIds(g.room, 19).includes(g.ids[2]), true);
  assert.equal(g.room.current.skills.find(skill => skill.id === duck.id).status, 'approved');
  g.action(g.actors[0], 'withdraw_skill', { requestId: duck.id });
  g.reject(g.actors[0], 'request_skill', { payload: { targetId: g.ids[2] } });
});

test('copied directed skills and God declarations enforce the same bear target rule', () => {
  const copied = fixture(), copy = copied.request(copied.actors[2], { mode: 'copy', targetId: copied.ids[0] });
  copied.action(copied.judge, 'resolve_skill', { requestId: copy.id, approved: true });
  copied.reject(copied.actors[2], 'request_skill', { payload: { mode: 'use', targetId: copied.ids[1] } });
  const god = fixture(); god.room.current.picks[god.ids[0]] = 1;
  god.room.roundNumber = 2;
  Object.assign(god.room.current.god, { borrowedRoleId: 19, boundPlayerId: god.ids[3], effectStartRound: 1 });
  god.reject(god.judge, 'request_god_skill', { payload: { targetId: god.ids[1] } });
});

test('revise_skill and final approval cannot change a previously valid choice into a bear target', () => {
  for (const type of ['revise_skill', 'resolve_skill']) {
    const g = fixture(10); g.room.phase = 'playing';
    const request = g.request(g.actors[0], { targetId: g.ids[3], effectiveRound: 4 });
    g.reject(g.judge, type, { requestId: request.id, ...(type === 'resolve_skill' ? { approved: true } : {}), payload: { targetId: g.ids[1] } });
    assert.equal(g.room.current.skills.find(skill => skill.id === request.id).status, 'pending');
  }
});

test('viper rank-holder records may name an immune player and score that hit as immune', () => {
  const g = fixture(13), request = g.request(g.actors[0], { gameRound: 12, targetRank: 2 });
  g.action(g.judge, 'resolve_skill', { requestId: request.id, approved: true });
  activatePassiveSkills(g.room, { enteringGame: true });
  g.room.phase = 'playing';
  // 名次对应的是真实选手，巨型免疫只让这一击不产生分数变化，不能拦下补录。
  g.action(g.judge, 'confirm_viper_target', { requestId: request.id, payload: { targetId: g.ids[1] } });
  const recorded = g.room.current.skills.find(skill => skill.id === request.id);
  assert.equal(recorded.payload.targetId, g.ids[1]);
  assert.equal(recorded.executionStatus, 'confirmed');
  assert.deepEqual(pendingViperTargets(g.room), []);
  g.room.current.rankings = [...g.ids];
  const hit = calcSettlement(g.room).results.find(result => result.playerId === g.ids[1]).trace.find(entry => entry.roleId === 13);
  assert.equal(hit.immune, true);
  assert.equal(hit.delta, 0);
  assert.equal(hit.attemptedDelta, -2);
  assert.doesNotThrow(() => skillNotices(g.room));
});

test('God bear target eligibility respects first-game round nine and later-game protection from round one', () => {
  const g = fixture(8); g.room.current.picks[g.ids[1]] = 2;
  g.room.current.god = { borrowedRoleId: 11, boundPlayerId: g.ids[3], effectStartRound: 9 };
  assert.deepEqual(bearImmunityWindows(g.room), [{ playerId: g.ids[3], fromRound: 9, actorType: 'god', ownerId: g.room.god.id }]);
  for (const [roleId, payload, blocked] of [[5, {}, false], [15, {}, false], [10, { effectiveRound: 8 }, false], [10, { effectiveRound: 9 }, true], [16, {}, false], [8, { effectiveRound: 8 }, false], [8, { effectiveRound: 9 }, false], [13, { gameRound: 8 }, false], [13, { gameRound: 9 }, false], [6, {}, true], [19, {}, true]]) {
    assert.equal(skillTargetImmunePlayerIds(g.room, roleId, payload).includes(g.ids[3]), blocked, `role ${roleId} ${JSON.stringify(payload)}`);
  }
  g.room.phase = 'playing';
  const cat = g.request(g.actors[0], { effectiveRound: 8 });
  assert.equal(runtimeSkillEffect(g.room, cat).targetIds.includes(g.ids[3]), true);
  g.action(g.judge, 'revise_skill', { requestId: cat.id, payload: { effectiveRound: 9, gameRound: 8 } });
  assert.equal(runtimeSkillEffect(g.room, g.room.current.skills.find(skill => skill.id === cat.id)).targetIds.includes(g.ids[3]), false);
  g.room.roundNumber = 2; g.room.current.god.effectStartRound = 1;
  assert.equal(skillTargetImmunePlayerIds(g.room, 15).includes(g.ids[3]), false);
  g.room.current.god.boundPlayerId = null;
  assert.deepEqual(bearImmunityWindows(g.room), []);
});

test('monkey predictions, panda timing adjudication, combat and antiarmor facts retain bear participants', () => {
  const g = fixture(14);
  const prediction = g.request(g.actors[0], { winnerId: g.ids[1], lastId: g.ids[1] });
  assert.equal(prediction.payload.winnerId, g.ids[1]);
  assert.equal(prediction.payload.lastId, g.ids[1]);
  g.room.phase = 'playing';
  assert.doesNotThrow(() => g.action(g.judge, 'record_combat', { killerId: g.ids[1], victimId: g.ids[3], gameRound: 4, damage: 12, lethal: true }));
  assert.doesNotThrow(() => g.action(g.actors[7], 'report_skunk_damage', { entries: [{ killerId: g.ids[1], gameRound: 4, damage: 12 }] }));
  assert.deepEqual(skillTargetImmunePlayerIds(g.room, 21), []);
  assert.deepEqual(skillTargetImmunePlayerIds(g.room, 14), []);
  assert.deepEqual(skillTargetImmunePlayerIds(g.room, 20), []);
});

test('a previously approved pairing remains readable and the later copied bear blocks its own settlement delta', () => {
  const g = fixture(), copy = g.request(g.actors[2], { mode: 'copy', targetId: g.ids[1] });
  const duck = g.request(g.actors[0], { targetId: g.ids[2] });
  g.action(g.judge, 'resolve_skill', { requestId: duck.id, approved: true });
  g.action(g.judge, 'resolve_skill', { requestId: copy.id, approved: true });
  g.room.current.rankings = [...g.ids];
  assert.doesNotThrow(() => skillNotices(g.room));
  const bear = calcSettlement(g.room).results.find(result => result.playerId === g.ids[2]);
  const blocked = bear.trace.find(entry => entry.roleId === 19);
  assert.equal(blocked.immune, true);
  assert.equal(blocked.delta, 0);
  assert.equal(blocked.attemptedDelta, 1.5);
});

test('immunity projection exposes native and publicly copied bear while God protection remains private', () => {
  const g = fixture(), copy = g.request(g.actors[2], { mode: 'copy', targetId: g.ids[1] });
  g.action(g.judge, 'resolve_skill', { requestId: copy.id, approved: true });
  g.room.current.god = { borrowedRoleId: 11, boundPlayerId: g.ids[3], effectStartRound: 9 };
  const native = { playerId: g.ids[1], fromRound: 1 }, copied = { playerId: g.ids[2], fromRound: 1 }, god = { playerId: g.ids[3], fromRound: 9 };
  assert.deepEqual(projectRoom(g.room).current.skillTargetImmunity, [native, copied]);
  assert.deepEqual(projectRoom(g.room, { playerId: g.ids[0] }).current.skillTargetImmunity, [native, copied]);
  assert.deepEqual(projectRoom(g.room, { playerId: g.ids[2] }).current.skillTargetImmunity, [native, copied]);
  assert.deepEqual(projectRoom(g.room, { isJudge: true }).current.skillTargetImmunity, [native, copied, god]);
  g.room.phase = 'settlement';
  assert.deepEqual(projectRoom(g.room).current.skillTargetImmunity, [native, copied, god]);
});
