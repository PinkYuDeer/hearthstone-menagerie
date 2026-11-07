import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_NAMES, ANIMAL_ROLE_COUNT, GOD_ROLE_ID, KOALA_LAST_ROUND, validateSkillRequest, applySkill, runtimeSkillEffect, skillStageFor, skillUseLimit, calcSettlement, REFLECTABLE_EXECUTION_ROLE_IDS } from '../../lib/skills.mjs';
import { isExecutionAbility, isGlobalNotificationAbility } from '../../lib/execution.mjs';
import { roleIdForAnimal } from '../../lib/animal-keys.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';

const KOALA = roleIdForAnimal('koala');

function room(picks = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  return { players, roundNumber: 2, rounds: [], phase: 'pregame', workflowVersion: 2,
    current: { picks: Object.fromEntries(players.map(p => [p.id, picks[p.id] ?? 8])),
      rankings: players.map(p => p.id), skills: [], combatEvents: [], battleReports: [], adjustments: {},
      eliminationRounds: {} } };
}

function declare(r, playerId, payload, kind) {
  const request = { playerId, payload, ...(kind ? { kind } : {}) };
  const skill = { id: `s${r.current.skills.length}`, ...request, ...validateSkillRequest(r, request), status: 'approved', executionConfirmed: true };
  r.current.skills.push(skill);
  applySkill(r, skill);
  return skill;
}

const all = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];
const without = (...ids) => all.filter(id => !ids.includes(id));

test('koala is animal 31, a once-per-game pregame declaration for rounds 1-7, and God follows it', () => {
  assert.equal(KOALA, 31);
  assert.equal(ROLE_NAMES[KOALA], '考拉');
  assert.equal(GOD_ROLE_ID, ANIMAL_ROLE_COUNT + 1);
  assert.equal(KOALA_LAST_ROUND, 7);
  assert.ok(REFLECTABLE_EXECUTION_ROLE_IDS.includes(KOALA));
  const r = room({ p1: KOALA });
  for (const gameRound of [0, 8, undefined]) assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { gameRound } }), /沉睡回合/);
  const skill = declare(r, 'p1', { gameRound: 4 });
  assert.equal(skillStageFor(r, skill), 'pre');
  assert.equal(skillUseLimit(r, skill), 1);
  assert.match(skill.summary, /第 3 回合进入战斗前 3 秒/);
  assert.ok(isExecutionAbility(r, skill) && isGlobalNotificationAbility(r, skill));
  const effect = runtimeSkillEffect(r, skill);
  assert.deepEqual(effect.targetIds, all, 'everyone sleeps, the koala included');
  assert.equal(effect.effectRound, 4);
  assert.match(effect.summary, /不得从手牌打出牌、不得升级酒馆/);
  assert.match(declare(room({ p1: KOALA }), 'p1', { gameRound: 1 }).summary, /开局时由裁判向全场公布/);
});

test('bear-protected players stay awake, and a skunk frees its odd-layer target for +0.5', () => {
  const bear = room({ p1: KOALA, p3: 11 });
  declare(bear, 'p3', {});
  assert.deepEqual(runtimeSkillEffect(bear, declare(bear, 'p1', { gameRound: 3 })).targetIds, without('p3'));

  const freed = room({ p1: KOALA, p2: 12 });
  declare(freed, 'p2', { targetId: 'p5' });
  const effect = runtimeSkillEffect(freed, declare(freed, 'p1', { gameRound: 3 }));
  assert.deepEqual(effect.targetIds, without('p5'));
  assert.match(effect.summary, /选手5 受臭鼬反弹，不受沉睡影响/);
  assert.equal(calcSettlement(freed).results.find(result => result.playerId === 'p2').skillScore, 0.5);
  assert.ok(calcSettlement(freed).results.filter(result => result.playerId !== 'p2').every(result => result.skillScore === 0));
});

test('the sleep does not happen when the koala is out before the announcement', () => {
  const r = room({ p1: KOALA });
  const skill = declare(r, 'p1', { gameRound: 5 });
  r.current.eliminationRounds.p1 = 3;
  const early = runtimeSkillEffect(r, skill);
  assert.equal(early.ineffective, true);
  assert.deepEqual(early.targetIds, []);
  assert.match(early.summary, /早于第 5 回合沉睡的公布时点/);
  r.current.eliminationRounds.p1 = 4;
  assert.equal(runtimeSkillEffect(r, skill).ineffective, false, 'out during the announcement round: already announced');
});

test('a parrot picks its own round independently; a first-game God cannot borrow it', () => {
  const r = room({ p1: KOALA, p2: 7 });
  declare(r, 'p1', { gameRound: 2 });
  declare(r, 'p2', { mode: 'copy', targetId: 'p1' }, 'copy');
  const copied = declare(r, 'p2', { gameRound: 6 }, 'use');
  assert.equal(runtimeSkillEffect(r, copied).effectRound, 6);

  const first = room();
  first.roundNumber = 1;
  first.god = { id: 'god-seat', name: '裁判' };
  first.current.god = { boundPlayerId: 'p4', borrowedRoleId: KOALA, effectStartRound: 9 };
  assert.throws(() => validateSkillRequest(first, { actorType: 'god', ownerId: 'god-seat', playerId: 'p4', roleId: KOALA, payload: { gameRound: 5 } }), /首局借用无效/);
  // The first-game God has nothing to declare, so pregame does not wait for it.
  first.phase = 'pregame';
  assert.equal(pregamePreparation(first).participants.find(item => item.kind === 'god').required, false);
  first.roundNumber = 2;
  first.current.god.effectStartRound = 1;
  assert.equal(pregamePreparation(first).participants.find(item => item.kind === 'god').required, true);
});

test('without a companion the sleep round stays secret until the koala or the judge announces it', async () => {
  const { TournamentEngine } = await import('../../lib/tournament.mjs');
  const { projectRoom } = await import('../../lib/visibility.mjs');
  const engine = new TournamentEngine({}, { autoConfirmScoreSkills: false });
  const judge = engine.createSession({ name: '沉睡裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `沉睡选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '考拉保密' }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, revision: room().revision, ...payload });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, [KOALA, 2, 3, 4, 6, 8, 9, 10][index]]));
  act(actors[0], 'request_skill', { payload: { gameRound: 5 } });
  const koala = () => room().current.skills.find(skill => skill.playerId === ids[0]);
  act(judge, 'acknowledge_skill', { requestId: koala().id });
  assert.equal(koala().status, 'approved');
  assert.equal(koala().collaboration, undefined, 'approval alone notifies nobody');
  assert.equal(koala().executionStatus, 'awaiting_announcement');
  const seen = playerId => JSON.stringify(projectRoom(room(), { playerId }).current);
  assert.doesNotMatch(seen(ids[3]), /全场（包含自己）沉睡|第 5 回合/);
  assert.equal(pregamePreparation(room()).awaitingAcknowledgementCount, 0, 'the secret does not hold up pregame');
  assert.throws(() => act(actors[3], 'announce_skill', { requestId: koala().id }), error => error.status === 403);
  act(actors[0], 'announce_skill', { requestId: koala().id });
  assert.equal(koala().fieldAnnouncedBy.role, 'player');
  assert.deepEqual([...koala().collaboration.playerIds].sort(), [...ids].sort());
  assert.match(seen(ids[3]), /第 5 回合全场（包含自己）沉睡/);
  assert.throws(() => act(judge, 'announce_skill', { requestId: koala().id }), error => error.status === 409);
});
