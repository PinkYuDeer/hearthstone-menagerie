import test from 'node:test';
import assert from 'node:assert/strict';
import { activatePassiveSkills, calcSettlement, eliminationRoundFor, requiredEliminationTimingIds, roleForSkill, validateSkillRequest, godSkillEffectState } from '../../lib/skills.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

function state(rank = 8, { roleId = 2, borrowedRoleId, roundNumber = 2 } = {}) {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}` }));
  const rankings = players.slice(1).map(player => player.id);
  if (rank) rankings.splice(rank - 1, 0, 'p1');
  else rankings.splice(0, rankings.length, ...Array(8).fill(null));
  return {
    phase: 'playing', workflowVersion: 2, roundNumber, players, rounds: [],
    god: borrowedRoleId ? { id: 'god', name: '裁判' } : undefined,
    baseScores: [9, 7, 6, 5, 4, 3, 2, 1],
    current: { picks: Object.fromEntries(players.map((player, index) => [player.id, index ? 1 : roleId])), rankings,
      god: { borrowedRoleId, boundPlayerId: 'p1', effectStartRound: roundNumber === 1 ? 9 : 1 },
      eliminationRounds: {}, skills: [], combatEvents: [], adjustments: {}, notices: [] },
  };
}

function copy(room, { god = false } = {}) {
  const request = { id: god ? 'god-copy' : 'copy', playerId: 'p1', roleId: 7, kind: 'copy', status: 'approved',
    payload: { mode: 'copy', targetId: god ? 'p1' : 'p2', copiedRoleId: 2 },
    ...(god ? { actorType: 'god', ownerId: 'god' } : {}) };
  room.current.skills.push(request);
}

const elephants = room => room.current.skills.filter(skill => skill.status === 'approved' && skill.kind !== 'copy' && roleForSkill(room, skill) === 2);
const score = room => calcSettlement(room).results.find(result => result.playerId === 'p1').skillScore;

test('elephant is registered automatically before elimination without a request or judge approval', () => {
  const room = state(0);
  assert.equal(activatePassiveSkills(room), true);
  assert.equal(elephants(room).length, 1);
  const automatic = elephants(room)[0];
  assert.equal(automatic.automatic, true);
  assert.equal(automatic.automaticReason, 'elimination_passive');
  assert.deepEqual(automatic.payload, {});
  assert.equal(activatePassiveSkills(room), false, 'repeated snapshots do not create another activation');
  assert.deepEqual(projectRoom(room, { playerId: 'p1' }).current.skillStates.p1, { status: 'unnecessary', label: '淘汰时自动生效' });
});

for (let rank = 1; rank <= 8; rank++) test(`automatic elephant uses actual place ${rank} and preserves the ranking`, () => {
  const room = state(rank), rankings = [...room.current.rankings];
  activatePassiveSkills(room);
  assert.equal(score(room), rank >= 4 ? room.baseScores[rank - 3] - room.baseScores[rank - 1] : 0);
  assert.deepEqual(room.current.rankings, rankings);
  assert.equal(postgamePreparation(room).requiredCount, 0);
  assert.equal(postgamePreparation(room).hasPostgame, false);
  assert.equal(projectRoom(room, { playerId: 'p1' }).current.skillStates.p1.label, rank >= 4 ? '已生效' : '前 3 名不生效');
});

test('automatic promotion uses the room custom base score table', () => {
  const room = state(4); room.baseScores = [12, 8, 7, 4, 3, 2, 1, 0];
  activatePassiveSkills(room);
  assert.equal(score(room), 4);
});

test('an approved elephant copy automatically grants its own passive and never waits after play', () => {
  const room = state(8, { roleId: 7 }); room.current.picks.p2 = 2; copy(room);
  room.phase = 'pregame';
  activatePassiveSkills(room, { copyRequest: room.current.skills[0] });
  assert.equal(elephants(room).filter(skill => skill.playerId === 'p1').length, 1);
  room.phase = 'playing'; activatePassiveSkills(room);
  assert.equal(score(room), 2);
  assert.equal(postgamePreparation(room).requiredCount, 0);
});

for (const gameRound of [8, 9]) test(`first-game borrowed elephant automatically respects elimination in round ${gameRound}`, () => {
  const room = state(8, { roleId: 1, borrowedRoleId: 2, roundNumber: 1 });
  room.current.eliminationRounds = { p1: gameRound, p3: 12 };
  activatePassiveSkills(room);
  assert.equal(score(room), gameRound === 8 ? 0 : 2);
  assert.equal(postgamePreparation(room).hasPostgame, false);
});

test('automatic God elephant keeps the real-timing settlement guard without a skill confirmation', () => {
  const room = state(8, { roleId: 1, borrowedRoleId: 2, roundNumber: 1 });
  room.current.eliminationRounds.p3 = 12;
  activatePassiveSkills(room);
  assert.ok(requiredEliminationTimingIds(room).includes('p1'));
  assert.throws(() => calcSettlement(room), /实际淘汰回合/);
  assert.equal(postgamePreparation(room).hasPostgame, false);
  assert.equal(projectRoom(room, { isJudge: true }).current.skillStates.god.label, '待登记淘汰回合');
  room.current.eliminationRounds.p1 = 9; activatePassiveSkills(room);
  assert.equal(score(room), 2);
});

for (const borrowedRoleId of [7, 11, 5]) test(`native elephant and God ability ${borrowedRoleId} remain independent at the round-nine boundary`, () => {
  for (const gameRound of [8, 9]) {
    const room = state(8, { borrowedRoleId, roundNumber: 1 });
    room.current.eliminationRounds = { p1: gameRound, p3: 12 };
    if (borrowedRoleId === 7) copy(room, { god: true });
    activatePassiveSkills(room);
    assert.equal(elephants(room).length, borrowedRoleId === 7 ? 2 : 1);
    assert.equal(score(room), gameRound === 8 ? 2 : borrowedRoleId === 7 ? 4 : borrowedRoleId === 11 ? 0 : 1);
  }
});

test('a top-three elephant with God bear does not need its own irrelevant elimination timing', () => {
  const room = state(3, { borrowedRoleId: 11, roundNumber: 1 });
  activatePassiveSkills(room);
  assert.deepEqual(requiredEliminationTimingIds(room), ['p3']);
  room.current.eliminationRounds.p3 = 12;
  assert.equal(score(room), 0);
});

test('clearing results and timing discards the cached automatic trigger and can reactivate once', () => {
  const room = state(8, { roleId: 1, borrowedRoleId: 2, roundNumber: 1 });
  room.current.eliminationRounds = { p1: 8, p3: 12 };
  activatePassiveSkills(room);
  const id = elephants(room)[0].id;
  assert.equal(elephants(room)[0].effectStatus, 'ineffective');
  delete room.current.eliminationRounds.p1;
  assert.equal(eliminationRoundFor(room, 'p1'), undefined, 'an automatic payload is not proof of elimination timing');
  assert.equal(godSkillEffectState(room, elephants(room)[0]).effectStatus, 'active');
  activatePassiveSkills(room);
  assert.equal(elephants(room)[0].payload.gameRound, undefined);
  assert.throws(() => calcSettlement(room), /实际淘汰回合/);
  room.current.rankings[7] = null; activatePassiveSkills(room);
  assert.equal(elephants(room)[0].payload.rank, undefined);
  room.current.rankings[7] = 'p1'; room.current.eliminationRounds.p1 = 9; activatePassiveSkills(room);
  assert.equal(elephants(room)[0].id, id);
  assert.equal(score(room), 2);
});

test('saved pending declarations upgrade automatically, and settled history remains untouched', () => {
  const room = state(8);
  const old = { id: 'saved-pending', playerId: 'p1', roleId: 2, kind: 'use', status: 'pending', payload: { rank: 4 }, replies: [{ note: '历史记录' }], judgeUpdates: [] };
  room.current.skills.push(old);
  room.rounds.push({ skills: [structuredClone(old)] });
  const history = structuredClone(room.rounds);
  activatePassiveSkills(room);
  assert.equal(old.status, 'approved'); assert.equal(old.payload.rank, 8);
  assert.equal(old.replies[0].note, '历史记录');
  assert.deepEqual(room.rounds, history);
  assert.equal(score(room), 2);
});

test('a client cannot spoof the trusted automatic normalization to declare an ineligible rank', () => {
  const room = state(1);
  assert.throws(() => validateSkillRequest(room, { playerId: 'p1', roleId: 2, automatic: true, payload: { rank: 8, automatic: true } }), /前 3 名/);
});
