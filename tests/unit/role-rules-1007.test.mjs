import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { activatePassiveSkills, calcSettlement, runtimeSkillEffect, skillNotices, skillUseLimit, validateSkillBattleReport, validateSkillRequest } from '../../lib/skills.mjs';

const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
function room(picks = {}) {
  return {
    workflowVersion: 2, phase: 'playing', roundNumber: 2, players,
    baseScores: [9, 7, 6, 5, 4, 3, 2, 1],
    current: {
      picks: Object.fromEntries(players.map((player, i) => [player.id, picks[player.id] ?? i + 1])),
      rankings: players.map(player => player.id), skills: [], combatEvents: [], damageReports: [], adjustments: {}, eliminationRounds: {},
    },
  };
}
function approve(state, id, playerId, roleId, payload = {}) {
  const request = { id, playerId, roleId, kind: 'use', payload, status: 'approved' };
  Object.assign(request, validateSkillRequest(state, request));
  state.current.skills.push(request);
  return request;
}

test('animal card backs keep skill details while cross-animal cases live in the supplement data', () => {
  const scope = { window: {} };
  runInNewContext(readFileSync(new URL('../../dist/js/roles.js', import.meta.url), 'utf8'), scope);
  const roles = scope.window.ZOO_ROLES;
  for (const role of roles) {
    assert.ok(Array.isArray(role.interactions) && role.interactions.length > 0, `${role.name} has supplemental rules`);
    assert.ok(role.interactions.every(detail => typeof detail === 'string' && detail.trim()), `${role.name} has readable supplements`);
    for (const other of roles.filter(other => other.id !== role.id)) {
      assert.ok(!(role.rules + (role.note ?? '')).includes(other.name), `${role.name} back excludes ${other.name} cases`);
    }
  }
  const byId = id => roles.find(role => role.id === id);
  assert.match(byId(5).interactions.join(' '), /先反转正负再按玄甲/);
  assert.match(byId(7).interactions.join(' '), /目标仅按原生鼠鼠「偷梁换柱」互换结算/);
  assert.match(byId(9).note, /默认下一回合.*资金不足默认无法升本，快照交裁判复核.*开战核对实际升本/);
  assert.doesNotMatch(byId(9).note, /上传截图|逐人核验/);
  assert.match(byId(10).interactions.join(' '), /限制发动魅惑者本人最多上 6 个/);
  assert.match(byId(12).interactions.join(' '), /原生臭鼬 → 鹦鹉「复制」取得的反弹 → 上帝「共生」借用的反弹/);
  assert.match(byId(24).interactions.join(' '), /首次击杀若发生在第 9 回合前.*不改用后一次击杀/);
  assert.ok(Array.isArray(scope.window.ZOO_GOD.interactions));
  assert.doesNotMatch(scope.window.ZOO_GOD.rules + scope.window.ZOO_GOD.note, /鼠鼠|小鹿|臭鼬|鹦鹉/);
});

test('1007 cat and rabbit are global declarations, include self, exclude bear, and keep two uses', () => {
  const state = room({ p1: 8, p2: 9, p8: 11 });
  const cat = approve(state, 'cat', 'p1', 8, { effectiveRound: 3 });
  const rabbit = approve(state, 'rabbit', 'p2', 9, { effectiveRound: 4 });
  assert.equal(cat.payload.targetId, undefined);
  assert.equal(rabbit.payload.targetId, undefined);
  assert.deepEqual(runtimeSkillEffect(state, cat).targetIds, players.slice(0, 7).map(player => player.id));
  assert.deepEqual(runtimeSkillEffect(state, rabbit).targetIds, players.slice(0, 7).map(player => player.id));
  assert.match(skillNotices(state).find(item => item.requestId === cat.id).summary, /全场.*禁止升级酒馆/);
  assert.match(skillNotices(state).find(item => item.requestId === rabbit.id).summary, /全场.*必须升级酒馆/);
  assert.equal(skillUseLimit(state, cat), 2);
  assert.equal(skillUseLimit(state, rabbit), 2);
});

