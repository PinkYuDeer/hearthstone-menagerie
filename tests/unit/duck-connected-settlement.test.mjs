import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_NAMES, activatePassiveSkills, applySkill, calcSettlement, validateSkillRequest } from '../../lib/skills.mjs';
import { gameplayAchievements } from '../../lib/gameplay-achievements.mjs';

const role = name => ROLE_NAMES.indexOf(name);
function room() {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}#1234`, number: i + 1 }));
  return { players, workflowVersion: 2, roundNumber: 2, phase: 'pregame', rounds: [], current: {
    picks: Object.fromEntries(players.map(player => [player.id, role('小猫')])),
    rankings: players.map(player => player.id), skills: [], combatEvents: [], adjustments: {},
    eliminationRounds: { p2: 20, p3: 19, p4: 18, p5: 17, p6: 16, p7: 15, p8: 14 },
  } };
}
function use(state, playerId, payload = {}, metadata = {}) {
  const draft = { id: `skill-${state.current.skills.length}`, playerId, payload, ...metadata };
  const skill = { ...draft, ...validateSkillRequest(state, draft), status: 'approved' };
  state.current.skills.push(skill); applySkill(state, skill); return skill;
}
function bind(state, source, target) {
  state.current.picks[source] = role('鸳鸯');
  return use(state, source, { targetId: target });
}
function copyBind(state, source, original, target, metadata = {}) {
  if (!metadata.actorType) state.current.picks[source] = role('鹦鹉');
  use(state, source, { mode: 'copy', targetId: original }, metadata);
  return use(state, source, { mode: 'use', targetId: target }, metadata);
}
const scores = state => Object.fromEntries(calcSettlement(state).results.map(result => [result.playerId, result]));
function awards(state) {
  const { results, trace } = calcSettlement(state);
  state.rounds = [{ number: 2, confirmedAt: '2026-10-29T12:00:00Z', results, skillTrace: trace,
    ...(state.current.god ? { godResult: { playerId: state.god.id, boundPlayerId: state.current.god.boundPlayerId, judgeName: '原裁判#1234' } } : {}) }];
  return gameplayAchievements(state).map(item => [item.name, item.id]);
}

for (const target of ['p1', 'p3']) test(`copied duck binding ${target} shares three untouched totals once with full precision`, () => {
  const state = room(); bind(state, 'p1', 'p3'); copyBind(state, 'p2', 'p1', target);
  state.current.adjustments.p3 = 0.5;
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = scores(state);
    for (const id of ['p1', 'p2', 'p3']) {
      assert.equal(result[id].finalScore, 22.5 / 3);
      assert.equal(result[id].trace.filter(entry => entry.duckBindings).length, 1);
      assert.equal(result[id].trace.find(entry => entry.duckBindings).duckBindings.length, 2);
    }
    state.current.adjustments.p3 = 0;
    for (const id of ['p1', 'p2', 'p3']) assert.equal(scores(state)[id].finalScore, 22 / 3);
    state.current.adjustments.p3 = 0.5; state.current.skills.reverse();
  }
});

test('separate groups stay separate and a three-binding cycle shares each member only once', () => {
  const state = room(); bind(state, 'p1', 'p3'); copyBind(state, 'p2', 'p1', 'p3');
  bind(state, 'p5', 'p6');
  let result = scores(state);
  assert.equal(result.p1.finalScore, 22 / 3); assert.equal(result.p5.finalScore, 3.5); assert.equal(result.p6.finalScore, 3.5);
  assert.equal(result.p4.finalScore, 5);
  state.current.picks.p3 = role('鸳鸯'); use(state, 'p3', { targetId: 'p2' });
  result = scores(state);
  for (const id of ['p1', 'p2', 'p3']) assert.equal(result[id].finalScore, 22 / 3);
});

test('decimal adjustments cannot make members of one sharing group differ by floating point cancellation', () => {
  for (const adjustments of [{ p2: 1.2, p3: 0.17 }, { p1: -10, p2: -10, p3: 0.17 }]) {
    const state = room(); bind(state, 'p1', 'p3'); copyBind(state, 'p2', 'p1', 'p3');
    state.current.adjustments = adjustments;
    const result = scores(state);
    assert.equal(result.p1.finalScore, result.p2.finalScore);
    assert.equal(result.p2.finalScore, result.p3.finalScore);
    assert.equal(result.p1.finalScore, ((9 + (adjustments.p1 ?? 0)) + (7 + (adjustments.p2 ?? 0)) + (6 + (adjustments.p3 ?? 0))) / 3);
  }
});

test('unlucky bonus belongs to the real bottom pair and enters the group total before sharing', () => {
  const state = room(); bind(state, 'p7', 'p8'); copyBind(state, 'p1', 'p7', 'p8');
  const { results, trace } = calcSettlement(state);
  assert.deepEqual(trace.filter(entry => entry.label.includes('苦命鸳鸯：')).map(entry => entry.playerId), ['p7', 'p8']);
  for (const id of ['p1', 'p7', 'p8']) assert.equal(results.find(result => result.playerId === id).finalScore, 14 / 3);
});

test('group sharing preserves immunity, turtle protection and one reflection reward per actual change', () => {
  for (const protection of ['熊', '乌龟']) {
    const state = room(); bind(state, 'p1', 'p3'); copyBind(state, 'p2', 'p1', 'p3');
    state.current.picks.p3 = role(protection); activatePassiveSkills(state, { enteringGame: true });
    const result = scores(state);
    assert.equal(result.p1.finalScore, 22 / 3); assert.equal(result.p2.finalScore, 22 / 3);
    assert.equal(result.p3.finalScore, protection === '熊' ? 6 : 6 + (22 / 3 - 6) / 2);
  }
  const state = room(); bind(state, 'p1', 'p3'); copyBind(state, 'p2', 'p1', 'p3');
  state.current.picks.p4 = role('臭鼬'); use(state, 'p4', { targetId: 'p3' });
  const result = scores(state), rewards = result.p4.trace.filter(entry => entry.finalAveragingReward);
  for (const id of ['p1', 'p2', 'p3']) assert.equal(result[id].finalScore, 22 / 3);
  assert.equal(rewards.length, 1); assert.equal(rewards[0].delta, -(22 / 3 - 6) / 2);
});

test('flying-together awards only actual first/second bindings inside the shared group', () => {
  const indirect = room(); bind(indirect, 'p1', 'p3'); copyBind(indirect, 'p2', 'p1', 'p3');
  assert.deepEqual(awards(indirect), []);
  for (const copiedEdge of [false, true]) {
    const state = room();
    if (copiedEdge) { bind(state, 'p1', 'p3'); copyBind(state, 'p2', 'p1', 'p1'); }
    else { bind(state, 'p1', 'p2'); copyBind(state, 'p3', 'p1', 'p2'); }
    assert.deepEqual(awards(state).map(([name]) => name).sort(), ['选手1#1234', '选手2#1234']);
  }
});

test('God copied binding keeps its archived owner when sharing a native group', () => {
  const state = room(); bind(state, 'p1', 'p3');
  state.god = { id: 'judge', name: '后来裁判#9999' };
  state.current.god = { borrowedRoleId: role('鹦鹉'), boundPlayerId: 'p2', effectStartRound: 1 };
  copyBind(state, 'p2', 'p1', 'p1', { actorType: 'god', ownerId: 'judge', roleId: role('鹦鹉') });
  for (const id of ['p1', 'p2', 'p3']) assert.equal(scores(state)[id].finalScore, 22 / 3);
  assert.deepEqual(awards(state).map(([name]) => name).sort(), ['原裁判#1234', '选手1#1234', '选手2#1234']);
});
