import test from 'node:test';
import assert from 'node:assert/strict';
import { gameplayAchievements, gameplayAchievementEvents } from '../../lib/gameplay-achievements.mjs';
import { calcSettlement } from '../../lib/skills.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';

const stamp = '2026-10-17T12:00:00.000Z';
const judgeName = '当局裁判#1017';
function fixture(roleId, { mode = 'native', sourceId = 'p1', payload = {} } = {}) {
  const god = mode.startsWith('god'), copied = mode.endsWith('parrot');
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `动物选手${index + 1}#1017` }));
  const skill = { id: 'ability', playerId: sourceId, roleId: copied ? 7 : roleId, kind: 'use', status: 'approved', payload,
    ...(god ? { actorType: 'god', ownerId: 'god-seat' } : {}) };
  const current = { rankings: players.map(player => player.id),
    picks: Object.fromEntries(players.map(player => [player.id, player.id === sourceId && !god ? skill.roleId : 2])),
    skills: [skill], battleReports: [], combatEvents: [], adjustments: {}, notes: {},
    eliminationRounds: { p2: 20, p3: 19, p4: 18, p5: 17, p6: 16, p7: 15, p8: 14 } };
  if (god) current.god = { boundPlayerId: sourceId, borrowedRoleId: skill.roleId, effectStartRound: 1 };
  if (copied) current.skills.unshift({ ...skill, id: 'copy', kind: 'copy', payload: { targetId: 'p8', copiedRoleId: roleId } });
  return { id: 'new-animals', phase: 'settlement', roundNumber: 2, plannedRounds: 2, workflowVersion: 2,
    players, current, rounds: [], ...(god ? { god: { id: 'god-seat', name: judgeName } } : {}) };
}
function addSkill(room, playerId, roleId, payload = {}, metadata = {}) {
  room.current.picks[playerId] = roleId;
  const skill = { id: `extra-${room.current.skills.length}`, playerId, roleId, kind: 'use', status: 'approved', payload, ...metadata };
  room.current.skills.push(skill);
  return skill;
}
function archive(room) {
  const { results, trace } = calcSettlement(room);
  const round = { ...structuredClone(room.current), number: room.roundNumber, confirmedAt: stamp, results, skillTrace: trace };
  if (room.current.god) {
    const bound = results.find(result => result.playerId === room.current.god.boundPlayerId);
    round.godResult = { ...structuredClone(bound), kind: 'god', playerId: room.god.id, judgeName: room.god.name,
      boundPlayerId: room.current.god.boundPlayerId, borrowedRoleId: room.current.god.borrowedRoleId };
  }
  room.rounds.push(round);
  return room;
}
const awards = (room, id) => gameplayAchievements(room).filter(achievement => achievement.id === id);
const owns = (room, id, name = room.players[0].name) => assert.deepEqual(awards(room, id).map(item => item.name), [name]);
const owner = (room, mode) => mode.startsWith('god') ? judgeName : room.players[0].name;
const survival = (gameRound, patch = {}) => ({ killerId: 'p2', victimId: 'p1', gameRound, lethal: false, killable: true, ...patch });
function positiveDog(room) {
  room.current.combatEvents = [survival(10), survival(11)];
  return room;
}
function protectedTurtle(room) {
  addSkill(room, 'p3', 13, { hits: [{ targetId: 'p1', targetRank: 1, gameRound: 10 }] });
  addSkill(room, 'p6', 6, { targetId: 'p1' });
  return room;
}
function plottingFlamingo(room) {
  room.current.combatEvents = ['p5', 'p6', 'p7'].map((victimId, index) => ({ id: `kill-${index}`, killerId: 'p2', victimId, gameRound: 10 + index, lethal: true }));
  return room;
}
function selfJudgment(room) {
  room.current.rankings = ['p2', 'p1', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];
  room.current.eliminationRounds = { p1: 11, p3: 10, p4: 9, p5: 8, p6: 7, p7: 6, p8: 5 };
  room.current.combatEvents = [{ id: 'self-elimination', killerId: 'p2', victimId: 'p1', gameRound: 11, lethal: true }];
  room.current.skills.find(skill => skill.id === 'ability').executionConfirmed = true;
  return room;
}

