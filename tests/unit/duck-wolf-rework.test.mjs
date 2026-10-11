import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applySkill, assertSkillPhase, bindGodDeclarations, calcSettlement, skillNotices, validateSkillRequest } from '../../lib/skills.mjs';

function room(picks = {}, roundNumber = 2) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  return { workflowVersion: 2, phase: 'pregame', roundNumber, rounds: [], players, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: { picks: Object.fromEntries(players.map((player, i) => [player.id, picks[player.id] ?? i + 1])), rankings: players.map(player => player.id), skills: [], combatEvents: [], adjustments: {}, eliminationRounds: { p2: 20, p3: 19, p4: 18, p5: 17, p6: 16, p7: 15, p8: 14 } } };
}

function approve(state, playerId, payload = {}, metadata = {}) {
  const draft = { id: `request-${state.current.skills.length}`, playerId, payload, ...metadata };
  const request = { ...draft, ...validateSkillRequest(state, draft), status: 'pending' };
  assertSkillPhase(state, request);
  state.current.skills.push(request);
  request.status = 'approved';
  applySkill(state, request);
  return request;
}

const scores = state => Object.fromEntries(calcSettlement(state).results.map(result => [result.playerId, result]));
function godRoom(roleId, roundNumber = 1) {
  const available = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, i) => i + 1).filter(id => id !== roleId).slice(0, 8);
  const state = room(Object.fromEntries(available.map((id, i) => [`p${i + 1}`, id])), roundNumber);
  state.god = { id: 'god-seat', name: '上帝' };
  state.current.god = { borrowedRoleId: roleId, boundPlayerId: roundNumber === 1 ? null : 'p4', effectStartRound: roundNumber === 1 ? 9 : 1 };
  return state;
}
const godMetadata = state => ({ actorType: 'god', ownerId: state.god.id, roleId: state.current.god.borrowedRoleId });

test('duck averages initial base only, preserves half points and leaves unrelated skill and judge deltas independent', () => {
  const state = room({ p1: 19, p3: 3, p4: 6, p8: 20 });
  approve(state, 'p1', { targetId: 'p3' });
  approve(state, 'p3', { targetId: 'p2' });
  approve(state, 'p8');
  state.phase = 'postgame';
  approve(state, 'p4', { targetId: 'p3' });
  state.current.adjustments = { p1: { amount: 2, note: '个人修正' }, p3: -0.5 };
  const result = scores(state);
  assert.equal(result.p1.baseScore, 9);
  assert.equal(result.p3.baseScore, 6);
  const duckDelta = id => result[id].trace.find(entry => entry.roleId === 19).delta;
  assert.equal(duckDelta('p1'), -1.5);
  assert.equal(duckDelta('p3'), 1.5);
  assert.equal(result.p1.finalScore, 8.5, '7.5 averaged base −1 panda +2 judge');
  assert.equal(result.p3.finalScore, 6, '7.5 averaged base +1 mouse −1 theft −1 panda −0.5 judge');
  const before = Object.values(result).map(item => item.finalScore);
  state.current.skills.reverse();
  assert.deepEqual(Object.values(scores(state)).map(item => item.finalScore), before);
  assert.match(result.p1.trace.find(entry => entry.roleId === 19).label, /9 \+ 6.*7\.5/);
});

test('duck no longer needs both players in top four, and self binding or an unknown player is rejected', () => {
  const state = room({ p7: 19 });
  for (const targetId of ['p7', 'outside']) assert.throws(() => validateSkillRequest(state, { playerId: 'p7', payload: { targetId } }));
  approve(state, 'p7', { targetId: 'p8' });
  assert.equal(scores(state).p7.finalScore, 2.5);
  assert.equal(scores(state).p8.finalScore, 2.5);
});

test('reciprocal duck and copied duck bind the same pair once without a circular or repeated average', () => {
  const state = room({ p1: 19, p2: 7 });
  approve(state, 'p1', { targetId: 'p2' });
  approve(state, 'p2', { mode: 'copy', targetId: 'p1' });
  approve(state, 'p2', { mode: 'use', targetId: 'p1' });
  assert.equal(scores(state).p1.finalScore, 8);
  assert.equal(scores(state).p2.finalScore, 8);
  assert.match(scores(state).p2.note, /不重复平均/);
  state.current.skills.reverse();
  assert.equal(scores(state).p1.finalScore, 8);
  assert.equal(scores(state).p2.finalScore, 8);
});

