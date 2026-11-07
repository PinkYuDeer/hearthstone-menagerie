import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { isAnimal, roleIdForAnimal } from '../../lib/animal-keys.mjs';
import { validateSkillRequest, applySkill, activatePassiveSkills, assertSkillPhase, calcSettlement, skillNotices, revisePendingSkill, confirmViperTarget, bindGodDeclarations, requiredEliminationTimingIds, pendingViperTargets } from '../../lib/skills.mjs';

function state(roleId, roundNumber = 1) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  const picks = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, i) => i + 1).filter(id => id !== roleId).slice(0, 8);
  const eliminationRounds = Object.fromEntries(players.slice(1).map((player, index) => [player.id, 18 - index]));
  return { players, god: { id: 'god-room', name: '主裁', roleId: GOD_ROLE_ID }, workflowVersion: 2, roundNumber, rounds: [], phase: 'pregame', baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: { god: { borrowedRoleId: roleId, boundPlayerId: 'p4', boundAtGameRound: roundNumber === 1 ? 8 : 1, effectStartRound: roundNumber === 1 ? 9 : 1, alivePlayerIds: players.map(p => p.id) }, eliminationRounds, picks: Object.fromEntries(players.map((p, i) => [p.id, picks[i]])), bans: {}, rankings: players.map(p => p.id), skills: [], combatEvents: [], adjustments: {} } };
}

function godRequest(room, payload = {}, kind) {
  const request = { id: `g${room.current.skills.length}`, actorType: 'god', ownerId: room.god.id, playerId: room.current.god.boundPlayerId, roleId: room.current.god.borrowedRoleId, payload, ...(kind ? { kind } : {}) };
  Object.assign(request, validateSkillRequest(room, request), { status: 'pending' });
  assertSkillPhase(room, request);
  room.current.skills.push(request);
  return request;
}

function approve(room, request) { request.status = 'approved'; applySkill(room, request); return request; }
function scores(room) { return new Map(calcSettlement(room).results.map(r => [r.playerId, r])); }

const data = {
  1: { gameRound: 10, targetId: 'p8', currentLastId: 'p8' }, 2: { rank: 4, gameRound: 16 },
  3: { targetId: 'p8' }, 4: { targetId: 'p2' }, 5: { targetId: 'p2' },
  6: { targetId: 'p2' }, 7: { targetId: 'p1', mode: 'copy' },
  8: { gameRound: 8, effectiveRound: 9, targetId: 'p2' },
  9: { gameRound: 8, effectiveRound: 9, targetId: 'p2' }, 10: { gameRound: 8, effectiveRound: 9, targetId: 'p2' },
  11: {}, 12: { targetId: 'p2' }, 13: { gameRound: 9, targetRank: 2 },
  14: { winnerId: 'p1', lastId: 'p8' }, 15: { targetId: 'p2' },
  16: { targetId: 'p2' }, 17: { targetIds: ['p2', 'p3', 'p5'] }, 18: { targetId: 'p2' },
  19: { targetId: 'p2' }, 20: {}, 21: {},
  22: { gameRounds: [6, 9, 10], tribe: '龙' }, 23: { gameRound: 8 }, 25: { targetId: 'p2' },
  28: { dice: [4, 4] }, 29: { targetId: 'p2' }, 31: { gameRound: 3 },
  32: { tavernTier: 3 },
  [roleIdForAnimal('electric-eel')]: { gameRound: 8, effectiveRound: 9, targetId: 'p2' },
  // A borrowed chameleon disguised as the mouse declares like the mouse.
  [roleIdForAnimal('chameleon')]: { targetId: 'p8' },
};

