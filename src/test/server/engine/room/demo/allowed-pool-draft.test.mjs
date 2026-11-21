import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { startJudgeTestBots } from '#server/tournament/test-bot-room.mjs';
import { tickBetaTestBots } from '#server/tournament/beta-test-bots.mjs';
import { driver } from '#test/server/support/demo-views.mjs';
import { seeded } from '#test/server/support/seeded.mjs';
import { DemoController } from '#server/tournament/demo.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// A three-round sequential draft needs eight picks plus six bans plus one unused
// God ability, so a restricted room pool has to contain at least fifteen animals.
const POOL = ['elephant', 'mouse', 'deer', 'turtle', 'weasel', 'parrot', 'cat', 'rabbit', 'fox',
  'bear', 'skunk', 'pangolin', 'panda', 'hedgehog', 'dog'].map(key => key);
const inPool = roles => roles.every(role => POOL.includes(role));

/** A real judge test-bot room driven only by public commands until round two's
 * sequential draft opens; the demo controller supplies the legal judge and seat choices. */
function botRoomAtRoundTwoDraft() {
  const random = seeded(41);
  let clock = Date.parse('2026-01-01T08:00:00.000Z'); // before real time: the bot tick reads the real clock
  const engine = new RoomEngine({}, { allowedAnimalKeys: POOL, betaTestRoomsEnabled: true, formalSettlementGuard: () => {},
    randomInt: maximum => Math.floor(random() * maximum), now: () => new Date(clock += 1000).toISOString() });
  const judge = engine.createSession({ role: 'judge', name: 'PoolJudge#1111' });
  const room = engine.createRoom(judge.token, { title: 'allowed pool draft', plannedRounds: 3 });
  const human = engine.createSession({ role: 'player', name: 'PoolHuman#2222' });
  engine.action(room.id, human.token, { type: 'join', seat: 8, revision: engine.roomRevision(room.id) });
  startJudgeTestBots(engine, room.id, judge);
  assert.deepEqual(stored(engine.getPrivateRoom(room.id)).settings.allowedAnimalKeys, POOL);
  const controller = new DemoController(engine, { random });
  controller.state(room.id).bots = new Map(stored(engine.getPrivateRoom(room.id)).players.map(player => [player.id, player.sessionToken]));
  controller.act(room.id, judge.token, { type: 'draw' });
  clock += 10_000; // past the first-round draw reveal of this automatic-referee room
  tickBetaTestBots(engine, engine.getPrivateRoom(room.id));
  const drawn = stored(engine.getPrivateRoom(room.id)), humanId = drawn.players.find(player => !player.testBot).id;
  engine.action(room.id, human.token, { type: 'confirm_draw_animal', expectedAnimalKey: drawn.draft.picks[humanId], revision: drawn.revision });
  controller.invalidated(room.id);
  controller.act(room.id, judge.token, { type: 'advance' });
  for (let step = 0; step < 400; step++) {
    const current = controller.privateRoom(room.id);
    if (stored(current).game === 2 && stored(current).phase === 'ban') return { engine, room, controller, judge, humanId };
    const plan = controller.plan(current, judge.token) ?? controller.judgePlan(current, judge.token) ?? controller.stagePlan(current, judge.token);
    assert.ok(plan, `no plan at ${stored(current).game}:${stored(current).phase} (${controller.waiting(current)})`);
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
    if (!['ban', 'pick'].includes(stored(current).phase) || Object.values(stored(current).draft.picks).filter(Boolean).length === 8) break;
    controller.invalidated(room.id);
    const plan = controller.draftPlan(current, judge.token, { preferredPlayerId: humanId });
    if (plan?.playerId === humanId) controller.applyPlan(room.id, judge.token, plan, current);
  }
  assert.deepEqual(waiting, [], JSON.stringify(waiting));
  const { draft } = stored(engine.getPrivateRoom(room.id));
  const bans = Object.values(draft.bans).flat(), picks = Object.values(draft.picks).filter(Boolean);
  assert.equal(bans.length, 6, 'round two bans 1+2+3 roles');
  assert.equal(picks.length, 8, `every seat picks, got ${picks.length}`);
  assert.ok(inPool([...bans, ...picks]),
    `off-pool draft roles: ${JSON.stringify([...bans, ...picks].filter(role => !POOL.includes(role)))}`);
  assert.equal(tickBetaTestBots(engine, engine.getPrivateRoom(room.id)).changed, false,
    'a settled draft must not keep producing plans');
});

