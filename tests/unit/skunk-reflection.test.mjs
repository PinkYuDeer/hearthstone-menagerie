import { GOD_ROLE_ID } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSkillRequest, applySkill, calcSettlement, runtimeSkillEffect, skillNotices, reflectionLayerLedger, reflectionScoreLedger } from '../../lib/skills.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

function room(picks = {}, { roundNumber = 2, godRole, godHost = 'p6' } = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1, seat: i + 1 }));
  return { players, roundNumber, rounds: [], phase: 'playing', baseScores: [9, 7, 6, 5, 4, 3, 2, 1],
    ...(godRole ? { god: { id: 'god-room', name: '上帝', roleId: GOD_ROLE_ID } } : {}),
    current: { picks: Object.fromEntries(players.map(player => [player.id, picks[player.id] ?? 2])), rankings: players.map(player => player.id), skills: [], combatEvents: [], adjustments: {},
      ...(godRole ? { god: { borrowedRoleId: godRole, boundPlayerId: godHost, boundAtGameRound: roundNumber === 1 ? 8 : 1, effectStartRound: roundNumber === 1 ? 9 : 1, alivePlayerIds: players.map(player => player.id) } } : {}),
      eliminationRounds: Object.fromEntries(players.slice(1).map((player, index) => [player.id, 18 - index])),
    } };
}

function declare(state, playerId, payload = {}, { kind, approved = true, god = false, completed = false, approvedOrder } = {}) {
  const request = { id: `r${state.current.skills.length}`, playerId, payload, ...(kind ? { kind } : {}),
    ...(god ? { actorType: 'god', ownerId: state.god.id, roleId: state.current.god.borrowedRoleId } : {}),
  };
  Object.assign(request, validateSkillRequest(state, request), { status: approved ? 'approved' : 'pending' });
  if (approvedOrder != null) request.approvedOrder = approvedOrder;
  state.current.skills.push(request);
  if (approved) applySkill(state, request);
  if (completed) request.executionConfirmed = true;
  return request;
}

function copiedReflection(state, playerId, nativeId, targetId, options = {}) {
  declare(state, playerId, { targetId: nativeId }, { kind: 'copy', ...options });
  return declare(state, playerId, { targetId }, { kind: 'use', ...options });
}
const byPlayer = state => Object.fromEntries(calcSettlement(state).results.map(result => [result.playerId, result]));
const rewards = (state, request) => calcSettlement(state).trace.filter(entry => entry.requestId === request.id && entry.reflectionReward);

test('native reflection flips animal changes only and records a signed half share per real kill', () => {
  const state = room({ p1: 17, p2: 12 });
  const reflector = declare(state, 'p2', { targetId: 'p1' });
  declare(state, 'p1', { targetIds: ['p3', 'p4', 'p5'] });
  state.current.combatEvents = [
    { id: 'kill1', killerId: 'p1', victimId: 'p3', gameRound: 10 },
    { id: 'kill2', killerId: 'p1', victimId: 'p4', gameRound: 11 },
    { id: 'death', killerId: 'p5', victimId: 'p1', gameRound: 12 },
  ];
  state.current.adjustments.p1 = 3;
  const score = byPlayer(state);
  assert.equal(score.p1.baseScore, 9);
  assert.equal(score.p1.adjustment, 3);
  assert.equal(score.p1.skillScore, -2);
  assert.equal(score.p1.finalScore, 10);
  assert.equal(score.p2.skillScore, -1);
  assert.deepEqual(rewards(state, reflector).map(entry => entry.delta), [-1, -1, 1]);
});

test('native then copied reflection restores scores, regardless of approval order, without ordinary reward backlash', () => {
  const state = room({ p1: 17, p2: 12, p4: 7 });
  const copied = copiedReflection(state, 'p4', 'p2', 'p1', { approvedOrder: 1 });
  const native = declare(state, 'p2', { targetId: 'p1' }, { approvedOrder: 20 });
  declare(state, 'p1', { targetIds: ['p3', 'p5', 'p8'] });
  state.current.combatEvents.push({ id: 'kill', killerId: 'p1', victimId: 'p3', gameRound: 10 });
  const score = byPlayer(state);
  assert.equal(score.p1.skillScore, 2);
  assert.deepEqual(rewards(state, native).map(entry => entry.delta), [-1]);
  assert.deepEqual(rewards(state, copied).map(entry => entry.delta), [1]);
  const original = score.p1.trace.find(entry => entry.roleId === 17);
  assert.deepEqual(original.reflectedByRequestIds, [native.id, copied.id]);
});