test('skunk flips cat and rabbit restrictions only for the covered participant', () => {
  for (const [roleId, expected] of [[8, '必须升级酒馆'], [9, '不能升级酒馆']]) {
    const state = room({ p1: roleId, p2: 12, p8: 11 });
    approve(state, 'skunk', 'p2', 12, { targetId: 'p3' });
    const restriction = approve(state, 'restriction', 'p1', roleId, { effectiveRound: 3 });
    const effect = runtimeSkillEffect(state, restriction);
    const flipped = effect.restrictionReversals.find(item => item.targetId === 'p3');
    assert.equal(flipped.reversed, true);
    assert.match(effect.summary, new RegExp(`选手3.*${expected}`));
    assert.equal(effect.restrictionReversals.some(item => item.targetId === 'p4'), false);
    restriction.executionConfirmed = true;
    const skunkScore = calcSettlement(state).results.find(item => item.playerId === 'p2');
    assert.equal(skunkScore.skillScore, 0.5);
  }
});

test('1007 pangolin affects every other player during rounds one and two, excluding its owner', () => {
  const state = room({ p1: 15 });
  const request = approve(state, 'pangolin', 'p1', 15);
  assert.equal(request.payload.targetId, undefined);
  const effect = runtimeSkillEffect(state, request);
  assert.deepEqual(effect.targetIds, players.slice(1).map(player => player.id));
  assert.match(effect.summary, /第 1、2 回合/);
});

test('pangolin reflection requires a covered opponent to play minions and adds a covered owner to the prohibition', () => {
  for (const targetId of ['p1', 'p3']) {
    const state = room({ p1: 15, p2: 12, p8: 11 });
    approve(state, 'skunk', 'p2', 12, { targetId });
    const request = approve(state, 'pangolin', 'p1', 15);
    request.executionConfirmed = true;
    const effect = runtimeSkillEffect(state, request);
    assert.equal(effect.restrictionReversals.find(item => item.targetId === targetId).reversed, true);
    assert.equal(effect.targetIds.includes('p1'), targetId === 'p1');
    assert.equal(effect.targetIds.includes('p8'), false);
    assert.match(effect.summary, targetId === 'p1' ? /选手1.*本人也不得将随从上场/ : /选手3.*必须将随从上场（无法上怪除外）/);
    assert.equal(calcSettlement(state).results.find(item => item.playerId === 'p2').skillScore, 0.5);
  }
});

test('even pangolin reflection layers restore the original restriction and owner exemption', () => {
  for (const targetId of ['p1', 'p3']) {
    const state = room({ p1: 15, p2: 12, p4: 12 });
    approve(state, 'first', 'p2', 12, { targetId });
    approve(state, 'second', 'p4', 12, { targetId });
    const request = approve(state, 'pangolin', 'p1', 15);
    const effect = runtimeSkillEffect(state, request);
    assert.equal(effect.restrictionReversals.find(item => item.targetId === targetId).reversed, false);
    assert.equal(effect.targetIds.includes('p1'), false);
    assert.doesNotMatch(effect.summary, /必须将随从上场|本人也不得/);
  }
});

test('1007 fox accepts next-round timing and has three uses', () => {
  const state = room({ p1: 10 });
  const first = approve(state, 'fox-1', 'p1', 10, { targetId: 'p2', gameRound: 4 });
  assert.equal(first.payload.effectiveRound, 5);
  assert.equal(skillUseLimit(state, first), 3);
  approve(state, 'fox-2', 'p1', 10, { targetId: 'p3', effectiveRound: 6 });
  approve(state, 'fox-3', 'p1', 10, { targetId: 'p4', effectiveRound: 7 });
  assert.throws(() => validateSkillRequest(state, { playerId: 'p1', roleId: 10, kind: 'use', payload: { targetId: 'p5', effectiveRound: 8 } }), /三次/);
});

test('1007 fox may be approved as an early declaration before the next opponent is paired', () => {
  const state = room({ p1: 10 });
  const request = { id: 'fox-pending-opponent', playerId: 'p1', roleId: 10, kind: 'use', payload: { effectiveRound: 2 }, status: 'approved' };
  Object.assign(request, validateSkillRequest(state, request));
  state.current.skills.push(request);
  assert.equal(request.payload.targetId, undefined);
  assert.equal(runtimeSkillEffect(state, request).awaitingTarget, true);
  assert.equal(skillNotices(state).find(notice => notice.requestId === request.id).awaitingTarget, true);
});

test('1007 viper awards rather than deducts when the confirmed poison target is itself', () => {
  const state = room({ p1: 13 });
  approve(state, 'viper', 'p1', 13, { gameRound: 5, targetRank: 1, targetId: 'p1' });
  const result = calcSettlement(state).results.find(item => item.playerId === 'p1');
  assert.equal(result.skillScore, 2);
  assert.match(result.trace[0].label, /目标为自己/);
});