test('demo/tournament driver: allowed-pool room completes three archived rounds', () => {
  const f = driver({ plannedRounds: 3, options: { allowedAnimalKeys: POOL } });
  f.act('draw'); f.act('advance');
  for (let step = 0; step < 600; step++) {
    const current = f.raw();
    if (stored(current).phase === 'finished') break;
    const plan = f.controller.plan(current, f.judge.token)
      ?? f.controller.judgePlan(current, f.judge.token)
      ?? f.controller.stagePlan(current, f.judge.token);
    assert.ok(plan, `no controller plan at ${stored(current).game}:${stored(current).phase} (${f.controller.waiting(current)})`);
    assert.ok(!plan.payload.roles || inPool(plan.payload.roles), `off-pool ban plan: ${JSON.stringify(plan.payload.roles)}`);
    assert.ok(plan.payload.animalKey == null || inPool([plan.payload.animalKey]), `off-pool role plan: ${plan.payload.animalKey}`);
    f.controller.applyPlan(f.room.id, f.judge.token, plan, current);
  }
  const room = f.raw(), games = stored(room).games;
  assert.equal(stored(room).phase, 'finished');
  assert.equal(games.length, 3);
  const drafts = games.map(round => round.records.draft);
  const draftRoles = draft => [...Object.values(draft.bans ?? {}).flat(), ...Object.values(draft.picks ?? {}).filter(Boolean)];
  const roles = [...drafts.flatMap(draftRoles),
    ...Object.values(stored(room).draft.picks).filter(Boolean)];
  assert.ok(inPool(roles), `off-pool archived roles: ${JSON.stringify(roles.filter(role => !POOL.includes(role)))}`);
});

test('真实beta机器人只做声明和本人回执，不运行动物模拟战报或裁判计划', () => {
  const pool = ['goshawk', 'fox', 'dog', 'hedgehog', 'spider', 'wolf', 'peacock', 'turtle',
    ...POOL.filter(key => !['goshawk', 'fox', 'dog', 'hedgehog', 'spider', 'wolf', 'peacock', 'turtle'].includes(key))];
  let clock = Date.parse('2026-01-01T08:00:00.000Z');
  const engine = new RoomEngine({}, { allowedAnimalKeys: pool, betaTestRoomsEnabled: true,
    formalSettlementGuard: () => {}, randomInt: max => max - 1, joinCodeRandomInt: max => max - 1,
    now: () => new Date(clock).toISOString() });
  const judge = engine.createSession({ role: 'judge', name: 'SafetyJudge#1001' });
  const created = engine.createRoom(judge.token, { title: 'Real beta choices, no simulated facts', plannedRounds: 1 });
  const human = engine.createSession({ role: 'player', name: 'SafetyHuman#1002' });
  const act = (type, fields = {}, actor = judge) => engine.action(created.id, actor.token,
    { type, revision: engine.roomRevision(created.id), ...fields });
  act('join', { seat: 8 }, human);
  startJudgeTestBots(engine, created.id, judge);
  act('draw');
  clock += 10_000;
  tickBetaTestBots(engine, engine.storedRoom(created.id));
  act('confirm_draw_animal', { expectedAnimalKey: stored(engine.storedRoom(created.id)).draft.picks[
    stored(engine.storedRoom(created.id)).players.find(player => !player.testBot).id] }, human);
  act('choose_god_role', { animalKey: 'bear' });
  act('advance');
  const actions = [];
  for (let step = 0; step < 3; step++) actions.push(...tickBetaTestBots(engine, engine.storedRoom(created.id)).actions);
  const preparation = stored(engine.storedRoom(created.id)).live.preparation;
  act('start_game', { skipPregamePlayerIds: preparation.waitingIds });
  for (let step = 0; step < 3; step++) actions.push(...tickBetaTestBots(engine, engine.storedRoom(created.id)).actions);
  assert.ok(actions.some(action => action.type === 'request_skill'));
  assert.ok(actions.every(action => ['request_skill', 'acknowledge_skill_collaboration'].includes(action.type)));
  const current = stored(engine.storedRoom(created.id));
  for (const field of ['ruleFacts', 'combatEvents', 'combatReports', 'battleReports', 'damageReports', 'manualRuleHistory']) {
    assert.deepEqual(current.live[field] ?? [], [], `${field} cannot be fabricated by a real beta bot`);
  }
  assert.equal(current.binding.boundPlayerId == null, true);
  const goshawk = current.declarations.uses.find(use => use.animalKey === 'goshawk');
  assert.equal(current.receipts.declarationReceipts.find(use => use.id === goshawk.id)?.payload?.initialArmorByPlayer, undefined);
});

