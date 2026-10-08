import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateSkillRequest, applySkill, calcSettlement, skillNotices,
  assertSkillPhase, confirmViperTarget, finalizePandaAdjudication, revisePendingSkill, runtimeSkillEffect, activatePassiveSkills,
} from '../../lib/skills.mjs';

function room(picks = {}, phase = 'pregame') {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  return { workflowVersion: 2, phase, players, rounds: [], roundNumber: 1, settings: { skunkDamageMode: 'cumulative' }, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: { picks: Object.fromEntries(players.map((p, i) => [p.id, picks[p.id] ?? i + 1])), rankings: players.map(p => p.id), skills: [], combatEvents: [], adjustments: {} } };
}

function request(state, playerId, payload = {}) {
  const normalized = validateSkillRequest(state, { playerId, payload });
  assertSkillPhase(state, { ...normalized, playerId });
  const value = { ...normalized, id: `s${state.current.skills.length}`, playerId, status: 'pending' };
  state.current.skills.push(value);
  return value;
}

function approve(state, playerId, payload = {}) {
  const value = request(state, playerId, payload);
  value.status = 'approved';
  applySkill(state, value);
  return value;
}

function scores(state) {
  return Object.fromEntries(calcSettlement(state).results.map(r => [r.playerId, r]));
}

test('v2 viper means exactly one round and one historical rank, and never a preassigned future player', () => {
  const state = room({ p1: 13 });
  assert.throws(() => request(state, 'p1', { hits: [{ gameRound: 5, targetRank: 2 }, { gameRound: 8, targetRank: 3 }] }), /只能申报一组/);
  assert.throws(() => request(state, 'p1', { gameRound: 5, targetRank: 2, targetId: 'p6' }), /实际目标须到指定回合后/);
  const poison = approve(state, 'p1', { gameRound: 5, targetRank: 2 });
  state.phase = 'playing';
  confirmViperTarget(state, poison, { targetId: 'p6' });
  assert.equal(scores(state).p6.skillScore, -2);
  assert.equal(scores(state).p2.skillScore, 0);
  assert.throws(() => confirmViperTarget(state, poison, { hits: [{ gameRound: 6, targetRank: 2, targetId: 'p7' }] }), /不能修改/);
  assert.throws(() => request(state, 'p1', { gameRound: 8, targetRank: 3 }), /每局只能发动一次/);
});

test('v2 skunk requires one qualifying hit despite a stale cumulative setting or handpicked triggers', () => {
  const state = room({ p1: 21 });
  assert.throws(() => request(state, 'p1', { triggerPlayerIds: ['p2'] }), /不能直接指定/);
  approve(state, 'p1');
  state.settings.skunkDamageMode = 'cumulative';
  state.current.combatEvents = [
    { killerId: 'p2', victimId: 'p1', damage: 6, gameRound: 3, lethal: false },
    { killerId: 'p2', victimId: 'p1', damage: 4, gameRound: 4, lethal: false },
    { killerId: 'p2', victimId: 'p1', damage: 20, gameRound: 5, lethal: false },
    { killerId: 'p3', victimId: 'p1', damage: 9, gameRound: 5, lethal: false },
    { killerId: 'p4', victimId: 'p5', damage: 10, gameRound: 5, lethal: false },
  ];
  assert.equal(scores(state).p2.skillScore, -1);
  assert.equal(scores(state).p3.skillScore, 0);
  assert.equal(scores(state).p4.skillScore, 0);
  state.current.combatEvents.splice(2, 1);
  assert.equal(scores(state).p2.skillScore, 0, 'six plus four in different rounds never reaches the single-hit threshold');
});

test('rabbit announces a global next-round rule while saved directed declarations retain their gold-condition adjudication', () => {
  const state = room({ p1: 9 }, 'playing');
  assert.throws(() => request(state, 'p1', { targetId: 'p1', effectiveRound: 8 }), /另一名/);
  assert.throws(() => request(state, 'p1', { targetId: 'p4', effectiveRound: 8, canUpgrade: true }), /必须由裁判确认/);
  const skill = request(state, 'p1', { effectiveRound: 8 });
  assert.deepEqual(skill.targetIds, []);
  assert.equal(skill.payload.gameRound, 7);
  assert.match(skill.summary, /全场（包含自己）必须升级酒馆/);
  const legacySkill = request(state, 'p1', { targetId: 'p4', effectiveRound: 9 });
  assert.throws(() => request(state, 'p1', { effectiveRound: 10 }), /每局只能发动两次/);
  skill.status = 'approved';
  applySkill(state, skill);
  assert.deepEqual(runtimeSkillEffect(state, skill).targetIds, state.players.map(player => player.id));
  legacySkill.status = 'approved';
  assert.throws(() => applySkill(state, legacySkill), /升级酒馆所需金币/);
  legacySkill.payload.canUpgrade = false;
  applySkill(state, legacySkill);
  assert.deepEqual(legacySkill.targetIds, ['p4']);
  const notice = skillNotices(state).find(item => item.requestId === legacySkill.id);
  assert.equal(notice.ineffective, true);
  assert.equal(notice.consumed, true);
  assert.match(notice.summary, /失效并消耗/);
  assert.ok(Object.values(scores(state)).every(item => item.skillScore === 0));
});

