import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '#test/server/support/demo-tutorials.mjs';

test('test view navigates forward/back, changes drawn animals and keeps the postgame page', () => {
  const f = fixture();
  f.action({ type: 'demo_mode', mode: 'test' });
  assert.equal(f.entry.paused, true);
  const initial = f.read().room;
  assert.equal(initial.demo.mode, 'test');
  f.action({ type: 'demo_observer_step', direction: 1 });
  const forward = f.read().room;
  assert.ok(forward.demo.observer.stepIndex > initial.demo.observer.stepIndex);
  assert.equal(forward.demo.observer.canPrevious, true);
  f.action({ type: 'demo_observer_step', direction: -1 });
  const back = f.read().room;
  assert.ok(back.demo.observer.stepIndex < forward.demo.observer.stepIndex, 'back restores the checkpoint');
  f.action({ type: 'demo_observer_view', playerId: 'judge' });

  const { entry } = f, { controller } = entry, id = f.id, token = f.token;
  while (f.raw().players.length < 8) controller.fillSeat(id, token);
  controller.act(id, token, { type: 'draw' });
  f.clock.now += 20_000;
  controller.invalidated(id);
  const draw = f.read().room;
  assert.equal(draw.phase, 'draw');
  const playerId = draw.players.find(player => player.number === 1)?.id ?? draw.players[0].id;
  const previous = draw.current.picks[playerId];
  const chosen = previous === 'lion' ? 'elephant' : 'lion';
  f.action({ type: 'demo_observer_pick', playerId, animalKey: chosen });
  assert.equal(f.rooms.read(id, token).room.current.picks[playerId], chosen, 'draw-time animal change persists');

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
