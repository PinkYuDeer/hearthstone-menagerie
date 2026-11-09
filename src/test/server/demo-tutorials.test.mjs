import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoRooms } from '#server/tournament/demo-rooms.mjs';

const AT = Date.parse('2026-11-08T15:00:00.000Z');
const seeded = seed => () => { seed = Math.imul(seed, 1664525) + 1013904223 >>> 0; return seed / 4294967296; };

function fixture({ seed = 29, accountId = null } = {}) {
  const random = seeded(seed), clock = { now: AT };
  const graduates = [];
  let sequence = 0;
  const rooms = new DemoRooms({ now: () => clock.now, random: max => Math.floor(random() * max),
    id: () => `demo-${String(++sequence).padStart(6, '0')}`,
    onGraduate: (id, mode) => { const graduation = { id: mode === 'judge' ? 'judge_tutorial' : 'player_tutorial',
      mode, earnedAt: new Date(clock.now).toISOString(), version: 1 }; graduates.push(graduation); return graduation; } });
  const created = rooms.create({ accountId });
  const entry = rooms.rooms.get(created.room.id);
  // Fast-forward variants skip the fixed teaching draw so every mode drives the
  // same deterministic animal set; entry lessons still use the public actions.
  entry.engine.tutorialExamples = false;
  const raw = () => entry.engine.getPrivateRoom(entry.roomId);
  const view = () => entry.engine.getRoom(entry.roomId, entry.session.token);
  const action = (payload, account = accountId ?? undefined) => rooms.action(entry.roomId, entry.session.token, payload, account);
  const controllerAct = (type, payload = {}) => entry.controller.act(entry.roomId, entry.session.token, { type, ...payload });
  return { rooms, clock, entry, graduates, raw, view, action, controllerAct, id: entry.roomId, token: entry.session.token };
}

/** Fast-forward a tutorial room to the end with the demo controller's legal
 * public commands; the visitor entry lessons are exercised before this runs. */
function fastForward(f, { stopBefore = null } = {}) {
  const { entry, clock } = f, { engine, controller } = entry, id = entry.roomId, token = entry.session.token;
  const raw = f.raw, act = f.controllerAct;
  while (raw().players.length < 8) controller.fillSeat(id, token);
  act('draw');
  clock.now += 20_000;
  if (entry.mode === 'player' && entry.viewerPlayerId) {
    const room = raw(), viewer = entry.viewerPlayerId, bot = controller.state(id).bots.get(viewer);
    assert.ok(bot, 'the visitor seat owns a real player session');
    engine.action(id, bot, { type: 'confirm_draw_animal', expectedRoleId: Number(room.current.picks[viewer]), revision: room.revision });
    controller.invalidated(id);
  }
  for (let guard = 0; guard < 8; guard++) {
    const plan = controller.drawReadyPlan(raw(), { excludePlayerId: entry.mode === 'player' ? entry.viewerPlayerId : null });
    if (!plan) break;
    controller.applyPlan(id, token, plan);
  }
  act('advance');
  let visitedPostgame = false;
  for (let step = 0; step < 900; step++) {
    const room = raw();
    if (room.phase === 'finished') return { visitedPostgame, steps: step, finished: true };
    if (room.phase === 'postgame') visitedPostgame = true;
    const plan = controller.plan(room, token) ?? controller.judgePlan(room, token) ?? controller.stagePlan(room, token);
    assert.ok(plan, `no demo plan at ${room.roundNumber}:${room.phase} (${controller.waiting(room)})`);
    if (stopBefore && plan.payload.type === stopBefore) return { plan, room, visitedPostgame, finished: false };
    controller.applyPlan(id, token, plan, room);
  }
  assert.fail('the tutorial room did not finish');
}

function entryLessons(f, mode) {
  const first = f.rooms.read(f.id, f.token).room;
  assert.equal(first.demo.mode, mode);
  assert.equal(first.demo.guide?.kind, 'orientation');
  f.action({ type: 'demo_next', guideKey: first.demo.guide.key });
  const next = f.rooms.read(f.id, f.token).room;
  if (mode === 'player') {
    assert.equal(next.demo.guide.step, 'seats');
    f.action({ type: 'join', seat: 1, revision: next.revision });
    assert.ok(f.entry.viewerPlayerId, 'the visitor joined a real seat');
  } else {
    assert.equal(next.demo.guide.step, 'fill');
  }
  return next;
}

test('player tutorial entry and three-round graduation', () => {
  const f = fixture({ accountId: 'acc-player', seed: 30 });
  f.action({ type: 'demo_mode', mode: 'player' });
  entryLessons(f, 'player');
  const result = fastForward(f);
  assert.equal(result.finished, true);
  const finished = f.raw();
  assert.equal(finished.phase, 'finished');
  assert.equal(finished.rounds.length, 3);
  assert.ok(finished.rounds.every(round => round.results.length === 8));
  assert.ok(result.visitedPostgame, 'the player tutorial still shows the postgame lesson');
  const snapshot = f.rooms.snapshot(f.entry);
  assert.equal(snapshot.demo.mode, 'player');
  assert.equal(snapshot.demo.graduation?.id, 'player_tutorial');
  assert.equal(f.entry.graduation?.mode, 'player');
  assert.equal(f.graduates.length, 1);
});

