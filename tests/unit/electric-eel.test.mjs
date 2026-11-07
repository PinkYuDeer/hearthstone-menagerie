import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_NAMES, EEL_USE_LIMIT, REFLECTABLE_EXECUTION_ROLE_IDS, validateSkillRequest, validateSkillBattleReport, applySkill, runtimeSkillEffect, skillStageFor, skillUseLimit, skillNotices, calcSettlement, eelParalysisState } from '../../lib/skills.mjs';
import { isExecutionAbility, isGlobalNotificationAbility } from '../../lib/execution.mjs';
import { roleIdForAnimal } from '../../lib/animal-keys.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';

const EEL = roleIdForAnimal('electric-eel');
const [CAT, FOX, BEAR, SKUNK, PARROT, DOG, HEDGEHOG, ROOSTER] = ['cat', 'fox', 'bear', 'skunk', 'parrot', 'dog', 'hedgehog', 'rooster'].map(key => roleIdForAnimal(key));

function room(picks = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  return { players, roundNumber: 2, rounds: [], phase: 'playing', workflowVersion: 2,
    current: { picks: Object.fromEntries(players.map(p => [p.id, picks[p.id] ?? CAT])),
      rankings: players.map(p => p.id), skills: [], combatEvents: [], battleReports: [], adjustments: {}, eliminationRounds: {} } };
}

let order = 0;
function declare(r, playerId, payload, { kind, status = 'approved', ...extra } = {}) {
  const request = { playerId, payload, ...(kind ? { kind } : {}) };
  const skill = { id: `s${r.current.skills.length}`, ...request, ...validateSkillRequest(r, request), status, approvedOrder: ++order, executionConfirmed: true, ...extra };
  r.current.skills.push(skill);
  if (status === 'approved') applySkill(r, skill);
  return skill;
}
const paralyse = (r, playerId, targetId, effectiveRound, options) => declare(r, playerId, { targetId, gameRound: effectiveRound - 1, effectiveRound }, options);
const passive = (r, id, playerId, roleId) => { const skill = { id, playerId, roleId, kind: 'use', status: 'approved', automatic: true, payload: {} }; r.current.skills.push(skill); return skill; };
const score = (r, id) => calcSettlement(r).results.find(result => result.playerId === id);

test('electric eel is animal 33: a during-play directed execution declared one round ahead, three per game', () => {
  assert.equal(EEL, 33);
  assert.equal(ROLE_NAMES[EEL], '电鳗');
  assert.equal(EEL_USE_LIMIT, 3);
  assert.ok(REFLECTABLE_EXECUTION_ROLE_IDS.includes(EEL));
  const r = room({ p1: EEL });
  assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { effectiveRound: 5 } }), /目标选手不存在/);
  assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { targetId: 'p1', effectiveRound: 5 } }), /另一名玩家/);
  assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { targetId: 'p2' } }), /申报回合或生效回合/);
  assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { targetId: 'p2', gameRound: 4, effectiveRound: 6 } }), /提前一回合/);
  const skill = paralyse(r, 'p1', 'p2', 5);
  assert.deepEqual([skill.payload.gameRound, skill.payload.effectiveRound], [4, 5]);
  assert.equal(validateSkillRequest(r, { playerId: 'p1', payload: { targetId: 'p3', gameRound: 6 } }).payload.effectiveRound, 7, 'the effect round follows the declaration round');
  assert.equal(skillStageFor(r, skill), 'during');
  assert.equal(skillUseLimit(r, skill), 3);
  assert.ok(isExecutionAbility(r, skill) && !isGlobalNotificationAbility(r, skill));
  const effect = runtimeSkillEffect(r, skill);
  assert.deepEqual([effect.targetIds, effect.effectRound, effect.ineffective], [['p2'], 5, false]);
  assert.match(skill.summary, /第 5 回合麻痹 选手2/);
});