test('bear immunity independently blocks a duck averaging delta while the other player still averages', () => {
  const state = room({ p1: 19, p2: 1 });
  approve(state, 'p1', { targetId: 'p2' });
  state.current.picks.p2 = 11;
  approve(state, 'p2');
  assert.equal(scores(state).p1.finalScore, 8);
  assert.equal(scores(state).p2.finalScore, 7);
  const entry = scores(state).p2.trace[0];
  assert.equal(entry.immune, true);
  assert.equal(entry.attemptedDelta, 1);
});

test('first God duck declaration acts on the later host and excludes games finished in the first eight rounds', () => {
  const state = godRoom(19);
  const request = approve(state, null, { targetId: 'p3' }, godMetadata(state));
  assert.equal(request.awaitingBinding, true);
  assert.ok(Object.values(scores(state)).every(result => result.skillScore === 0));
  state.phase = 'playing';
  state.current.god.boundPlayerId = 'p4';
  bindGodDeclarations(state);
  assert.equal(scores(state).p4.finalScore, 5.5);
  assert.equal(scores(state).p3.finalScore, 5.5);
  state.current.eliminationRounds.p2 = 8;
  assert.ok(Object.values(scores(state)).every(result => result.skillScore === 0));
});

test('God duck declared target becoming its host stays approved and inactive without blocking binding', () => {
  const state = godRoom(19);
  const request = approve(state, null, { targetId: 'p4' }, godMetadata(state));
  state.phase = 'playing';
  state.current.god.boundPlayerId = 'p4';
  bindGodDeclarations(state);
  assert.equal(request.status, 'approved');
  assert.equal(request.effectStatus, 'ineffective');
  assert.ok(Object.values(scores(state)).every(result => result.skillScore === 0));
});

test('new wolf declarations strictly require exactly three distinct other room players and pregame timing', () => {
  const state = room({ p1: 17 });
  for (const payload of [{}, { targetId: 'p2' }, { targetIds: [] }, { targetIds: ['p2'] }, { targetIds: ['p2', 'p3'] }, { targetIds: ['p2', 'p3', 'p4', 'p5'] }, { targetIds: ['p2', 'p2', 'p3'] }, { targetIds: ['p1', 'p2', 'p3'] }, { targetIds: ['p2', 'p3', 'outside'] }, { targetIds: 'p2,p3,p4' }, { targetId: 'p2', allowLegacyWolf: true }]) {
    assert.throws(() => validateSkillRequest(state, { playerId: 'p1', status: 'approved', payload }));
  }
  const request = validateSkillRequest(state, { playerId: 'p1', payload: { targetIds: ['p2', 'p3', 'p4'], targetId: 'p8' } });
  assert.deepEqual(request.payload, { targetIds: ['p2', 'p3', 'p4'] });
  assert.deepEqual(request.targetIds, ['p2', 'p3', 'p4']);
  state.phase = 'playing';
  assert.throws(() => assertSkillPhase(state, { playerId: 'p1', ...request }), /赛前/);
});

test('wolf scores every lethal event involving its targets, skips outsiders/nonlethal hits, and recalculates on correction', () => {
  const state = room({ p1: 17 });
  approve(state, 'p1', { targetIds: ['p2', 'p3', 'p4'] });
  state.current.combatEvents = [
    { id: 'a', killerId: 'p1', victimId: 'p2', gameRound: 9, lethal: true },
    { id: 'b', killerId: 'p1', victimId: 'p3', gameRound: 10, lethal: true },
    { id: 'c', killerId: 'p4', victimId: 'p1', gameRound: 11, lethal: true },
    { id: 'd', killerId: 'p1', victimId: 'p4', gameRound: 8, damage: 20, lethal: false },
    { id: 'e', killerId: 'p1', victimId: 'p5', gameRound: 8, lethal: true },
    { id: 'f', killerId: 'p6', victimId: 'p1', gameRound: 8, lethal: true },
  ];
  assert.equal(scores(state).p1.skillScore, 2);
  assert.deepEqual(scores(state).p1.trace.map(entry => entry.delta), [2, 2, -2]);
  assert.match(scores(state).p1.note, /第 9 回合击杀 选手2/);
  assert.match(scores(state).p1.note, /第 11 回合被 选手4 击杀/);
  state.current.combatEvents.shift();
  assert.equal(scores(state).p1.skillScore, 0);
  state.current.combatEvents = [];
  assert.match(scores(state).p1.note, /没有.*真正击杀/);
});

