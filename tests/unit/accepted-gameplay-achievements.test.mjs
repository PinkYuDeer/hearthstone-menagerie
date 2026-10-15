import test from 'node:test';
import assert from 'node:assert/strict';
import { gameplayAchievements, gameplayAchievementEvents } from '../../lib/gameplay-achievements.mjs';
import { calcSettlement } from '../../lib/skills.mjs';

const stamp = '2026-10-15T20:00:00.000Z';
function fixture(roleId = 4, sourceId = 'p6', payload = { targetId: 'p2' }) {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `成就选手${index + 1}#1015` }));
  const current = { rankings: players.map(player => player.id),
    picks: Object.fromEntries(players.map(player => [player.id, player.id === sourceId ? roleId : 20])),
    skills: [{ id: 'ability', playerId: sourceId, roleId, kind: 'use', status: 'approved', payload }],
    combatEvents: [], eliminationRounds: { p2: 20 }, adjustments: {}, notes: {} };
  return { id: 'achievement-room', roundNumber: 2, plannedRounds: 2, workflowVersion: 2,
    phase: 'settlement', players, current, rounds: [] };
}
function archive(room) {
  const computed = calcSettlement(room);
  room.rounds.push({ ...structuredClone(room.current), number: room.roundNumber, results: computed.results,
    skillTrace: computed.trace, confirmedAt: stamp });
  return room;
}
const ids = room => gameplayAchievements(room).map(item => item.id);

test('deer uses actual original placement scores and approved adoption trace', () => {
  for (const source of ['p6', 'p7']) for (const target of ['p1', 'p2']) {
    const room = archive(fixture(4, source, { targetId: target }));
    assert.deepEqual(ids(room), ['deer_spirit_guardian']);
    const before = structuredClone(room);
    gameplayAchievementEvents(room);
    assert.deepEqual(room, before);
  }
  for (const [source, target] of [['p5','p2'],['p6','p3'],['p8','p2']]) {
    assert.deepEqual(ids(archive(fixture(4, source, { targetId: target }))), []);
  }
});

test('blocked, reflected negative, unapproved, or invented deer adoption cannot unlock', () => {
  for (const change of [
    round => { round.skills[0].status = 'pending'; },
    round => { round.results.find(result => result.playerId === 'p6').trace[0].delta = -4; },
    round => { round.results.find(result => result.playerId === 'p6').trace[0].immune = true; },
    round => { round.picks.p6 = 20; },
    round => { round.skills[0].payload.targetId = 'unknown'; },
  ]) {
    const room = archive(fixture()); change(room.rounds[0]);
    assert.deepEqual(ids(room), []);
  }
});

test('approved final coin cap 18 or more unlocks for the player without affecting score', () => {
  for (const [coinCap, status, expected] of [[18,'approved',true],[25,'approved',true],[17,'approved',false],
    [18,'pending',false],[18,'rejected',false],['18','approved',false],[18.5,'approved',false]]) {
    const room = fixture(20, 'p6', {}); room.current.skills = [];
    room.current.achievementReports = [{ id:'cap', playerId:'p6', coinCap, status }];
    archive(room);
    const score = room.rounds[0].results.find(result => result.playerId === 'p6').finalScore;
    assert.equal(ids(room).includes('golden_miner'), expected);
    assert.equal(room.rounds[0].results.find(result => result.playerId === 'p6').finalScore, score);
  }
});

test('white wolf needs three different chosen actual lethal kills in its active window', () => {
  const room = fixture(17, 'p1', { targetIds:['p2','p3','p4'] });
  room.current.combatEvents = ['p2','p3','p4'].map((victimId,index) => ({ id:`kill${index}`, killerId:'p1', victimId, gameRound:18-index, lethal:true }));
  archive(room);
  assert.deepEqual(ids(room), ['jungle_king_wolf']);
  for (const change of [
    round => { round.combatEvents[0].lethal = false; },
    round => { round.combatEvents[0].killerId = 'p5'; },
    round => { round.combatEvents[0].gameRound = 21; },
    round => { round.skills[0].payload.targetIds = ['p2','p2','p4']; },
    round => { round.skills[0].payload.targetIds = ['p2']; },
    round => { round.skills[0].effectStatus = 'ineffective'; },
  ]) {
    const altered = structuredClone(room); change(altered.rounds[0]);
    assert.deepEqual(ids(altered), []);
  }
});

test('parrot and archived God receive the achievements of the actually used animal', () => {
  for (const mode of ['parrot', 'god', 'god-parrot']) {
    const room = fixture(4, 'p6');
    const god = mode.startsWith('god'), parrot = mode.endsWith('parrot');
    const skill = room.current.skills[0];
    if (god) {
      room.god = { id:'god', name:'后来上帝#1015' };
      room.current.god = { boundPlayerId:'p6', borrowedRoleId:parrot ? 7 : 4, effectStartRound:1 };
      Object.assign(skill, { actorType:'god', ownerId:'god' });
      room.current.picks.p6 = 20;
    }
    if (parrot) {
      skill.roleId = 7;
      if (!god) room.current.picks.p6 = 7;
      room.current.skills.unshift({ ...skill, id:'copy', kind:'copy', payload:{ targetId:'p5', copiedRoleId:4 } });
    }
    archive(room);
    if (god) room.rounds[0].godResult = { playerId:'god', boundPlayerId:'p6', borrowedRoleId:parrot ? 7 : 4, judgeName:'当局上帝#1015' };
    const earned = gameplayAchievements(room);
    assert.equal(earned.length, 1, mode);
    assert.equal(earned[0].name, god ? '当局上帝#1015' : '成就选手6#1015');
    assert.equal(earned[0].id, 'deer_spirit_guardian');
  }
});