test('God can copy reflection and runs after the native reflection', () => {
  const state = room({ p1: 17, p2: 12 }, { godRole: 7 });
  const god = copiedReflection(state, 'p6', 'p2', 'p1', { god: true, approvedOrder: 1 });
  const native = declare(state, 'p2', { targetId: 'p1' }, { approvedOrder: 20 });
  declare(state, 'p1', { targetIds: ['p3', 'p4', 'p5'] });
  state.current.combatEvents.push({ id: 'kill', killerId: 'p1', victimId: 'p3', gameRound: 10 });
  assert.equal(byPlayer(state).p1.skillScore, 2);
  assert.equal(rewards(state, native)[0].delta, -1);
  assert.equal(rewards(state, god)[0].delta, 1);
  assert.equal(rewards(state, god)[0].actorType, 'god');
});

test('production layer ledger handles three sources in fixed order, with separate score and non-score rewards', () => {
  const inputs = [
    { id: 'god', playerId: 'p6', roleId: 7, actorType: 'god', ownerId: 'g', approvedOrder: 1 },
    { id: 'copy', playerId: 'p4', roleId: 7, approvedOrder: 2 },
    { id: 'native', playerId: 'p2', roleId: 12, approvedOrder: 50 },
  ];
  const layers = reflectionLayerLedger(inputs, 'p1');
  assert.deepEqual(layers.map(layer => layer.requestId), ['native', 'copy', 'god']);
  assert.deepEqual(layers.map(layer => layer.rewardSign), [1, -1, 1]);
  assert.deepEqual(layers.map(layer => layer.nonScoreReward), [0.5, -0.5, 0.5]);
  assert.deepEqual(layers.map(layer => layer.roleId), [12, 7, 7]);
  const score = reflectionScoreLedger(2, layers);
  assert.deepEqual(score.map(layer => layer.delta), [-2, 2, -2]);
  assert.deepEqual(score.map(layer => layer.reward), [-1, 1, -1]);
  const two = reflectionLayerLedger(inputs.filter(layer => layer.id !== 'copy'), 'p1');
  assert.deepEqual(two.map(layer => layer.rewardSign), [-1, 1]);
  assert.deepEqual(reflectionScoreLedger(-2, two).map(layer => layer.reward), [1, -1]);
});

for (const roleId of [16]) test(`three legal reflection sources redirect ${roleId} with +0.5/-0.5/+0.5 non-score rewards`, () => {
  const state = room({ p1: roleId, p2: 12, p4: 7 }, { godRole: 12 });
  const god = declare(state, 'p6', { targetId: 'p3' }, { god: true, approvedOrder: 1 });
  const copied = copiedReflection(state, 'p4', 'p2', 'p3', { approvedOrder: 2 });
  const native = declare(state, 'p2', { targetId: 'p3' }, { approvedOrder: 50 });
  const action = declare(state, 'p1', { targetId: 'p3' }, { completed: true });
  const effect = runtimeSkillEffect(state, action);
  assert.deepEqual(effect.targetIds, ['p1']);
  assert.deepEqual(effect.reflectionRequestIds, [native.id, copied.id, god.id]);
  assert.deepEqual([native, copied, god].map(request => rewards(state, request)[0].delta), [0.5, -0.5, 0.5]);
});

test('three legal score reflections keep each signed half share without non-score backlash', () => {
  const state = room({ p1: 17, p2: 12, p4: 7 }, { godRole: 12 });
  const god = declare(state, 'p6', { targetId: 'p1' }, { god: true, approvedOrder: 1 });
  const copied = copiedReflection(state, 'p4', 'p2', 'p1', { approvedOrder: 2 });
  const native = declare(state, 'p2', { targetId: 'p1' }, { approvedOrder: 50 });
  declare(state, 'p1', { targetIds: ['p3', 'p5', 'p8'] });
  state.current.combatEvents.push({ id: 'kill', killerId: 'p1', victimId: 'p3', gameRound: 10 });
  assert.equal(byPlayer(state).p1.skillScore, -2);
  assert.deepEqual([native, copied, god].map(request => rewards(state, request)[0].delta), [-1, 1, -1]);
});

