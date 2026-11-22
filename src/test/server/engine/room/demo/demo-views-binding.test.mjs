import test from 'node:test';
import assert from 'node:assert/strict';

import { driver } from '#test/server/support/demo-views.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

test('G18 targeted God ability settles under automatic binding without a stale target', () => {
  const f = driver({ plannedRounds: 2, seed: 29, title: 'targeted God binding guard' });
  f.act('draw');
  f.act('advance');
  let chosenAnimalKey = null;
  for (let steps = 0; steps < 400; steps++) {
    const current = f.raw(), room = stored(current);
    if (room.phase === 'finished') break;
    if (room.game === 2 && room.phase === 'pregame' && !room.draft.godAnimalKey) {
      const banned = Object.values(room.draft.bans).flat();
      const picked = Object.values(room.draft.picks);
      // All candidates declare a real targetId; only choose an unbanned, unoccupied animal key.
      chosenAnimalKey = ['flamingo', 'mouse', 'deer', 'spider'].find(key => !banned.includes(key) && !picked.includes(key));
      assert.ok(chosenAnimalKey, 'round two has a legal targeted God animal');
      f.act('choose_god_role', { animalKey: chosenAnimalKey });
      continue;
    }
    const plan = f.controller.plan(current, f.judge.token)
      ?? f.controller.judgePlan(current, f.judge.token)
      ?? f.controller.stagePlan(current, f.judge.token);
    assert.ok(plan, `no demo plan at ${room.game}:${room.phase} (${f.controller.waiting(current)})`);
    f.controller.applyPlan(f.room.id, f.judge.token, plan, current);
  }
  const finished = stored(f.raw());
  assert.ok(chosenAnimalKey);
  assert.equal(finished.phase, 'finished');
  assert.equal(finished.games.length, 2);
  const round = finished.games[1], boundPlayerId = round.godResult.boundPlayerId;
  assert.equal(round.records.draft.godAnimalKey, chosenAnimalKey);
  assert.equal(round.records.decisions.godBinding ?? null, null, 'round two binds automatically');
  assert.equal(finished.binding.boundPlayerId, boundPlayerId, 'finished projection keeps the archived binding');
  const players = new Set(finished.players.map(player => player.id));
  assert.ok(players.has(boundPlayerId));
  const godUse = round.records.declarations.uses.find(use => use.actorType === 'god' && use.animalKey === chosenAnimalKey);
  assert.ok(godUse?.payload?.targetId, 'the targeted God ability was declared with a real target');
  assert.ok(players.has(godUse.payload.targetId));
});
