import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { startJudgeTestBots, tickTestBotRoom } from '#server/tournament/test-bot-room.mjs';
import { tickBetaTestBots } from '#server/tournament/beta-test-bots.mjs';
import { driver } from '#test/server/support/demo-views.mjs';
import { legacyIdFor } from '#server/engine/rules/ruleset.mjs';

// A three-round sequential draft needs eight picks plus six bans plus one unused
// God ability, so a restricted room pool has to contain at least fifteen animals.
const POOL = ['elephant', 'mouse', 'deer', 'turtle', 'weasel', 'parrot', 'cat', 'rabbit', 'fox',
  'bear', 'skunk', 'pangolin', 'panda', 'hedgehog', 'dog'].map(key => legacyIdFor(key));
const inPool = roles => roles.map(Number).every(role => POOL.includes(role));

function botRoom() {
  const engine = new RoomEngine({}, { allowedAnimalRoleIds: POOL, betaTestRoomsEnabled: true,
    formalSettlementGuard: () => {}, randomInt: maximum => maximum - 1, joinCodeRandomInt: maximum => maximum - 1 });
  const judge = engine.createSession({ role: 'judge', name: 'PoolJudge#1111' });
  const room = engine.createRoom(judge.token, { title: 'allowed pool draft', plannedRounds: 3 });
  const human = engine.createSession({ role: 'player', name: 'PoolHuman#2222' });
  engine.action(room.id, human.token, { type: 'join', seat: 8, revision: engine.getPrivateRoom(room.id).revision });
  startJudgeTestBots(engine, room.id, judge);
  // Enter the real round-two sequential draft: three lowest players ban first.
  const privateRoom = engine.getPrivateRoom(room.id), ids = privateRoom.players.map(player => player.id);
  assert.deepEqual(privateRoom.settings.allowedAnimalRoleIds, POOL);
  const state = engine.serialize(), target = state.rooms[room.id];
  target.phase = 'ban'; target.roundNumber = 2; target.revision = (target.revision ?? 0) + 1;
  target.current = { ...target.current, bans: {}, banConfirmed: {}, picks: {}, pickReady: {}, lockedPickIds: [],
    banOrder: [ids[2], ids[1], ids[0]], pickOrder: [...ids].reverse(), draftTurnId: ids[2] };
  engine.restore(state);
  return { engine, room };
}

test('test-bot room: round-two draft only uses the room allowed animal pool', () => {
  const { engine, room } = botRoom();
  const result = tickBetaTestBots(engine, engine.getPrivateRoom(room.id));
  assert.deepEqual(result.waiting, [], JSON.stringify(result.waiting));
  const current = engine.getPrivateRoom(room.id).current;
  const bans = Object.values(current.bans ?? {}).flat(), picks = Object.values(current.picks ?? {}).filter(Boolean);
  assert.equal(bans.length, 6, 'round two bans 1+2+3 roles');
  assert.ok(picks.length >= 7, `bots must pick every bot seat, got ${picks.length}`);
  assert.ok(inPool([...bans, ...picks]),
    `off-pool draft roles: ${JSON.stringify([...bans, ...picks].filter(role => !POOL.includes(Number(role))))}`);
  assert.equal(tickTestBotRoom(engine, engine.getPrivateRoom(room.id)), false,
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
