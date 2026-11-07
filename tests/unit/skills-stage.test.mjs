import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';
import { roleIdForAnimal } from '../../lib/animal-keys.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROLE_SKILL_STAGES, skillStageFor, skillStagesFor, assertSkillPhase,
  validateSkillRequest, applySkill, calcSettlement, skillNotices,
  isSkillAwaitingTarget, pendingViperTargets, confirmViperTarget,
} from '../../lib/skills.mjs';

function room(roleId = 3, phase = 'pregame') {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `玩家${index + 1}`, number: index + 1 }));
  return { workflowVersion: 2, phase, players, rounds: [], roundNumber: 1, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: { picks: { p1: roleId, p2: 4, p3: 5, p4: 6, p5: 8, p6: 9, p7: 10, p8: 11 }, skills: [], combatEvents: [], rankings: players.map(player => player.id), adjustments: {} } };
}

function approve(state, playerId, payload) {
  const normalized = validateSkillRequest(state, { playerId, payload });
  const request = { ...normalized, id: `s${state.current.skills.length}`, playerId, status: 'approved' };
  state.current.skills.push(request);
  applySkill(state, request);
  return request;
}

test('all animals distinguish declaration time from later scoring time', () => {
  const state = room();
  const expected = {
    pre: [3, 4, 5, 7, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27],
    during: [1, 2, 8, 9, 10],
    post: [6],
  };
  for (const [stage, roles] of Object.entries(expected)) {
    for (const roleId of roles) assert.equal(skillStageFor(state, { roleId }), stage, `role ${roleId}`);
  }
  assert.equal(skillStageFor(state, { roleId: roleIdForAnimal('electric-eel') }), 'during', 'the eel declares during play, one round ahead');
  assert.equal(Object.keys(ROLE_SKILL_STAGES).length, ANIMAL_ROLE_COUNT);
  assert.deepEqual(skillStagesFor(state, { roleId: 2 }), ['during', 'post']);
  assert.deepEqual(skillStagesFor(state, { roleId: 32 }), ['post'], 'the dung beetle declares its tier and collects votes after the game');
  assert.deepEqual(skillStagesFor(state, { roleId: 3 }), ['pre'], 'mouse declares its target before play, even though the swap scores afterward');
  assert.deepEqual(skillStagesFor(state, { roleId: 4 }), ['pre'], 'deer declares its binding before play');
  assert.ok(Object.isFrozen(ROLE_SKILL_STAGES) && Object.isFrozen(ROLE_SKILL_STAGES[2]));
});

test('every role accepts only its declared v2 stages, including late elephant reporting', () => {
  const phases = { pre: 'pregame', during: 'playing', post: 'postgame' };
  const state = room();
  for (let roleId = 1; roleId <= ANIMAL_ROLE_COUNT; roleId++) {
    for (const [stage, phase] of Object.entries(phases)) {
      state.phase = phase;
      if (ROLE_SKILL_STAGES[roleId].includes(stage)) assert.doesNotThrow(() => assertSkillPhase(state, { roleId }));
      else assert.throws(() => assertSkillPhase(state, { roleId }), error => error.status === 409 && error.message.includes('当前阶段不能申报'));
    }
  }
  for (const phase of ['lobby', 'ban', 'draw', 'pick', 'settlement', 'finished']) {
    state.phase = phase;
    assert.throws(() => assertSkillPhase(state, { roleId: 3 }), error => error.status === 409);
  }
});

test('parrot copy is pregame and each copied use follows the actual approved role', () => {
  for (const [copiedRole, expected, acceptedPhase] of [[3, 'pre', 'pregame'], [9, 'during', 'playing'], [6, 'post', 'postgame'], [2, 'during', 'postgame']]) {
    const state = room(7);
    state.current.picks.p2 = copiedRole;
    assert.equal(skillStageFor(state, { playerId: 'p1', roleId: 7, payload: { mode: 'copy', targetId: 'p2' } }), 'pre');
    approve(state, 'p1', { mode: 'copy', targetId: 'p2' });
    const use = { playerId: 'p1', roleId: 7, kind: 'use', payload: { mode: 'use', targetId: 'p3', copiedRoleId: copiedRole } };
    assert.equal(skillStageFor(state, use), expected);
    state.phase = acceptedPhase;
    assert.doesNotThrow(() => assertSkillPhase(state, use));
    state.phase = 'settlement';
    assert.throws(() => assertSkillPhase(state, use), error => error.status === 409);
    assert.throws(() => skillStageFor(state, { ...use, payload: { ...use.payload, copiedRoleId: copiedRole === 6 ? 9 : 6 } }), /复制角色与已批准/);
  }
  const unapproved = room(7);
  assert.throws(() => skillStageFor(unapproved, { playerId: 'p1', roleId: 7, kind: 'use', payload: { mode: 'use', copiedRoleId: 6 } }), /先由裁判批准/);
});