for (const mode of ['native', 'parrot', 'god', 'god-parrot']) {
  test(`${mode} earns the seven per-game animal achievements for the actual archived owner`, () => {
    for (const [roleId, id, payload, prepare] of [
      [20, 'panda_savior', {}, room => room],
      [5, 'turtle_breath', {}, protectedTurtle],
      [28, 'chosen_one_koi', { dice: [6, 6] }, room => room],
      [26, 'bomb_defusal_expert', {}, room => room],
      [1, 'fallen_lion_king', { gameRound: 10, effectiveRound: 11 }, selfJudgment],
      [25, 'mastermind_flamingo', { targetId: 'p2' }, plottingFlamingo],
      [27, 'comeback_dog', {}, positiveDog],
    ]) {
      const room = archive(prepare(fixture(roleId, { mode, payload })));
      if (mode.startsWith('god')) room.god.name = '后来裁判#9999';
      owns(room, id, owner(room, mode));
      const original = structuredClone(room);
      assert.deepEqual(gameplayAchievementEvents(room), gameplayAchievementEvents(room));
      assert.deepEqual(room, original, `${id} does not mutate settlements`);
    }
  });
}

test('panda championship counts the actual trigger through immunity, reflection and partial late God entry', () => {
  const room = fixture(20);
  addSkill(room, 'p2', 11);
  addSkill(room, 'p3', 12, { targetId: 'p4' });
  archive(room);
  assert.equal(room.rounds[0].results.find(result => result.playerId === 'p2').skillScore, 0);
  assert.equal(room.rounds[0].results.find(result => result.playerId === 'p4').skillScore, -1);
  owns(room, 'panda_savior');

  const borrowed = fixture(20, { mode: 'god' });
  borrowed.roundNumber = 1; borrowed.current.god.effectStartRound = 9;
  borrowed.current.eliminationRounds.p8 = 8;
  archive(borrowed);
  assert.equal(borrowed.rounds[0].results.find(result => result.playerId === 'p8').skillScore, 0);
  owns(borrowed, 'panda_savior', judgeName);
});

test('panda and koi require the real approved request trace, while double six does not require positive applied points', () => {
  for (const [roleId, id, payload] of [[20, 'panda_savior', {}], [28, 'chosen_one_koi', { dice: [6, 6] }]]) {
    const room = fixture(roleId);
    room.current.skills[0].payload = payload;
    addSkill(room, 'p2', 12, { targetId: 'p1' });
    archive(room);
    owns(room, id);
    for (const mutate of [
      round => { round.skills[0].status = 'pending'; },
      round => { round.skills[0].effectStatus = 'ineffective'; },
      round => { round.results[0].trace[0].requestId = 'invented'; },
      round => { round.results[0].trace[0].sourceId = 'p2'; },
      round => { round.results[0].trace[0].ownerId = 'wrong-owner'; round.skills[0].ownerId = 'real-owner'; },
    ]) {
      const altered = structuredClone(room); mutate(altered.rounds[0]);
      assert.deepEqual(awards(altered, id), []);
    }
  }
  const noEgg = archive(fixture(28, { payload: { dice: [6, 5] } }));
  assert.deepEqual(awards(noEgg, 'chosen_one_koi'), []);
  const second = fixture(20); second.current.rankings = ['p2', 'p1', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];
  assert.deepEqual(awards(archive(second), 'panda_savior'), []);
});

test('turtle counts actual saved negatives, never positive halving, immune hits, or pre-entry deductions', () => {
  const saved = archive(protectedTurtle(fixture(5)));
  assert.equal(saved.rounds[0].results[0].trace.reduce((sum, entry) => sum + entry.delta, 0), 0);
  owns(saved, 'turtle_breath');
  const short = protectedTurtle(fixture(5)); short.current.skills.pop();
  assert.deepEqual(awards(archive(short), 'turtle_breath'), []);
  const halved = fixture(5);
  halved.current.skills.push({ id: 'god-koi', playerId: 'p1', roleId: 28, kind: 'use', status: 'approved', payload: { dice: [6, 6] }, actorType: 'god', ownerId: 'god-seat' });
  halved.god = { id: 'god-seat', name: judgeName }; halved.current.god = { boundPlayerId: 'p1', borrowedRoleId: 28, effectStartRound: 1 };
  assert.deepEqual(awards(archive(halved), 'turtle_breath'), []);
  const immune = protectedTurtle(fixture(5));
  immune.god = { id: 'god-seat', name: judgeName }; immune.current.god = { boundPlayerId: 'p1', borrowedRoleId: 11, effectStartRound: 1 };
  immune.current.skills.push({ id: 'bear', playerId: 'p1', roleId: 11, actorType: 'god', ownerId: 'god-seat', kind: 'use', status: 'approved', payload: {} });
  assert.deepEqual(awards(archive(immune), 'turtle_breath'), []);
  const late = protectedTurtle(fixture(5, { mode: 'god' })); late.roundNumber = 1; late.current.god.effectStartRound = 11;
  assert.deepEqual(awards(archive(late), 'turtle_breath'), []);
});

