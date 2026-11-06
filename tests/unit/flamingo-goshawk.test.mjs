import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID, ROLE_NAMES, FLAMINGO_KILL_REWARD, FLAMINGO_ZERO_KILL_PENALTY, validateSkillRequest, applySkill, activatePassiveSkills, runtimeSkillEffect, skillStageFor, skillNotices, calcSettlement } from '../../lib/skills.mjs';

function room(picks = {}, { godRole, roundNumber = 2 } = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  return { players, roundNumber, rounds: [], phase: 'pregame', workflowVersion: 2,
    ...(godRole ? { god: { id: 'god', name: '裁判', roleId: GOD_ROLE_ID } } : {}),
    current: { picks: Object.fromEntries(players.map(p => [p.id, picks[p.id] ?? 2])),
      rankings: players.map(p => p.id), skills: [], combatEvents: [], battleReports: [], adjustments: {},
      eliminationRounds: Object.fromEntries(players.slice(1).map(p => [p.id, 20])),
      ...(godRole ? { god: { borrowedRoleId: godRole, boundPlayerId: 'p8', effectStartRound: roundNumber === 1 ? 9 : 1, alivePlayerIds: players.map(p => p.id) } } : {}) } };
}

function declare(r, playerId, payload, { kind, god = false } = {}) {
  const request = { playerId, payload, ...(kind ? { kind } : {}), ...(god ? { actorType: 'god', ownerId: r.god.id, roleId: r.current.god.borrowedRoleId } : {}) };
  const skill = { id: `s${r.current.skills.length}`, ...request, ...validateSkillRequest(r, request), status: 'approved' };
  r.current.skills.push(skill);
  applySkill(r, skill);
  return skill;
}

const armor = (r, values = {}) => ({ initialArmorByPlayer: Object.fromEntries(r.players.map(p => [p.id, values[p.id] ?? 0])) });
const scores = r => Object.fromEntries(calcSettlement(r).results.map(result => [result.playerId, result]));
const kill = (killerId, victimId, gameRound, lethal = true) => ({ id: `${killerId}-${victimId}-${gameRound}`, killerId, victimId, gameRound, lethal });

test('flamingo is animal 25, declares before play and cannot target itself or a bear', () => {
  assert.equal(ANIMAL_ROLE_COUNT, ROLE_NAMES.length - 1);
  assert.equal(GOD_ROLE_ID, ANIMAL_ROLE_COUNT + 1);
  assert.equal(ROLE_NAMES[25], '火烈鸟');
  const r = room({ p1: 25, p4: 11 });
  for (const targetId of [undefined, 'foreign', 'p1', 'p4']) assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { targetId } }));
  const skill = declare(r, 'p1', { targetId: 'p2', reward: 100, leaked: true });
  assert.deepEqual(skill.payload, { targetId: 'p2' });
  assert.equal(skillStageFor(r, skill), 'pre');
  assert.match(skill.summary, /秘密|保密/);
  assert.deepEqual(skillNotices(r), [], 'secret target declarations never notify their target');
  assert.throws(() => declare(r, 'p1', { targetId: 'p3' }), /一次/);
});

test('flamingo only scores its secret target real kills in the active window and before game end', () => {
  const r = room({ p1: 25 });
  const skill = declare(r, 'p1', { targetId: 'p2' });
  r.current.combatEvents.push(kill('p2', 'p3', 5), kill('p2', 'p4', 8), kill('p2', 'p5', 9, false), kill('p6', 'p7', 10), kill('p2', 'p8', 21));
  const result = scores(r);
  assert.equal(result.p1.skillScore, 2 * FLAMINGO_KILL_REWARD);
  assert.equal(result.p2.skillScore, 0);
  assert.deepEqual(result.p1.trace.map(entry => entry.effectRound), [5, 8]);
  assert.ok(result.p1.trace.every(entry => entry.requestId === skill.id && entry.combatEventId && !entry.flamingoShared));
});

test('when the target kills flamingo the entire pool, including that kill, is shared', () => {
  const r = room({ p1: 25 });
  declare(r, 'p1', { targetId: 'p2' });
  r.current.combatEvents.push(kill('p2', 'p3', 5), kill('p2', 'p1', 8), kill('p2', 'p4', 10));
  const result = scores(r);
  assert.equal(result.p1.skillScore, 1.5 * FLAMINGO_KILL_REWARD);
  assert.equal(result.p2.skillScore, 1.5 * FLAMINGO_KILL_REWARD);
  assert.equal(result.p1.trace.length, 3);
  assert.ok(result.p1.trace.every(entry => entry.flamingoShared));
  assert.equal(result.p2.trace.length, 3);
  r.current.combatEvents.splice(1, 1);
  assert.equal(scores(r).p1.skillScore, 2 * FLAMINGO_KILL_REWARD);
  assert.equal(scores(r).p2.skillScore, 0, 'correcting the death restores exclusive rewards');
});