for (let roleId = 1; roleId <= ANIMAL_ROLE_COUNT; roleId++) test(`上帝借用第 ${roleId} 个动物：规范时机、独立次数、共生者主体`, () => {
  // The koala sleeps in rounds 1-7, before a first-game God's round nine.
  const room = state(roleId, [5, 15, 31].includes(roleId) ? 2 : 1);
  if (roleId === roleIdForAnimal('chameleon')) room.current.chameleon = { [room.god.id]: { ownerId: room.god.id, actorType: 'god', options: [3, 6, 24], chosenRoleId: 3, status: 'confirmed' } };
  if (roleId === 24) {
    room.phase = 'playing';
    activatePassiveSkills(room);
    const passive = room.current.skills.find(request => request.actorType === 'god');
    assert.equal(passive.status, 'approved');
    assert.equal(passive.automatic, true);
    assert.equal(passive.playerId, 'p4');
    assert.throws(() => godRequest(room, {}), /自动生效/);
    assert.equal(scores(room).get('p4').skillScore, -4);
    return;
  }
  if ([1, 2, 8, 9, 10].includes(roleId)) room.phase = 'playing';
  if (isAnimal(roleId, 'electric-eel')) room.phase = 'playing';
  if ([6, 28].includes(roleId)) room.phase = 'postgame';
  if (roleId === 32) room.phase = 'postgame'; // The dung beetle declares after the game.
  const request = godRequest(room, data[roleId]);
  if (roleId === 9) request.payload.canUpgrade = true;
  approve(room, request);
  assert.equal(request.playerId, 'p4');
  assert.equal(request.ownerId, room.god.id);
  if ([8, 9].includes(roleId)) {
    godRequest(room, data[roleId]);
    assert.throws(() => godRequest(room, data[roleId]), /只能.*两次/);
  } else if (isAnimal(roleId, 'electric-eel')) {
    // Paralysis: three independent uses, one per round, no repeated target in consecutive rounds.
    assert.throws(() => godRequest(room, { gameRound: 8, effectiveRound: 9, targetId: 'p3' }), /每回合只能/);
    assert.throws(() => godRequest(room, { gameRound: 9, effectiveRound: 10, targetId: 'p2' }), /连续两回合/);
    godRequest(room, { gameRound: 9, effectiveRound: 10, targetId: 'p3' }); godRequest(room, { gameRound: 10, effectiveRound: 11, targetId: 'p2' });
    assert.throws(() => godRequest(room, { gameRound: 12, effectiveRound: 13, targetId: 'p5' }), /只能.*三次/);
  } else if (roleId === 10) {
    godRequest(room, data[roleId]); godRequest(room, data[roleId]);
    assert.throws(() => godRequest(room, data[roleId]), /只能.*三次/);
  } else assert.throws(() => godRequest(room, data[roleId]), /只能.*一次/);
  if (roleId === 7) {
    room.phase = 'playing';
    const use = godRequest(room, { mode: 'use', gameRound: 10, targetId: 'p8', currentLastId: 'p8' });
    approve(room, use);
  }
  if (roleId === 13) { room.phase = 'playing'; confirmViperTarget(room, request, { targetId: 'p2' }); }
  room.current.combatEvents.push({ id: 'kill', killerId: 'p4', victimId: 'p2', gameRound: 9, damage: 12, lethal: true });
  assert.equal(calcSettlement(room).results.length, 8);
  for (const trace of calcSettlement(room).trace) if (trace.requestId === request.id) {
    assert.equal(trace.actorType, 'god');
    assert.equal(trace.ownerId, room.god.id);
    assert.match(trace.label, /上帝共生/);
  }
  if (roleId === 4) assert.equal(scores(room).get('p4').finalScore, 7);
  if (roleId === 6) assert.equal(scores(room).get('p4').finalScore, 6);
  if (roleId === 14) assert.equal(scores(room).get('p4').finalScore, 8);
  if (roleId === 17) assert.equal(scores(room).get('p4').finalScore, 7);
  if (roleId === 19) assert.equal(scores(room).get('p4').finalScore, 6);
});

