import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID, ROLE_NAMES, LARK_SCORES, validateSkillRequest, applySkill, activatePassiveSkills, skillStageFor, skillNotices, calcSettlement } from '../../lib/skills.mjs';

const LARK = 29;

function room(picks = {}, rankings = null) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  return { players, roundNumber: 2, rounds: [], phase: 'pregame', workflowVersion: 2,
    current: { picks: Object.fromEntries(players.map(p => [p.id, picks[p.id] ?? 2])),
      rankings: rankings ?? players.map(p => p.id), skills: [], combatEvents: [], battleReports: [], adjustments: {},
      eliminationRounds: Object.fromEntries(players.slice(1).map(p => [p.id, 20])) } };
}

function declare(r, playerId, payload) {
  const request = { playerId, payload };
  const skill = { id: `s${r.current.skills.length}`, ...request, ...validateSkillRequest(r, request), status: 'approved' };
  r.current.skills.push(skill);
  applySkill(r, skill);
  return skill;
}

const scores = r => Object.fromEntries(calcSettlement(r).results.map(result => [result.playerId, result.skillScore]));
const ranked = order => order.map(n => `p${n}`);

test('lark is animal 29, declared before play, and God moves after it', () => {
  assert.equal(ROLE_NAMES[LARK], '百灵鸟');
  assert.ok(ANIMAL_ROLE_COUNT >= LARK);
  assert.equal(GOD_ROLE_ID, ANIMAL_ROLE_COUNT + 1);
  const r = room({ p1: LARK });
  const skill = declare(r, 'p1', { targetId: 'p2' });
  assert.equal(skillStageFor(r, skill), 'pre');
  assert.match(skill.summary, /保密/);
});

test('lark must sing for another player who is not protected by the bear', () => {
  const r = room({ p1: LARK, p3: 11 });
  assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { targetId: 'p1' } }), /另一名选手/);
  activatePassiveSkills(r, { enteringGame: true });
  assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { targetId: 'p3' } }), /巨型/);
});

test('lark scores both players by their final top-four or bottom-four placement', () => {
  const cases = [
    ['bothTop', ranked([1, 2, 3, 4, 5, 6, 7, 8])],
    ['sourceTop', ranked([1, 3, 4, 5, 2, 6, 7, 8])],
    ['targetTop', ranked([2, 3, 4, 5, 1, 6, 7, 8])],
    ['bothBottom', ranked([3, 4, 5, 6, 1, 2, 7, 8])],
  ];
  for (const [key, rankings] of cases) {
    const r = room({ p1: LARK }, rankings);
    declare(r, 'p1', { targetId: 'p2' });
    const result = scores(r);
    assert.deepEqual([result.p1, result.p2], LARK_SCORES[key], key);
    assert.ok(['p3', 'p4', 'p5', 'p6', 'p7', 'p8'].every(id => result[id] === 0), key);
  }
  assert.deepEqual(LARK_SCORES, { bothTop: [1.5, 2], targetTop: [1, -1], bothBottom: [-1, -1.5], sourceTop: [-0.5, 0.5] });
});

test('skunk reverses only the protected recipient and takes half; turtle halves a target bonus', () => {
  const reflected = room({ p1: LARK, p3: 12 });
  declare(reflected, 'p3', { targetId: 'p1' });
  declare(reflected, 'p1', { targetId: 'p2' });
  const a = scores(reflected);
  assert.equal(a.p1, -1.5);
  assert.equal(a.p2, 2);
  assert.equal(a.p3, -0.75);

  const turtle = room({ p1: LARK, p2: 5 });
  activatePassiveSkills(turtle, { enteringGame: true });
  declare(turtle, 'p1', { targetId: 'p2' });
  const b = scores(turtle);
  assert.equal(b.p1, 1.5);
  assert.equal(b.p2, 1);
});

test('the singing target stays secret: no notice reaches the target before settlement', () => {
  const r = room({ p1: LARK });
  declare(r, 'p1', { targetId: 'p2' });
  assert.ok(skillNotices(r).every(notice => !(notice.targetIds ?? []).includes('p2')));
});