test('flamingo zero-kill penalty is separate from nonlethal damage', () => {
  const r = room({ p1: 25 });
  declare(r, 'p1', { targetId: 'p2' });
  r.current.combatEvents.push(kill('p2', 'p3', 5, false));
  assert.equal(scores(r).p1.skillScore, FLAMINGO_ZERO_KILL_PENALTY);
});

test('parrot uses flamingo with its own secret target independently of the copied owner', () => {
  const r = room({ p1: 25, p3: 7 });
  declare(r, 'p1', { targetId: 'p2' });
  declare(r, 'p3', { targetId: 'p1' }, { kind: 'copy' });
  const copied = declare(r, 'p3', { targetId: 'p4' }, { kind: 'use' });
  assert.equal(copied.payload.copiedRoleId, 25);
  r.current.combatEvents.push(kill('p2', 'p5', 6), kill('p4', 'p6', 9));
  const result = scores(r);
  assert.equal(result.p1.skillScore, FLAMINGO_KILL_REWARD);
  assert.equal(result.p3.skillScore, FLAMINGO_KILL_REWARD);
});

test('borrowed flamingo excludes first-game early kills and early self kills from sharing', () => {
  const r = room({}, { godRole: 25, roundNumber: 1 });
  const skill = declare(r, 'p8', { targetId: 'p2' }, { god: true });
  r.current.combatEvents.push(kill('p2', 'p3', 5), kill('p2', 'p8', 8), kill('p2', 'p4', 10));
  const result = scores(r);
  assert.equal(result.p8.skillScore, FLAMINGO_KILL_REWARD);
  assert.equal(result.p2.skillScore, 0);
  assert.equal(result.p8.trace[0].requestId, skill.id);
  assert.equal(result.p8.trace[0].actorType, 'god');
  r.current.combatEvents[1].gameRound = 9;
  assert.equal(scores(r).p8.skillScore, FLAMINGO_KILL_REWARD);
  assert.equal(scores(r).p2.skillScore, FLAMINGO_KILL_REWARD);
});

test('flamingo shared rewards pass through turtle and skunk score adjustments', () => {
  const r = room({ p1: 25, p2: 5, p3: 12 });
  declare(r, 'p1', { targetId: 'p2' });
  declare(r, 'p3', { targetId: 'p1' });
  r.phase = 'playing';
  activatePassiveSkills(r);
  r.current.combatEvents.push(kill('p2', 'p1', 8));
  const result = scores(r);
  assert.equal(result.p1.skillScore, -FLAMINGO_KILL_REWARD / 2);
  assert.equal(result.p2.skillScore, FLAMINGO_KILL_REWARD / 4);
  assert.equal(result.p3.skillScore, -FLAMINGO_KILL_REWARD / 4);
});

test('goshawk requires a complete immutable eight-player initial-armor map', () => {
  const r = room({ p1: 16 });
  for (const bad of [null, [], { p1: 1 }, { ...armor(r).initialArmorByPlayer, foreign: 2 }, { ...armor(r).initialArmorByPlayer, p2: -1 }, { ...armor(r).initialArmorByPlayer, p2: 1.5 }, { ...armor(r).initialArmorByPlayer, p2: 101 }]) {
    assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { initialArmorByPlayer: bad } }));
  }
  const payload = armor(r, { p1: 10, p2: '12' });
  const skill = declare(r, 'p1', { ...payload, targetId: 'p2' });
  assert.deepEqual(skill.payload, { armorBased: true, armorDirection: 'higher', initialArmorByPlayer: { ...payload.initialArmorByPlayer, p2: 12 } });
  assert.equal(skillStageFor(r, skill), 'pre');
});

test('goshawk confirms before play without armor and creates no target, notice or reflection reward', () => {
  const r = room({ p1: 16, p2: 12 });
  declare(r, 'p2', { targetId: 'p4' });
  const skill = declare(r, 'p1', {});
  assert.deepEqual(skill.payload, { armorBased: true, awaitingArmor: true, armorDirection: 'higher' });
  assert.deepEqual(skill.targetIds, []);
  assert.equal(skillStageFor(r, skill), 'pre');
  skill.executionConfirmed = true;
  const runtime = runtimeSkillEffect(r, skill);
  assert.equal(runtime.awaitingArmor, true);
  assert.deepEqual(runtime.targetIds, []);
  assert.equal(runtime.reflectionCount, 0);
  assert.deepEqual(skillNotices(r), []);
  assert.equal(scores(r).p2.skillScore, 0);
  r.phase = 'playing';
  skill.payload = armor(r, { p1: 10, p4: 15 });
  applySkill(r, skill);
  assert.equal(skill.payload.awaitingArmor, undefined);
  assert.deepEqual(runtimeSkillEffect(r, skill).targetIds, ['p1']);
  assert.equal(scores(r).p2.skillScore, 0.5);
});