test('cat and rabbit require a real preceding battle round and preserve the tenth-round boundary', () => {
  for (const roleId of [8, 9]) {
    const state = room({ p1: roleId }, 'playing');
    assert.throws(() => request(state, 'p1', { targetId: 'p2', effectiveRound: 1 }), /2–10/);
    assert.throws(() => request(state, 'p1', { targetId: 'p2', effectiveRound: 11 }), /2–10/);
    assert.throws(() => request(state, 'p1', { targetId: 'p2', gameRound: 8, effectiveRound: 10 }), /提前一回合/);
    const skill = request(state, 'p1', { targetId: 'p2', effectiveRound: 10 });
    assert.equal(skill.payload.gameRound, 9);
  }
});

test('elephant approval needs a known fourth-to-eighth elimination rank without changing actual ranking', () => {
  const state = room({ p1: 2 }, 'playing');
  state.current.rankings = Array(8).fill(null);
  const skill = request(state, 'p1');
  skill.status = 'approved';
  assert.throws(() => applySkill(state, skill), /登记淘汰名次/);
  skill.payload.rank = 8;
  applySkill(state, skill);
  state.current.rankings = ['p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p1'];
  assert.equal(scores(state).p1.finalScore, 3);
  assert.equal(scores(state).p1.rank, 8);
  const mismatch = room({ p4: 2 }, 'postgame');
  assert.throws(() => approve(mismatch, 'p4', { rank: 5 }), /与登记名次不一致/);
  const topThree = room({ p1: 2 }, 'postgame');
  assert.throws(() => request(topThree, 'p1'), /前 3 名/);
});

test('mandarin duck averages only two different players initial points and bears block their own delta', () => {
  const state = room({ p1: 19, p2: 1 });
  assert.throws(() => request(state, 'p1', { targetId: 'p1' }), /另一名/);
  approve(state, 'p1', { targetId: 'p2' });
  state.current.picks.p2 = 11;
  approve(state, 'p2');
  assert.equal(scores(state).p1.skillScore, -1);
  assert.equal(scores(state).p2.skillScore, 0, 'bear independently immunizes its +1 averaging delta');
  state.current.rankings = ['p1', 'p3', 'p4', 'p5', 'p2', 'p6', 'p7', 'p8'];
  assert.equal(scores(state).p1.skillScore, -2.5, 'fifth-place targets still average their original base score');
});

test('panda late adjudication validates only timing fields, does not reactivate, and preserves its own chicken-only bonus', () => {
  const state = room({ p4: 20 });
  assert.throws(() => request(state, 'p4', { overrides: [{ playerId: 'p5', delta: -1 }] }), /不能在赛前自行指定/);
  const skill = approve(state, 'p4');
  assert.throws(() => finalizePandaAdjudication(state, skill, { simultaneousPlayerIds: ['p5'] }), /只能在局中/);
  state.phase = 'playing';
  assert.throws(() => finalizePandaAdjudication(state, skill, { targetId: 'p5' }), /只允许/);
  assert.throws(() => finalizePandaAdjudication(state, skill, { overrides: [{ playerId: 'p4', delta: 1 }] }), /不能覆盖自身积分/);
  assert.throws(() => finalizePandaAdjudication(state, skill, { overrides: [{ playerId: 'p5', delta: 2 }] }), /仅允许/);
  const before = structuredClone(skill);
  assert.throws(() => finalizePandaAdjudication(state, skill, { simultaneousPlayerIds: ['outside'] }), /不存在/);
  assert.deepEqual(skill, before, 'failed adjudication does not partially mutate the approved request');
  finalizePandaAdjudication(state, skill, { simultaneousPlayerIds: ['p5'], overrides: [{ playerId: 'p5', delta: -1, reason: '观战确认熊猫先离场' }] });
  assert.equal(skill.status, 'approved');
  assert.equal(skill.id, before.id);
  assert.equal(scores(state).p5.skillScore, -1);
  assert.equal(scores(state).p4.skillScore, 0);
  assert.throws(() => request(state, 'p4'), /每局只能发动一次/);
  state.phase = 'settlement';
  finalizePandaAdjudication(state, skill, { overrides: [], simultaneousPlayerIds: [] });
  assert.equal(scores(state).p5.skillScore, 1, 'clearing adjudication restores the automatic timing result');
});