test('真实beta机器人提出选择形态但等待裁判确认，不替裁判登记事实', () => {
  const pool = ['chameleon', ...POOL];
  let clock = Date.parse('2026-01-01T08:00:00.000Z');
  const engine = new RoomEngine({}, { allowedAnimalKeys: pool, betaTestRoomsEnabled: true,
    formalSettlementGuard: () => {}, randomInt: max => max - 1, joinCodeRandomInt: max => max - 1,
    now: () => new Date(clock).toISOString() });
  const judge = engine.createSession({ role: 'judge', name: 'SelectionJudge#1001' });
  const created = engine.createRoom(judge.token, { title: 'Real beta selection ownership', plannedRounds: 1 });
  const human = engine.createSession({ role: 'player', name: 'SelectionHuman#1002' });
  const act = (type, fields = {}, actor = judge) => engine.action(created.id, actor.token,
    { type, revision: engine.roomRevision(created.id), ...fields });
  act('join', { seat: 8 }, human);
  startJudgeTestBots(engine, created.id, judge);
  act('draw'); clock += 10_000;
  tickBetaTestBots(engine, engine.storedRoom(created.id));
  const drawn = stored(engine.storedRoom(created.id)), humanId = drawn.players.find(player => !player.testBot).id;
  act('confirm_draw_animal', { expectedAnimalKey: drawn.draft.picks[humanId] }, human);
  act('choose_god_role', { animalKey: 'bear' });
  act('advance');
  const bot = stored(engine.storedRoom(created.id)).players.find(player => player.testBot
    && stored(engine.storedRoom(created.id)).draft.picks[player.id] === 'chameleon');
  assert.ok(bot, 'fixture draws the selection capability for a real beta bot');
  const actions = tickBetaTestBots(engine, engine.storedRoom(created.id)).actions;
  assert.ok(actions.some(action => action.playerId === bot.id && action.type === 'prepare_animal_choice'));
  assert.ok(actions.some(action => action.playerId === bot.id && action.type === 'choose_animal_form'));
  assert.ok(actions.every(action => !['confirm_animal_form', 'record_animal_input', 'record_skill_battle'].includes(action.type)));
  const before = stored(engine.storedRoom(created.id)).draft.abilitySelections[bot.id];
  assert.equal(before.status, 'pending');
  assert.ok(before.options.includes(before.chosenAnimalKey));
  tickBetaTestBots(engine, engine.storedRoom(created.id));
  assert.equal(stored(engine.storedRoom(created.id)).draft.abilitySelections[bot.id].status, 'pending');
  act('confirm_animal_form', { ownerId: bot.id, animalKey: before.chosenAnimalKey });
  assert.equal(stored(engine.storedRoom(created.id)).draft.abilitySelections[bot.id].status, 'confirmed');
});