test('goshawk declares its armor direction before play and keeps it when armor is registered', () => {
  const r = room({ p1: 16 });
  assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { armorDirection: 'equal' } }), /高于或低于/);
  const skill = declare(r, 'p1', { armorDirection: 'lower' });
  assert.deepEqual(skill.payload, { armorBased: true, awaitingArmor: true, armorDirection: 'lower' });
  assert.match(skill.summary ?? runtimeSkillEffect(r, skill).summary, /低于/);
  r.phase = 'playing';
  skill.payload = { ...skill.payload, ...armor(r, { p1: 10, p2: 15, p3: 10, p4: 4, p5: 12 }) };
  delete skill.payload.awaitingArmor;
  applySkill(r, skill);
  const runtime = runtimeSkillEffect(r, skill);
  // Strictly lower than the owner's 10: equal armor and higher armor stay free.
  assert.deepEqual(runtime.targetIds.sort(), ['p4', 'p6', 'p7', 'p8']);
  assert.match(runtime.summary, /严格低于该值/);
});

test('saved goshawk records without a direction keep the original higher-armor rule', () => {
  const r = room({ p1: 16 });
  r.phase = 'playing';
  const skill = declare(r, 'p1', armor(r, { p1: 5, p2: 6, p3: 4 }));
  delete skill.payload.armorDirection;
  assert.deepEqual(runtimeSkillEffect(r, skill).targetIds, ['p2']);
});

test('God goshawk can reserve its first-game declaration before binding or knowing initial armor', () => {
  const r = room({}, { godRole: 16, roundNumber: 1 });
  r.current.god.boundPlayerId = null;
  const skill = declare(r, null, {}, { god: true });
  assert.deepEqual(skill.payload, { armorBased: true, awaitingArmor: true, armorDirection: 'higher' });
  assert.equal(runtimeSkillEffect(r, skill).awaitingArmor, true);
  assert.deepEqual(runtimeSkillEffect(r, skill).targetIds, []);
  assert.deepEqual(skillNotices(r), []);
  Object.assign(r.current.god, { boundPlayerId: 'p8' });
  skill.playerId = 'p8';
  applySkill(r, skill);
  assert.equal(runtimeSkillEffect(r, skill).awaitingArmor, true);
  assert.deepEqual(runtimeSkillEffect(r, skill).targetIds, []);
  assert.deepEqual(skillNotices(r), []);
  skill.payload = armor(r, { p8: 10, p4: 15 });
  applySkill(r, skill);
  assert.deepEqual(runtimeSkillEffect(r, skill).targetIds, ['p4']);
  assert.equal(runtimeSkillEffect(r, skill).effectRound, 9);
});

test('goshawk affects every strictly higher initial-armor player and omits bear immunity', () => {
  const r = room({ p1: 16, p4: 11 });
  const skill = declare(r, 'p1', armor(r, { p1: 10, p2: 12, p3: 10, p4: 20, p5: 1, p6: 15, p7: 10 }));
  const runtime = runtimeSkillEffect(r, skill);
  assert.deepEqual(runtime.originalTargetIds, ['p2', 'p4', 'p6']);
  assert.deepEqual(runtime.targetIds, ['p2', 'p6']);
  assert.equal(runtime.reflectionCount, 0);
  assert.equal(skillNotices(r).length, 1);
  assert.deepEqual(skillNotices(r)[0].targetIds, ['p2', 'p6']);
});

test('goshawk has no notice when no initial armor is strictly higher', () => {
  const r = room({ p1: 16 });
  const skill = declare(r, 'p1', armor(r, { p1: 10, p2: 10, p3: 5 }));
  assert.deepEqual(runtimeSkillEffect(r, skill).targetIds, []);
  assert.equal(runtimeSkillEffect(r, skill).immune, false);
  assert.deepEqual(skillNotices(r), []);
});

test('goshawk retains each original reflection target when several restrictions return to the caster', () => {
  const r = room({ p1: 16, p2: 12, p3: 7 });
  const native = declare(r, 'p2', { targetId: 'p4' });
  declare(r, 'p3', { targetId: 'p2' }, { kind: 'copy' });
  const copied = declare(r, 'p3', { targetId: 'p5' }, { kind: 'use' });
  const skill = declare(r, 'p1', armor(r, { p1: 10, p4: 15, p5: 15 }));
  skill.executionConfirmed = true;
  const runtime = runtimeSkillEffect(r, skill);
  assert.deepEqual(runtime.targetIds, ['p1']);
  assert.deepEqual(runtime.restrictionReversals.map(item => [item.originalTargetId, item.targetId]), [['p4', 'p1'], ['p5', 'p1']]);
  assert.deepEqual(runtime.reflectionLayers.map(layer => layer.originalTargetId), ['p4', 'p5']);
  const result = scores(r);
  assert.equal(result.p2.skillScore, 0.5);
  assert.equal(result.p3.skillScore, 0.5);
  assert.deepEqual(result.p2.trace.map(entry => [entry.requestId, entry.originalTargetId]), [[native.id, 'p4']]);
  assert.deepEqual(result.p3.trace.map(entry => [entry.requestId, entry.originalTargetId]), [[copied.id, 'p5']]);
});