test('parrot inherits the copied rabbit opponent resolution and its failed-upgrade consumption', () => {
  const state = room({ p1: 7, p2: 9 });
  approve(state, 'p1', { mode: 'copy', targetId: 'p2' });
  state.phase = 'playing';
  const rabbit = request(state, 'p1', { mode: 'use', effectiveRound: 8 });
  assert.equal(rabbit.payload.copiedRoleId, 9);
  assert.deepEqual(rabbit.targetIds, []);
  rabbit.status = 'approved';
  rabbit.payload.targetId = 'p4';
  rabbit.payload.canUpgrade = false;
  applySkill(state, rabbit);
  assert.equal(skillNotices(state).find(item => item.requestId === rabbit.id).ineffective, true);
  request(state, 'p1', { mode: 'use', effectiveRound: 9 });
  assert.throws(() => request(state, 'p1', { mode: 'use', effectiveRound: 10 }), /每局只能发动两次/);
});

test('parrot inherits panda adjudication and mouse consecutive-target history rather than the copied player history', () => {
  const panda = room({ p1: 7, p2: 20 });
  approve(panda, 'p1', { mode: 'copy', targetId: 'p2' });
  const skill = approve(panda, 'p1', { mode: 'use' });
  panda.phase = 'postgame';
  finalizePandaAdjudication(panda, skill, { overrides: [{ playerId: 'p4', delta: 0, reason: '确认同回合淘汰' }] });
  assert.equal(skill.roleId, 7);
  assert.equal(skill.payload.copiedRoleId, 20);
  assert.equal(scores(panda).p4.skillScore, 0);
  const mouse = room({ p1: 7, p2: 3 });
  mouse.roundNumber = 2;
  mouse.rounds = [{ number: 1, skills: [{ playerId: 'p1', roleId: 3, kind: 'use', status: 'approved', payload: { targetId: 'p3' } }, { playerId: 'p2', roleId: 3, kind: 'use', status: 'approved', payload: { targetId: 'p4' } }] }];
  approve(mouse, 'p1', { mode: 'copy', targetId: 'p2' });
  assert.throws(() => request(mouse, 'p1', { mode: 'use', targetId: 'p3' }), /连续两局/);
  approve(mouse, 'p1', { mode: 'use', targetId: 'p4' });
  assert.equal(scores(mouse).p1.finalScore, 5);
});

test('all field-effect roles emit their specific judge instruction while preserving points, including bear immunity', () => {
  const cases = [
    [1, 'playing', { targetId: 'p8', gameRound: 10, currentLastId: 'p8' }, /执行淘汰/],
    [5, 'pregame', {}, /额外加分减半/],
    [8, 'playing', { effectiveRound: 10 }, /全场.*禁止升级酒馆/],
    [9, 'playing', { effectiveRound: 10 }, /全场.*必须升级酒馆/],
    [10, 'playing', { targetId: 'p8', effectiveRound: 10 }, /最多上 6 个随从/],
    [15, 'pregame', {}, /第 1、2 回合/],
    [16, 'pregame', { targetId: 'p8' }, /两次黑暗之赐/],
  ];
  for (const [roleId, phase, payload, instruction] of cases) {
    const state = room({ p1: roleId, p8: 2 }, phase);
    if (roleId === 5) activatePassiveSkills(state, { enteringGame: true });
    const skill = roleId === 5 ? state.current.skills.find(skill => skill.playerId === 'p1') : approve(state, 'p1', payload);
    let notice = skillNotices(state).find(item => item.requestId === skill.id);
    if (roleId === 5) {
      assert.equal(notice, undefined, 'automatic turtle scoring needs no field instruction');
      assert.match(skill.summary, instruction);
      assert.deepEqual(skill.targetIds, []);
      assert.ok(Object.values(scores(state)).every(item => item.trace.filter(entry => entry.roleId === 5).every(entry => entry.delta === 0)));
      continue;
    }
    assert.match(notice.summary, instruction, `role ${roleId}`);
    assert.equal(notice.immune, false);
    assert.ok(Object.values(scores(state)).every(item => item.skillScore === 0), `role ${roleId} never fabricates points for in-game effects`);
    state.phase = 'pregame';
    state.current.picks.p8 = 11;
    approve(state, 'p8');
    notice = skillNotices(state).find(item => item.requestId === skill.id);
    if ([8, 9, 15].includes(roleId)) {
      assert.equal(notice.targetIds.includes('p8'), false, `global role ${roleId} excludes bear`);
      assert.equal(notice.targetIds.includes('p2'), true, `global role ${roleId} still affects other players`);
      assert.equal(notice.immune, false);
    } else assert.equal(notice.immune, true, `bear blocks role ${roleId}`);
    assert.equal(notice.consumed, true);
  }
});