test('首局上帝不能追溯开局技能、下一回合宣告与毒液数字', () => {
  for (const role of [5, 15]) { const room = state(role); const request = approve(room, godRequest(room, data[role])); assert.equal(request.effectStatus, 'ineffective'); }
  for (const role of [8, 9]) { const room = state(role); room.phase = 'playing'; assert.throws(() => godRequest(room, { effectiveRound: 8, targetId: 'p2' }), /不能早于/); }
  const early = state(13); const earlyRequest = approve(early, godRequest(early, { gameRound: 7, targetRank: 2 })); assert.equal(earlyRequest.effectStatus, 'ineffective'); assert.equal(earlyRequest.executionStatus, 'confirmed');
  const room = state(13);
  const request = approve(room, godRequest(room, { gameRound: 10, targetRank: 2 }));
  assert.equal(request.executionStatus, 'awaiting_target');
  room.phase = 'playing';
  confirmViperTarget(room, request, { gameRound: 10, targetRank: 2, targetId: 'p2' });
  assert.equal(request.executionStatus, 'confirmed');
  assert.equal(scores(room).get('p2').skillScore, -2);
});

test('首局上帝反甲、狩猎、投毒、团宠严格排除前8回合事实', () => {
  const skunk = state(21);
  approve(skunk, godRequest(skunk));
  skunk.current.combatEvents.push(
    { id: 'before', killerId: 'p2', victimId: 'p4', gameRound: 7, damage: 10, lethal: false },
    { id: 'before8', killerId: 'p2', victimId: 'p4', gameRound: 8, damage: 10, lethal: false },
    { id: 'after', killerId: 'p2', victimId: 'p4', gameRound: 9, damage: 9, lethal: false },
  );
  assert.equal(scores(skunk).get('p2').skillScore, 0);
  skunk.current.combatEvents.push({ id: 'after2', killerId: 'p2', victimId: 'p4', gameRound: 10, damage: 1, lethal: false });
  assert.equal(scores(skunk).get('p2').skillScore, 0, 'nine plus one in different rounds does not trigger skunk');
  skunk.current.combatEvents.push({ id: 'qualifying-hit', killerId: 'p2', victimId: 'p4', gameRound: 11, damage: 10, lethal: false });
  assert.equal(scores(skunk).get('p2').skillScore, -1);
  const wolf = state(17);
  approve(wolf, godRequest(wolf, { targetIds: ['p2', 'p3', 'p5'] }));
  wolf.current.combatEvents.push({ id: 'before', killerId: 'p4', victimId: 'p2', gameRound: 7, lethal: true });
  assert.equal(scores(wolf).get('p4').skillScore, 0);
  const spider = state(18);
  approve(spider, godRequest(spider, { targetId: 'p2' }));
  spider.current.combatEvents.push({ id: 'before', killerId: 'p3', victimId: 'p2', gameRound: 7, lethal: true });
  assert.equal(skillNotices(spider).filter(n => n.eventId).length, 0);
  const panda = state(20);
  panda.current.god.alivePlayerIds = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];
  approve(panda, godRequest(panda));
  assert.equal(scores(panda).get('p8').skillScore, 0);
  assert.match(scores(panda).get('p8').note, /入场前已淘汰/);
  assert.equal(scores(panda).get('p7').skillScore, 1);
});

test('上帝巨型不能追溯免疫前8回合已生效的毒液', () => {
  const room = state(11);
  room.current.picks.p1 = 13;
  approve(room, godRequest(room));
  room.phase = 'playing';
  const poison = { id: 'poison', playerId: 'p1', roleId: 13, status: 'approved', kind: 'use', payload: { gameRound: 7, targetRank: 4, targetId: 'p4' } };
  applySkill(room, poison);
  room.current.skills.push(poison);
  assert.equal(scores(room).get('p4').skillScore, -2);
  poison.payload = { gameRound: 8, targetRank: 4, targetId: 'p4' };
  assert.equal(scores(room).get('p4').skillScore, -2);
  poison.payload = { gameRound: 9, targetRank: 4, targetId: 'p4' };
  assert.equal(scores(room).get('p4').skillScore, 0);
});

