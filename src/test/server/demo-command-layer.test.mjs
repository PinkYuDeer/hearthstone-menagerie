import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { DemoEngine, DemoController } from '#server/tournament/demo.mjs';
import { demoClockPlan, demoFactPlan, demoOpeningFactPlan } from '#server/tournament/demo-facts.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';

const at = '2026-11-08T15:00:00.000Z';
const PHYSICAL_FACT_KINDS = new Set(['armor.initial', 'opponent.actual', 'kill.coverage', 'game.clock', 'game.terminal', 'board.recruitStart']);
const FABRICATED_ACTIONS = new Set(['record_pufferfish_order', 'rank']);

function setup({ seed = 29, clock = Date.parse(at), options = {} } = {}) {
  let state = seed;
  const random = () => { state = Math.imul(state, 1664525) + 1013904223 >>> 0; return state / 4294967296; };
  const engine = new DemoEngine({}, { randomInt: max => Math.floor(random() * max),
    demoAnimalRefreshNow: () => clock, ...options });
  const judge = engine.createSession({ name: 'DemoGuard#1001', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'demo command layer', plannedRounds: 3 });
  const controller = new DemoController(engine, { random });
  for (let seat = 0; seat < 8; seat++) controller.fillSeat(room.id, judge.token);
  const view = () => engine.getRoom(room.id, judge.token);
  const act = (type, payload = {}, token = judge.token) => engine.action(room.id, token, { type, revision: engine.roomRevision(room.id), ...payload });
  const advance = milliseconds => { clock += milliseconds; };
  return { engine, judge, room, controller, view, act, advance };
}

function openDraw(f, { confirmations = true } = {}) {
  f.act('draw');
  f.advance(8000);
  if (confirmations) {
    for (let count = 0; count < 8; count++) {
      const plan = f.controller.drawReadyPlan(f.engine.getPrivateRoom(f.room.id));
      if (!plan) break;
      f.controller.applyPlan(f.room.id, f.judge.token, plan);
    }
  }
  f.act('advance');
}

/** One legal demo operation per step, in the same order the tutorial driver uses. */
function drive(f, { limit = 3000, until = 'finished' } = {}) {
  const actions = [];
  for (let step = 0; step < limit; step++) {
    const room = f.engine.getPrivateRoom(f.room.id);
    if (until === 'finished' ? room.meta.phase === 'finished' : room.meta.phase === until) {
      return { reached: true, actions, steps: step, room };
    }
    const plan = f.controller.plan(room, f.judge.token)
      ?? f.controller.judgePlan(room, f.judge.token)
      ?? f.controller.stagePlan(room, f.judge.token);
    if (!plan) return { reached: false, actions, steps: step, room };
    f.controller.applyPlan(f.room.id, f.judge.token, plan, room);
    actions.push(plan.payload.type);
  }
  return { reached: false, actions, steps: limit, room: f.engine.getPrivateRoom(f.room.id) };
}

test('the demo driver runs the whole draft and pre-game through public commands', () => {
  const f = setup();
  openDraw(f);
  const result = drive(f, { limit: 60, until: 'playing' });
  assert.equal(result.reached, true, JSON.stringify({ phase: result.room.meta.phase, tail: result.actions.slice(-6) }));
  assert.ok(result.actions.includes('choose_god_role'));
  assert.ok(result.actions.includes('request_skill'));
  assert.ok(result.actions.includes('start_game'));
  assert.equal(f.view().phase, 'playing');
});

test('an unrelated real room in the same isolated engine never changes', () => {
  const f = setup();
  const real = f.engine.createRoom(f.judge.token, { title: 'real room untouched' });
  const before = f.engine.getRoom(real.id, f.judge.token);
  openDraw(f);
  drive(f, { limit: 60, until: 'playing' });
  assert.deepEqual(f.engine.getRoom(real.id, f.judge.token), before);
});

test('planning and reads never derive; commands derive once or twice', () => {
  let derives = 0;
  const f = setup({ options: { derive: (set, room) => { derives++; return deriveScores(set, room); } } });
  const baseline = derives;
  for (let count = 0; count < 5; count++) {
    const room = f.engine.getPrivateRoom(f.room.id);
    f.controller.plan(room, f.judge.token);
    f.controller.judgePlan(room, f.judge.token);
    f.controller.stagePlan(room, f.judge.token);
  }
  assert.equal(derives, baseline);
  const before = derives;
  f.act('draw');
  assert.ok(derives - before >= 1 && derives - before <= 2);
});

