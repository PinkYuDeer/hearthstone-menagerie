import test from 'node:test';
import assert from 'node:assert/strict';
import { projectRoom } from '../../lib/visibility.mjs';
import { calcSettlement } from '../../lib/skills.mjs';

function fixture() {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}`, number: index + 1 }));
  return {
    workflowVersion: 2, phase: 'pregame', roundNumber: 1, rounds: [], players,
    baseScores: [9, 7, 6, 5, 4, 3, 2, 1],
    current: {
      picks: { p1: 19, p2: 7, p3: 1, p4: 6, p5: 8, p6: 9, p7: 11, p8: 20 },
      rankings: players.map(player => player.id), skills: [], combatEvents: [], adjustments: {},
      eliminationRounds: { p2: 20, p3: 19, p4: 18, p5: 17, p6: 16, p7: 15, p8: 14 },
    },
  };
}

const nativeUse = (targetId = 'p3') => ({ id: 'duck-use', playerId: 'p1', roleId: 19, kind: 'use', status: 'approved', payload: { targetId } });
const copiedRequests = () => [
  { id: 'copy-duck', playerId: 'p2', roleId: 7, kind: 'copy', status: 'approved', payload: { targetId: 'p1', copiedRoleId: 19 } },
  { id: 'copied-duck-use', playerId: 'p2', roleId: 7, kind: 'use', status: 'approved', payload: { targetId: 'p4', copiedRoleId: 19 } },
];
const bindings = (room, viewer = {}) => projectRoom(room, viewer).current.duckBindings;
const nativePair = { playerIds: ['p1', 'p3'] };
const copiedPair = { playerIds: ['p2', 'p4'] };

function advance(room) {
  room.rounds.push({ ...structuredClone(room.current), number: room.roundNumber, confirmedAt: '2026-10-05T00:00:00.000Z' });
  room.roundNumber++;
  room.current = {
    // Every animal and all declarations may change in the new game.
    picks: { p1: 1, p2: 2, p3: 3, p4: 4, p5: 5, p6: 6, p7: 8, p8: 9 },
    rankings: room.players.map(player => player.id), skills: [], combatEvents: [], adjustments: {},
  };
  room.phase = 'ban';
  return room;
}

test('native and copied duck bind their chosen participants immediately after approval, not merely after copying', () => {
  const room = fixture();
  const native = { ...nativeUse(), status: 'pending' };
  const [copy, use] = copiedRequests();
  room.current.skills = [native, copy];
  assert.deepEqual(bindings(room, { isJudge: true }), []);
  native.status = 'approved';
  assert.deepEqual(bindings(room, { playerId: 'p3' }), [nativePair]);
  assert.deepEqual(bindings(room, { playerId: 'p2' }), []);
  room.current.skills.push({ ...use, status: 'pending' });
  assert.deepEqual(bindings(room, { playerId: 'p4' }), []);
  room.current.skills.at(-1).status = 'approved';
  assert.deepEqual(bindings(room, { playerId: 'p4' }), [copiedPair]);
  assert.deepEqual(bindings(room, { playerId: 'p2' }), [copiedPair]);
  assert.deepEqual(bindings(room, { playerId: 'p1' }), [nativePair], 'the original duck is not the copied skill subject');
  assert.deepEqual(bindings(room, { isJudge: true }), [nativePair, copiedPair]);
  assert.deepEqual(bindings(room, { playerId: 'p5' }), []);
});

test('confirmed native and copied relationships expire as soon as the round is settled', () => {
  const room = fixture();
  room.current.skills = [nativeUse(), ...copiedRequests()];
  advance(room);
  const previous = structuredClone(room.rounds[0]);
  for (const phase of ['ban', 'draw', 'pick', 'pregame', 'playing', 'postgame', 'settlement', 'finished']) {
    room.phase = phase;
    for (const viewer of [{}, { isJudge: true }, { playerId: 'p5' }]) assert.deepEqual(bindings(room, viewer), [], phase);
  }
  assert.deepEqual(room.rounds[0], previous, 'projection does not modify settled skill history');
  room.roundNumber = 3;
  room.phase = 'playing';
  assert.deepEqual(bindings(room, { isJudge: true }), [], 'older than the immediately preceding game is not carried');
});

test('an unconfirmed previous game, rejected or ineffective declaration, and a copied ability without approval never carry a pairing', () => {
  for (const previousSkills of [
    [{ ...nativeUse(), status: 'pending' }],
    [{ ...nativeUse(), status: 'rejected', withdrawnAt: '2026-10-05T00:00:00.000Z' }],
    [{ ...nativeUse(), effectStatus: 'ineffective' }],
    [{ ...nativeUse(), executionStatus: 'missed_window' }],
    [copiedRequests()[1]],
    [{ ...copiedRequests()[0], status: 'rejected' }, copiedRequests()[1]],
  ]) {
    const room = fixture(); room.current.skills = previousSkills; advance(room);
    assert.deepEqual(bindings(room, { isJudge: true }), []);
  }
  const room = fixture(); room.current.skills = [nativeUse()]; advance(room);
  delete room.rounds[0].confirmedAt;
  assert.deepEqual(bindings(room, { isJudge: true }), []);
});

test('current private pairings and withdrawals coexist safely with an already-public previous pairing', () => {
  const room = fixture(); room.current.skills = [nativeUse()]; advance(room);
  room.phase = 'pregame'; room.current.picks.p2 = 19;
  const current = { ...nativeUse('p5'), id: 'new-duck', playerId: 'p2' };
  room.current.skills = [current];
  const newPair = { playerIds: ['p2', 'p5'] };
  assert.deepEqual(bindings(room, { playerId: 'p5' }), [newPair]);
  assert.deepEqual(bindings(room, { playerId: 'p6' }), [], 'a previous source that picked another animal is no longer shown');
  current.status = 'rejected'; current.withdrawnAt = '2026-10-05T00:00:00.000Z';
  assert.deepEqual(bindings(room, { isJudge: true }), [], 'withdrawing this game leaves no previous-round visual relationship');
  room.phase = 'settlement';
  assert.deepEqual(bindings(room, { isJudge: true }), []);
});

test('a new duck source replaces a previous duck relationship on the same target', () => {
  const room = fixture(); room.current.skills = [nativeUse()]; advance(room);
  room.phase = 'playing';
  room.current.picks = { p1: 11, p2: 19, p3: 1, p4: 6, p5: 8, p6: 9, p7: 11, p8: 20 };
  const current = { id: 'second-duck', playerId: 'p2', roleId: 19, kind: 'use', status: 'approved', payload: { targetId: 'p3' } };
  room.current.skills = [current];
  assert.deepEqual(bindings(room, { playerId: 'p1' }), []);
  assert.deepEqual(bindings(room, { playerId: 'p3' }), [{ playerIds: ['p2', 'p3'] }]);
  assert.deepEqual(bindings(room, { isJudge: true }), [{ playerIds: ['p2', 'p3'] }]);
});

test('a parrot copied duck also replaces the previous source while keeping both current bindings', () => {
  const room = fixture(); room.current.skills = [nativeUse()]; advance(room);
  room.phase = 'playing';
  room.current.picks = { p1: 11, p2: 19, p3: 1, p4: 7, p5: 8, p6: 9, p7: 11, p8: 20 };
  const native = { id: 'second-duck', playerId: 'p2', roleId: 19, kind: 'use', status: 'approved', payload: { targetId: 'p3' } };
  const copy = { id: 'parrot-copy', playerId: 'p4', roleId: 7, kind: 'copy', status: 'approved', payload: { targetId: 'p2', copiedRoleId: 19 } };
  const copiedUse = { id: 'parrot-duck-use', playerId: 'p4', roleId: 7, kind: 'use', status: 'approved', payload: { targetId: 'p3', copiedRoleId: 19 } };
  room.current.skills = [native, copy, copiedUse];
  assert.deepEqual(bindings(room, { playerId: 'p1' }), []);
  assert.deepEqual(bindings(room, { playerId: 'p4' }), [{ playerIds: ['p4', 'p3'] }]);
  assert.deepEqual(bindings(room, { isJudge: true }), [{ playerIds: ['p2', 'p3'] }, { playerIds: ['p4', 'p3'] }]);
});

test('a repeated adjacent pairing produces one visual hint and only the current pairing survives settlement', () => {
  const room = fixture(); room.current.skills = [nativeUse()]; advance(room);
  room.phase = 'playing'; room.current.picks.p1 = 19; room.current.skills = [nativeUse()];
  assert.deepEqual(bindings(room, { isJudge: true }), [nativePair]);
  room.phase = 'settlement';
  assert.deepEqual(bindings(room), [nativePair]);
});

test('historical God copied duck uses its saved host, copy and first-game timing rather than the new game context', () => {
  const room = fixture(); room.god = { id: 'god-seat', name: '上帝' };
  room.current.god = { borrowedRoleId: 7, boundPlayerId: 'p5', effectStartRound: 9 };
  room.current.skills = [
    { id: 'god-copy', actorType: 'god', ownerId: 'god-seat', playerId: 'p5', roleId: 7, kind: 'copy', status: 'approved', payload: { targetId: 'p1', copiedRoleId: 19 } },
    { id: 'god-use', actorType: 'god', ownerId: 'god-seat', playerId: 'p5', roleId: 7, kind: 'use', status: 'approved', payload: { targetId: 'p6', copiedRoleId: 19 } },
  ];
  advance(room);
  room.current.god = { borrowedRoleId: 11, boundPlayerId: 'p7', effectStartRound: 1 };
  assert.deepEqual(bindings(room), []);
  room.rounds[0].eliminationRounds.p2 = 8;
  assert.deepEqual(bindings(room, { isJudge: true }), [], 'a first game finishing before God takes effect cannot carry a pairing');
});

test('carried duck hints do not extend averaging or achievement scoring into the new game', () => {
  const room = fixture(); room.current.skills = [nativeUse()]; advance(room); room.phase = 'settlement';
  const results = calcSettlement(room).results;
  assert.ok(results.every(result => result.skillScore === 0));
  assert.ok(results.every(result => result.finalScore === result.baseScore));
  room.phase = 'playing';
  assert.deepEqual(bindings(room, { isJudge: true }), []);
  assert.ok(calcSettlement(room).results.every(result => result.skillScore === 0));
});