test('God鹦鹉可复制共生者自己的技能，次数与原动物独立', () => {
  const room = state(7, 2);
  room.current.picks.p4 = 19;
  const regular = { id: 'regular', playerId: 'p4', roleId: 19, payload: { targetId: 'p2' }, status: 'approved' };
  Object.assign(regular, validateSkillRequest(room, regular));
  room.current.skills.push(regular);
  applySkill(room, regular);
  approve(room, godRequest(room, { mode: 'copy', targetId: 'p4' }));
  const use = approve(room, godRequest(room, { mode: 'use', targetId: 'p3' }));
  assert.equal(use.payload.copiedRoleId, 19);
  assert.equal(scores(room).get('p4').skillScore, 1);
  assert.equal(scores(room).get('p2').skillScore, -1);
  assert.equal(scores(room).get('p3').skillScore, 0);
});

test('共生身份保护与跨局上帝目标限制不会被换共生者绕过', () => {
  const room = state(6, 2);
  room.phase = 'postgame';
  room.rounds = [{ number: 1, skills: [{ id: 'old', actorType: 'god', ownerId: room.god.id, playerId: 'p8', roleId: 6, kind: 'use', status: 'approved', payload: { targetId: 'p2' } }] }];
  assert.throws(() => godRequest(room, { targetId: 'p2' }), /连续两局/);
  const request = godRequest(room, { targetId: 'p3' });
  assert.throws(() => revisePendingSkill(room, request, { ownerId: 'forged' }), /不能改变发动身份/);
  assert.throws(() => validateSkillRequest(room, { ...request, ownerId: 'forged' }), /本局上帝/);
});

for (const roleId of [3, 4, 5, 7, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]) test(`首局 ${roleId}：赛前未绑定声明与裁判确认，绑定后采用真实共生者`, () => {
  const room = state(roleId);
  Object.assign(room.current.god, { boundPlayerId: null, boundAtGameRound: null });
  const request = godRequest(room, data[roleId]);
  assert.equal(request.playerId, null);
  assert.equal(request.awaitingBinding, true);
  assert.equal(request.declarationPhase, 'pre');
  assert.equal(request.declaredBeforeBinding, true);
  approve(room, request);
  assert.equal(request.status, 'approved');
  assert.ok(calcSettlement(room).results.every(result => result.skillScore === 0), 'unbound declarations never score, provide immunity or act as a fake ninth game player');
  room.phase = 'playing';
  Object.assign(room.current.god, { boundPlayerId: 'p4', boundAtGameRound: 8 });
  bindGodDeclarations(room);
  assert.equal(request.playerId, 'p4');
  assert.equal(request.awaitingBinding, false);
  assert.equal(request.effectStartRound, 9);
  assert.equal(request.effectStatus, [5, 15].includes(roleId) ? 'ineffective' : 'active');
  if (roleId === 13) confirmViperTarget(room, request, { targetId: 'p2' });
  room.current.combatEvents.push({ id: 'later-kill', killerId: 'p4', victimId: 'p2', gameRound: 9, damage: 12, lethal: true });
  const expectedHostScore = ({ 3: -4, 4: 2, 14: 3, 17: 2, 18: 1, 19: 1 })[roleId] ?? 0;
  assert.equal(scores(room).get('p4').skillScore, expectedHostScore);
  assert.throws(() => godRequest(room, data[roleId]), /只能.*一次/);
});

test('首局狐狸无需赛前声明：局中可申报三次，绑定后从下一回合通知真实对手', () => {
  const room = state(10);
  Object.assign(room.current.god, { boundPlayerId: null, boundAtGameRound: null });
  assert.throws(() => godRequest(room, data[10]), /只能在局中阶段/);
  room.phase = 'playing';
  Object.assign(room.current.god, { boundPlayerId: 'p4', boundAtGameRound: 8 });
  for (let index = 0; index < 3; index++) {
    const request = approve(room, godRequest(room, { gameRound: 8 + index, effectiveRound: 9 + index, targetId: 'p2' }));
    assert.equal(request.playerId, 'p4');
    assert.equal(request.effectStartRound, 9);
    assert.deepEqual(request.targetIds, ['p2']);
  }
  assert.throws(() => godRequest(room, data[10]), /只能.*三次/);
});

