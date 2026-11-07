import test from 'node:test';
import assert from 'node:assert/strict';
import { calcSettlement, validateSkillBattleReport, dogThresholdApplies, DOG_HEALTH_ARMOR_LIMIT, battlegroundsDamageCap, dogHealthArmorLimit } from '../../lib/skills.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { RULES_VERSION } from '../../lib/rules-version.mjs';

function fixture(rulesVersion = '1107') {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}`, number: index + 1 }));
  const dog = { id: 'dog', playerId: 'p1', roleId: 27, kind: 'use', status: 'approved', automatic: true, payload: {} };
  const room = { workflowVersion: 2, phase: 'playing', roundNumber: 2, rounds: [], players, current: {
    ...(rulesVersion ? { rulesVersion } : {}),
    picks: Object.fromEntries(players.map(player => [player.id, player.id === 'p1' ? 27 : 8])),
    rankings: players.map(player => player.id), skills: [dog], combatEvents: [], battleReports: [], adjustments: {},
  } };
  return { room, dog };
}

const survival = (patch = {}) => ({ skillRequestId: 'dog', opponentId: 'p2', gameRound: 8, killable: true, survived: true, hasIceBlock: false, healthArmor: 12, ...patch });
const loss = (patch = {}) => ({ skillRequestId: 'dog', gameRound: 8, metric: 'threshold_loss', cause: 'armor', lostThreshold: true, ...patch });
const approved = (room, dog, raw, id) => ({ ...validateSkillBattleReport(room, dog, raw), id, status: 'approved' });
const score = (room, id = 'p1') => calcSettlement(room).results.find(result => result.playerId === id).skillScore;

test('the threshold applies to 1107 rooms and later, never to older or unversioned rooms', () => {
  assert.equal(DOG_HEALTH_ARMOR_LIMIT, 15);
  assert.equal(dogThresholdApplies(fixture(RULES_VERSION).room), true);
  for (const version of ['1013', '1007', '宗师初版手册', null]) assert.equal(dogThresholdApplies(fixture(version).room), false, String(version));
});

test('survival needs health plus armor of at most 15 at combat start', () => {
  const { room, dog } = fixture();
  assert.throws(() => validateSkillBattleReport(room, dog, survival({ healthArmor: undefined })), /生命与护甲之和/);
  assert.throws(() => validateSkillBattleReport(room, dog, survival({ healthArmor: 16 })), /不超过 15/);
  assert.equal(validateSkillBattleReport(room, dog, survival({ healthArmor: 15 })).healthArmor, 15);
  room.current.battleReports = [approved(room, dog, survival({ healthArmor: 15 }), 'r8'), approved(room, dog, survival({ gameRound: 9, healthArmor: 3 }), 'r9')];
  assert.equal(score(room), 2);
  assert.match(calcSettlement(room).results[0].trace[0].label, /生命\+护甲 15 不超过 15/);
});

test('earlier rounds follow the Battlegrounds damage cap until the top four', () => {
  assert.deepEqual([1, 3, 4, 7, 8, 20].map(battlegroundsDamageCap), [5, 5, 10, 10, 15, 15]);
  const { room, dog } = fixture();
  assert.equal(validateSkillBattleReport(room, dog, survival({ gameRound: 3, healthArmor: 5 })).healthArmor, 5);
  assert.throws(() => validateSkillBattleReport(room, dog, survival({ gameRound: 3, healthArmor: 6 })), /不超过 5（当回合酒馆伤害上限 5）/);
  assert.equal(validateSkillBattleReport(room, dog, survival({ gameRound: 6, healthArmor: 10 })).healthArmor, 10);
  assert.throws(() => validateSkillBattleReport(room, dog, survival({ gameRound: 6, healthArmor: 11 })), /不超过 10/);
  // Four players out before round 6: the cap is lifted, the dog's own 15 remains.
  room.current.eliminationRounds = { p5: 4, p6: 5, p7: 5, p8: 5 };
  assert.equal(dogHealthArmorLimit(room, 6), 15);
  assert.equal(validateSkillBattleReport(room, dog, survival({ gameRound: 6, healthArmor: 15 })).healthArmor, 15);
  assert.equal(dogHealthArmorLimit(room, 5), 10, 'players out during round 5 still fought in it');
});

test('older rooms keep the original survival rule and legacy combat events', () => {
  const { room, dog } = fixture('1013');
  const fact = validateSkillBattleReport(room, dog, survival({ healthArmor: undefined }));
  assert.equal(Object.hasOwn(fact, 'healthArmor'), false);
  assert.throws(() => validateSkillBattleReport(room, dog, loss()), /没有苟活门槛扣分/);
  room.current.combatEvents = [{ killerId: 'p2', victimId: 'p1', gameRound: 9, lethal: false, killable: true }];
  room.current.battleReports = [{ ...fact, id: 'old', status: 'approved' }];
  assert.equal(score(room), 2);
  const current = fixture().room;
  current.current.combatEvents = structuredClone(room.current.combatEvents);
  assert.equal(score(current), 0, 'a 1107 combat event cannot prove health plus armor');
});

test('each recruit-phase action that loses the threshold costs one point, several in the same round', () => {
  const { room, dog } = fixture();
  assert.throws(() => validateSkillBattleReport(room, dog, loss({ cause: 'heal' })), /叠甲或寒冰屏障/);
  assert.throws(() => validateSkillBattleReport(room, dog, loss({ lostThreshold: false })), /满足加分条件变为不满足/);
  room.current.battleReports = [
    approved(room, dog, loss(), 'armor'),
    approved(room, dog, loss({ cause: 'ice_block' }), 'ice'),
    approved(room, dog, survival({ gameRound: 9 }), 'survived'),
  ];
  const trace = calcSettlement(room).results[0].trace;
  assert.deepEqual(trace.map(entry => entry.delta).sort(), [-1, -1, 1]);
  assert.ok(trace.some(entry => /寒冰屏障从满足加分条件变为不满足，−1/.test(entry.label)));
  assert.equal(score(room), -1);
});

test('the penalty is an animal score: skunk reverses each entry and takes half', () => {
  const reflected = fixture();
  reflected.room.current.picks.p3 = 12;
  reflected.room.current.skills.push({ id: 'skunk', playerId: 'p3', roleId: 12, kind: 'use', status: 'approved', payload: { targetId: 'p1' } });
  reflected.room.current.battleReports = [approved(reflected.room, reflected.dog, loss(), 'a'), approved(reflected.room, reflected.dog, loss({ cause: 'ice_block' }), 'b')];
  assert.equal(score(reflected.room), 2);
  assert.equal(score(reflected.room, 'p3'), 1);
});

test('record_skill_battle keeps one survival per round but accepts repeated threshold losses', () => {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '门槛裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `门槛选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '狗的门槛', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (actor, type, payload = {}) => engine.action(roomId, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(ids.map((id, index) => [id, [27, 2, 3, 4, 6, 8, 9, 10][index]]));
  act(judge, 'start_game');
  assert.equal(room().current.rulesVersion, RULES_VERSION);
  const dog = room().current.skills.find(skill => skill.roleId === 27);
  const base = { skillRequestId: dog.id, gameRound: 8 };
  act(judge, 'record_skill_battle', { ...base, metric: 'threshold_loss', cause: 'armor', lostThreshold: true });
  act(judge, 'record_skill_battle', { ...base, metric: 'threshold_loss', cause: 'armor', lostThreshold: true });
  act(judge, 'record_skill_battle', { ...base, opponentId: ids[1], killable: true, survived: true, hasIceBlock: false, healthArmor: 9 });
  assert.throws(() => act(judge, 'record_skill_battle', { ...base, opponentId: ids[1], killable: true, survived: true, hasIceBlock: false, healthArmor: 9 }), error => error.status === 409);
  assert.throws(() => act(judge, 'record_skill_battle', { ...base, gameRound: 9, opponentId: ids[1], killable: true, survived: true, healthArmor: 16 }), /不超过 15/);
  ids.forEach((playerId, index) => act(judge, 'rank', { playerId, rank: index + 1 }));
  assert.equal(calcSettlement(room()).results.find(result => result.playerId === ids[0]).skillScore, -1);
});