test('God duplicate borrowing exception applies only to skunk and never bypasses a ban', () => {
  const state = room({ p1: 12 }, { godRole: 12 });
  assert.doesNotThrow(() => declare(state, 'p6', { targetId: 'p3' }, { god: true }));
  const banned = room({ p1: 12 }, { godRole: 12 });
  banned.current.bans = { p2: [12] };
  assert.throws(() => declare(banned, 'p6', { targetId: 'p3' }, { god: true }), /未被 BAN/);
  const other = room({ p1: 5 }, { godRole: 5 });
  assert.throws(() => declare(other, 'p6', { targetId: 'p3' }, { god: true }), /不能已被选手选用/);
});

for (const roleId of [1, 8, 9, 10, 15, 16]) test(`non-score animal ${roleId} redirects execution and awards only a completed reversal`, () => {
  const state = room({ p1: roleId, p2: 12 });
  const reflector = declare(state, 'p2', { targetId: 'p3' });
  const payload = { targetId: 'p3', ...({ 1: { gameRound: 10, currentLastId: 'p3' }, 8: { effectiveRound: 10 }, 9: { effectiveRound: 10, canUpgrade: true } }[roleId] ?? {}) };
  const action = declare(state, 'p1', payload);
  const actual = runtimeSkillEffect(state, action);
  assert.deepEqual(actual.targetIds, ['p1']);
  assert.equal(actual.reflectionCount, 1);
  assert.match(actual.summary, /效果返回发动者/);
  assert.equal(rewards(state, reflector).length, 0, 'approval alone is not actual execution');
  action.executionConfirmed = true;
  assert.deepEqual(rewards(state, reflector).map(entry => entry.delta), [0.5]);
  assert.equal(rewards(state, reflector)[0].nonScoreReflection, true);
  if (roleId === 10) assert.match(actual.summary, /选手1 与 选手3/);
  if (roleId === 16) assert.match(actual.summary, /选手1 本局最多使用两次黑暗之赐/);
  assert.deepEqual(action.payload.targetId, 'p3', 'original declaration is immutable');
  assert.deepEqual(skillNotices(state).find(notice => notice.requestId === action.id).targetIds, ['p1']);
});

test('two non-score reversals restore the original target and backlash only the earlier non-score reward', () => {
  const state = room({ p1: 8, p2: 12, p4: 7 });
  const copied = copiedReflection(state, 'p4', 'p2', 'p3', { approvedOrder: 1 });
  const native = declare(state, 'p2', { targetId: 'p3' }, { approvedOrder: 50 });
  const action = declare(state, 'p1', { targetId: 'p3', effectiveRound: 10 }, { completed: true });
  const actual = runtimeSkillEffect(state, action);
  assert.deepEqual(actual.targetIds, ['p3']);
  assert.deepEqual(actual.reflectionRequestIds, [native.id, copied.id]);
  assert.equal(rewards(state, native)[0].delta, -0.5);
  assert.equal(rewards(state, native)[0].backlash, true);
  assert.equal(rewards(state, copied)[0].delta, 0.5);
});

test('native then God non-score reversal awards -0.5 and +0.5 and restores the original target', () => {
  const state = room({ p1: 1, p2: 12 }, { godRole: 7 });
  const god = copiedReflection(state, 'p6', 'p2', 'p3', { god: true, approvedOrder: 1 });
  const native = declare(state, 'p2', { targetId: 'p3' });
  const action = declare(state, 'p1', { targetId: 'p3', gameRound: 10, currentLastId: 'p3' }, { completed: true });
  assert.deepEqual(runtimeSkillEffect(state, action).targetIds, ['p3']);
  assert.equal(rewards(state, native)[0].delta, -0.5);
  assert.equal(rewards(state, god)[0].delta, 0.5);
});