test('晚绑定的鼠鼠和鸳鸯目标冲突保留声明并失效，绑定与结算没有死锁', () => {
  for (const roleId of [3, 19]) {
    const room = state(roleId);
    Object.assign(room.current.god, { boundPlayerId: null, boundAtGameRound: null });
    const request = approve(room, godRequest(room, { targetId: 'p4' }));
    room.phase = 'playing';
    room.current.god.boundPlayerId = 'p4';
    bindGodDeclarations(room);
    assert.equal(request.status, 'approved');
    assert.equal(request.payload.targetId, 'p4');
    assert.equal(request.effectStatus, 'ineffective');
    assert.match(request.ineffectiveReason, /另一名/);
    assert.ok(calcSettlement(room).results.every(result => result.skillScore === 0));
  }
});

test('God 鹦鹉赛前复制的选手后来成为宿主，复制与宿主自身能力仍独立', () => {
  const room = state(7);
  room.current.picks.p4 = 19;
  room.current.god.boundPlayerId = null;
  const copy = approve(room, godRequest(room, { mode: 'copy', targetId: 'p4' }));
  const use = approve(room, godRequest(room, { mode: 'use', targetId: 'p2' }));
  room.phase = 'playing';
  room.current.god.boundPlayerId = 'p4';
  bindGodDeclarations(room);
  assert.equal(copy.payload.copiedRoleId, 19);
  assert.equal(use.effectStatus, 'active');
  assert.equal(scores(room).get('p4').skillScore, 1);
  assert.equal(scores(room).get('p2').skillScore, -1);
});

test('第8回合猫兔可提前申报第9回合，执行通知标明真实生效回合', () => {
  for (const roleId of [8, 9]) {
    const room = state(roleId);
    room.phase = 'playing';
    const request = godRequest(room, { gameRound: 8, effectiveRound: 9, targetId: 'p2' });
    if (roleId === 9) request.payload.canUpgrade = true;
    approve(room, request);
    const notice = skillNotices(room).find(notice => notice.requestId === request.id);
    assert.equal(notice.effectiveFromRound, 9);
    assert.match(notice.summary, /第 9 回合/);
  }
});

test('共生巨型不改写第8回合的场内通知、反甲阈值和狩猎加分，第9回合才免疫', () => {
  const room = state(11);
  approve(room, godRequest(room));
  const addRegular = (playerId, roleId, payload) => {
    room.current.picks[playerId] = roleId;
    const request = { id: `r-${roleId}`, playerId, roleId, kind: 'use', status: 'approved', payload };
    applySkill(room, request); room.current.skills.push(request); return request;
  };
  const cat = addRegular('p1', 8, { gameRound: 7, effectiveRound: 8, targetId: 'p4' });
  const spider = addRegular('p2', 18, { targetId: 'p4' });
  const skunk = addRegular('p3', 21, {});
  const wolf = addRegular('p4', 17, { targetIds: ['p8', 'p7', 'p5'] });
  room.current.combatEvents.push({ id: 'damage8', killerId: 'p4', victimId: 'p3', gameRound: 8, damage: 10, lethal: false }, { id: 'wolf8', killerId: 'p4', victimId: 'p8', gameRound: 8, lethal: true }, { id: 'spider8', killerId: 'p6', victimId: 'p4', gameRound: 8, lethal: true });
  assert.equal(skillNotices(room).find(notice => notice.requestId === cat.id).immune, false);
  assert.equal(scores(room).get('p4').skillScore, 1, 'round-eight wolf +2 and skunk -1 survive later immunity');
  assert.equal(skillNotices(room).some(notice => notice.requestId === spider.id), false);
  assert.equal(scores(room).get('p6').skillScore, -2, 'round-eight killer loses two points before target God immunity begins');
  cat.payload = { gameRound: 8, effectiveRound: 9, targetId: 'p4' };
  room.current.combatEvents = [{ id: 'damage9', killerId: 'p4', victimId: 'p3', gameRound: 9, damage: 10, lethal: false }, { id: 'wolf9', killerId: 'p4', victimId: 'p8', gameRound: 9, lethal: true }, { id: 'spider9', killerId: 'p6', victimId: 'p4', gameRound: 9, lethal: true }];
  assert.equal(skillNotices(room).find(notice => notice.requestId === cat.id).immune, true);
  assert.equal(scores(room).get('p4').skillScore, 0);
  assert.equal(skillNotices(room).some(notice => notice.requestId === spider.id && notice.eventId === 'spider9'), false);
  assert.equal(scores(room).get('p6').skillScore, 0, 'round-nine protected target blocks poison scoring');
  assert.ok(skunk && wolf);
});