test('once per round, never the same player in consecutive rounds, three uses, bears cannot be chosen', () => {
  const r = room({ p1: EEL, p3: BEAR });
  paralyse(r, 'p1', 'p2', 5);
  assert.throws(() => paralyse(r, 'p1', 'p4', 5), /每回合只能发动一次/);
  assert.throws(() => paralyse(r, 'p1', 'p2', 6), /连续两回合/);
  assert.throws(() => paralyse(r, 'p1', 'p2', 4), /连续两回合/);
  assert.throws(() => paralyse(r, 'p1', 'p3', 6), /巨型免疫保护/);
  paralyse(r, 'p1', 'p4', 6);
  paralyse(r, 'p1', 'p2', 7);
  assert.throws(() => paralyse(r, 'p1', 'p5', 9), /只能发动三次/);
  // A pending declaration reserves its allowance; a returned one does not.
  const pending = room({ p1: EEL });
  const held = paralyse(pending, 'p1', 'p2', 3, { status: 'pending' });
  assert.throws(() => paralyse(pending, 'p1', 'p4', 3, { status: 'pending' }), /每回合只能/);
  held.status = 'rejected';
  assert.doesNotThrow(() => paralyse(pending, 'p1', 'p4', 3));
});

test('the paralysed player cannot declare in-game skills during the effective round', () => {
  const r = room({ p1: EEL, p2: CAT, p3: FOX });
  paralyse(r, 'p1', 'p2', 5);
  paralyse(r, 'p1', 'p3', 7);
  assert.throws(() => validateSkillRequest(r, { playerId: 'p2', payload: { gameRound: 5, effectiveRound: 6 } }), error => error.status === 409 && /第 5 回合被电鳗麻痹/.test(error.message));
  assert.doesNotThrow(() => validateSkillRequest(r, { playerId: 'p2', payload: { gameRound: 6, effectiveRound: 7 } }));
  assert.throws(() => validateSkillRequest(r, { playerId: 'p3', payload: { targetId: 'p5', gameRound: 7, effectiveRound: 8 } }), /被电鳗麻痹/);
  assert.doesNotThrow(() => validateSkillRequest(r, { playerId: 'p4', payload: { gameRound: 5, effectiveRound: 6 } }), 'other players are unaffected');
  // A declaration still awaiting the judge does not paralyse anyone yet.
  const pending = room({ p1: EEL, p2: CAT });
  paralyse(pending, 'p1', 'p2', 5, { status: 'pending' });
  assert.doesNotThrow(() => validateSkillRequest(pending, { playerId: 'p2', payload: { gameRound: 5, effectiveRound: 6 } }));
});

test('declared, not yet effective in-game skills are interrupted without refunding their uses', () => {
  const r = room({ p1: EEL, p2: CAT, p3: FOX });
  const early = declare(r, 'p2', { gameRound: 3, effectiveRound: 4 });
  const cat = declare(r, 'p2', { gameRound: 4, effectiveRound: 5 });
  const fox = declare(r, 'p3', { targetId: 'p6', gameRound: 5, effectiveRound: 6 }, { status: 'pending' });
  const eel = paralyse(r, 'p1', 'p2', 5);
  const eel2 = paralyse(r, 'p1', 'p3', 6);
  const { interruptions } = eelParalysisState(r);
  assert.deepEqual([...interruptions.keys()].sort(), [cat.id, fox.id].sort());
  assert.equal(interruptions.get(cat.id).requestId, eel.id);
  assert.equal(interruptions.get(fox.id).requestId, eel2.id, 'a pending declaration is interrupted too');
  assert.equal(runtimeSkillEffect(r, early).ineffective, false, 'an effect that already happened stays');
  const interrupted = runtimeSkillEffect(r, cat);
  assert.deepEqual([interrupted.interrupted, interrupted.ineffective, interrupted.targetIds], [true, true, []]);
  assert.match(interrupted.summary, /被打断取消，次数不返还/);
  const notices = skillNotices(r);
  assert.equal(notices.find(notice => notice.requestId === cat.id).ineffective, true);
  assert.deepEqual(notices.find(notice => notice.requestId === eel.id).interruptedRequestIds, [cat.id]);
  assert.match(notices.find(notice => notice.requestId === eel.id).summary, /已打断 选手2 的 1 项/);
  assert.throws(() => declare(r, 'p2', { gameRound: 7, effectiveRound: 8 }), /只能发动两次/, 'the interrupted cat keeps its use');
  // Returning an interrupted declaration afterwards does not refund it either.
  fox.status = 'rejected';
  fox.eelInterruption = { requestId: eel2.id };
  declare(r, 'p3', { targetId: 'p6', gameRound: 8, effectiveRound: 9 });
  declare(r, 'p3', { targetId: 'p6', gameRound: 9, effectiveRound: 10 });
  assert.throws(() => declare(r, 'p3', { targetId: 'p6', gameRound: 10, effectiveRound: 11 }), /只能发动三次/);
});