test('parrot inherits all twenty other abilities with the same stage, target validation and score outcome', () => {
  const uses = new Map([
    [1, ['playing', { targetId: 'p8', gameRound: 10, currentLastId: 'p8' }]],
    [2, ['playing', { rank: 4 }]],
    [3, ['pregame', { targetId: 'p2' }]],
    [4, ['pregame', { targetId: 'p2' }]],
    [5, ['pregame', {}]],
    [6, ['postgame', { targetId: 'p2' }]],
    [8, ['playing', { effectiveRound: 9 }]],
    [9, ['playing', { effectiveRound: 9 }]],
    [10, ['playing', { targetId: 'p2', effectiveRound: 9 }]],
    [11, ['pregame', {}]],
    [12, ['pregame', { targetId: 'p2' }]],
    [21, ['pregame', {}]],
    [13, ['pregame', { gameRound: 7, targetRank: 2 }]],
    [14, ['pregame', { winnerId: 'p1', lastId: 'p8' }]],
    [15, ['pregame', {}]],
    [16, ['pregame', { targetId: 'p2' }]],
    [17, ['pregame', { targetIds: ['p2', 'p3', 'p5'] }]],
    [18, ['pregame', { targetId: 'p2' }]],
    [19, ['pregame', { targetId: 'p2' }]],
    [20, ['pregame', {}]],
  ]);
  assert.equal(uses.size, 20);
  for (const [roleId, [phase, payload]] of uses) {
    const original = room({ p1: roleId, p4: roleId });
    const copied = room({ p1: roleId, p4: 7 });
    approve(copied, 'p4', { mode: 'copy', targetId: 'p1' });
    original.phase = copied.phase = phase;
    if (roleId === 5) for (const state of [original, copied]) activatePassiveSkills(state, { enteringGame: true });
    const directUse = roleId === 5 ? original.current.skills.find(skill => skill.playerId === 'p4') : request(original, 'p4', payload);
    const copiedUse = roleId === 5 ? copied.current.skills.find(skill => skill.playerId === 'p4' && skill.kind === 'use') : request(copied, 'p4', { ...payload, mode: 'use' });
    assert.equal(copiedUse.payload.copiedRoleId, roleId);
    assert.deepEqual(copiedUse.targetIds, directUse.targetIds, `role ${roleId} target selection`);
    for (const [state, skill] of [[original, directUse], [copied, copiedUse]]) {
      skill.status = 'approved';
      if (roleId !== 5) applySkill(state, skill);
      if (roleId === 13) {
        state.phase = 'playing';
        confirmViperTarget(state, skill, { targetId: 'p6' });
      }
      if (roleId === 21) state.current.combatEvents = [{ killerId: 'p2', victimId: 'p4', damage: 10, gameRound: 7, lethal: false }];
      if (roleId === 17) state.current.combatEvents = [{ killerId: 'p4', victimId: 'p2', gameRound: 11, lethal: true }];
      if (roleId === 18) state.current.combatEvents = [{ killerId: 'p3', victimId: 'p2', gameRound: 11, lethal: true }];
    }
    const comparable = state => calcSettlement(state).results.map(({ playerId, rank, baseScore, skillScore, finalScore }) => ({ playerId, rank, baseScore, skillScore, finalScore }));
    assert.deepEqual(comparable(copied), comparable(original), `role ${roleId} copied score semantics`);
    const notices = state => skillNotices(state).map(({ requestId, ...notice }) => notice);
    assert.deepEqual(notices(copied), notices(original), `role ${roleId} copied field instructions`);
    if ([8, 9].includes(roleId)) {
      request(copied, 'p4', { ...payload, mode: 'use' });
      assert.throws(() => request(copied, 'p4', { ...payload, mode: 'use' }), /每局只能发动两次/, `role ${roleId} copied twice-only rule`);
    } else if (roleId === 5) {
      assert.throws(() => request(copied, 'p4', { ...payload, mode: 'use' }), /自动生效/, 'copied turtle also activates automatically');
    } else if (roleId === 10) {
      request(copied, 'p4', { ...payload, mode: 'use' });
      request(copied, 'p4', { ...payload, mode: 'use' });
      assert.throws(() => request(copied, 'p4', { ...payload, mode: 'use' }), /每局只能发动三次/, 'copied fox retains three uses');
    } else assert.throws(() => request(copied, 'p4', { ...payload, mode: 'use' }), /每局只能发动一次/, `role ${roleId} copied once-only rule`);
  }
});