test('第二局开始的所有持续能力使用第1回合事实，开局技能正常执行', () => {
  for (const roleId of [5, 10, 11, 21, 15, 16, 17, 18, 20]) {
    const room = state(roleId, 2);
    if (roleId === 10) room.phase = 'playing';
    const request = approve(room, godRequest(room, data[roleId]));
    assert.equal(request.effectStartRound, 1);
    assert.equal(request.effectStatus, 'active');
    room.current.combatEvents.push({ id: 'round1', killerId: 'p4', victimId: 'p2', gameRound: 1, damage: 10, lethal: true }, { id: 'counter1', killerId: 'p2', victimId: 'p4', gameRound: 1, damage: 10, lethal: false });
    if (roleId === 21) assert.equal(scores(room).get('p2').skillScore, -1);
    if (roleId === 17) assert.equal(scores(room).get('p4').skillScore, 2);
    if (roleId === 18) { assert.equal(scores(room).get('p4').skillScore, 1); assert.equal(skillNotices(room).length, 0); }
    if (roleId === 5) assert.equal(skillNotices(room).length, 0, 'turtle is an automatic scoring passive without execution notices');
    if (roleId === 15) assert.equal(skillNotices(room).find(notice => notice.requestId === request.id).ineffective, false);
  }
});

function ordinarySkill(room, playerId, roleId, payload = {}) {
  room.current.picks[playerId] = roleId;
  const skill = { id: `regular-${room.current.skills.length}`, playerId, roleId, kind: 'use', status: 'approved', payload };
  applySkill(room, skill);
  room.current.skills.push(skill);
  return skill;
}

test('首局上帝自动借用玄甲从第9回合起减半奖励、免疫扣分，并保留前8回合原分数', () => {
  for (const gameRound of [8, 9]) {
    const room = state(5);
    activatePassiveSkills(room, { enteringGame: true });
    const turtle = room.current.skills.find(request => request.actorType === 'god');
    assert.equal(turtle.automatic, true);
    assert.deepEqual(turtle.payload, {});
    assert.equal(turtle.effectStatus, 'active');
    const wolf = ordinarySkill(room, 'p4', 17, { targetIds: ['p2', 'p5', 'p6'] });
    const armor = ordinarySkill(room, 'p3', 21);
    room.current.combatEvents.push(
      { id: 'hunt', killerId: 'p4', victimId: 'p2', gameRound, lethal: true },
      { id: 'armor', killerId: 'p4', victimId: 'p3', gameRound, damage: 12, lethal: false },
    );
    const result = scores(room).get('p4');
    assert.equal(result.trace.find(entry => entry.requestId === wolf.id).delta, gameRound === 8 ? 2 : 1);
    assert.equal(result.trace.find(entry => entry.requestId === armor.id).delta, gameRound === 8 ? -1 : 0);
    assert.deepEqual(requiredEliminationTimingIds(room), ['p2']);
    assert.equal(skillNotices(room).some(notice => notice.requestId === turtle.id), false);
  }
});