test('copied wolf selects its own three targets, has independent events and keeps copied identity', () => {
  const state = room({ p1: 17, p2: 7 });
  approve(state, 'p1', { targetIds: ['p3', 'p4', 'p5'] });
  approve(state, 'p2', { mode: 'copy', targetId: 'p1' });
  assert.throws(() => validateSkillRequest(state, { playerId: 'p2', payload: { mode: 'use', targetIds: ['p1', 'p2', 'p3'] } }), /自己/);
  const use = approve(state, 'p2', { mode: 'use', targetIds: ['p6', 'p7', 'p8'] });
  assert.equal(use.roleId, 7);
  assert.equal(use.payload.copiedRoleId, 17);
  state.current.combatEvents = [
    { killerId: 'p1', victimId: 'p3', gameRound: 10, lethal: true },
    { killerId: 'p2', victimId: 'p6', gameRound: 11, lethal: true },
    { killerId: 'p8', victimId: 'p2', gameRound: 12, lethal: true },
  ];
  assert.equal(scores(state).p1.skillScore, 2);
  assert.equal(scores(state).p2.skillScore, 0);
  assert.equal(scores(state).p2.trace.length, 2);
});

test('God wolf counts only rounds nine onward in game one, handles target becoming host, and counts all rounds thereafter', () => {
  for (const roundNumber of [1, 2]) {
    const state = godRoom(17, roundNumber);
    const selected = roundNumber === 1 ? ['p2', 'p3', 'p4'] : ['p2', 'p3', 'p5'];
    const request = approve(state, state.current.god.boundPlayerId, { targetIds: selected }, godMetadata(state));
    state.phase = 'playing';
    if (roundNumber === 1) { state.current.god.boundPlayerId = 'p4'; bindGodDeclarations(state); }
    assert.equal(request.status, 'approved');
    assert.equal(request.effectStatus, 'active');
    state.current.combatEvents = [
      { killerId: 'p4', victimId: 'p2', gameRound: 8, lethal: true },
      { killerId: 'p4', victimId: 'p3', gameRound: 9, lethal: true },
      { killerId: 'p2', victimId: 'p4', gameRound: 10, lethal: true },
    ];
    assert.equal(scores(state).p4.skillScore, roundNumber === 1 ? 0 : 2);
    assert.equal(scores(state).p4.trace.length, 3);
    if (roundNumber === 1) assert.match(scores(state).p4.note, /忽略自身目标/);
    assert.ok(scores(state).p4.trace.every(entry => entry.actorType === 'god'));
  }
});

test('God bear starts immunity at round nine for both wolf positive and negative score events', () => {
  const state = godRoom(11);
  approve(state, null, {}, godMetadata(state));
  state.current.picks.p4 = 17;
  approve(state, 'p4', { targetIds: ['p2', 'p3', 'p5'] });
  state.phase = 'playing';
  state.current.god.boundPlayerId = 'p4';
  bindGodDeclarations(state);
  state.current.combatEvents = [
    { killerId: 'p4', victimId: 'p2', gameRound: 8, lethal: true },
    { killerId: 'p4', victimId: 'p3', gameRound: 9, lethal: true },
    { killerId: 'p5', victimId: 'p4', gameRound: 10, lethal: true },
  ];
  assert.equal(scores(state).p4.skillScore, 2);
  assert.deepEqual(scores(state).p4.trace.map(entry => entry.delta), [2, 0, 0]);
  assert.deepEqual(scores(state).p4.trace.slice(1).map(entry => entry.attemptedDelta), [2, -2]);
});