test('God borrowing deer cannot claim full adoption when the bound Turtle halves its actual benefit', () => {
  const room = fixture(5,'p6',{});
  room.god={id:'god',name:'乌龟借鹿#1015'};
  room.current.god={boundPlayerId:'p6',borrowedRoleId:4,effectStartRound:1};
  room.current.skills=[{id:'turtle',playerId:'p6',roleId:5,automatic:true,kind:'use',status:'approved',payload:{}},
    {id:'god-deer',playerId:'p6',roleId:4,actorType:'god',ownerId:'god',kind:'use',status:'approved',payload:{targetId:'p2'}}];
  archive(room);
  room.rounds[0].godResult={playerId:'god',boundPlayerId:'p6',borrowedRoleId:4,judgeName:'乌龟借鹿#1015'};
  const result=room.rounds[0].results.find(result=>result.playerId==='p6');
  assert.equal(result.finalScore,5);
  assert.ok(result.trace.some(entry=>entry.roleId===4&&entry.delta===2&&entry.turtleAdjusted));
  assert.deepEqual(ids(room),[]);
});

test('lion only unlocks after confirmed execution against the runner up in the final duel', () => {
  const room = fixture(1, 'p1', { targetId:'p2', gameRound:20 });
  room.current.skills[0].executionConfirmed = true;
  for (let rank = 3; rank <= 8; rank++) room.current.eliminationRounds[`p${rank}`] = 20 - rank;
  archive(room);
  assert.deepEqual(ids(room), ['king_of_forest']);
  for (const change of [
    round => { round.skills[0].executionConfirmed = false; },
    round => { round.skills[0].payload.targetId = 'p3'; },
    round => { round.eliminationRounds.p3 = 21; },
    round => { round.eliminationRounds.p2 = 21; },
  ]) {
    const altered = structuredClone(room); change(altered.rounds[0]);
    assert.deepEqual(ids(altered), []);
  }
  delete room.rounds[0].eliminationRounds.p4;
  room.rounds[0].eliminationRounds.p3 = 20;
  assert.deepEqual(ids(room), ['king_of_forest'], 'confirmed order supports older missing and same-round elimination timing');
});

function targetedRoom({ phase = 'finished', plannedRounds = 2, ranks = [8,8], scores = [1,1] } = {}) {
  const room = fixture(20, 'p8', {});
  room.phase = phase; room.plannedRounds = plannedRounds;
  room.rounds = ranks.map((rank,index) => ({ number:index+1, confirmedAt:`2026-10-${16+index}T00:00:00.000Z`,
    results:[{ playerId:'p8', rank, finalScore:scores[index] }] }));
  return room;
}
test('being targeted is a full BO2+ match achievement for all eighths OR all negative scores', () => {
  for (const options of [{}, {ranks:[2,3],scores:[-1,-0.5]}, {plannedRounds:5}]) {
    assert.deepEqual(ids(targetedRoom(options)), ['being_targeted']);
  }
  for (const options of [{plannedRounds:1},{ranks:[8],scores:[-1]},{phase:'settlement'},
    {ranks:[8,7]},{ranks:[2,3],scores:[-1,0]},{ranks:[8,7],scores:[1,-1]}]) {
    assert.deepEqual(ids(targetedRoom(options)), []);
  }
  const replaced = targetedRoom(); replaced.rounds[0].results[0].playerId = 'old';
  replaced.formerPlayers = [{ id:'old', name:'前任选手#1015' }];
  assert.deepEqual(ids(replaced), [], 'replacement players do not inherit personal full-match achievements');
  const partial=targetedRoom({ranks:[8,8,1],scores:[-1,-1,9],plannedRounds:3});
  partial.rounds[2].results[0].playerId='replacement';
  partial.players.push({id:'replacement',name:'接席选手#1015'});
  assert.deepEqual(gameplayAchievements(partial).map(item=>item.name),['成就选手8#1015'], 'a personal two-game streak excludes another account’s round');
});

test('general match milestone credits only the archived God for their actually scored games', () => {
  const room=targetedRoom({ranks:[1,1,1],scores:[9,9,9],plannedRounds:3});
  room.god={id:'god',name:'新上帝#1015'};
  for(const [index,round] of room.rounds.entries()) round.godResult={playerId:'god',judgeName:index<2?'旧上帝#1015':'新上帝#1015',rank:2,finalScore:-0.5};
  assert.deepEqual(gameplayAchievements(room).map(item=>item.name),['旧上帝#1015']);
});

test('event keys distinguish matches and rounds and remain stable through replay', () => {
  const room = archive(fixture());
  room.rounds.push({ ...structuredClone(room.rounds[0]), number:3, confirmedAt:'2026-10-16T20:00:00.000Z' });
  const events = gameplayAchievementEvents(room);
  assert.equal(events.length, 2);
  assert.notEqual(events[0].eventKey, events[1].eventKey);
  assert.deepEqual(gameplayAchievementEvents(room), events);
  assert.equal(gameplayAchievements(room).length, 1);
  const another = { ...room, id:'another-room' };
  assert.notEqual(gameplayAchievementEvents(another)[0].eventKey, events[0].eventKey);
  room.rounds.push(structuredClone(room.rounds[0]));
  assert.equal(gameplayAchievementEvents(room).length, 2);
  assert.deepEqual(gameplayAchievementEvents({ ...room, demo:true }), []);
  assert.deepEqual(gameplayAchievementEvents({ ...room, tutorial:true }), []);
});