test('self reflection reverses but has no separate score or non-score share', () => {
  const scoreState = room({ p1: 12, p2: 6 });
  const self = declare(scoreState, 'p1', { targetId: 'p1' });
  declare(scoreState, 'p2', { targetId: 'p1' });
  assert.equal(byPlayer(scoreState).p1.skillScore, 1);
  assert.equal(rewards(scoreState, self).length, 0);
  const fieldState = room({ p1: 12, p2: 8 });
  const fieldSelf = declare(fieldState, 'p1', { targetId: 'p1' });
  const action = declare(fieldState, 'p2', { targetId: 'p1', effectiveRound: 10 }, { completed: true });
  assert.deepEqual(runtimeSkillEffect(fieldState, action).targetIds, ['p2']);
  assert.equal(rewards(fieldState, fieldSelf).length, 0);
});

test('reflection-derived rewards never reflect again on the reflector', () => {
  const state = room({ p1: 6, p2: 12, p4: 7 });
  const native = declare(state, 'p2', { targetId: 'p3' });
  const copied = copiedReflection(state, 'p4', 'p2', 'p2');
  declare(state, 'p1', { targetId: 'p3' });
  assert.equal(byPlayer(state).p3.skillScore, 1);
  assert.equal(rewards(state, native)[0].delta, 0.5);
  assert.equal(rewards(state, copied).length, 0);
  assert.equal(byPlayer(state).p2.skillScore, 0.5);
});

test('placement-based skill differences reverse without changing their initial placement inputs', () => {
  for (const roleId of [3, 4]) {
    const state = room({ p1: roleId, p2: 12 });
    const reflection = declare(state, 'p2', { targetId: 'p1' });
    declare(state, 'p1', { targetId: 'p8' });
    const score = byPlayer(state);
    const expected = 8;
    assert.equal(score.p1.baseScore, 9);
    assert.equal(score.p1.skillScore, expected);
    assert.equal(rewards(state, reflection)[0].delta, expected / 2);
    assert.equal(score.p8.baseScore, 1);
    if (roleId === 3) assert.equal(score.p8.skillScore, 8);
  }
});

test('duck averages last without reflection while the doomed-pair bonus reflects before the average', () => {
  const state = room({ p7: 19, p2: 12 });
  const reflection = declare(state, 'p2', { targetId: 'p7' });
  declare(state, 'p7', { targetId: 'p8' });
  const score = byPlayer(state);
  assert.equal(score.p7.baseScore, 2);
  assert.deepEqual(score.p7.trace.map(entry => entry.delta), [-1, 0.5]);
  assert.deepEqual(rewards(state, reflection).map(entry => entry.delta), [-0.5, -0.25]);
  assert.equal(score.p7.finalScore, 1.5);
  assert.equal(score.p8.finalScore, 1.5, 'average uses the already reflected doomed-pair bonus');
});

test('duck binds a skunk reward recipient and shares the completed reflection reward without creating more rewards', () => {
  const state = room({ p1: 19, p2: 12, p4: 6 });
  const reflection = declare(state, 'p2', { targetId: 'p3' });
  declare(state, 'p1', { targetId: 'p2' });
  declare(state, 'p4', { targetId: 'p3' });
  for (let attempt = 0; attempt < 2; attempt++) {
    const score = byPlayer(state);
    assert.equal(score.p3.finalScore, 7, 'theft deduction reflects into a bonus before duck scoring');
    assert.deepEqual(rewards(state, reflection).map(entry => entry.delta), [0.5]);
    assert.equal(score.p1.finalScore, 8.25);
    assert.equal(score.p2.finalScore, 8.25, '(duck’s 9 + skunk’s 7 + completed reflection reward 0.5) / 2');
    assert.ok(calcSettlement(state).trace.filter(entry => entry.roleId === 19).every(entry => !entry.reflected));
    state.current.skills.reverse();
  }
});