test('pending rabbit target revision opens evidence participation without approval or another allowance charge', () => {
  const state = room({ p1: 9 }, 'playing');
  const skill = request(state, 'p1', { effectiveRound: 8 });
  Object.assign(skill, { createdAt: 'test-time', replies: [{ id: 'reply-old' }], evidenceRequired: true });
  const identity = { id: skill.id, playerId: skill.playerId, roleId: skill.roleId, kind: skill.kind, createdAt: skill.createdAt };
  revisePendingSkill(state, skill, { targetId: 'p4' });
  assert.deepEqual(skill.targetIds, ['p4']);
  assert.equal(skill.payload.gameRound, 7);
  assert.equal(skill.payload.effectiveRound, 8);
  assert.match(skill.summary, /下一名对手 选手4/);
  assert.equal(skill.status, 'pending');
  assert.deepEqual({ id: skill.id, playerId: skill.playerId, roleId: skill.roleId, kind: skill.kind, createdAt: skill.createdAt }, identity);
  assert.deepEqual(skill.replies, [{ id: 'reply-old' }]);
  assert.equal(skill.evidenceRequired, true);
  assert.ok(Object.values(scores(state)).every(item => item.skillScore === 0));
  assert.equal(state.current.skills.length, 1);
  const before = structuredClone(skill);
  for (const update of [{ targetId: 'missing' }, { targetId: 'p1' }, { canUpgrade: true }, { kind: 'copy' }, { roleId: 6 }, { status: 'approved' }]) {
    assert.throws(() => revisePendingSkill(state, skill, update));
    assert.deepEqual(skill, before, 'an invalid revision is atomic');
  }
  state.phase = 'postgame';
  assert.throws(() => revisePendingSkill(state, skill, { targetId: 'p5' }), /当前阶段不能申报/);
  assert.deepEqual(skill, before);
  state.phase = 'playing';
  skill.status = 'approved';
  skill.payload.canUpgrade = true;
  applySkill(state, skill);
  assert.throws(() => revisePendingSkill(state, skill, { targetId: 'p5' }), /只有待确认/);
});

test('pending mouse revisions enforce consecutive-target history and copied-role revisions cannot forge their role', () => {
  const mouse = room({ p1: 3 });
  mouse.roundNumber = 2;
  mouse.rounds = [{ number: 1, skills: [{ playerId: 'p1', roleId: 3, kind: 'use', status: 'approved', payload: { targetId: 'p3' } }] }];
  const theft = request(mouse, 'p1', { targetId: 'p2' });
  assert.throws(() => revisePendingSkill(mouse, theft, { targetId: 'p3' }), /连续两局/);
  assert.equal(theft.payload.targetId, 'p2');
  revisePendingSkill(mouse, theft, { targetId: 'p4' });
  assert.deepEqual(theft.targetIds, ['p4']);
  const parrot = room({ p1: 7, p2: 3, p3: 9, p4: 7 });
  const copy = request(parrot, 'p1', { mode: 'copy', targetId: 'p2' });
  assert.equal(copy.payload.copiedRoleId, 3);
  revisePendingSkill(parrot, copy, { targetId: 'p3' });
  assert.equal(copy.payload.copiedRoleId, 9, 'the new target role replaces the old inferred role');
  assert.equal(copy.roleId, 7);
  assert.equal(copy.kind, 'copy');
  assert.equal(copy.status, 'pending');
  assert.throws(() => revisePendingSkill(parrot, copy, { targetId: 'p2', copiedRoleId: 9 }), /伪造复制角色/);
  assert.throws(() => revisePendingSkill(parrot, copy, { targetId: 'p1' }), /另一名/);
  assert.throws(() => revisePendingSkill(parrot, copy, { targetId: 'p4' }), /不能复制鹦鹉/);
  assert.throws(() => revisePendingSkill(parrot, copy, { mode: 'use' }), /技能类型与 mode 不一致/);
  assert.equal(copy.payload.targetId, 'p3');
});