test('goshawk multiple reflection layers restore one target and give ordered backlash', () => {
  const r = room({ p1: 16, p2: 12, p3: 7 });
  declare(r, 'p2', { targetId: 'p4' });
  declare(r, 'p3', { targetId: 'p2' }, { kind: 'copy' });
  declare(r, 'p3', { targetId: 'p4' }, { kind: 'use' });
  const skill = declare(r, 'p1', armor(r, { p1: 10, p4: 15 }));
  skill.executionConfirmed = true;
  const runtime = runtimeSkillEffect(r, skill);
  assert.deepEqual(runtime.targetIds, ['p4']);
  assert.equal(runtime.restrictionReversals[0].reversed, false);
  assert.equal(scores(r).p2.skillScore, -0.5);
  assert.equal(scores(r).p3.skillScore, 0.5);
});

test('copied and borrowed goshawk compare initial armor with their actual skill subject', () => {
  const r = room({ p1: 16, p3: 7 });
  declare(r, 'p3', { targetId: 'p1' }, { kind: 'copy' });
  const copied = declare(r, 'p3', armor(r, { p1: 5, p3: 10, p4: 12 }), { kind: 'use' });
  assert.deepEqual(runtimeSkillEffect(r, copied).targetIds, ['p4']);
  const g = room({}, { godRole: 16, roundNumber: 1 });
  const borrowed = declare(g, 'p8', armor(g, { p1: 5, p3: 10, p4: 12, p8: 10 }), { god: true });
  assert.deepEqual(runtimeSkillEffect(g, borrowed).targetIds, ['p4']);
  assert.equal(runtimeSkillEffect(g, borrowed).effectRound, 9);
});

test('goshawk aggregate execution timing follows a sole round-nine reflected effect', () => {
  const r = room({ p1: 16 }, { godRole: 12, roundNumber: 1 });
  declare(r, 'p8', { targetId: 'p4' }, { god: true });
  const skill = declare(r, 'p1', armor(r, { p1: 10, p4: 15 }));
  skill.executionConfirmed = true;
  const runtime = runtimeSkillEffect(r, skill);
  assert.deepEqual(runtime.targetIds, ['p1']);
  assert.equal(runtime.effectRound, 9);
  assert.equal(runtime.effectiveFromRound, 9);
  assert.equal(runtime.executionEffects[0].effectRound, 9);
  assert.equal(runtime.restrictionReversals[0].effectRound, 9);
  assert.equal(scores(r).p8.trace[0].effectRound, 9, 'reflection reward keeps the individual target timing');
});

test('goshawk retains separate execution windows when only one of multiple targets has a late reflection', () => {
  const r = room({ p1: 16 }, { godRole: 12, roundNumber: 1 });
  declare(r, 'p8', { targetId: 'p4' }, { god: true });
  const skill = declare(r, 'p1', armor(r, { p1: 10, p4: 15, p5: 15 }));
  const runtime = runtimeSkillEffect(r, skill);
  assert.deepEqual(runtime.targetIds, ['p1', 'p5']);
  assert.equal(runtime.effectiveFromRound, 1);
  assert.deepEqual(runtime.executionEffects.map(effect => [effect.originalTargetId, effect.effectRound]), [['p4', 9], ['p5', 1]]);
  assert.match(runtime.summary, /第 9 回合前仍按原声明执行/);
});

test('goshawk redirected entirely onto a bear-protected subject is immune and ineffective', () => {
  const r = room({ p8: 11, p2: 12 }, { godRole: 16 });
  declare(r, 'p2', { targetId: 'p4' });
  const skill = declare(r, 'p8', armor(r, { p8: 10, p4: 15 }), { god: true });
  const runtime = runtimeSkillEffect(r, skill);
  assert.deepEqual(runtime.targetIds, []);
  assert.equal(runtime.immune, true);
  assert.equal(runtime.ineffective, true);
  assert.deepEqual(skillNotices(r), []);
});

test('goshawk legacy saved directed declarations remain compatible', () => {
  const r = room({ p1: 16 });
  const skill = declare(r, 'p1', { targetId: 'p2' });
  assert.deepEqual(skill.payload, { targetId: 'p2' });
  assert.deepEqual(runtimeSkillEffect(r, skill).targetIds, ['p2']);
});