test('turtle saved score follows reflection parity, and duplicate God protection belongs to the native turtle', () => {
  for (const [reflections, positiveInput, qualifies] of [[1, false, false], [1, true, true], [2, false, true], [2, true, false]]) {
    const room = fixture(5);
    // A borrowed koi supplies a positive effect before reflection; the native Turtle remains the protection owner.
    if (positiveInput) {
      room.current.skills.push({ id: 'god-koi', playerId: 'p1', roleId: 28, kind: 'use', status: 'approved', payload: { dice: [6, 6] }, actorType: 'god', ownerId: 'god-seat' });
      room.god = { id: 'god-seat', name: judgeName }; room.current.god = { boundPlayerId: 'p1', borrowedRoleId: 28, effectStartRound: 1 };
    } else protectedTurtle(room);
    addSkill(room, 'p4', 12, { targetId: 'p1' });
    if (reflections === 2) {
      room.current.picks.p5 = 7;
      room.current.skills.push({ id: 'reflect-copy', playerId: 'p5', roleId: 7, kind: 'copy', status: 'approved', payload: { copiedRoleId: 12, targetId: 'p4' } },
        { id: 'reflect-use', playerId: 'p5', roleId: 7, kind: 'use', status: 'approved', payload: { targetId: 'p1' } });
    }
    archive(room);
    assert.equal(awards(room, 'turtle_breath').length, Number(qualifies), `${reflections} reflections of ${positiveInput ? '+' : '-'}2`);
  }
  const duplicate = protectedTurtle(fixture(5));
  duplicate.god = { id: 'god-seat', name: judgeName }; duplicate.current.god = { boundPlayerId: 'p1', borrowedRoleId: 7, effectStartRound: 1 };
  duplicate.current.skills.unshift(
    { id: 'god-copy', playerId: 'p1', roleId: 7, actorType: 'god', ownerId: 'god-seat', kind: 'copy', status: 'approved', payload: { copiedRoleId: 5, targetId: 'p1' } },
    { id: 'god-turtle', playerId: 'p1', roleId: 7, actorType: 'god', ownerId: 'god-seat', kind: 'use', status: 'approved', payload: {} });
  owns(archive(duplicate), 'turtle_breath');
});

test('legacy Turtle savings count separate legitimate entries even when their trace values are identical', () => {
  const room = fixture(5);
  room.workflowVersion = 1;
  const hit = { targetId: 'p1', targetRank: 1, gameRound: 10 };
  addSkill(room, 'p3', 13, { hits: [hit, { ...hit }] });
  archive(room);
  const saved = room.rounds[0].results[0].trace.filter(entry => entry.turtleAdjusted);
  assert.equal(saved.length, 2);
  assert.deepEqual(saved[0], saved[1]);
  owns(room, 'turtle_breath');
  room.rounds[0].results[0].trace = [];
  owns(room, 'turtle_breath');
});

test('puffer championship requires an actual untriggered skill, and an explosion or lower placing cannot qualify', () => {
  owns(archive(fixture(26)), 'bomb_defusal_expert');
  const noBlast = archive(fixture(26));
  noBlast.rounds[0].combatEvents.push({ id: 'old-self-death', victimId: 'p1', killerId: 'p1', gameRound: 12, lethal: true });
  owns(noBlast, 'bomb_defusal_expert', noBlast.players[0].name);
  for (const mutate of [
    round => { round.results[0].rank = 2; },
    round => { round.combatEvents.push({ id: 'blast', victimId: 'p1', killerId: 'p2', gameRound: 12, lethal: true }); },
    round => { round.results[0].trace = []; round.skillTrace = []; },
    round => { round.skills[0].status = 'rejected'; },
  ]) {
    const room = archive(fixture(26)); mutate(room.rounds[0]);
    assert.deepEqual(awards(room, 'bomb_defusal_expert'), []);
  }
});