test('judge tutorial entry and three-round graduation', () => {
  const f = fixture({ accountId: 'acc-judge', seed: 30 });
  f.action({ type: 'demo_mode', mode: 'judge' });
  entryLessons(f, 'judge');
  const result = fastForward(f);
  assert.equal(result.finished, true);
  const finished = f.raw();
  assert.equal(finished.phase, 'finished');
  assert.equal(finished.rounds.length, 3);
  assert.ok(result.visitedPostgame, 'the judge tutorial covers the postgame review');
  const snapshot = f.rooms.snapshot(f.entry);
  assert.equal(snapshot.demo.mode, 'judge');
  assert.equal(snapshot.demo.graduation?.id, 'judge_tutorial');
  assert.equal(f.graduates.length, 1);
});

test('automatic demo polls its observer to a finished three-round room', () => {
  const f = fixture({ accountId: 'acc-auto', seed: 31 });
  f.action({ type: 'demo_mode', mode: 'auto' });
  assert.ok(f.entry.observer, 'auto mode owns an observer controller');
  for (let guard = 0; guard < 4000 && f.raw().phase !== 'finished'; guard++) {
    f.clock.now += 1_000;
    f.entry.nextAt = 0;
    f.entry.observer.tick();
  }
  assert.equal(f.entry.error, '');
  const finished = f.raw();
  assert.equal(finished.phase, 'finished');
  assert.equal(finished.rounds.length, 3);
  const snapshot = f.rooms.read(f.id, f.token).room;
  assert.equal(snapshot.demo.mode, 'auto');
  assert.equal(snapshot.demo.observer?.viewLabel, '辅助裁判');
  assert.equal(snapshot.demo.observer?.canNext, false);
  assert.equal(f.entry.graduation, null, 'automatic demonstration never grants a certificate');
});

test('test view navigates forward/back, changes drawn animals and keeps the postgame page', () => {
  const f = fixture();
  f.action({ type: 'demo_mode', mode: 'test' });
  assert.equal(f.entry.paused, true);
  const initial = f.rooms.read(f.id, f.token).room;
  assert.equal(initial.demo.mode, 'test');
  f.action({ type: 'demo_observer_step', direction: 1 });
  const forward = f.rooms.read(f.id, f.token).room;
  assert.ok(forward.demo.observer.stepIndex > initial.demo.observer.stepIndex);
  assert.equal(forward.demo.observer.canPrevious, true);
  f.action({ type: 'demo_observer_step', direction: -1 });
  const back = f.rooms.read(f.id, f.token).room;
  assert.ok(back.demo.observer.stepIndex < forward.demo.observer.stepIndex, 'back restores the checkpoint');
  f.action({ type: 'demo_observer_view', playerId: 'judge' });

  const { entry } = f, { controller } = entry, id = f.id, token = f.token;
  while (f.raw().players.length < 8) controller.fillSeat(id, token);
  controller.act(id, token, { type: 'draw' });
  f.clock.now += 20_000;
  controller.invalidated(id);
  const draw = f.rooms.read(id, token).room;
  assert.equal(draw.phase, 'draw');
  const playerId = draw.players.find(player => player.number === 1)?.id ?? draw.players[0].id;
  const previous = Number(draw.current.picks[playerId]);
  const chosen = previous === 1 ? 2 : 1;
  f.action({ type: 'demo_observer_pick', playerId, roleId: chosen });
  assert.equal(Number(f.rooms.read(id, token).room.current.picks[playerId]), chosen, 'draw-time animal change persists');

  for (let guard = 0; guard < 8; guard++) {
    const plan = controller.drawReadyPlan(f.raw());
    if (!plan) break;
    controller.applyPlan(id, token, plan);
  }
  controller.act(id, token, { type: 'advance' });
  let finishPlan = null;
  for (let step = 0; step < 900; step++) {
    const room = f.raw();
    if (room.phase === 'finished') break;
    const plan = controller.plan(room, token) ?? controller.judgePlan(room, token) ?? controller.stagePlan(room, token);
    assert.ok(plan, `no demo plan at ${room.roundNumber}:${room.phase} (${controller.waiting(room)})`);
    if (plan.payload.type === 'finish_game') { finishPlan = plan; break; }
    controller.applyPlan(id, token, plan, room);
  }
  assert.ok(finishPlan, 'the test view arrives at the finish transition');
  entry.observer.pendingPlan = null;
  entry.observer.prepare();
  assert.equal(entry.observer.pendingPlan?.payload?.type, 'finish_game');
  f.action({ type: 'demo_observer_step', direction: 1 });
  assert.equal(f.raw().phase, 'postgame', 'the test view keeps the postgame page instead of empty settlement');
});