test('reflection covering both duck partners shares opposite halves without reversing the final average', () => {
  const state = room({ p1: 19, p2: 12, p3: 7, p5: 6 });
  const native = declare(state, 'p2', { targetId: 'p1' });
  const copied = copiedReflection(state, 'p3', 'p2', 'p4');
  const duck = declare(state, 'p1', { targetId: 'p4' });
  declare(state, 'p5', { targetId: 'p4' });
  for (let attempt = 0; attempt < 2; attempt++) {
    const score = byPlayer(state);
    assert.equal(score.p1.finalScore, 7.5);
    assert.equal(score.p4.finalScore, 7.5, '(9 + 5 + reflected theft 1) / 2');
    assert.deepEqual(rewards(state, native).map(entry => entry.delta), [0.75]);
    assert.deepEqual(rewards(state, copied).map(entry => entry.delta), [0.5, -0.75]);
    const averages = calcSettlement(state).trace.filter(entry => entry.requestId === duck.id);
    assert.deepEqual(averages.map(entry => entry.delta), [-1.5, 1.5]);
    assert.ok(averages.every(entry => !entry.reflected));
    assert.deepEqual(calcSettlement(state).trace.filter(entry => entry.finalAveragingReward).map(entry => entry.delta), [0.75, -0.75]);
    state.current.skills.reverse();
  }
});

test('a duck partner earns its skunk share after averaging without feeding that share back into the average', () => {
  const state = room({ p1: 19, p2: 12 });
  const reflection = declare(state, 'p2', { targetId: 'p1' });
  declare(state, 'p1', { targetId: 'p2' });
  const score = byPlayer(state);
  assert.equal(score.p1.finalScore, 8);
  assert.equal(score.p2.finalScore, 8.5);
  assert.deepEqual(rewards(state, reflection).map(entry => entry.delta), [0.5]);
  assert.equal(score.p2.trace.filter(entry => entry.roleId === 19).length, 1);
});

test('self reflection earns no share of the final duck averaging change', () => {
  const state = room({ p1: 19, p2: 12 });
  const reflection = declare(state, 'p2', { targetId: 'p2' });
  declare(state, 'p1', { targetId: 'p2' });
  assert.equal(byPlayer(state).p1.finalScore, 8);
  assert.equal(byPlayer(state).p2.finalScore, 8);
  assert.deepEqual(rewards(state, reflection), []);
});

for (const protection of [5, 11]) test(`late duck averaging retains role ${protection} score protection`, () => {
  const state = room({ p1: 19, p4: 1 });
  declare(state, 'p1', { targetId: 'p4' });
  state.current.picks.p4 = protection;
  if (protection === 5) state.current.skills.push({ id: 'passive-turtle', playerId: 'p4', roleId: 5, kind: 'use', payload: {}, status: 'approved', automatic: true });
  else declare(state, 'p4');
  const score = byPlayer(state);
  assert.equal(score.p1.finalScore, 7);
  assert.equal(score.p4.finalScore, protection === 5 ? 6 : 5);
  const averaging = score.p4.trace.find(entry => entry.roleId === 19);
  assert.equal(averaging.attemptedDelta, 2);
  assert.equal(averaging.delta, protection === 5 ? 1 : 0);
});

test('late duck averaging cannot deduct from a turtle partner', () => {
  const state = room({ p7: 19, p1: 1 });
  declare(state, 'p7', { targetId: 'p1' });
  state.current.picks.p1 = 5;
  state.current.skills.push({ id: 'passive-turtle', playerId: 'p1', roleId: 5, kind: 'use', payload: {}, status: 'approved', automatic: true });
  const score = byPlayer(state);
  assert.equal(score.p7.finalScore, 5.5);
  assert.equal(score.p1.finalScore, 9);
  const averaging = score.p1.trace.find(entry => entry.roleId === 19);
  assert.equal(averaging.attemptedDelta, -3.5);
  assert.equal(averaging.delta, 0);
  assert.equal(averaging.turtleAdjusted, true);
});