test('an earlier-resolved paralysis interrupts a later eel in the same round; it never interrupts itself', () => {
  const r = room({ p1: EEL, p2: EEL });
  const first = paralyse(r, 'p1', 'p2', 5);
  const second = paralyse(r, 'p2', 'p1', 5);
  const state = eelParalysisState(r);
  assert.deepEqual(state.paralyses.map(item => item.requestId), [first.id]);
  assert.equal(state.interruptions.get(second.id).requestId, first.id);
  assert.equal(runtimeSkillEffect(r, first).ineffective, false);
  assert.equal(runtimeSkillEffect(r, second).ineffective, true);
});

test('passive scores of the paralysed round do not count: dog survival, hedgehog, rooster courage', () => {
  const r = room({ p1: EEL, p2: DOG, p3: HEDGEHOG, p4: ROOSTER });
  const dog = passive(r, 'dog', 'p2', DOG);
  passive(r, 'hog', 'p3', HEDGEHOG);
  const rooster = passive(r, 'rooster', 'p4', ROOSTER);
  paralyse(r, 'p1', 'p2', 5);
  paralyse(r, 'p1', 'p3', 6);
  paralyse(r, 'p1', 'p4', 7);
  const survival = gameRound => ({ ...validateSkillBattleReport(r, dog, { skillRequestId: 'dog', opponentId: 'p6', gameRound, killable: true, survived: true }), id: `dog-${gameRound}`, status: 'approved' });
  const courage = gameRound => ({ ...validateSkillBattleReport(r, rooster, { skillRequestId: 'rooster', metric: 'courage', opponentId: 'p6', gameRound, selfHealth: 5, opponentHealth: 20, damage: 12 }), id: `courage-${gameRound}`, status: 'approved', createdAt: `2026-11-07T00:00:0${gameRound}Z` });
  r.current.battleReports = [survival(5), survival(8), courage(7), courage(9)];
  r.current.combatEvents = [
    { id: 'hit6', killerId: 'p5', victimId: 'p3', gameRound: 6, damage: 12, lethal: false },
    { id: 'hit9', killerId: 'p6', victimId: 'p3', gameRound: 9, damage: 10, lethal: false },
  ];
  assert.equal(score(r, 'p2').skillScore, 1);
  assert.match(score(r, 'p2').note, /第 5 回合被电鳗麻痹，本回合苟活计分不计/);
  assert.equal(score(r, 'p5').skillScore, 0);
  assert.equal(score(r, 'p6').skillScore, -1);
  assert.match(score(r, 'p3').note, /第 6 回合 选手3 被电鳗麻痹/);
  const roosterTrace = score(r, 'p4').trace;
  assert.ok(roosterTrace.some(entry => /五德·勇：第 9 回合/.test(entry.label) && entry.delta === 1));
  assert.ok(roosterTrace.some(entry => /第 7 回合被电鳗麻痹，该回合勇不计/.test(entry.label) && entry.delta === 0));
  assert.equal(score(r, 'p4').skillScore, -4 + 1);
  assert.equal(score(r, 'p1').skillScore, 0, 'paralysis itself never scores');
});

test('a skunk on the paralysed target paralyses the eel itself for +0.5; even layers restore', () => {
  const r = room({ p1: EEL, p2: SKUNK, p3: CAT });
  declare(r, 'p2', { targetId: 'p3' });
  const own = paralyse(r, 'p1', 'p4', 6);
  const eel = paralyse(r, 'p1', 'p3', 5);
  const effect = runtimeSkillEffect(r, eel);
  assert.deepEqual([effect.targetIds, effect.reflected, effect.reversalChanged], [['p1'], true, true]);
  assert.match(effect.summary, /效果返回发动者：第 5 回合，选手1 被麻痹/);
  assert.equal(eelParalysisState(r).interruptions.get(own.id).requestId, eel.id, "the eel's own declaration is interrupted");
  assert.equal(runtimeSkillEffect(r, eel).ineffective, false, 'the redirected paralysis never interrupts itself');
  assert.doesNotThrow(() => validateSkillRequest(r, { playerId: 'p3', payload: { gameRound: 5, effectiveRound: 6 } }), 'the target is unaffected');
  assert.equal(score(r, 'p2').skillScore, 0.5);

  const even = room({ p1: EEL, p2: SKUNK, p5: PARROT, p3: CAT });
  declare(even, 'p2', { targetId: 'p3' });
  declare(even, 'p5', { mode: 'copy', targetId: 'p2' }, { kind: 'copy' });
  declare(even, 'p5', { targetId: 'p3' }, { kind: 'use' });
  const restored = runtimeSkillEffect(even, paralyse(even, 'p1', 'p3', 5));
  assert.deepEqual(restored.targetIds, ['p3']);
  assert.equal(score(even, 'p2').skillScore, -0.5);
  assert.equal(score(even, 'p5').skillScore, 0.5);
});

