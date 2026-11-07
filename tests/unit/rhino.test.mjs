import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_NAMES, validateSkillRequest, applySkill, activatePassiveSkills, runtimeSkillEffect, skillStageFor, calcSettlement, REFLECTABLE_EXECUTION_ROLE_IDS } from '../../lib/skills.mjs';
import { roleIdForAnimal } from '../../lib/animal-keys.mjs';

const RHINO = roleIdForAnimal('rhino');

function room(picks = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  return { players, roundNumber: 2, rounds: [], phase: 'pregame', workflowVersion: 2,
    current: { picks: Object.fromEntries(players.map(p => [p.id, picks[p.id] ?? 8])),
      rankings: players.map(p => p.id), skills: [], combatEvents: [], battleReports: [], adjustments: {},
      eliminationRounds: Object.fromEntries(players.slice(1).map(p => [p.id, 20])) } };
}

function declare(r, playerId, payload, kind) {
  const request = { playerId, payload, ...(kind ? { kind } : {}) };
  const skill = { id: `s${r.current.skills.length}`, ...request, ...validateSkillRequest(r, request), status: 'approved' };
  r.current.skills.push(skill);
  applySkill(r, skill);
  return skill;
}

function enter(r) {
  activatePassiveSkills(r, { enteringGame: true });
  for (const skill of r.current.skills) {
    skill.status = 'approved';
    skill.executionConfirmed = true;
  }
  return r.current.skills.find(skill => Number(skill.roleId) === RHINO);
}

const others = (...ids) => ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'].filter(id => !ids.includes(id));

test('rhino is animal 30 and enters the game as a whole-game field restriction', () => {
  assert.equal(RHINO, 30);
  assert.equal(ROLE_NAMES[RHINO], '犀牛');
  assert.ok(REFLECTABLE_EXECUTION_ROLE_IDS.includes(RHINO));
  const r = room({ p1: RHINO });
  const skill = enter(r);
  assert.ok(skill, 'entering the game registers the rhino automatically');
  assert.equal(skillStageFor(r, skill), 'pre');
  const effect = runtimeSkillEffect(r, skill);
  assert.deepEqual(effect.targetIds, others('p1'));
  assert.equal(effect.effectRound, 1);
  assert.match(effect.summary, /不能增加护甲/);
});

test('bear-protected players are not restricted', () => {
  const r = room({ p1: RHINO, p3: 11 });
  const skill = enter(r);
  assert.deepEqual(runtimeSkillEffect(r, skill).targetIds, others('p1', 'p3'));
});

test('skunk frees a restricted player, or restricts the rhino itself, each worth +0.5', () => {
  const freed = room({ p1: RHINO, p2: 12 });
  declare(freed, 'p2', { targetId: 'p4' });
  const a = runtimeSkillEffect(freed, enter(freed));
  assert.deepEqual(a.targetIds, others('p1', 'p4'));
  assert.equal(a.reflectionCount, 1);
  assert.equal(calcSettlement(freed).results.find(result => result.playerId === 'p2').skillScore, 0.5);

  const joined = room({ p1: RHINO, p2: 12 });
  declare(joined, 'p2', { targetId: 'p1' });
  const b = runtimeSkillEffect(joined, enter(joined));
  assert.deepEqual([...b.targetIds].sort(), ['p1', ...others('p1')].sort());
  assert.match(b.summary, /本人也不能叠甲/);
  assert.equal(calcSettlement(joined).results.find(result => result.playerId === 'p2').skillScore, 0.5);
});

test('a parrot copying the rhino leaves both holders free to gain armor', () => {
  const r = room({ p1: RHINO, p2: 7 });
  declare(r, 'p2', { mode: 'copy', targetId: 'p1' }, 'copy');
  const native = enter(r);
  const copied = r.current.skills.find(skill => skill.playerId === 'p2' && skill.kind !== 'copy');
  assert.ok(copied, 'the copied passive is registered for the parrot');
  assert.deepEqual(runtimeSkillEffect(r, native).targetIds, others('p1', 'p2'));
  assert.deepEqual(runtimeSkillEffect(r, copied).targetIds, others('p1', 'p2'));
});

test('the restriction itself never creates an animal skill score', () => {
  const r = room({ p1: RHINO });
  enter(r);
  assert.ok(calcSettlement(r).results.every(result => result.skillScore === 0));
});