test('poison, panda and hedgehog use their real directed score entries for reflection', () => {
  const poison = room({ p1: 13, p2: 12 });
  const poisonReflection = declare(poison, 'p2', { targetId: 'p3' });
  declare(poison, 'p1', { gameRound: 10, targetRank: 3, targetId: 'p3' });
  assert.equal(byPlayer(poison).p3.skillScore, 2);
  assert.equal(rewards(poison, poisonReflection)[0].delta, 1);
  const panda = room({ p1: 20, p2: 12 });
  const pandaReflection = declare(panda, 'p2', { targetId: 'p3' });
  declare(panda, 'p1');
  assert.equal(byPlayer(panda).p3.skillScore, -1);
  assert.equal(rewards(panda, pandaReflection)[0].delta, -0.5);
  const hedgehog = room({ p1: 21, p2: 12 });
  const armorReflection = declare(hedgehog, 'p2', { targetId: 'p3' });
  declare(hedgehog, 'p1');
  hedgehog.current.combatEvents = [
    { id: 'hit1', killerId: 'p3', victimId: 'p1', gameRound: 10, damage: 10, lethal: false },
    { id: 'hit2', killerId: 'p3', victimId: 'p1', gameRound: 11, damage: 20, lethal: false },
  ];
  assert.equal(byPlayer(hedgehog).p3.skillScore, 1);
  assert.deepEqual(rewards(hedgehog, armorReflection).map(entry => entry.delta), [0.5]);
});

test('a first game ended before God enters has no late reflection layer or reward', () => {
  const state = room({ p1: 17 }, { roundNumber: 1, godRole: 12 });
  const reflection = declare(state, 'p6', { targetId: 'p1' }, { god: true });
  declare(state, 'p1', { targetIds: ['p3', 'p4', 'p5'] });
  state.current.combatEvents.push({ id: 'early', killerId: 'p1', victimId: 'p3', gameRound: 8 });
  state.current.eliminationRounds.p2 = 8;
  assert.equal(byPlayer(state).p1.skillScore, 2);
  assert.equal(rewards(state, reflection).length, 0);
});

test('the parrot copying action itself never reverses', () => {
  const state = room({ p2: 12, p4: 7 });
  const reflector = declare(state, 'p2', { targetId: 'p3' });
  const copy = declare(state, 'p4', { targetId: 'p3' }, { kind: 'copy' });
  const actual = runtimeSkillEffect(state, copy);
  assert.deepEqual(actual.targetIds, ['p3']);
  assert.equal(actual.reflectionCount, 0);
  assert.equal(rewards(state, reflector).length, 0);
});

test('failed rabbit restriction cannot generate a reversal reward', () => {
  const state = room({ p1: 9, p2: 12 });
  const reflector = declare(state, 'p2', { targetId: 'p3' });
  const action = declare(state, 'p1', { targetId: 'p3', effectiveRound: 10, canUpgrade: false }, { completed: true });
  assert.equal(runtimeSkillEffect(state, action).ineffective, true);
  assert.equal(rewards(state, reflector).length, 0);
});

test('first-game God reflection cannot alter opening restrictions or score effects before round nine', () => {
  for (const roleId of [5, 15]) {
    const state = room({ p1: roleId }, { roundNumber: 1, godRole: 12 });
    const god = declare(state, 'p6', { targetId: 'p3' }, { god: true });
    const action = declare(state, 'p1', { targetId: 'p3' }, { completed: true });
    assert.deepEqual(runtimeSkillEffect(state, action).targetIds, ['p3']);
    assert.equal(runtimeSkillEffect(state, action).reflectionCount, 0);
    assert.equal(rewards(state, god).length, 0);
  }
  const state = room({ p1: 17 }, { roundNumber: 1, godRole: 12 });
  const god = declare(state, 'p6', { targetId: 'p1' }, { god: true });
  declare(state, 'p1', { targetIds: ['p3', 'p4', 'p5'] });
  state.current.combatEvents = [{ id: 'early', killerId: 'p1', victimId: 'p3', gameRound: 8 }, { id: 'late', killerId: 'p1', victimId: 'p4', gameRound: 9 }];
  assert.equal(byPlayer(state).p1.skillScore, 0);
  assert.deepEqual(rewards(state, god).map(entry => entry.delta), [-1]);
});