test('a parrot copy counts its own three uses; a first-game God may paralyse from round nine', () => {
  const r = room({ p1: EEL, p2: PARROT });
  for (const [target, round] of [['p3', 3], ['p4', 5], ['p5', 7]]) paralyse(r, 'p1', target, round);
  declare(r, 'p2', { mode: 'copy', targetId: 'p1' }, { kind: 'copy' });
  for (const [target, round] of [['p3', 3], ['p4', 5], ['p5', 7]]) declare(r, 'p2', { targetId: target, gameRound: round - 1, effectiveRound: round }, { kind: 'use' });
  assert.throws(() => declare(r, 'p2', { targetId: 'p6', gameRound: 9, effectiveRound: 10 }, { kind: 'use' }), /只能发动三次/);

  const first = room();
  first.roundNumber = 1;
  first.god = { id: 'god-seat', name: '裁判' };
  first.current.god = { boundPlayerId: 'p4', borrowedRoleId: EEL, effectStartRound: 9 };
  const god = payload => validateSkillRequest(first, { actorType: 'god', ownerId: 'god-seat', playerId: 'p4', roleId: EEL, payload });
  assert.throws(() => god({ targetId: 'p2', gameRound: 7, effectiveRound: 8 }), /第 9 回合起才生效/);
  assert.equal(god({ targetId: 'p2', gameRound: 8, effectiveRound: 9 }).payload.effectiveRound, 9);
});

test('the engine accepts a paralysis, notifies its target and marks the interrupted declaration', () => {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '麻痹裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `麻痹选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '电鳗', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (actor, type, payload = {}) => engine.action(roomId, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(ids.map((id, index) => [id, [EEL, CAT, 3, 4, 6, 9, FOX, 2][index]]));
  act(judge, 'start_game');
  const approve = request => { if (request.status === 'pending') act(judge, 'acknowledge_skill', { requestId: request.id }); };
  act(actors[1], 'request_skill', { payload: { gameRound: 4, effectiveRound: 5 } });
  const cat = () => room().current.skills.find(skill => skill.playerId === ids[1]);
  approve(cat());
  assert.equal(cat().status, 'approved');
  act(actors[0], 'request_skill', { payload: { targetId: ids[1], gameRound: 4, effectiveRound: 5 } });
  const eel = () => room().current.skills.find(skill => skill.playerId === ids[0]);
  assert.equal(eel().status, 'pending', 'the judge confirms a paralysis');
  assert.equal(cat().eelInterruption, undefined);
  act(judge, 'acknowledge_skill', { requestId: eel().id });
  assert.equal(eel().status, 'approved');
  assert.equal(eel().collaboration.mode, 'two_step');
  assert.deepEqual(eel().collaboration.playerIds, [ids[1]]);
  assert.match(eel().collaboration.prompt, /被麻痹回合不能申报小猫/);
  assert.equal(cat().eelInterruption.requestId, eel().id);
  assert.equal(cat().eelInterruption.effectRound, 5);
  assert.ok(cat().judgeUpdates.some(update => update.kind === 'eel_interrupted'));
  assert.notEqual(cat().executionStatus, 'awaiting_execution');
  assert.ok(room().current.notices.some(notice => notice.requestId === cat().id && notice.ineffective));
  assert.throws(() => act(actors[1], 'request_skill', { payload: { gameRound: 5, effectiveRound: 6 } }), /被电鳗麻痹/);
  act(actors[1], 'request_skill', { payload: { gameRound: 6, effectiveRound: 7 } });
  assert.equal(room().current.skills.filter(skill => skill.playerId === ids[1] && skill.status !== 'rejected').length, 2);
});
