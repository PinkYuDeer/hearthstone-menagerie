import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { DemoController } from '#server/tournament/demo.mjs';
import { seeded } from '#test/server/support/seeded.mjs';
import { stored } from '#test/server/support/room-builder.mjs';
import { propertySettings } from '#test/server/support/property-runs.mjs';

const at = '2026-11-16T12:00:00.000Z';
const drawOperationId = 'property-room-draw-operation';
const input = fc.record({
  seed: fc.integer({ min: 1, max: 0x7fffffff }),
  rejections: fc.array(fc.constantFrom('stale', 'unauthorized'), { minLength: 4, maxLength: 8 }),
});

function deterministic(seed) {
  const random = seeded(seed);
  let derives = 0, draws = 0, ids = 0, tokens = 0;
  return { random, counts: () => ({ derives, draws, ids, tokens }), options: {
    now: () => at, id: () => `command-property-${++ids}`, token: () => `command-property-token-${++tokens}`,
    joinCodeRandomInt: max => max - 1,
    randomInt(max) { draws++; return Math.floor(random() * max); },
    derive(set, room) { derives++; return deriveScores(set, room); },
  } };
}

function persistentInputs(engine) {
  const { operations: _warmResponses, ...state } = engine.serialize();
  return state;
}

// Every run builds a real eight-seat lobby and samples a short opening prefix.
// SQL rollback and cold operation replay are checked at the storage boundary.
test('executor property: rejected commands are atomic, draw replay is single-effect, and produced rooms rebuild from inputs', () => {
  fc.assert(fc.property(input, ({ seed, rejections }) => {
    const live = deterministic(seed), engine = new RoomEngine({}, live.options);
    const judge = engine.createSession({ role: 'judge', name: 'PropertyJudge#1001' });
    const { id } = engine.createRoom(judge.token, { title: 'Command property room', plannedRounds: 2 });
    const controller = new DemoController(engine, { random: live.random });
    const act = (actor, payload) => engine.action(id, actor.token, { revision: engine.roomRevision(id), ...payload });
    const players = Array.from({ length: 8 }, (_, index) => {
      const player = engine.createSession({ role: 'player', name: `PropertyPlayer${index + 1}#1001` });
      act(player, { type: 'join', seat: index + 1 });
      return player;
    });
    for (const player of stored(engine.storedRoom(id)).players) controller.state(id).bots.set(player.id, player.sessionToken);

    for (const [index, rejection] of rejections.entries()) {
      const room = engine.storedRoom(id), before = engine.checkpoint(), counts = live.counts();
      const stale = rejection === 'stale';
      assert.throws(() => act(stale ? judge : players[index], { type: 'rename_room', title: 'Must not commit',
        revision: stored(room).revision - Number(stale) }), { status: stale ? 409 : 403 });
      assert.deepEqual(engine.checkpoint(), before);
      assert.deepEqual(live.counts(), counts);

      const plan = controller.plan(room, judge.token) ?? controller.judgePlan(room, judge.token)
        ?? controller.stagePlan(room, judge.token);
      assert.ok(plan, `missing opening plan at step ${index + 1}, ${stored(room).phase}`);
      if (index === 0) {
        assert.equal(plan.payload.type, 'draw');
        const payload = { ...plan.payload, operationId: drawOperationId, revision: stored(room).revision };
        const response = engine.action(id, plan.token, payload), committed = engine.checkpoint(), after = live.counts();
        assert.equal(stored(engine.storedRoom(id)).phase, 'draw');
        assert.ok(after.draws > counts.draws, 'the first draw actually consumes random choices');
        assert.deepEqual(engine.action(id, plan.token, payload), response);
        assert.deepEqual(engine.checkpoint(), committed);
        assert.deepEqual(live.counts(), after, 'same-operation replay performs no derivation, random draw or ID allocation');
        controller.invalidated(id);
      } else controller.applyPlan(id, judge.token, plan, room);
      assert.equal(engine.roomRevision(id), stored(room).revision + 1, `step ${index + 1}: ${plan.payload.type}`);
    }

    const saved = persistentInputs(engine), cold = deterministic(seed);
    const rebuilt = new RoomEngine(JSON.parse(JSON.stringify(saved)), cold.options);
    const views = current => [current.getPrivateRoom(id), current.getRoomPage(id, judge.token),
      current.getRoomPage(id, players[0].token), current.getRoomPage(id)];
    assert.deepEqual(persistentInputs(rebuilt), saved);
    assert.deepEqual(views(rebuilt), views(engine));
    assert.equal(cold.counts().derives, 1, 'one active projection rebuild, no read-induced derivation');
  }), propertySettings(20261116, 32));
});