test('1007 turtle halves positive skill effects and blocks negative ones on its owner', () => {
  const state = room({ p1: 5, p2: 6, p3: 23 });
  // The turtle is an automatically active passive in real rooms; an approved
  // empty declaration here models the same persisted state in isolation.
  state.current.skills.push({ id: 'turtle', playerId: 'p1', roleId: 5, kind: 'use', payload: {}, status: 'approved', effectiveRoleId: 5 });
  approve(state, 'weasel', 'p2', 6, { targetId: 'p1' });
  const owl = approve(state, 'owl', 'p3', 23, { gameRound: 8 });
  state.current.battleReports = [{ id: 'owl-fact', status: 'approved', skillRequestId: owl.id, playerId: 'p3', roleId: 23, opponentId: 'p1', gameRound: 9, outcome: 'win' }];
  const result = calcSettlement(state).results.find(item => item.playerId === 'p1');
  assert.equal(result.skillScore, 0.25);
  assert.ok(result.trace.some(entry => entry.turtleAdjusted && entry.delta === 0));
  assert.ok(result.trace.some(entry => entry.turtleAdjusted && entry.delta === 0.25));
});

test('native and copied turtle retain opening protection when eliminated before round nine', () => {
  for (const copied of [false, true]) {
    const state = room({ p1: copied ? 7 : 5, p2: 13, p3: 23, p4: 5 });
    state.roundNumber = 1;
    state.current.rankings = [...players.slice(1).map(player => player.id), 'p1'];
    state.current.eliminationRounds = { p1: 7, p3: 7 };
    if (copied) {
      const copy = { id: 'copy-turtle', playerId: 'p1', status: 'approved', payload: { mode: 'copy', targetId: 'p4' } };
      Object.assign(copy, validateSkillRequest(state, copy));
      state.current.skills.push(copy);
    }
    activatePassiveSkills(state, { enteringGame: true, createId: () => `passive-${state.current.skills.length}` });
    approve(state, 'viper-early', 'p2', 13, { gameRound: 7, targetRank: 8, targetId: 'p1' });
    const owl = approve(state, 'owl-early', 'p3', 23, { gameRound: 6 });
    state.current.battleReports = [{ id: 'early-battle', status: 'approved', skillRequestId: owl.id, playerId: 'p3', roleId: 23, opponentId: 'p1', gameRound: 7, outcome: 'win' }];
    state.current.adjustments.p1 = 2;
    const result = calcSettlement(state).results.find(item => item.playerId === 'p1');
    assert.equal(result.baseScore, 1);
    assert.equal(result.skillScore, 0.25, 'early negative skill is blocked and +0.5 skill is halved');
    assert.equal(result.finalScore, 3.25, 'base score and judge adjustment are preserved');
    assert.ok(result.trace.some(entry => entry.effectRound === 7 && entry.turtleAdjusted && entry.delta === 0));
  }
});

test('skunk reflection reaches turtle before turtle scoring immunity', () => {
  const negative = room({ p1: 5, p2: 12, p3: 6 });
  negative.current.skills.push({ id: 'turtle-negative', playerId: 'p1', roleId: 5, kind: 'use', payload: {}, status: 'approved', effectiveRoleId: 5 });
  approve(negative, 'skunk-negative', 'p2', 12, { targetId: 'p1' });
  approve(negative, 'weasel-negative', 'p3', 6, { targetId: 'p1' });
  const negativeResults = calcSettlement(negative).results;
  assert.equal(negativeResults.find(item => item.playerId === 'p1').skillScore, 0.5);
  assert.equal(negativeResults.find(item => item.playerId === 'p2').skillScore, 0.5);

  const positive = room({ p1: 5, p2: 12, p3: 20 });
  positive.current.skills.push({ id: 'turtle-positive', playerId: 'p1', roleId: 5, kind: 'use', payload: {}, status: 'approved', effectiveRoleId: 5 });
  positive.current.rankings = ['p3', 'p2', 'p4', 'p5', 'p6', 'p7', 'p8', 'p1'];
  approve(positive, 'skunk-positive', 'p2', 12, { targetId: 'p1' });
  approve(positive, 'panda-positive', 'p3', 20);
  const positiveResults = calcSettlement(positive).results;
  assert.equal(positiveResults.find(item => item.playerId === 'p1').skillScore, 0);
  assert.equal(positiveResults.find(item => item.playerId === 'p2').skillScore, 0.5);
  assert.ok(positiveResults.find(item => item.playerId === 'p2').trace.some(entry => entry.reflectionReward && entry.delta === -0.5));
});