test('approved saved single-target wolves remain readable without permitting new or pending single-target declarations', () => {
  const state = room({ p1: 17 });
  state.current.skills.push({ id: 'saved-wolf', playerId: 'p1', roleId: 17, kind: 'use', status: 'approved', payload: { targetId: 'p2' } });
  state.current.combatEvents = [{ killerId: 'p1', victimId: 'p2', gameRound: 10, lethal: true }, { killerId: 'p2', victimId: 'p1', gameRound: 11, lethal: true }];
  assert.doesNotThrow(() => skillNotices(state));
  assert.equal(scores(state).p1.skillScore, 0);
  assert.deepEqual(scores(state).p1.trace.map(entry => entry.delta), [2, -2]);
  state.current.combatEvents.pop();
  assert.equal(scores(state).p1.skillScore, 2);
  const pending = { ...state.current.skills[0], status: 'approved' };
  assert.throws(() => applySkill(state, pending), /3 名/);
  state.current.skills = [];
  assert.throws(() => validateSkillRequest(state, { ...pending, payload: { targetId: 'p2' } }), /3 名/);
  const god = godRoom(17);
  const saved = { id: 'saved-god', playerId: null, status: 'approved', kind: 'use', declarationPhase: 'pre', declaredBeforeBinding: true, ...godMetadata(god), payload: { targetId: 'p2' } };
  god.current.skills.push(saved);
  god.current.god.boundPlayerId = 'p4';
  god.phase = 'playing';
  assert.doesNotThrow(() => bindGodDeclarations(god));
  assert.doesNotThrow(() => skillNotices(god));
  god.current.combatEvents = [{ killerId: 'p4', victimId: 'p2', gameRound: 9, lethal: true }];
  assert.equal(scores(god).p4.skillScore, 2);
});

test('God copied wolf binds its actual host and preserves distinct native and borrowed wolf event accounting', () => {
  const state = godRoom(7);
  state.current.picks.p4 = 17;
  approve(state, 'p4', { targetIds: ['p2', 'p3', 'p5'] });
  const copy = approve(state, null, { mode: 'copy', targetId: 'p4' }, godMetadata(state));
  const use = approve(state, null, { mode: 'use', targetIds: ['p4', 'p5', 'p6'] }, godMetadata(state));
  state.phase = 'playing';
  state.current.god.boundPlayerId = 'p4';
  bindGodDeclarations(state);
  assert.equal(copy.payload.copiedRoleId, 17);
  assert.equal(use.payload.copiedRoleId, 17);
  assert.equal(use.effectStatus, 'active');
  state.current.combatEvents = [
    { killerId: 'p4', victimId: 'p2', gameRound: 8, lethal: true },
    { killerId: 'p4', victimId: 'p5', gameRound: 9, lethal: true },
    { killerId: 'p6', victimId: 'p4', gameRound: 10, lethal: true },
  ];
  assert.equal(scores(state).p4.skillScore, 4, 'native +4 remains independent of God copied +2 −2');
  const godTrace = scores(state).p4.trace.filter(entry => entry.actorType === 'god');
  assert.deepEqual(godTrace.map(entry => entry.delta), [0, 2, -2]);
  assert.ok(godTrace.every(entry => entry.requestId === use.id));
});

test('different duck pairs read the same immutable target base without order dependence or averaging judge changes', () => {
  const state = room({ p1: 19, p2: 7 });
  approve(state, 'p1', { targetId: 'p3' });
  approve(state, 'p2', { mode: 'copy', targetId: 'p1' });
  approve(state, 'p2', { mode: 'use', targetId: 'p3' });
  state.current.adjustments.p3 = 2;
  const result = scores(state);
  assert.equal(result.p1.finalScore, 7.5);
  assert.equal(result.p2.finalScore, 6.5);
  assert.equal(result.p3.finalScore, 10, '6 original +1.5 native pair +0.5 copied pair +2 judge');
  state.current.skills.reverse();
  assert.deepEqual(Object.values(scores(state)).map(item => item.finalScore), Object.values(result).map(item => item.finalScore));
});

test('approved saved copied wolf single-target declarations retain parrot identity and remain readable', () => {
  const state = room({ p1: 17, p2: 7 });
  approve(state, 'p2', { mode: 'copy', targetId: 'p1' });
  state.current.skills.push({ id: 'saved-parrot-wolf', playerId: 'p2', roleId: 7, kind: 'use', status: 'approved', payload: { mode: 'use', copiedRoleId: 17, targetId: 'p3' } });
  state.current.combatEvents = [{ killerId: 'p2', victimId: 'p3', gameRound: 9, lethal: true }];
  assert.doesNotThrow(() => skillNotices(state));
  assert.equal(scores(state).p2.skillScore, 2);
  assert.equal(scores(state).p2.trace[0].roleId, 17);
  assert.equal(scores(state).p2.trace[0].requestId, 'saved-parrot-wolf');
});