test('lion self elimination uses actual targetless outcomes and keeps legacy execution, timing and immunity guards', () => {
  const room = archive(selfJudgment(fixture(1, { payload: { gameRound: 10, effectiveRound: 11 } })));
  delete room.rounds[0].skills[0].executionConfirmed;
  owns(room, 'fallen_lion_king');
  for (const mutate of [
    round => { round.skills[0].status = 'pending'; },
    round => { round.eliminationRounds.p1 = 12; },
    round => { round.skills[0].payload.targetId = 'p3'; },
    round => { round.skills[0].awaitingBinding = true; },
  ]) {
    const altered = structuredClone(room); mutate(altered.rounds[0]);
    assert.deepEqual(awards(altered, 'fallen_lion_king'), []);
  }
  const reflected = selfJudgment(fixture(1, { payload: { targetId: 'p3', gameRound: 11 } }));
  addSkill(reflected, 'p4', 12, { targetId: 'p3' });
  owns(archive(reflected), 'fallen_lion_king');
  delete reflected.rounds[0].skills[0].executionConfirmed;
  assert.deepEqual(awards(reflected, 'fallen_lion_king'), [], 'legacy directed requests still need execution confirmation');
  const immune = selfJudgment(fixture(1, { payload: { gameRound: 10, effectiveRound: 11 } }));
  immune.god = { id: 'god-seat', name: judgeName }; immune.current.god = { boundPlayerId: 'p1', borrowedRoleId: 11, effectStartRound: 1 };
  immune.current.skills.push({ id: 'bear', playerId: 'p1', roleId: 11, kind: 'use', actorType: 'god', ownerId: 'god-seat', status: 'approved', payload: {} });
  assert.deepEqual(awards(archive(immune), 'fallen_lion_king'), []);
});

test('current Lion self elimination requires its complete survivor board and actual execution confirmation', () => {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: judgeName, role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `裁决动物${index + 1}#1017`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '王者落幕实战登记', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, [1, 2, 3, 4, 6, 8, 9, 10][index]]));
  act(judge, 'start_game');
  act(actors[0], 'request_skill', { payload: { gameRound: 10 } });
  const lion = room().current.skills.find(skill => skill.roleId === 1);
  act(judge, 'resolve_skill', { requestId: lion.id, approved: true });
  assert.equal(lion.executionConfirmed, undefined);
  assert.equal(lion.collaboration, undefined);
  act(judge, 'record_lion_survivor_board', { requestId: lion.id, gameRound: 11, confirmed: true,
    note: '核对生效回合招募开始时的完整八人真实榜',
    players: ids.map((playerId, index) => ({ playerId, place: index === 0 ? 6 : index < 6 ? index : index + 1,
      health: index < 6 ? 20 : 0 })) });
  const currentLion = () => room().current.skills.find(skill => skill.id === lion.id);
  assert.equal(currentLion().lionTargetState, 'bound');
  assert.equal(currentLion().lionTargetId, ids[0]);
  assert.notEqual(currentLion().executionConfirmed, true);
  assert.ok(!currentLion().collaboration.completedAt);
  room().current.rankings = [ids[1], ids[0], ...ids.slice(2)];
  room().current.eliminationRounds = Object.fromEntries([ids[0], ...ids.slice(2)].map((playerId, index) => [playerId, 11 - index]));
  act(judge, 'record_combat', { killerId: ids[1], victimId: ids[0], gameRound: 11, lethal: true });
  assert.deepEqual(awards(archive(structuredClone(room())), 'fallen_lion_king'), [],
    'an ordinary lethal battle does not prove execution of the decree');
  act(actors[0], 'acknowledge_skill_collaboration', { requestId: lion.id });
  act(judge, 'complete_skill_collaboration', { requestId: lion.id });
  const settled = archive(structuredClone(room()));
  owns(settled, 'fallen_lion_king', room().players[0].name);
  const suspended = structuredClone(room());
  suspended.current.skills.find(skill => skill.id === lion.id).lionTargetState = 'conflict';
  assert.deepEqual(awards(archive(suspended), 'fallen_lion_king'), [], 'suspended bindings cannot award a current achievement');
});