test('continuous fox gains God reflection from round nine, while cat uses its actual effective round', () => {
  const state = room({ p1: 10 }, { roundNumber: 1, godRole: 12 });
  declare(state, 'p6', { targetId: 'p3' }, { god: true });
  const fox = declare(state, 'p1', { targetId: 'p3' }, { completed: true });
  const effect = runtimeSkillEffect(state, fox);
  assert.deepEqual(effect.targetIds, ['p1']);
  assert.equal(effect.effectRound, 9);
  assert.match(effect.summary, /第 9 回合前仍按原声明执行/);
  for (const effectiveRound of [8, 9]) {
    const cats = room({ p1: 8 }, { roundNumber: 1, godRole: 12 });
    declare(cats, 'p6', { targetId: 'p3' }, { god: true });
    const cat = declare(cats, 'p1', { targetId: 'p3', effectiveRound }, { completed: true });
    assert.deepEqual(runtimeSkillEffect(cats, cat).targetIds, [effectiveRound === 8 ? 'p3' : 'p1']);
  }
});

test('later games can reflect opening restrictions, but an unbound God cannot create a layer', () => {
  const state = room({ p1: 15 }, { godRole: 12 });
  declare(state, 'p6', { targetId: 'p3' }, { god: true });
  const action = declare(state, 'p1', { targetId: 'p3' });
  assert.deepEqual(runtimeSkillEffect(state, action).targetIds, ['p1']);
  const first = room({ p1: 10 }, { roundNumber: 1, godRole: 12 });
  first.phase = 'pregame';
  first.current.god.boundPlayerId = null;
  declare(first, null, { targetId: 'p3' }, { god: true });
  const fox = declare(first, 'p1', { targetId: 'p3' });
  assert.deepEqual(runtimeSkillEffect(first, fox).targetIds, ['p3']);
  assert.equal(runtimeSkillEffect(first, fox).reflectionCount, 0);
});

test('bear protection prevents both original-target and redirected-source effects and rewards', () => {
  const original = room({ p1: 8, p2: 12 });
  const reflector = declare(original, 'p2', { targetId: 'p3' });
  const action = declare(original, 'p1', { targetId: 'p3', effectiveRound: 10 }, { completed: true });
  original.current.picks.p3 = 11;
  declare(original, 'p3');
  assert.equal(runtimeSkillEffect(original, action).immune, true);
  assert.equal(rewards(original, reflector).length, 0);
  const redirected = room({ p1: 7, p2: 12, p4: 8 });
  const back = declare(redirected, 'p2', { targetId: 'p3' });
  declare(redirected, 'p1', { targetId: 'p4' }, { kind: 'copy' });
  const cat = declare(redirected, 'p1', { targetId: 'p3', effectiveRound: 10 }, { kind: 'use', completed: true });
  redirected.god = { id: 'god-room', roleId: GOD_ROLE_ID };
  redirected.current.god = { borrowedRoleId: 11, boundPlayerId: 'p1', effectStartRound: 1 };
  declare(redirected, 'p1', {}, { god: true });
  assert.deepEqual(runtimeSkillEffect(redirected, cat).targetIds, ['p1']);
  assert.equal(runtimeSkillEffect(redirected, cat).immune, true);
  assert.equal(rewards(redirected, back).length, 0);
});

test('immune and zero animal score entries have neither reflection nor rewards', () => {
  const state = room({ p1: 6, p2: 12, p4: 14 });
  const reflector = declare(state, 'p2', { targetId: 'p3' });
  declare(state, 'p1', { targetId: 'p3' });
  state.current.picks.p3 = 11;
  declare(state, 'p3');
  assert.equal(byPlayer(state).p3.skillScore, 0);
  assert.equal(rewards(state, reflector).length, 0);
  const zero = room({ p1: 14, p2: 12 });
  const zeroReflection = declare(zero, 'p2', { targetId: 'p1' });
  declare(zero, 'p1', { winnerId: 'p3', lastId: 'p4' });
  assert.equal(rewards(zero, zeroReflection).length, 0);
});

