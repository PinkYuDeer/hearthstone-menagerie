import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '#test/server/support/demo-tutorials.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

test('test view navigates forward/back, changes drawn animals and keeps the postgame page', () => {
  const f = fixture();
  f.action({ type: 'demo_mode', mode: 'test' });
  assert.equal(f.entry.paused, true);
  assert.equal(f.read().demo.mode, 'test');
  const observer = () => { f.read(); return f.entry.observer.snapshot(); };
  const initial = observer();
  f.action({ type: 'demo_observer_step', direction: 1 });
  const forward = observer();
  assert.ok(forward.stepIndex > initial.stepIndex);
  assert.equal(forward.canPrevious, true);
  f.action({ type: 'demo_observer_step', direction: -1 });
  const back = observer();
  assert.ok(back.stepIndex < forward.stepIndex, 'back restores the checkpoint');
  f.action({ type: 'demo_observer_view', playerId: 'judge' });

  const { entry } = f, { controller } = entry, id = f.id, token = f.token;
  while (stored(f.raw()).players.length < 8) controller.fillSeat(id, token);
  controller.act(id, token, { type: 'draw' });
  f.clock.now += 20_000;
  controller.invalidated(id);
  f.read();
  const draw = stored(f.raw());
  assert.equal(draw.phase, 'draw');
  const playerId = draw.players.find(player => player.number === 1)?.id ?? draw.players[0].id;
  const previous = draw.draft.picks[playerId];
  const chosen = previous === 'lion' ? 'elephant' : 'lion';
  f.action({ type: 'demo_observer_pick', playerId, animalKey: chosen });
  f.read();
  assert.equal(stored(f.raw()).draft.picks[playerId], chosen, 'draw-time animal change persists');

  for (let guard = 0; guard < 8; guard++) {
    const plan = controller.drawReadyPlan(f.raw());
    if (!plan) break;
    controller.applyPlan(id, token, plan);
  }
  controller.act(id, token, { type: 'advance' });
  let finishPlan = null;
  for (let step = 0; step < 900; step++) {
    const room = f.raw();
    if (stored(room).phase === 'finished') break;
    const plan = controller.plan(room, token) ?? controller.judgePlan(room, token) ?? controller.stagePlan(room, token);
    assert.ok(plan, `no demo plan at ${stored(room).game}:${stored(room).phase} (${controller.waiting(room)})`);
    if (plan.payload.type === 'finish_game') { finishPlan = plan; break; }
    controller.applyPlan(id, token, plan, room);
  }
  assert.ok(finishPlan, 'the test view arrives at the finish transition');
  entry.observer.pendingPlan = null;
  entry.observer.prepare();
  assert.equal(entry.observer.pendingPlan?.payload?.type, 'finish_game');
  f.action({ type: 'demo_observer_step', direction: 1 });
  assert.equal(stored(f.raw()).phase, 'postgame', 'the test view keeps the postgame page instead of empty settlement');
});

test('observer labels read the explicitly selected animal lesson and keep generic command labels', () => {
  const f = fixture();
  f.action({ type: 'demo_mode', mode: 'test' });
  const observer = f.entry.observer;
  // test-rules-allow: text — these existing action labels are moved verbatim into animal lessons.
  for (const [animalKey, payload, label] of [
    ['viper', { type: 'confirm_viper_target' }, '裁判确认毒液目标'],
    ['panda', { type: 'adjudicate_panda' }, '登记熊猫判定'],
    ['rooster', { type: 'record_skill_battle', metric: 'armored_win' }, '登记夺冠护甲（有甲或无甲）'],
  ]) assert.ok(observer.label({ animalKey, payload }).endsWith(` · ${label}`));
  assert.equal(observer.label({ payload: { type: 'record_skill_battle' } }), '登记技能战斗');
  assert.equal(observer.label({ payload: { type: 'confirm_viper_target' } }), '继续模拟',
    'a command name alone cannot infer an animal identity');
});