test('flamingo needs three different true kills supported by this manipulation and its active window', () => {
  const room = archive(plottingFlamingo(fixture(25, { payload: { targetId: 'p2' } })));
  owns(room, 'mastermind_flamingo');
  for (const mutate of [
    round => { round.combatEvents[0].lethal = false; },
    round => { round.combatEvents[0].victimId = round.combatEvents[1].victimId; },
    round => { round.combatEvents[0].gameRound = 21; },
    round => { round.combatEvents[0].killerId = 'p3'; },
    round => { round.results[0].trace[0].combatEventId = 'unrelated'; },
  ]) {
    const altered = structuredClone(room); mutate(altered.rounds[0]);
    assert.deepEqual(awards(altered, 'mastermind_flamingo'), []);
  }
  const late = plottingFlamingo(fixture(25, { mode: 'god', payload: { targetId: 'p2' } }));
  late.roundNumber = 1; late.current.god.effectStartRound = 11;
  assert.deepEqual(awards(archive(late), 'mastermind_flamingo'), []);
  const protectedTarget = plottingFlamingo(fixture(25, { payload: { targetId: 'p2' } })); addSkill(protectedTarget, 'p2', 11);
  assert.deepEqual(awards(archive(protectedTarget), 'mastermind_flamingo'), []);
});

test('dog needs consecutive distinct rounds of real positive survival points and a championship', () => {
  const room = archive(positiveDog(fixture(27)));
  owns(room, 'comeback_dog');
  for (const mutate of [
    round => { round.results[0].rank = 2; },
    round => { round.results[0].trace[0].delta = 0; },
    round => { round.results[0].trace[0].delta = -1; },
    round => { round.combatEvents[0].killable = false; },
    round => { round.combatEvents[0].hasIceBlock = true; },
    round => { round.results[0].trace[0].effectRound = 9; },
  ]) {
    const altered = structuredClone(room); mutate(altered.rounds[0]);
    assert.deepEqual(awards(altered, 'comeback_dog'), []);
  }
  const same = fixture(27); same.current.combatEvents = [survival(10), survival(10)];
  assert.deepEqual(awards(archive(same), 'comeback_dog'), []);
  const gap = fixture(27); gap.current.combatEvents = [survival(10), survival(12)];
  assert.deepEqual(awards(archive(gap), 'comeback_dog'), []);
  const late = positiveDog(fixture(27, { mode: 'god' })); late.roundNumber = 1; late.current.god.effectStartRound = 11;
  assert.deepEqual(awards(archive(late), 'comeback_dog'), []);
  const reflected = positiveDog(fixture(27)); addSkill(reflected, 'p3', 12, { targetId: 'p1' });
  assert.deepEqual(awards(archive(reflected), 'comeback_dog'), []);
});

test('dog approved battle reports provide the same proof without a lethal event and reject Ice Block contradictions', () => {
  const room = fixture(27);
  room.current.battleReports = [10, 11].map(gameRound => ({ id: `report-${gameRound}`, status: 'approved', skillRequestId: 'ability', playerId: 'p1', opponentId: 'p2', gameRound, killable: true, survived: true }));
  archive(room); owns(room, 'comeback_dog');
  for (const mutate of [
    round => { round.battleReports[0].status = 'pending'; },
    round => { round.battleReports[0].playerId = 'p3'; },
    round => { round.battleReports[0].hasIceBlock = true; },
    round => { round.combatEvents.push(survival(10, { hasIceBlock: true })); },
  ]) {
    const altered = structuredClone(room); mutate(altered.rounds[0]);
    assert.deepEqual(awards(altered, 'comeback_dog'), []);
  }
});

