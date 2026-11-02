import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSkillRequest, applySkill, calcSettlement, validateCombatEvent, skillNotices } from '../../lib/skills.mjs';

function room(picks = {}) {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}`, number: index + 1 }));
  return { players, roundNumber: 1, rounds: [], baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: { picks: Object.fromEntries(players.map((player, index) => [player.id, picks[player.id] ?? index + 1])), rankings: players.map(player => player.id), skills: [], combatEvents: [], adjustments: {} } };
}

function request(state, playerId, payload = {}, kind) {
  const normalized = validateSkillRequest(state, { playerId, payload, kind });
  const skill = { id: `skill-${state.current.skills.length}`, playerId, status: 'pending', ...normalized };
  state.current.skills.push(skill);
  return skill;
}

function approve(state, playerId, payload = {}, kind) {
  const skill = request(state, playerId, payload, kind);
  skill.status = 'approved';
  applySkill(state, skill);
  return skill;
}

function result(state) {
  return Object.fromEntries(calcSettlement(state).results.map(item => [item.playerId, item]));
}

test('mouse, deer, and theft independently read immutable placement scores', () => {
  const state = room({ p1: 3, p2: 4, p3: 6 });
  approve(state, 'p1', { targetId: 'p8' });
  approve(state, 'p2', { targetId: 'p1' });
  approve(state, 'p3', { targetId: 'p1' });
  state.current.adjustments.p1 = 0.5;
  const scores = result(state);
  assert.equal(scores.p1.baseScore, 9);
  assert.equal(scores.p1.skillScore, -9);
  assert.equal(scores.p1.finalScore, 0.5);
  assert.equal(scores.p2.finalScore, 9);
  assert.equal(scores.p3.finalScore, 7);
  assert.equal(scores.p8.finalScore, 9);
  state.current.skills.reverse();
  assert.deepEqual(Object.values(result(state)).map(item => item.finalScore), Object.values(scores).map(item => item.finalScore));
});

test('pending or rejected requests have no score or immunity effect', () => {
  const state = room({ p1: 6, p2: 1 });
  const theft = request(state, 'p1', { targetId: 'p2' });
  state.current.picks.p2 = 11;
  request(state, 'p2');
  assert.equal(result(state).p1.finalScore, 9);
  assert.equal(result(state).p2.finalScore, 7);
  theft.status = 'approved';
  applySkill(state, theft);
  assert.equal(result(state).p2.finalScore, 6);
  theft.status = 'rejected';
  assert.equal(result(state).p2.finalScore, 7);
  assert.doesNotThrow(() => validateSkillRequest(state, { playerId: 'p1', payload: { targetId: 'p3' } }));
});

test('bear blocks previously declared beneficial and harmful deltas; approved history still reads bear base', () => {
  const state = room({ p1: 19, p2: 1, p3: 3, p4: 4, p5: 6 });
  approve(state, 'p1', { targetId: 'p2' });
  approve(state, 'p3', { targetId: 'p2' });
  approve(state, 'p4', { targetId: 'p2' });
  approve(state, 'p5', { targetId: 'p2' });
  state.current.picks.p2 = 11;
  approve(state, 'p2');
  const scores = result(state);
  assert.equal(scores.p2.finalScore, 7);
  assert.equal(scores.p1.skillScore, -1);
  assert.equal(scores.p3.skillScore, 1);
  assert.equal(scores.p4.finalScore, 7);
  assert.equal(scores.p5.skillScore, 1);
  assert.equal(scores.p2.trace.length, 3);
  assert.ok(scores.p2.trace.every(item => item.delta === 0 && item.immune && item.label.includes('巨型免疫')));
  assert.ok(scores.p2.trace.some(item => item.attemptedDelta === 1));
  assert.ok(scores.p2.trace.some(item => item.attemptedDelta === -1));
});

test('elephant promotes initial rank by two and cannot activate from top three', () => {
  const state = room({ p4: 2, p1: 2 });
  assert.throws(() => request(state, 'p1'), /前 3 名/);
  approve(state, 'p4');
  assert.equal(result(state).p4.finalScore, 7);
  assert.equal(result(state).p4.skillScore, 2);
  [state.current.rankings[0], state.current.rankings[3]] = [state.current.rankings[3], state.current.rankings[0]];
  assert.equal(result(state).p4.skillScore, 0);
  assert.match(result(state).p4.note, /前 3 名/);
});

test('wolf uses recorded lethal kills, never final placement or nonlethal damage', () => {
  const state = room({ p1: 17 });
  approve(state, 'p1', { targetIds: ['p8', 'p7', 'p6'] });
  assert.equal(result(state).p1.skillScore, 0);
  state.current.combatEvents.push({ id: 'hit', killerId: 'p1', victimId: 'p8', damage: 20, gameRound: 10, lethal: false });
  assert.equal(result(state).p1.skillScore, 0);
  state.current.combatEvents.push({ id: 'kill', killerId: 'p1', victimId: 'p8', gameRound: 11 });
  state.current.combatEvents.push({ id: 'same-kill', killerId: 'p1', victimId: 'p8', gameRound: 11 });
  assert.equal(result(state).p1.skillScore, 4);
  state.current.combatEvents = [{ id: 'died', killerId: 'p8', victimId: 'p1', gameRound: 11, lethal: true }];
  assert.equal(result(state).p1.skillScore, -2);
});

test('monkey independently scores both winner and last-place guesses', () => {
  const state = room({ p4: 14 });
  approve(state, 'p4', { winnerId: 'p1', lastId: 'p8' });
  assert.equal(result(state).p4.skillScore, 3);
  assert.deepEqual(result(state).p4.trace.map(item => item.delta), [2, 1]);
});

test('panda gives plus below its placement, minus above, and only adds a self-win point', () => {
  const state = room({ p4: 20 });
  approve(state, 'p4');
  const scores = result(state);
  assert.equal(scores.p1.skillScore, -1);
  assert.equal(scores.p3.skillScore, -1);
  assert.equal(scores.p4.skillScore, 0);
  assert.equal(scores.p5.skillScore, 1);
  assert.equal(scores.p8.skillScore, 1);
  const winning = room({ p1: 20 });
  approve(winning, 'p1');
  assert.ok(Object.values(result(winning)).every(item => item.skillScore === 1));
});

test('panda uses placement for same-round deaths from either combat events or elimination registration', () => {
  for (const timing of ['combat', 'registration']) {
    const state = room({ p4: 20 });
    approve(state, 'p4');
    if (timing === 'combat') state.current.combatEvents = ['p3', 'p4', 'p5'].map(victimId => ({ id: victimId, killerId: 'p1', victimId, gameRound: 8, lethal: true }));
    else state.current.eliminationRounds = { p3: 8, p4: 8, p5: 8 };
    const scores = result(state);
    assert.equal(scores.p3.skillScore, -1, timing);
    assert.equal(scores.p4.skillScore, 0, timing);
    assert.equal(scores.p5.skillScore, 1, timing);
    assert.match(scores.p3.note, /名次高于熊猫/);
    assert.match(scores.p5.note, /名次低于熊猫/);
  }
});

test('panda only treats judge-registered players as simultaneous and still honors explicit score rulings', () => {
  const state = room({ p4: 20 });
  approve(state, 'p4', { simultaneousPlayerIds: ['p3', 'p5'], overrides: [{ playerId: 'p3', delta: -1, reason: '裁判确认熊猫先淘汰' }] });
  state.current.combatEvents = [{ id: 'panda-death', killerId: 'p1', victimId: 'p4', gameRound: 8 }, { id: 'same-round-death', killerId: 'p2', victimId: 'p5', gameRound: 8 }, { id: 'overridden-death', killerId: 'p1', victimId: 'p3', gameRound: 8 }];
  const scores = result(state);
  assert.equal(scores.p5.skillScore, 0);
  assert.match(scores.p5.note, /裁判登记.*同时出局，计 0 分/);
  assert.equal(scores.p3.skillScore, -1);
  assert.match(scores.p3.note, /裁判确认熊猫先淘汰/);
});

test('copied panda ranks same-round deaths against the copier and keeps its ruling separate from the original panda', () => {
  const state = room({ p4: 7, p6: 20 });
  approve(state, 'p4', { mode: 'copy', targetId: 'p6' });
  approve(state, 'p4', { mode: 'use', simultaneousPlayerIds: ['p3'] });
  approve(state, 'p6');
  state.current.eliminationRounds = { p3: 12, p4: 12, p5: 12, p6: 12, p7: 12 };
  const scores = result(state);
  assert.equal(scores.p3.skillScore, -1, 'only the copier explicitly registered p3 as simultaneous');
  assert.equal(scores.p5.skillScore, 0, 'below copier +1, above original panda -1');
  assert.equal(scores.p7.skillScore, 2, 'below both pandas +2 despite same-round deaths');
});

test('mouse and weasel reject same target only in immediately preceding round', () => {
  for (const roleId of [3, 6]) {
    const state = room({ p1: roleId });
    state.roundNumber = 3;
    state.rounds = [{ number: 1, skills: [{ playerId: 'p1', roleId, kind: 'use', payload: { targetId: 'p2' }, status: 'approved' }] }, { number: 2, skills: [{ playerId: 'p1', roleId, kind: 'use', payload: { targetId: 'p3' }, status: 'approved' }] }];
    assert.throws(() => request(state, 'p1', { targetId: 'p3' }), /连续两局/);
    assert.doesNotThrow(() => validateSkillRequest(state, { playerId: 'p1', payload: { targetId: 'p2' } }));
    state.rounds[1].skills[0].status = 'rejected';
    assert.doesNotThrow(() => validateSkillRequest(state, { playerId: 'p1', payload: { targetId: 'p3' } }));
  }
  const copiedPrevious = room({ p1: 3 });
  copiedPrevious.roundNumber = 2;
  copiedPrevious.rounds = [{ number: 1, picks: { p1: 7, p2: 3 }, skills: [
    { playerId: 'p1', roleId: 7, kind: 'copy', payload: { targetId: 'p2', copiedRoleId: 3 }, status: 'approved' },
    { playerId: 'p1', roleId: 7, kind: 'use', payload: { targetId: 'p3', copiedRoleId: 3 }, status: 'approved' },
  ] }];
  assert.throws(() => request(copiedPrevious, 'p1', { targetId: 'p3' }), /连续两局/);
});

test('parrot must approve copy then separately choose a target for the copied ability', () => {
  const state = room({ p1: 7, p2: 3 });
  assert.throws(() => request(state, 'p1', { mode: 'use', targetId: 'p3' }), /先由裁判批准/);
  const copy = request(state, 'p1', { mode: 'copy', targetId: 'p2' });
  assert.throws(() => request(state, 'p1', { mode: 'use', targetId: 'p3' }), /先由裁判批准/);
  copy.status = 'approved';
  applySkill(state, copy);
  assert.equal(copy.payload.copiedRoleId, 3);
  assert.throws(() => request(state, 'p1', { mode: 'use' }), /目标选手不存在/);
  const use = approve(state, 'p1', { mode: 'use', targetId: 'p3' });
  assert.equal(use.roleId, 7);
  assert.equal(use.payload.copiedRoleId, 3);
  assert.equal(result(state).p1.finalScore, 6);
  assert.equal(result(state).p3.finalScore, 9);
  assert.throws(() => request(state, 'p1', { mode: 'use', targetId: 'p4' }), /每局只能发动一次/);
});

test('parrot cannot copy itself, another parrot, or forge a copied identity', () => {
  const state = room({ p1: 7, p2: 7, p3: 17 });
  assert.throws(() => request(state, 'p1', { targetId: 'p1' }), /另一名/);
  assert.throws(() => request(state, 'p1', { targetId: 'p2' }), /不能复制鹦鹉/);
  assert.throws(() => request(state, 'p1', { targetId: 'p3', copiedRoleId: 6 }), /伪造复制角色/);
  approve(state, 'p1', { mode: 'copy', targetId: 'p3' });
  assert.throws(() => request(state, 'p1', { mode: 'use', targetId: 'p4', copiedRoleId: 6 }), /复制角色与已批准/);
});

test('skunk requires one hit of at least ten damage and charges each qualifying attacker once', () => {
  const state = room({ p1: 21 });
  approve(state, 'p1');
  state.current.combatEvents = [
    { killerId: 'p2', victimId: 'p1', damage: 6, gameRound: 3, lethal: false },
    { killerId: 'p2', victimId: 'p1', damage: 4, gameRound: 5, lethal: false },
    { killerId: 'p2', victimId: 'p1', damage: 20, gameRound: 6 },
    { killerId: 'p3', victimId: 'p1', damage: 9, gameRound: 4, lethal: false },
    { killerId: 'p4', victimId: 'p5', damage: 20, gameRound: 4, lethal: false },
  ];
  assert.equal(result(state).p2.skillScore, -1);
  assert.equal(result(state).p3.skillScore, 0);
  assert.equal(result(state).p4.skillScore, 0);
  state.settings = { skunkDamageMode: 'cumulative' };
  state.current.combatEvents.pop();
  state.current.combatEvents.splice(2, 1);
  assert.equal(result(state).p2.skillScore, 0);
});

test('viper pending declaration resolves to the judge-selected midgame target', () => {
  const state = room({ p1: 13 });
  const skill = request(state, 'p1', { gameRound: 5, targetRank: 2 });
  assert.equal(result(state).p2.skillScore, 0);
  skill.status = 'approved';
  assert.throws(() => applySkill(state, skill), /批准毒液前须确认/);
  skill.payload = { ...skill.payload, targetId: 'p7' };
  applySkill(state, skill);
  assert.deepEqual(skill.targetIds, ['p7']);
  assert.equal(result(state).p7.skillScore, -2);
  assert.equal(result(state).p2.skillScore, 0);
});

test('cat/rabbit generate field instructions while spider scores kills without a forced-elimination notice', () => {
  const state = room({ p1: 8, p2: 9, p3: 18 });
  approve(state, 'p1', { targetId: 'p4', effectiveRound: 10 });
  approve(state, 'p2', { targetId: 'p5', effectiveRound: 9, canUpgrade: false });
  approve(state, 'p3', { targetId: 'p6' });
  state.current.combatEvents = [{ id: 'not-kill', killerId: 'p7', victimId: 'p6', damage: 15, gameRound: 8, lethal: false }];
  assert.equal(skillNotices(state).length, 2);
  assert.ok(Object.values(result(state)).every(item => item.skillScore === 0));
  state.current.combatEvents.push({ id: 'actual-kill', killerId: 'p8', victimId: 'p6', gameRound: 9, lethal: true });
  const notices = skillNotices(state);
  assert.equal(notices.length, 2);
  assert.match(notices[1].summary, /失效并消耗/);
  assert.equal(result(state).p8.skillScore, -2);
  assert.equal(result(state).p8.trace[0].roleId, 18);
  state.current.picks.p8 = 11;
  approve(state, 'p8');
  assert.equal(result(state).p8.skillScore, 0);
  assert.equal(result(state).p8.trace[0].immune, true);
  assert.equal(result(state).p8.trace[0].attemptedDelta, -2);
  assert.match(result(state).p8.note, /选手6/);
  assert.equal(skillNotices(state).some(notice => notice.roleId === 18), false);
  state.current.picks.p5 = 11;
  approve(state, 'p5');
  const rabbitNotice = skillNotices(state).find(notice => notice.roleId === 9);
  assert.equal(rabbitNotice.immune, true);
  assert.equal(rabbitNotice.ineffective, true);
  assert.equal(rabbitNotice.consumed, true);
  assert.match(rabbitNotice.summary, /本项效果免疫/);
  assert.match(rabbitNotice.summary, /无法凑足升级酒馆所需金币/);
});

test('copied spider deducts two from the actual killer and emits no forced-elimination notice', () => {
  const state = room({ p1: 7, p2: 18 });
  approve(state, 'p1', { mode: 'copy', targetId: 'p2' });
  approve(state, 'p1', { mode: 'use', targetId: 'p6' });
  state.current.combatEvents = [{ id: 'kill', killerId: 'p8', victimId: 'p6', gameRound: 8, lethal: true }];
  const notices = skillNotices(state);
  assert.equal(notices.length, 0);
  assert.equal(result(state).p8.skillScore, -2);
  assert.equal(result(state).p1.skillScore, 0);
  assert.match(result(state).p8.trace[0].label, /投毒.*真正击杀 选手6/);
});

test('invalid targets, forged role, extra uses, round ranges and nonfinite scores are rejected', () => {
  const state = room({ p1: 3, p2: 8, p3: 1 });
  assert.throws(() => request(state, 'p1', { targetId: 'outside-room' }), /不存在/);
  assert.throws(() => request(state, 'p1', { targetId: 'p1' }), /另一名/);
  assert.throws(() => validateSkillRequest(state, { playerId: 'p1', roleId: 6, payload: { targetId: 'p2' } }), /自己本局所选/);
  assert.throws(() => request(state, 'p2', { targetId: 'p3', effectiveRound: 11 }), /1–10/);
  assert.throws(() => request(state, 'p3', { targetId: 'p4', gameRound: 9 }), /10–100/);
  assert.throws(() => request(state, 'p3', { targetId: 'p3', gameRound: 10 }), /另一名/);
  request(state, 'p1', { targetId: 'p2' });
  assert.throws(() => request(state, 'p1', { targetId: 'p3' }), /每局只能发动一次/);
  state.current.adjustments.p1 = Infinity;
  assert.throws(() => result(state), /有限数字/);
  state.current.adjustments = {};
  state.baseScores[0] = NaN;
  assert.throws(() => result(state), /有限数字/);
  assert.throws(() => validateCombatEvent(state, { killerId: 'p1', victimId: 'outside-room', gameRound: 1 }), /不存在/);
  assert.throws(() => validateCombatEvent(state, { killerId: 'p1', victimId: 'p2', gameRound: 1, damage: Infinity }), /有限数字/);
  assert.throws(() => validateCombatEvent(state, { killerId: 'p1', victimId: 'p2', gameRound: 0 }), /1–100/);
});