test('v1 and rooms without phase retain their previous request compatibility', () => {
  const old = room(3, 'playing');
  old.workflowVersion = 1;
  assert.doesNotThrow(() => assertSkillPhase(old, { playerId: 'p1', roleId: 3 }));
  delete old.workflowVersion;
  assert.doesNotThrow(() => assertSkillPhase(old, { roleId: 6 }));
  old.workflowVersion = 2;
  delete old.phase;
  assert.doesNotThrow(() => assertSkillPhase(old, { roleId: 6 }));
});

test('v2 poison approves pregame numbers, remains unscored, then confirms the midgame target', () => {
  const state = room(13);
  const poison = approve(state, 'p1', { gameRound: 7, targetRank: 2 });
  assert.equal(poison.status, 'approved');
  assert.equal(poison.executionStatus, 'awaiting_target');
  assert.equal(isSkillAwaitingTarget(state, poison), true);
  assert.deepEqual(pendingViperTargets(state).map(item => item.id), [poison.id]);
  assert.deepEqual(skillNotices(state), []);
  assert.throws(() => calcSettlement(state), /批准毒液前须确认/);
  state.phase = 'playing';
  assert.deepEqual(skillNotices(state), [], 'the unresolved approved declaration does not break in-game notices');
  assert.throws(() => confirmViperTarget(state, poison, { gameRound: 8, targetId: 'p7' }), error => error.status === 409);
  assert.throws(() => confirmViperTarget(state, poison, { targetRank: 3, targetId: 'p7' }), error => error.status === 409);
  assert.throws(() => confirmViperTarget(state, poison, { targetId: 'foreign' }), /不存在/);
  confirmViperTarget(state, poison, { targetId: 'p7' });
  assert.equal(poison.executionStatus, 'confirmed');
  assert.equal(poison.payload.gameRound, 7);
  assert.equal(poison.payload.targetRank, 2);
  assert.deepEqual(poison.targetIds, ['p7']);
  assert.equal(isSkillAwaitingTarget(state, poison), false);
  assert.equal(pendingViperTargets(state).length, 0);
  state.phase = 'settlement';
  const results = calcSettlement(state).results;
  assert.equal(results.find(item => item.playerId === 'p7').skillScore, -2);
  assert.equal(results.find(item => item.playerId === 'p2').skillScore, 0, 'final rank two is not used to infer the historical target');
});

test('poison approval outside v2 pregame still requires a target; copied poison also uses two steps', () => {
  for (const phase of ['playing', 'postgame', 'settlement']) {
    const state = room(13, phase);
    assert.throws(() => approve(state, 'p1', { gameRound: 7, targetRank: 2 }), /批准毒液前须确认/);
  }
  const legacy = room(13);
  legacy.workflowVersion = 1;
  assert.throws(() => approve(legacy, 'p1', { gameRound: 7, targetRank: 2 }), /批准毒液前须确认/);
  delete legacy.phase;
  delete legacy.workflowVersion;
  legacy.current.skills = [];
  assert.throws(() => approve(legacy, 'p1', { gameRound: 7, targetRank: 2 }), /批准毒液前须确认/);
  const copied = room(7);
  copied.current.picks.p2 = 13;
  approve(copied, 'p1', { mode: 'copy', targetId: 'p2' });
  const poison = approve(copied, 'p1', { mode: 'use', gameRound: 7, targetRank: 2 });
  assert.equal(poison.executionStatus, 'awaiting_target');
  assert.equal(skillStageFor(copied, poison), 'pre');
  assert.throws(() => confirmViperTarget(copied, poison, { targetId: 'p7' }), error => error.status === 409);
  copied.phase = 'postgame';
  confirmViperTarget(copied, poison, { targetId: 'p7' });
  assert.equal(poison.roleId, 7);
  assert.equal(poison.payload.copiedRoleId, 13);
  assert.equal(poison.executionStatus, 'confirmed');
  assert.equal(calcSettlement(copied).results.find(item => item.playerId === 'p7').skillScore, -2);
});