test('pending runtime execution is complete for judges and safe for its owner and collaborator', () => {
  const state = room({ p1: 8, p2: 12 });
  const reflector = declare(state, 'p2', { targetId: 'p3' });
  const action = declare(state, 'p1', { targetId: 'p3', effectiveRound: 10 }, { approved: false });
  action.runtimeEffectSignature = JSON.stringify({ reflectionRequestIds: [reflector.id], godBorrowedRoleId: 12 });
  action.collaboration = { state: 'requested', playerIds: ['p1'], prompt: '第10回合请按限制操作', mode: 'two_step', acknowledgedPlayerIds: [] };
  state.current.notices = [{ requestId: action.id, ...runtimeSkillEffect(state, action) }];
  const judge = projectRoom(state, { isJudge: true }).current.skills.find(request => request.id === action.id);
  assert.deepEqual(judge.runtimeEffect.targetIds, ['p1']);
  assert.deepEqual(judge.runtimeEffect.reflectionRequestIds, [reflector.id]);
  const owner = projectRoom(state, { playerId: 'p1' }).current.skills.find(request => request.id === action.id);
  assert.deepEqual(owner.runtimeEffect.targetIds, ['p1']);
  assert.equal(owner.runtimeEffect.reflectionCount, 1);
  for (const key of ['reflectionLayers', 'reflectionRequestIds', 'runtimeEffectSignature']) assert.equal(owner.runtimeEffect[key] ?? owner[key], undefined);
  const stranger = projectRoom(state, { playerId: 'p5' }).current.skills.find(request => request.id === action.id);
  assert.equal(stranger.runtimeEffect, undefined);
  assert.equal(stranger.payload, undefined);
  const ownerNotice = projectRoom(state, { playerId: 'p1' }).current.notices[0];
  assert.equal(ownerNotice.reflectionRequestIds, undefined);
  assert.equal(ownerNotice.reflectionLayers, undefined);
  state.phase = 'settlement';
  assert.deepEqual(projectRoom(state, { playerId: 'p5' }).current.skills.find(request => request.id === action.id).runtimeEffect.reflectionRequestIds, [reflector.id]);
});

test('a redirected collaborator sees only their prompt, and stale evidence is not valid after retargeting', () => {
  const state = room({ p1: 8, p2: 12 });
  declare(state, 'p2', { targetId: 'p3' });
  const action = declare(state, 'p1', { targetId: 'p3', effectiveRound: 10 });
  action.evidenceRevision = 2;
  action.requiredEvidenceFromIds = ['p3'];
  action.collaboration = { state: 'requested', playerIds: ['p3'], prompt: '第10回合请执行限制', mode: 'two_step' };
  action.replies = [{ playerId: 'p3', evidenceRevision: 1, attachments: [{ id: 'old' }] }];
  const before = projectRoom(state, { playerId: 'p3' }).current.skills.find(request => request.id === action.id);
  assert.equal(before.evidenceSubmitted, false);
  assert.equal(before.evidenceRevision, 2);
  assert.equal(before.replies[0].evidenceRevision, 1);
  assert.equal(before.replies.some(reply => (reply.evidenceRevision ?? 0) === (before.evidenceRevision ?? 0) && reply.attachments?.length), false);
  action.replies.push({ playerId: 'p3', evidenceRevision: 2, attachments: [{ id: 'new' }] });
  assert.equal(projectRoom(state, { playerId: 'p3' }).current.skills.find(request => request.id === action.id).evidenceSubmitted, true);
  // A distinct notified player receives the safe collaboration, never a chain.
  const recipient = projectRoom(state, { playerId: 'p3' }).current.skills.find(request => request.id === action.id);
  assert.equal(recipient.collaboration.prompt, '第10回合请执行限制');
  assert.equal(recipient.runtimeEffect, undefined);
  assert.equal(recipient.runtimeEffectSignature, undefined);
  assert.equal(recipient.payload, undefined);
  assert.equal(projectRoom(state, { playerId: 'p5' }).current.skills.find(request => request.id === action.id).evidenceRevision, undefined);
  state.phase = 'settlement';
  const revealed = projectRoom(state, { playerId: 'p3' }).current.skills.find(request => request.id === action.id);
  assert.deepEqual(revealed.replies.map(reply => reply.evidenceRevision), [1, 2]);
  assert.equal(revealed.evidenceRevision, 2);
});
