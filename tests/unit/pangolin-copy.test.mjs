import test from 'node:test';
import assert from 'node:assert/strict';
import { roleIdForAnimal } from '../../lib/animal-keys.mjs';
import { activatePassiveSkills, applySkill, runtimeSkillEffect, skillNotices, validateSkillRequest } from '../../lib/skills.mjs';

const PANGOLIN = roleIdForAnimal('pangolin');
const PARROT = roleIdForAnimal('parrot');

function setup() {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  return { players, roundNumber: 2, rounds: [], phase: 'pregame', workflowVersion: 2,
    current: { picks: Object.fromEntries(players.map(p => [p.id, p.id === 'p1' ? PANGOLIN : p.id === 'p2' ? PARROT : roleIdForAnimal('cat')])),
      rankings: players.map(p => p.id), skills: [], combatEvents: [], adjustments: {}, eliminationRounds: {} } };
}

function declare(room, playerId, payload, kind) {
  const request = { id: `s${room.current.skills.length}`, playerId, payload, ...(kind ? { kind } : {}) };
  Object.assign(request, validateSkillRequest(room, request), { status: 'approved' });
  room.current.skills.push(request);
  applySkill(room, request);
  return request;
}

function enter(room) {
  activatePassiveSkills(room, { enteringGame: true });
  for (const skill of room.current.skills) skill.status = 'approved';
  return room.current.skills.filter(skill => skill.kind !== 'copy' && ['p1', 'p2'].includes(skill.playerId));
}

test('copied pangolin: both abilities exempt both holders and notify only the six other players', () => {
  const room = setup();
  declare(room, 'p2', { mode: 'copy', targetId: 'p1' }, 'copy');
  const abilities = enter(room);
  assert.equal(abilities.length, 2);
  for (const skill of abilities) {
    assert.deepEqual(runtimeSkillEffect(room, skill).targetIds, room.players.slice(2).map(p => p.id));
    const notice = skillNotices(room).find(item => item.requestId === skill.id);
    assert.deepEqual(notice.targetIds, room.players.slice(2).map(p => p.id));
  }
});

test('withdrawn copy and its historical automatic use do not exempt the parrot', () => {
  const room = setup();
  const copy = declare(room, 'p2', { mode: 'copy', targetId: 'p1' }, 'copy');
  const [native] = enter(room).filter(s => s.playerId === 'p1');
  copy.status = 'rejected';
  for (const skill of room.current.skills.filter(s => s.playerId === 'p2')) skill.status = 'rejected';
  assert.ok(runtimeSkillEffect(room, native).targetIds.includes('p2'));
});

test('reflection on either holder restricts that holder under both abilities; even layers restore exemption', () => {
  for (const targetId of ['p1', 'p2']) for (const layers of [1, 2]) {
    const room = setup();
    room.current.picks.p3 = roleIdForAnimal('skunk');
    room.current.picks.p4 = roleIdForAnimal('skunk');
    declare(room, 'p2', { mode: 'copy', targetId: 'p1' }, 'copy');
    for (let i = 0; i < layers; i++) declare(room, `p${i + 3}`, { targetId });
    for (const skill of enter(room)) {
      const effect = runtimeSkillEffect(room, skill);
      assert.equal(effect.targetIds.includes(targetId), layers === 1);
      assert.equal(effect.targetIds.includes(targetId === 'p1' ? 'p2' : 'p1'), false);
      if (layers === 1) {
        assert.match(effect.summary, new RegExp(`选手${targetId.slice(1)}.*本人也不得将随从上场`));
        assert.doesNotMatch(effect.summary, /必须将随从上场/);
      }
    }
  }
});

test('God holders only join the opening exemption when their skill is effective in rounds one and two', () => {
  for (const roundNumber of [1, 2]) {
    const room = setup();
    room.roundNumber = roundNumber;
    room.god = { id: 'judge', name: '裁判' };
    room.current.picks.p2 = roleIdForAnimal('cat');
    room.current.god = { borrowedRoleId: PARROT, boundPlayerId: 'p4', effectStartRound: roundNumber === 1 ? 9 : 1 };
    room.current.skills.push(
      { id: 'god-copy', actorType: 'god', ownerId: 'judge', playerId: 'p4', roleId: PARROT,
        kind: 'copy', payload: { mode: 'copy', targetId: 'p1', copiedRoleId: PANGOLIN }, status: 'approved' },
      { id: 'god-pangolin', actorType: 'god', ownerId: 'judge', playerId: 'p4', roleId: PARROT,
        kind: 'use', payload: { mode: 'use', copiedRoleId: PANGOLIN }, status: 'approved' });
    const native = enter(room).find(s => s.playerId === 'p1');
    assert.equal(runtimeSkillEffect(room, native).targetIds.includes('p4'), roundNumber === 1);
  }
});
