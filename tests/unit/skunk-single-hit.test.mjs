import { GOD_ROLE_ID } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSkillRequest, applySkill, calcSettlement, assertSkillPhase, activatePassiveSkills, isArmorSkill, PASSIVE_ROLE_IDS } from '../../lib/skills.mjs';

function room(picks = {}) {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}`, number: index + 1 }));
  return { workflowVersion: 2, phase: 'pregame', players, roundNumber: 1, rounds: [], settings: { skunkDamageMode: 'cumulative' }, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: { picks: Object.fromEntries(players.map((player, index) => [player.id, picks[player.id] ?? index + 1])), rankings: players.map(player => player.id), skills: [], damageReports: [], combatEvents: [], adjustments: {}, eliminationRounds: { p2: 18, p3: 17, p4: 16, p5: 15, p6: 14, p7: 13, p8: 21 } } };
}

function addGod(state, borrowedRoleId, roundNumber = 1) {
  state.roundNumber = roundNumber;
  state.god = { id: 'god-room', name: '反甲裁判', roleId: GOD_ROLE_ID };
  state.current.god = { borrowedRoleId, boundPlayerId: 'p4', effectStartRound: roundNumber === 1 ? 9 : 1, alivePlayerIds: state.players.map(player => player.id) };
  for (const [id, roleId] of Object.entries(state.current.picks)) if (roleId === borrowedRoleId) state.current.picks[id] = 20;
  return state;
}

function approve(state, playerId, payload = {}, god = false) {
  const request = { id: `s-${state.current.skills.length}`, playerId, payload, ...(god ? { actorType: 'god', ownerId: state.god.id, roleId: state.current.god.borrowedRoleId } : {}) };
  Object.assign(request, validateSkillRequest(state, request), { status: 'approved' });
  assertSkillPhase(state, request);
  state.current.skills.push(request);
  applySkill(state, request);
  return request;
}

function report(state, skill, entries = [], options = {}) {
  const value = { id: `r-${state.current.damageReports.length}`, playerId: skill.playerId, skillRequestId: skill.id, status: 'approved', noTrigger: false, entries, ...options };
  state.current.damageReports.push(value);
  return value;
}

function hit(killerId, gameRound = null, damage = null) {
  return { outcome: 'loss', killerId, gameRound, damage };
}

function scores(state) {
  return Object.fromEntries(calcSettlement(state).results.map(result => [result.playerId, result]));
}

test('all versions ignore cumulative settings and require a single hit of at least ten damage', () => {
  for (const workflowVersion of [1, 2]) {
    for (const setting of ['cumulative', 'single', undefined]) {
      const state = room({ p1: 21 });
      state.workflowVersion = workflowVersion;
      state.settings.skunkDamageMode = setting;
      approve(state, 'p1');
      state.current.combatEvents = [
        { killerId: 'p2', victimId: 'p1', gameRound: 1, damage: 6, lethal: false },
        { killerId: 'p2', victimId: 'p1', gameRound: 2, damage: 4, lethal: false },
        { killerId: 'p3', victimId: 'p1', gameRound: 2, damage: 10, lethal: false },
        { killerId: 'p3', victimId: 'p1', gameRound: 3, damage: 20, lethal: false },
        { killerId: 'p4', victimId: 'p5', gameRound: 3, damage: 20, lethal: false },
      ];
      const result = scores(state);
      assert.equal(result.p2.skillScore, 0);
      assert.equal(result.p3.skillScore, -1);
      assert.equal(result.p3.trace.length, 1);
      assert.equal(result.p4.skillScore, 0);
    }
  }
});

test('approved source reports score blank optional fields directly without generating combat events', () => {
  const state = room({ p1: 21 });
  const skill = approve(state, 'p1');
  assert.match(skill.summary, /单回合.*≥10/);
  assert.match(skill.summary, /回合和血量可空/);
  report(state, skill, [hit('p2')]);
  report(state, skill, [hit('p2', 3, 10), hit('p3', 100, 12)]);
  report(state, skill, [], { noTrigger: true });
  report(state, skill, [hit('p4')], { status: 'pending' });
  report(state, skill, [hit('p5')], { status: 'rejected' });
  report(state, skill, [hit('p7')], { playerId: 'p6' });
  report(state, skill, [hit('p8')], { skillRequestId: 'different-skill' });
  const result = scores(state);
  assert.equal(result.p2.skillScore, -1, 'repeated confirmed sources count once per skill');
  assert.equal(result.p3.skillScore, -1);
  for (const id of ['p4', 'p5', 'p6', 'p7', 'p8']) assert.equal(result[id].skillScore, 0);
  assert.deepEqual(state.current.combatEvents, []);
});

test('legacy approved reports stay compatible but separate sub-ten losses and wins never accumulate', () => {
  const state = room({ p1: 21 });
  const skill = approve(state, 'p1');
  const legacy = report(state, skill, [
    hit('p2', 3, 6), hit('p2', 4, 4), hit('p3', 5, 10),
    { outcome: 'win', killerId: 'p4', gameRound: 6, damage: 20 },
    { outcome: 'tie', killerId: 'p5', gameRound: 7, damage: null },
  ]);
  delete legacy.skillRequestId;
  const original = structuredClone(state.current.damageReports);
  const result = scores(state);
  assert.equal(result.p2.skillScore, 0);
  assert.equal(result.p3.skillScore, -1);
  assert.equal(result.p4.skillScore, 0);
  assert.equal(result.p5.skillScore, 0);
  assert.deepEqual(state.current.damageReports, original, 'settlement does not rewrite saved reports');
  assert.deepEqual(state.current.combatEvents, []);
});

test('an approved no-trigger report is a valid zero-score settlement', () => {
  const state = room({ p1: 21 });
  const skill = approve(state, 'p1');
  report(state, skill, [], { noTrigger: true });
  const result = scores(state);
  assert.ok(Object.values(result).every(item => item.skillScore === 0));
  assert.match(result.p1.note, /本项不触发/);
});

test('ordinary and copied skunks charge the same source once per independent ability', () => {
  const state = room({ p1: 21, p3: 7 });
  const ordinary = approve(state, 'p1');
  approve(state, 'p3', { mode: 'copy', targetId: 'p1' });
  const copied = approve(state, 'p3', { mode: 'use' });
  report(state, ordinary, [hit('p2')]);
  report(state, ordinary, [hit('p2', 4, 15)]);
  report(state, copied, [hit('p2', null, 10)]);
  report(state, copied, [hit('p2', 6, 25)]);
  const result = scores(state).p2;
  assert.equal(result.skillScore, -2);
  assert.deepEqual(new Set(result.trace.map(item => item.requestId)), new Set([ordinary.id, copied.id]));
  assert.deepEqual(new Set(result.trace.map(item => item.sourceId)), new Set(['p1', 'p3']));
});

test('same-host ordinary and God-copied skunks use their own report IDs and independently deduct', () => {
  const state = addGod(room({ p4: 21 }), 7);
  const ordinary = approve(state, 'p4');
  approve(state, 'p4', { mode: 'copy', targetId: 'p4' }, true);
  const god = approve(state, 'p4', { mode: 'use' }, true);
  report(state, ordinary, [hit('p2', 8, 10), hit('p3', 10, 10)]);
  report(state, god, [hit('p2'), hit('p5', 9, 10), hit('p6', 8, 10)]);
  const result = scores(state);
  assert.equal(result.p2.skillScore, -2, 'the two abilities may each charge the same attacker once');
  assert.equal(result.p3.skillScore, -1);
  assert.equal(result.p3.trace[0].requestId, ordinary.id);
  assert.equal(result.p5.skillScore, -1);
  assert.equal(result.p5.trace[0].requestId, god.id);
  assert.equal(result.p5.trace[0].actorType, 'god');
  assert.equal(result.p6.skillScore, 0, 'explicit round-eight God sources never apply');
  assert.deepEqual(state.current.combatEvents, []);
});

test('first-game God accepts confirmed blank timing, excludes early sources, and ignores legacy accumulation', () => {
  const state = addGod(room(), 21);
  const god = approve(state, 'p4', {}, true);
  report(state, god, [hit('p2', 8, 10), hit('p3', 9, 10)]);
  report(state, god, [hit('p2')]);
  const legacy = report(state, god, [hit('p5', 9, 9), hit('p5', 10, 1)]);
  delete legacy.skillRequestId;
  state.current.combatEvents = [
    { killerId: 'p6', victimId: 'p4', gameRound: 8, damage: 20, lethal: false },
    { killerId: 'p7', victimId: 'p4', gameRound: 9, damage: 10, lethal: false },
  ];
  const result = scores(state);
  assert.equal(result.p2.skillScore, -1);
  assert.equal(result.p3.skillScore, -1);
  assert.equal(result.p5.skillScore, 0);
  assert.equal(result.p6.skillScore, 0);
  assert.equal(result.p7.skillScore, -1);
  state.current.eliminationRounds.p2 = 8;
  assert.ok(Object.values(scores(state)).every(item => item.skillScore === 0), 'blank timing cannot activate a God ability in a game that ended before round nine');
});

test('God skunk in later games includes round-one sources', () => {
  const state = addGod(room(), 21, 2);
  const god = approve(state, 'p4', {}, true);
  report(state, god, [hit('p2', 1, 10)]);
  assert.equal(scores(state).p2.skillScore, -1);
});

test('bear immunity applies to approved sources and does not erase a known early trigger', () => {
  const ordinary = room({ p1: 21, p2: 11 });
  const skill = approve(ordinary, 'p1');
  approve(ordinary, 'p2');
  report(ordinary, skill, [hit('p2')]);
  assert.equal(scores(ordinary).p2.skillScore, 0);
  assert.equal(scores(ordinary).p2.trace[0].immune, true);

  const state = addGod(room({ p1: 21 }), 11);
  const skunk = approve(state, 'p1');
  approve(state, 'p4', {}, true);
  report(state, skunk, [hit('p4', 8, 10)]);
  report(state, skunk, [hit('p4', 9, 15)]);
  assert.equal(scores(state).p4.skillScore, -1, 'the earliest qualifying hit occurred before God immunity');
  state.current.damageReports.shift();
  assert.equal(scores(state).p4.skillScore, 0);
  assert.equal(scores(state).p4.trace[0].immune, true);
});

test('new hedgehog automatically inherits armor while the reworked skunk requires a pregame target', () => {
  const state = room({ p1: 21, p2: 12 });
  activatePassiveSkills(state, { enteringGame: true });
  const hedgehog = state.current.skills.find(skill => skill.playerId === 'p1');
  assert.equal(hedgehog.roleId, 21);
  assert.equal(hedgehog.status, 'approved');
  assert.equal(hedgehog.automatic, true);
  assert.equal(isArmorSkill(state, hedgehog), true);
  assert.ok(PASSIVE_ROLE_IDS.includes(21));
  assert.ok(!PASSIVE_ROLE_IDS.includes(12));
  assert.equal(state.current.skills.some(skill => skill.playerId === 'p2'), false);
  assert.throws(() => validateSkillRequest(state, { playerId: 'p2', payload: {} }), /目标选手不存在/);
  report(state, hedgehog, [hit('p3', 3, 10)]);
  assert.equal(scores(state).p3.skillScore, -1);
});

test('immutable approved old role-twelve armor records remain readable without changing into reflection', () => {
  const state = room({ p1: 12 });
  const old = { id: 'saved-old-skunk', playerId: 'p1', roleId: 12, kind: 'use', payload: {}, status: 'approved' };
  state.current.skills.push(old);
  const original = structuredClone(state);
  assert.equal(isArmorSkill(state, old), true);
  report(state, old, [hit('p2', 3, 10)]);
  const expectedReport = structuredClone(state.current.damageReports);
  const result = scores(state);
  assert.equal(result.p2.skillScore, -1);
  assert.match(result.p2.note, /臭鼬·反甲/);
  assert.deepEqual(state.current.skills, original.current.skills, 'settlement does not rewrite the saved role or payload');
  assert.deepEqual(state.current.damageReports, expectedReport);
  assert.doesNotThrow(() => applySkill(state, old));
  assert.equal(old.payload.targetId, undefined);
});

test('an old approved parrot armor declaration remains historical armor after role twelve is reworked', () => {
  const state = room({ p1: 12, p3: 7 });
  const copy = { id: 'saved-copy', playerId: 'p3', roleId: 7, kind: 'copy', payload: { mode: 'copy', targetId: 'p1', copiedRoleId: 12 }, status: 'approved' };
  const old = { id: 'saved-old-copy-use', playerId: 'p3', roleId: 7, kind: 'use', payload: { mode: 'use', copiedRoleId: 12 }, status: 'approved' };
  state.current.skills.push(copy, old);
  assert.equal(isArmorSkill(state, old), true);
  report(state, old, [hit('p2')]);
  assert.equal(scores(state).p2.skillScore, -1);
  assert.throws(() => validateSkillRequest(state, { playerId: 'p1', payload: {} }), /目标选手不存在/);
});
