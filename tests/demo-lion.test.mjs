import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoController, DemoTournamentEngine } from '../lib/demo.mjs';
import { demoLionBoardPlan } from '../lib/demo-lion.mjs';
import { evaluateLionSurvivorBoard } from '../lib/lion-rule.mjs';

function fixture({ mode = 'judge', copied = false } = {}) {
  const engine = new DemoTournamentEngine(), judge = engine.createSession({ name: 'DemoLionJudge', role: 'judge' });
  const id = engine.createRoom(judge.token, { title: '狮子独立模拟', plannedRounds: 1 }).id;
  const controller = new DemoController(engine, { mode, random: () => 0 });
  for (let index = 0; index < 8; index++) controller.fillSeat(id, judge.token);
  const room = () => engine.getPrivateRoom(id), ids = room().players.map(player => player.id);
  room().phase = 'playing'; room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, index === 0 ? copied ? 7 : 1 : index === 1 && copied ? 1 : 14]));
  const act = (token, type, fields = {}) => controller.act(id, token, { type, ...fields });
  const playerToken = controller.botToken(room(), ids[0]);
  if (copied) {
    room().phase = 'pregame';
    act(playerToken, 'request_skill', { payload: { mode: 'copy', targetId: ids[1] } });
    act(judge.token, 'resolve_skill', { requestId: room().current.skills.at(-1).id, approved: true });
    room().phase = 'playing';
  }
  act(playerToken, 'request_skill', { payload: { gameRound: 10, ...(copied ? { mode: 'use' } : {}) } });
  const requestId = room().current.skills.findLast(request => request.playerId === ids[0] && request.kind !== 'copy').id;
  act(judge.token, 'resolve_skill', { requestId, approved: true });
  const request = () => room().current.skills.find(item => item.id === requestId);
  return { engine, controller, judge, id, ids, room, act, requestId, request };
}

for (const mode of ['player', 'judge', 'auto', 'test']) test(`${mode} controller binds current lion using the ordinary complete-board action, receipt and execution`, () => {
  const g = fixture({ mode }), before = structuredClone({ rankings: g.room().current.rankings, deaths: g.room().current.eliminationRounds,
    kills: g.room().current.combatEvents });
  const plan = g.controller.judgePlan(g.room(), g.judge.token, { requestId: g.requestId });
  assert.equal(plan.payload.type, 'record_lion_survivor_board'); assert.equal(plan.payload.gameRound, 11);
  assert.equal(plan.payload.players.length, 8); assert.equal(plan.payload.targetId, undefined);
  const expected = evaluateLionSurvivorBoard({ room: g.room(), gameRound: 11, players: plan.payload.players }).targetId;
  g.controller.applyPlan(g.id, g.judge.token, plan);
  assert.equal(g.request().lionTargetId, expected); assert.equal(g.request().lionSelection, 'last_survivor_at_recruit_start');
  assert.deepEqual({ rankings: g.room().current.rankings, deaths: g.room().current.eliminationRounds, kills: g.room().current.combatEvents }, before);
  assert.deepEqual(g.request().collaboration.acknowledgedPlayerIds, []); assert.notEqual(g.request().executionConfirmed, true);
  g.controller.applyPlan(g.id, g.judge.token, g.controller.acknowledgementPlan(g.room(), g.requestId));
  const execute = g.controller.judgePlan(g.room(), g.judge.token, { requestId: g.requestId });
  assert.equal(execute.payload.type, 'complete_skill_collaboration'); g.controller.applyPlan(g.id, g.judge.token, execute);
  assert.equal(g.request().executionConfirmed, true); assert.ok(g.request().collaboration.completedAt);
});

test('copied lion uses the same full-board plan and copy approval itself does not create a target', () => {
  const g = fixture({ copied: true }), plan = demoLionBoardPlan(g.room(), g.judge.token, g.requestId);
  const copy = g.room().current.skills.find(request => request.kind === 'copy');
  assert.equal(demoLionBoardPlan(g.room(), g.judge.token, copy.id), null);
  assert.equal(plan.payload.requestId, g.requestId); g.controller.applyPlan(g.id, g.judge.token, plan);
  assert.equal(g.request().lionTargetState, 'bound');
});

test('simulated boundary life uses death timing, ignores final-ranking order and never replaces human suspension', () => {
  const g = fixture(), first = demoLionBoardPlan(g.room(), g.judge.token);
  g.room().current.rankings[7] = g.ids[7]; g.room().current.eliminationRounds[g.ids[7]] = 10;
  const dead = demoLionBoardPlan(g.room(), g.judge.token);
  assert.equal(dead.payload.players.find(row => row.playerId === g.ids[7]).health, 0);
  g.room().current.eliminationRounds[g.ids[7]] = 11;
  const sameRound = demoLionBoardPlan(g.room(), g.judge.token);
  assert.deepEqual(sameRound.payload.players, first.payload.players);
  g.request().lionTargetState = 'conflict'; assert.equal(demoLionBoardPlan(g.room(), g.judge.token), null);
});