test('dog Ice Block evidence survives real commands and excludes that round from scoring and consecutive awards', () => {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: judgeName, role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `实战动物${index + 1}#1017`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '逆转乾坤实战登记', plannedRounds: 1 }).id;
  const current = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: current().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = current().players.map(player => player.id);
  current().phase = 'pregame';
  current().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, [27, 2, 3, 4, 6, 8, 9, 10][index]]));
  act(judge, 'start_game');
  const dog = current().current.skills.find(skill => skill.roleId === 27);
  const report = gameRound => ({ skillRequestId: dog.id, opponentId: ids[1], gameRound, killable: true, survived: true, hasIceBlock: false, healthArmor: 10 });
  assert.throws(() => act(judge, 'record_skill_battle', { ...report(10), hasIceBlock: true }), /没有寒冰屏障/);
  act(judge, 'record_combat', { killerId: ids[1], victimId: ids[0], gameRound: 10, lethal: false, killable: true, hasIceBlock: true });
  act(judge, 'record_skill_battle', report(10));
  act(judge, 'record_skill_battle', report(11));
  assert.equal(current().current.combatEvents[0].hasIceBlock, true);
  assert.equal(current().current.battleReports[0].hasIceBlock, false);
  ids.forEach((playerId, index) => act(judge, 'rank', { playerId, rank: index + 1 }));
  const before = archive(structuredClone(current()));
  assert.equal(before.rounds[0].results.find(result => result.playerId === ids[0]).skillScore, 1);
  assert.deepEqual(awards(before, 'comeback_dog'), []);
  act(judge, 'record_skill_battle', report(12));
  const after = archive(structuredClone(current()));
  assert.equal(after.rounds[0].results.find(result => result.playerId === ids[0]).skillScore, 2);
  owns(after, 'comeback_dog', current().players[0].name);
});

function npcRoom() {
  const room = fixture(1); room.current.skills = []; room.roundNumber = 1;
  archive(room); room.roundNumber = 2; archive(room); room.phase = 'finished';
  return room;
}
const npcNames = room => awards(room, 'hello_npc').map(achievement => achievement.name);
test('NPC needs a complete BO2+ and at least two actual account games, with base and manual points excluded', () => {
  const room = npcRoom();
  assert.deepEqual(npcNames(room), room.players.map(player => player.name));
  for (const result of room.rounds[0].results) Object.assign(result, { baseScore: 99, finalScore: 299, adjustment: 200 });
  assert.deepEqual(npcNames(room), room.players.map(player => player.name));
  for (const mutate of [
    altered => { altered.phase = 'settlement'; },
    altered => { altered.plannedRounds = 1; },
    altered => { altered.plannedRounds = 3; },
    altered => { altered.rounds.pop(); },
    altered => { delete altered.rounds[1].confirmedAt; },
  ]) {
    const altered = structuredClone(room); mutate(altered);
    assert.deepEqual(npcNames(altered), []);
  }
  room.rounds[0].results[0].playerId = 'former';
  room.formerPlayers = [{ id: 'former', name: '离席选手#1017' }];
  assert.equal(npcNames(room).includes(room.players[0].name), false);
  assert.equal(npcNames(room).includes('离席选手#1017'), false);
});

test('NPC checks each skill ledger entry: offsetting changes fail, all-zero and prevented changes qualify', () => {
  const room = npcRoom(), first = room.rounds[0].results[0];
  first.trace = [{ playerId: 'p1', roleId: 6, delta: 1 }, { playerId: 'p1', roleId: 6, delta: -1 }];
  assert.equal(npcNames(room).includes(room.players[0].name), false);
  first.trace = [{ playerId: 'p1', roleId: 13, delta: 0, attemptedDelta: -2, turtleAdjusted: true }];
  assert.equal(npcNames(room).includes(room.players[0].name), true);
  first.trace[0] = { playerId: 'p1', roleId: 13, delta: 0, attemptedDelta: -2, immune: true };
  assert.equal(npcNames(room).includes(room.players[0].name), true);
  first.skillScore = 1;
  assert.equal(npcNames(room).includes(room.players[0].name), false);
});

test('NPC cannot use a truncated zero recipient ledger to ignore offsetting shared entries', () => {
  const room = npcRoom();
  room.rounds[0].results[0].trace = [{ playerId: 'p1', roleId: 1, delta: 0 }];
  room.rounds[0].skillTrace = [{ playerId: 'p1', roleId: 6, delta: 1 }, { playerId: 'p1', roleId: 6, delta: -1 }];
  assert.equal(npcNames(room).includes(room.players[0].name), false);
  assert.equal(npcNames(room).includes(room.players[1].name), true);
});

