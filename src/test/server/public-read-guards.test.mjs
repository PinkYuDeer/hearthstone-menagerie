import test from 'node:test';
import assert from 'node:assert/strict';
import { driver } from '#test/server/support/demo-views.mjs';
import { stored as storedView } from '#test/server/support/room-builder.mjs';

/** Every object reachable from a value (arrays included). */
function objects(value, seen = new Set()) {
  if (value && typeof value === 'object' && !seen.has(value)) {
    seen.add(value);
    for (const child of Object.values(value)) objects(child, seen);
  }
  return seen;
}

test('G27 公开读取不复制也不改动存储房间；每次输出是调用方自己的可写副本，与存储和其他读取不共享任何对象', () => {
  const f = driver({ plannedRounds: 3, seed: 47, title: 'public read guard' });
  const stored = () => JSON.stringify(f.engine.serialize().rooms[f.room.id]);
  let lastPhase = null, samples = 0;
  const check = () => {
    const raw = storedView(f.raw()), key = `${raw.game}:${raw.phase}`;
    if (key === lastPhase) return;
    lastPhase = key; samples++;
    // judge, every seated player (the bound God included) and an anonymous observer
    const tokens = [f.judge.token, ...raw.players.map(player => player.sessionToken).filter(Boolean), null];
    const before = stored();
    for (const token of tokens) {
      const first = f.engine.getRoom(f.room.id, token), second = f.engine.getRoom(f.room.id, token);
      const firstObjects = objects(first), secondObjects = objects(second);
      for (const value of firstObjects) {
        assert.equal(Object.isFrozen(value), false, `${key}: a public read exposes frozen (stored) data`);
        assert.equal(secondObjects.has(value), false, `${key}: two public reads share an object`);
      }
      const expected = JSON.stringify(second);
      for (const value of firstObjects) if (!Array.isArray(value)) value.__guardWrite = true;
      first.formalCompanion = { overlay: true }; // the server adds live overlays to its own copy
      assert.equal(JSON.stringify(second), expected, `${key}: writing one read changed another`);
      assert.equal(JSON.stringify(f.engine.getRoom(f.room.id, token)), expected, `${key}: writing a read changed later reads`);
    }
    assert.equal(stored(), before, `${key}: public reads changed the stored room`);
  };
  f.act('draw'); f.act('advance');
  for (let step = 0; step < 600 && storedView(f.raw()).phase !== 'finished'; step++) {
    check();
    const current = f.raw();
    const plan = f.controller.plan(current, f.judge.token) ?? f.controller.judgePlan(current, f.judge.token)
      ?? f.controller.stagePlan(current, f.judge.token);
    assert.ok(plan, `no plan at ${storedView(current).game}:${storedView(current).phase} (${f.controller.waiting(current)})`);
    f.controller.applyPlan(f.room.id, f.judge.token, plan, current);
  }
  check();
  assert.equal(storedView(f.raw()).phase, 'finished');
  assert.ok(samples >= 15, `sampled ${samples} phases`);
});