test('the first-round teaching example and the deer refresh hook stay isolated to the demo', () => {
  const f = setup();
  const opening = f.view().players[0];
  f.engine.demoOpeningPlayerId = opening.id;
  f.act('draw');
  f.advance(8000);
  const drawn = f.engine.getPrivateRoom(f.room.id).current.records.draft.picks;
  // The fixed example hands the visitor the elephant before the refresh lesson.
  assert.equal(drawn[opening.id], 'elephant');
  assert.equal(f.view().players.find(player => player.id === opening.id).number, 1);
  const token = f.controller.state(f.room.id).bots.get(opening.id);
  f.act('refresh_animal', { expectedAnimalKey: drawn[opening.id], operationId: 'demo-refresh-operation-0001' }, token);
  assert.equal(f.engine.getPrivateRoom(f.room.id).current.records.draft.picks[opening.id], 'deer');
});

test('demo-facts registers simulated physical facts only, once per coordinate', () => {
  const players = ['a', 'b', 'c'].map(id => ({ id }));
  const room = (factInputs = {}) => ({ meta: { phase: 'playing', gameNumber: 1 }, players,
    current: { records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords(), facts: { ...createFactRecords(), physicalPlacements: [null, 'b', null], ...factInputs } }, combatEvents: [], battleReports: [], combatReports: [],
      damageReports: [] } });
  assert.equal(demoOpeningFactPlan(room(), 'judge-token').payload.kind, 'armor.initial');
  assert.equal(demoOpeningFactPlan(room({ entries: [{ kind: 'armor.initial', status: 'accepted' }] }), 'judge-token'), null);
  assert.equal(demoFactPlan(room({ physicalPlacements: [null, null, null] }), 'judge-token'), null);
  const plans = [demoOpeningFactPlan(room(), 'judge-token'),
    demoFactPlan(room({ factInputs: { eliminationRounds: { b: 10 }, combatEvents: [{ id: 'module-kill', victimId: 'b', killerId: 'a', gameRound: 10, lethal: true }] } }), 'judge-token')];
  for (const plan of plans.filter(Boolean)) {
    assert.match(plan.payload.type, /^(record|revise|withdraw)_rule_fact$/);
    assert.ok(PHYSICAL_FACT_KINDS.has(plan.payload.kind), plan.payload.kind);
    assert.ok(!FABRICATED_ACTIONS.has(plan.payload.type));
  }
});

test('the recorded game clock opens the rabbit receipt window for a real acknowledgement', () => {
  const engine = new DemoEngine({}, { demoAnimalRefreshNow: () => Date.parse(at) });
  const judge = engine.createSession({ name: 'RabbitGuard#1001', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'rabbit clock' });
  const players = [];
  for (let seat = 1; seat <= 8; seat++) {
    const session = engine.createSession({ role: 'player', name: `Rabbit${seat}#${seat}` }); players.push(session);
    engine.action(room.id, session.token, { type: 'join', seat, revision: engine.roomRevision(room.id) });
  }
  const saved = engine.serialize(), raw = saved.rooms[room.id];
  raw.meta.phase = 'playing';
  raw.current.records.draft.picks = Object.fromEntries(raw.players.map((player, index) => [player.id, index === 0 ? 'rabbit' : 'turtle']));
  setDeclarations(raw, { uses: [submittedUse({ id: 'rabbit-use', playerId: raw.players[0].id, animalKey: 'rabbit', kind: 'use', payload: { gameRound: 3, effectiveRound: 4 }, submittedAt: at })], reviews: [{ id: 'rabbit-use', status: 'approved', reviewAuthority: 'system', approvedAt: at, resolvedAt: at, judgeUpdates: [], evidenceRevision: 0 }] });
  engine.restore(saved);
  const act = (session, type, payload = {}) => engine.action(room.id, session.token,
    { type, revision: engine.roomRevision(room.id), ...payload });
  const privateRoom = () => engine.getPrivateRoom(room.id);
  act(judge, 'notify_skill', { requestId: 'rabbit-use' });
  assert.throws(() => act(players[1], 'acknowledge_skill_collaboration', { requestId: 'rabbit-use' }), { status: 409 });
  const clockPlan = demoClockPlan(privateRoom(), judge.token);
  assert.equal(clockPlan.payload.kind, 'game.clock');
  act(judge, 'record_rule_fact', clockPlan.payload);
  const state = privateRoom().current.ruleProjection.executionStates['rabbit-use'];
  assert.equal(state.receiptWindow.state, 'active');
  assert.equal(state.receiptWindow.receiptRequired, true);
  act(players[1], 'acknowledge_skill_collaboration', { requestId: 'rabbit-use' });
  assert.ok(Object.values(privateRoom().current.obligations ?? {}).length > 0);
});

test('the test view time-travels through serialize and restore, not direct room writes', () => {
  const f = setup();
  openDraw(f);
  const checkpoint = f.engine.serialize();
  const result = drive(f, { limit: 20, until: 'playing' });
  assert.equal(result.reached, true);
  assert.equal(f.view().phase, 'playing');
  f.engine.restore(checkpoint);
  assert.equal(f.view().phase, 'pregame');
  assert.equal(f.engine.getPrivateRoom(f.room.id).meta.phase, 'pregame');
});