test('stale God traces cannot grant awards before binding, after changed entry timing, or to the present judge', () => {
  for (const [roleId, id, payload, prepare] of [
    [20, 'panda_savior', {}, room => room], [5, 'turtle_breath', {}, protectedTurtle],
    [28, 'chosen_one_koi', { dice: [6, 6] }, room => room], [26, 'bomb_defusal_expert', {}, room => room],
    [25, 'mastermind_flamingo', { targetId: 'p2' }, plottingFlamingo], [27, 'comeback_dog', {}, positiveDog],
  ]) {
    const room = archive(prepare(fixture(roleId, { mode: 'god', payload })));
    for (const mutate of [
      round => { round.number = 1; round.god.effectStartRound = 21; },
      round => { delete round.god.boundPlayerId; },
      round => { round.godResult.boundPlayerId = 'p2'; },
      round => { delete round.godResult.judgeName; },
      round => { round.godResult.playerId = 'another-god'; },
    ]) {
      const altered = structuredClone(room); mutate(altered.rounds[0]);
      assert.deepEqual(awards(altered, id), [], id);
    }
  }
  const earlyLion = selfJudgment(fixture(1, { mode: 'god', payload: { gameRound: 10, effectiveRound: 11 } }));
  earlyLion.roundNumber = 1; earlyLion.current.god.effectStartRound = 12;
  earlyLion.current.rankings = ['p2', 'p3', 'p1', 'p4', 'p5', 'p6', 'p7', 'p8'];
  earlyLion.current.eliminationRounds.p3 = 20;
  assert.deepEqual(awards(archive(earlyLion), 'fallen_lion_king'), []);
});

test('NPC does not invent an empty ledger for old records and supports complete shared traces and archive duplicates', () => {
  const room = npcRoom();
  for (const round of room.rounds) {
    delete round.skillTrace;
    for (const result of round.results) delete result.trace;
  }
  assert.deepEqual(npcNames(room), []);
  for (const round of room.rounds) round.skillTrace = [];
  assert.deepEqual(npcNames(room), room.players.map(player => player.name));
  room.rounds.push(structuredClone(room.rounds[0]));
  assert.deepEqual(npcNames(room), room.players.map(player => player.name));
  room.rounds.at(-1).results[0].skillScore = 1;
  assert.deepEqual(npcNames(room), [], 'contradictory duplicate games cannot prove a full-match zero');
});

test('NPC belongs to each archived God who actually shared at least two zero-ledger games', () => {
  const room = npcRoom(); room.god = { id: 'god-seat', name: '后来裁判#9999' };
  for (const round of room.rounds) round.godResult = { ...structuredClone(round.results[0]), kind: 'god', playerId: 'god-seat', boundPlayerId: 'p1', judgeName };
  assert.equal(npcNames(room).includes(judgeName), true);
  assert.equal(npcNames(room).includes(room.god.name), false);
  room.rounds[0].godResult.judgeName = '前任裁判#1000';
  assert.equal(npcNames(room).includes(judgeName), false);
});

test('new awards share confirmation-only, normal-room and per-game idempotent event rules', () => {
  const room = archive(fixture(28, { payload: { dice: [6, 6] } }));
  room.rounds.push({ ...structuredClone(room.rounds[0]), number: 3, confirmedAt: '2026-10-18T12:00:00.000Z' });
  room.rounds.push(structuredClone(room.rounds[0]));
  const events = gameplayAchievementEvents(room).filter(item => item.id === 'chosen_one_koi');
  assert.equal(events.length, 2);
  assert.notEqual(events[0].eventKey, events[1].eventKey);
  assert.equal(awards(room, 'chosen_one_koi').length, 1);
  assert.deepEqual(gameplayAchievementEvents({ ...room, demo: true }), []);
  assert.deepEqual(gameplayAchievementEvents({ ...room, tutorial: true }), []);
  const pending = structuredClone(room); pending.rounds.forEach(round => { delete round.confirmedAt; });
  assert.deepEqual(gameplayAchievementEvents(pending), []);
  const npc = npcRoom();
  assert.deepEqual(gameplayAchievementEvents({ ...npc, demo: true }), []);
  assert.deepEqual(gameplayAchievementEvents({ ...npc, tutorial: true }), []);
});