test('首局庇护不能将未知淘汰时点当作第100回合，早期庇护与晚期巨型分别判定', () => {
  for (const gameRound of [8, 9]) {
    const godElephant = state(2);
    godElephant.phase = 'playing';
    delete godElephant.current.eliminationRounds.p4;
    const request = godRequest(godElephant, { rank: 4 });
    request.status = 'approved';
    assert.throws(() => applySkill(godElephant, request), error => error.status === 409 && /实际淘汰回合/.test(error.message));
    request.payload.gameRound = gameRound;
    godElephant.current.eliminationRounds.p4 = gameRound;
    applySkill(godElephant, request);
    assert.equal(scores(godElephant).get('p4').skillScore, gameRound === 8 ? 0 : 2);

    const godBear = state(11);
    approve(godBear, godRequest(godBear));
    godBear.phase = 'playing';
    delete godBear.current.eliminationRounds.p4;
    const elephant = { id: 'elephant-host', playerId: 'p4', roleId: 2, kind: 'use', status: 'approved', payload: { rank: 4 } };
    godBear.current.picks.p4 = 2;
    assert.throws(() => applySkill(godBear, elephant), error => error.status === 409 && /实际淘汰回合/.test(error.message));
    godBear.current.eliminationRounds.p4 = gameRound;
    applySkill(godBear, elephant);
    godBear.current.skills.push(elephant);
    assert.equal(scores(godBear).get('p4').skillScore, gameRound === 8 ? 2 : 0, 'God immunity must not reach back to a round-eight elimination');
  }
  const knownKill = state(2);
  knownKill.phase = 'playing';
  delete knownKill.current.eliminationRounds.p4;
  knownKill.current.combatEvents.push({ id: 'lethal-fact', killerId: 'p5', victimId: 'p4', gameRound: 8, lethal: true });
  const request = approve(knownKill, godRequest(knownKill, { rank: 4 }));
  assert.equal(request.payload.gameRound, 8, 'a real lethal event is sufficient timing evidence');
  assert.equal(scores(knownKill).get('p4').skillScore, 0);
});

test('borrowed panda uses placement for same-round deaths while excluding pre-entry eliminations', () => {
  const panda = state(20);
  approve(panda, godRequest(panda));
  Object.assign(panda.current.eliminationRounds, { p3: 12, p4: 12, p5: 12, p8: 8 });
  const result = scores(panda);
  assert.equal(result.get('p3').skillScore, -1);
  assert.equal(result.get('p4').skillScore, 0);
  assert.equal(result.get('p5').skillScore, 1);
  assert.equal(result.get('p8').skillScore, 0);
});

test('首局团宠逐个使用真实淘汰回合，缺失时点时拒绝结算，巨型不回溯第8回合', () => {
  const panda = state(20);
  approve(panda, godRequest(panda));
  panda.current.eliminationRounds = { p2: 18 };
  assert.deepEqual(requiredEliminationTimingIds(panda), ['p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']);
  assert.throws(() => calcSettlement(panda), error => error.status === 409 && /实际淘汰回合/.test(error.message));
  panda.current.eliminationRounds = { p2: 18, p3: 17, p4: 16, p5: 15, p6: 14, p7: 9, p8: 8 };
  assert.equal(scores(panda).get('p8').skillScore, 0, 'round-eight deaths occurred after binding but before any God effect');
  assert.equal(scores(panda).get('p7').skillScore, 1);
  for (const gameRound of [8, 9]) {
    const bear = state(11);
    approve(bear, godRequest(bear));
    ordinarySkill(bear, 'p1', 20);
    bear.current.eliminationRounds.p4 = gameRound;
    assert.equal(scores(bear).get('p4').skillScore, gameRound === 8 ? 1 : 0);
    delete bear.current.eliminationRounds.p4;
    assert.throws(() => calcSettlement(bear), /选手4.*实际淘汰回合/);
  }
});

