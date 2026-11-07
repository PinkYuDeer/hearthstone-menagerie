import test from 'node:test';
import assert from 'node:assert/strict';
import { calcSettlement, validateCombatEvent, validateSkillBattleReport } from '../../lib/skills.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';

function fixture() {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}`, number: index + 1 }));
  const dog = { id: 'dog', playerId: 'p1', roleId: 27, kind: 'use', status: 'approved', automatic: true, payload: {} };
  const room = { workflowVersion: 2, phase: 'playing', roundNumber: 2, rounds: [], players, current: {
    picks: Object.fromEntries(players.map(player => [player.id, player.id === 'p1' ? 27 : 1])),
    rankings: players.map(player => player.id), skills: [dog], combatEvents: [], battleReports: [], adjustments: {},
  } };
  return { room, dog };
}

const report = (patch = {}) => ({ skillRequestId: 'dog', opponentId: 'p2', gameRound: 8, killable: true, survived: true, ...patch });
const event = (patch = {}) => ({ killerId: 'p2', victimId: 'p1', gameRound: 8, lethal: false, ...patch });
const dogScore = room => calcSettlement(room).results.find(result => result.playerId === 'p1').skillScore;

test('dog reports reject combat-start Ice Block even when the health and damage cap allow lethal damage', () => {
  const { room, dog } = fixture();
  assert.throws(() => validateSkillBattleReport(room, dog, report({ hasIceBlock: true, effectiveHp: 10, damageCap: 15 })), /战斗开始时没有寒冰屏障/);
  assert.throws(() => validateSkillBattleReport(room, dog, report({ hasIceBlock: 'false' })), /hasIceBlock必须是布尔值/);
});

test('dog reports retain confirmed absence of Ice Block and accept older manual records without the field', () => {
  const { room, dog } = fixture();
  const confirmed = validateSkillBattleReport(room, dog, report({ hasIceBlock: false }));
  assert.equal(confirmed.hasIceBlock, false);
  const legacy = validateSkillBattleReport(room, dog, report());
  assert.equal(Object.hasOwn(legacy, 'hasIceBlock'), false);
  room.current.battleReports = [
    { ...confirmed, id: 'confirmed', status: 'approved' },
    { ...legacy, id: 'legacy', gameRound: 9, status: 'approved' },
  ];
  assert.equal(dogScore(room), 2);
});

for (const alias of ['killable', 'survivedKillable', 'couldBeKilled']) test(`legacy ${alias} cannot award dog survival with combat-start Ice Block`, () => {
  const { room } = fixture();
  room.current.combatEvents = [
    event({ [alias]: true, hasIceBlock: true }),
    event({ gameRound: 9, [alias]: true, hasIceBlock: false }),
    event({ gameRound: 10, [alias]: true }),
  ];
  const original = structuredClone(room.current.combatEvents);
  assert.equal(dogScore(room), 2);
  assert.deepEqual(room.current.combatEvents, original, 'settlement must retain the original combat ledger');
});

test('contradictory archived dog reports cannot fall back to a duplicate legacy combat record', () => {
  const { room } = fixture();
  room.current.battleReports = [{ ...report({ hasIceBlock: true }), id: 'archived', status: 'approved' }];
  room.current.combatEvents = [event({ killable: true })];
  const original = structuredClone(room.current);
  assert.equal(dogScore(room), 0);
  assert.deepEqual(room.current, original, 'skip contradictory facts without rewriting historical data');
});

test('explicit combat Ice Block evidence prevents a same-round manual report from bypassing the guard', () => {
  const { room } = fixture();
  room.current.battleReports = [{ ...report(), id: 'manual', status: 'approved' }];
  room.current.combatEvents = [event({ killable: true, hasIceBlock: true })];
  assert.equal(dogScore(room), 0);
});

test('combat validation preserves boolean Ice Block evidence and rejects a string boolean', () => {
  const { room } = fixture();
  for (const hasIceBlock of [true, false]) {
    assert.equal(validateCombatEvent(room, event({ killable: true, hasIceBlock })).hasIceBlock, hasIceBlock);
  }
  assert.equal(Object.hasOwn(validateCombatEvent(room, event({ killable: true })), 'hasIceBlock'), false);
  assert.throws(() => validateCombatEvent(room, event({ killable: true, hasIceBlock: 'false' })), /hasIceBlock必须是布尔值/);
});

test('record_combat preserves Ice Block evidence through the tournament command and dog settlement pipeline', () => {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '寒冰屏障裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `寒冰屏障选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '狗的寒冰屏障管道回归', plannedRounds: 1 }).id;
  const currentRoom = () => engine.getPrivateRoom(roomId);
  // Legacy combat events only prove dog survival before the 1107 threshold.
  currentRoom().current.rulesVersion = '1013';
  const action = (actor, type, payload = {}) => engine.action(roomId, actor.token, { type, ...payload, revision: currentRoom().revision });
  actors.forEach((actor, index) => action(actor, 'join', { seat: index + 1 }));
  const ids = currentRoom().players.map(player => player.id);
  const roles = [27, 2, 3, 4, 6, 8, 9, 10];
  currentRoom().phase = 'pregame';
  currentRoom().current.picks = Object.fromEntries(ids.map((id, index) => [id, roles[index]]));
  action(judge, 'start_game');
  ids.forEach((playerId, index) => action(judge, 'rank', { playerId, rank: index + 1 }));
  const score = () => calcSettlement(currentRoom()).results.find(result => result.playerId === ids[0]).skillScore;
  const combat = { killerId: ids[1], victimId: ids[0], lethal: false, killable: true };

  action(judge, 'record_combat', { ...combat, gameRound: 8, hasIceBlock: true });
  assert.equal(currentRoom().current.combatEvents.at(-1).hasIceBlock, true, 'the command whitelist must retain explicit Ice Block');
  assert.equal(score(), 0, 'explicit Ice Block blocks dog eligibility despite the manual killable flag');

  action(judge, 'record_combat', { ...combat, gameRound: 9, hasIceBlock: false });
  assert.equal(currentRoom().current.combatEvents.at(-1).hasIceBlock, false, 'the command whitelist must retain confirmed absence');
  assert.equal(score(), 1, 'confirmed absence allows the original killable-survival rule to award a point');

  action(judge, 'record_combat', { ...combat, gameRound: 10, hasIceBlock: false, killable: false });
  assert.equal(score(), 1, 'absence of Ice Block alone does not establish killable survival');

  action(judge, 'record_combat', { ...combat, gameRound: 11 });
  assert.equal(Object.hasOwn(currentRoom().current.combatEvents.at(-1), 'hasIceBlock'), false);
  assert.equal(score(), 2, 'legacy manual combat commands without the field retain their existing behavior');
});
