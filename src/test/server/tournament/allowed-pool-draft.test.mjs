import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { startJudgeTestBots } from '#server/tournament/test-bot-room.mjs';
import { tickBetaTestBots } from '#server/tournament/beta-test-bots.mjs';
import { driver, seeded } from '#test/server/support/demo-views.mjs';
import { DemoController } from '#server/tournament/demo.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';

// A three-round sequential draft needs eight picks plus six bans plus one unused
// God ability, so a restricted room pool has to contain at least fifteen animals.
const POOL = ['elephant', 'mouse', 'deer', 'turtle', 'weasel', 'parrot', 'cat', 'rabbit', 'fox',
  'bear', 'skunk', 'pangolin', 'panda', 'hedgehog', 'dog'].map(key => legacyIdFor(key));
const inPool = roles => roles.map(Number).every(role => POOL.includes(role));

/** A real judge test-bot room driven only by public commands until round two's
 * sequential draft opens; the demo controller supplies the legal judge and seat choices. */
function botRoomAtRoundTwoDraft() {
  const random = seeded(41);
  let clock = Date.parse('2026-01-01T08:00:00.000Z'); // before real time: the bot tick reads the real clock
  const engine = new RoomEngine({}, { allowedAnimalRoleIds: POOL, betaTestRoomsEnabled: true, formalSettlementGuard: () => {},
    randomInt: maximum => Math.floor(random() * maximum), now: () => new Date(clock += 1000).toISOString() });
  const judge = engine.createSession({ role: 'judge', name: 'PoolJudge#1111' });
  const room = engine.createRoom(judge.token, { title: 'allowed pool draft', plannedRounds: 3 });
  const human = engine.createSession({ role: 'player', name: 'PoolHuman#2222' });
  engine.action(room.id, human.token, { type: 'join', seat: 8, revision: engine.getPrivateRoom(room.id).revision });
  startJudgeTestBots(engine, room.id, judge);
  assert.deepEqual(engine.getPrivateRoom(room.id).settings.allowedAnimalRoleIds, POOL);
  const controller = new DemoController(engine, { random });
  controller.state(room.id).bots = new Map(engine.getPrivateRoom(room.id).players.map(player => [player.id, player.sessionToken]));
  controller.act(room.id, judge.token, { type: 'draw' });
  clock += 10_000; // past the first-round draw reveal of this automatic-referee room
  tickBetaTestBots(engine, engine.getPrivateRoom(room.id));
  const drawn = engine.getPrivateRoom(room.id), humanId = drawn.players.find(player => !player.testBot).id;
  engine.action(room.id, human.token, { type: 'confirm_draw_animal', expectedRoleId: drawn.current.picks[humanId], revision: drawn.revision });
  controller.invalidated(room.id);
  controller.act(room.id, judge.token, { type: 'advance' });
  for (let step = 0; step < 400; step++) {
    const current = controller.privateRoom(room.id);
    if (current.roundNumber === 2 && current.phase === 'ban') return { engine, room, controller, judge, humanId };
    const plan = controller.plan(current, judge.token) ?? controller.judgePlan(current, judge.token) ?? controller.stagePlan(current, judge.token);
    assert.ok(plan, `no plan at ${current.roundNumber}:${current.phase} (${controller.waiting(current)})`);
    controller.applyPlan(room.id, judge.token, plan, current);
  }
  assert.fail('round two draft was not reached');
}

test('test-bot room: round-two draft only uses the room allowed animal pool', () => {
  const { engine, room, controller, judge, humanId } = botRoomAtRoundTwoDraft();
  const waiting = [];
  // Bot seats move only through the server's bot tick; the human seat makes its own legal choice.
  for (let step = 0; step < 20; step++) {
    waiting.push(...tickBetaTestBots(engine, engine.getPrivateRoom(room.id)).waiting);
    const current = engine.getPrivateRoom(room.id);
    if (!['ban', 'pick'].includes(current.phase) || Object.values(current.picks ?? {}).filter(Boolean).length === 8) break;
    controller.invalidated(room.id);
    const plan = controller.draftPlan(current, judge.token, { preferredPlayerId: humanId });
    if (plan?.playerId === humanId) controller.applyPlan(room.id, judge.token, plan, current);
  }
  assert.deepEqual(waiting, [], JSON.stringify(waiting));
  const current = engine.getPrivateRoom(room.id).current;
  const bans = Object.values(current.bans ?? {}).flat(), picks = Object.values(current.picks ?? {}).filter(Boolean);
  assert.equal(bans.length, 6, 'round two bans 1+2+3 roles');
  assert.equal(picks.length, 8, `every seat picks, got ${picks.length}`);
  assert.ok(inPool([...bans, ...picks]),
    `off-pool draft roles: ${JSON.stringify([...bans, ...picks].filter(role => !POOL.includes(Number(role))))}`);
  assert.equal(tickBetaTestBots(engine, engine.getPrivateRoom(room.id)).changed, false,
    'a settled draft must not keep producing plans');
});

test('demo/tournament driver: allowed-pool room completes three archived rounds', () => {
  const f = driver({ plannedRounds: 3, options: { allowedAnimalRoleIds: POOL } });
  f.act('draw'); f.act('advance');
  for (let step = 0; step < 600; step++) {
    const current = f.raw();
    if (current.phase === 'finished') break;
    const plan = f.controller.plan(current, f.judge.token)
      ?? f.controller.judgePlan(current, f.judge.token)
      ?? f.controller.stagePlan(current, f.judge.token);
    assert.ok(plan, `no controller plan at ${current.roundNumber}:${current.phase} (${f.controller.waiting(current)})`);
    assert.ok(!plan.payload.roles || inPool(plan.payload.roles), `off-pool ban plan: ${JSON.stringify(plan.payload.roles)}`);
    assert.ok(plan.payload.roleId == null || inPool([plan.payload.roleId]), `off-pool role plan: ${plan.payload.roleId}`);
    f.controller.applyPlan(f.room.id, f.judge.token, plan, current);
  }
  const view = f.view(), room = f.raw();
  assert.equal(view.phase, 'finished');
  assert.equal(view.rounds.length, 3);
  const roles = [...view.rounds.flatMap(round => [...Object.values(round.bans ?? {}).flat(), ...Object.values(round.picks ?? {}).filter(Boolean)]),
    ...Object.values(room.current.picks ?? {}).filter(Boolean)];
  assert.ok(inPool(roles), `off-pool archived roles: ${JSON.stringify(roles.filter(role => !POOL.includes(Number(role))))}`);
});