for (const roleId of [3, 4, 6, 14, 19, 20]) test(`首局在第8回合结束：上帝借用${roleId}保留声明但所有奖励均不生效`, () => {
  const room = state(roleId);
  room.current.god.boundPlayerId = null;
  const payload = roleId === 14 ? { winnerId: 'p1', lastId: 'p8' } : [3, 4, 6, 19].includes(roleId) ? { targetId: 'p2' } : {};
  let request;
  if (roleId !== 6) request = approve(room, godRequest(room, payload));
  room.phase = 'playing';
  Object.assign(room.current.god, { boundPlayerId: 'p1', boundAtGameRound: 8, alivePlayerIds: ['p2', 'p1'] });
  room.current.eliminationRounds = { p2: 8, p3: 7, p4: 6, p5: 5, p6: 4, p7: 3, p8: 2 };
  if (roleId === 6) { room.phase = 'postgame'; request = approve(room, godRequest(room, payload)); }
  bindGodDeclarations(room);
  assert.equal(request.status, 'approved');
  assert.equal(request.playerId, 'p1');
  assert.equal(request.effectStatus, 'ineffective');
  assert.match(request.ineffectiveReason, /第 8 回合结束/);
  assert.ok(calcSettlement(room).results.every(result => result.skillScore === 0));
});

test('第8回合完赛仍保留普通团宠冠军与猴子奖励，共生巨型不提前免疫', () => {
  for (const roleId of [14, 20]) {
    const room = state(11);
    room.current.god.boundPlayerId = null;
    const giant = approve(room, godRequest(room));
    ordinarySkill(room, 'p1', roleId, roleId === 14 ? { winnerId: 'p1', lastId: 'p8' } : {});
    room.phase = 'playing';
    Object.assign(room.current.god, { boundPlayerId: 'p1', boundAtGameRound: 8, alivePlayerIds: ['p2', 'p1'] });
    room.current.eliminationRounds = { p2: 8, p3: 7, p4: 6, p5: 5, p6: 4, p7: 3, p8: 2 };
    bindGodDeclarations(room);
    assert.equal(giant.effectStatus, 'ineffective');
    assert.equal(scores(room).get('p1').skillScore, roleId === 14 ? 3 : 1);
    assert.equal(scores(room).get('p1').trace.some(entry => entry.immune), false);
  }
});

test('已确定第8回合完赛可取消未到达的共生毒液目标等待，更正后重新要求真实时点', () => {
  const room = state(13);
  const request = approve(room, godRequest(room, { gameRound: 9, targetRank: 2 }));
  room.phase = 'playing';
  room.current.eliminationRounds.p2 = 8;
  bindGodDeclarations(room);
  assert.equal(request.effectStatus, 'ineffective');
  assert.equal(pendingViperTargets(room).length, 0);
  assert.ok(calcSettlement(room).results.every(result => result.skillScore === 0));
  delete room.current.eliminationRounds.p2;
  assert.ok(requiredEliminationTimingIds(room).includes('p2'), 'requirements use declarations rather than a stale ineffective flag');
  assert.throws(() => calcSettlement(room), /实际淘汰回合|批准毒液前须确认/);
});

test('失效缓存与未知完赛回合不能使终末共生效果提前生效', () => {
  const room = state(6);
  room.phase = 'postgame';
  room.current.eliminationRounds.p2 = 8;
  const request = approve(room, godRequest(room, { targetId: 'p2' }));
  assert.equal(request.effectStatus, 'ineffective');
  delete room.current.eliminationRounds.p2;
  assert.deepEqual(requiredEliminationTimingIds(room), ['p2']);
  assert.throws(() => calcSettlement(room), error => error.status === 409 && /实际淘汰回合/.test(error.message));
});
