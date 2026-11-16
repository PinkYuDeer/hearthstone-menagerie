import test from 'node:test';
import assert from 'node:assert/strict';

import { driver } from '#test/server/support/demo-views.mjs';

test('G18 targeted God ability settles under automatic binding without a stale target', () => {
  const f = driver({ plannedRounds: 2, seed: 29, title: 'targeted God binding guard' });
  f.act('draw');
  f.act('advance');
  let chosenAnimalKey = null;
  for (let steps = 0; steps < 400; steps++) {
    const current = f.raw();
    if (current.meta.phase === 'finished') break;
    if (current.meta.gameNumber === 2 && current.meta.phase === 'pregame' && !current.current.records.draft.godAnimalKey) {
      const banned = Object.values(current.current.records.draft.bans).flat();
      const picked = Object.values(current.current.records.draft.picks);
      // All candidates declare a real targetId; only choose an unbanned, unoccupied animal key.
      chosenAnimalKey = ['flamingo', 'mouse', 'deer', 'spider'].find(key => !banned.includes(key) && !picked.includes(key));
      assert.ok(chosenAnimalKey, 'round two has a legal targeted God animal');
      f.act('choose_god_role', { animalKey: chosenAnimalKey });
      continue;
    }
    const plan = f.controller.plan(current, f.judge.token)
      ?? f.controller.judgePlan(current, f.judge.token)
      ?? f.controller.stagePlan(current, f.judge.token);
    assert.ok(plan, `no demo plan at ${current.meta.gameNumber}:${current.meta.phase} (${f.controller.waiting(current)})`);
    f.controller.applyPlan(f.room.id, f.judge.token, plan, current);
  }
  const view = f.view();
  const finished = f.raw();
  assert.ok(chosenAnimalKey);
  assert.equal(view.phase, 'finished');
  assert.equal(view.rounds.length, 2);
  const round = view.rounds[1];
  assert.equal(round.god.borrowedAnimalKey, chosenAnimalKey);
  assert.equal(round.god.manualBinding, null, 'round two binds automatically');
  assert.equal(round.god.boundPlayerId, round.godResult.boundPlayerId, 'archived binding matches the settlement result');
  assert.equal(finished.current.god.boundPlayerId, round.god.boundPlayerId, 'finished projection keeps the archived binding');
  const players = new Set(view.players.map(player => player.id));
  assert.ok(players.has(round.god.boundPlayerId));
  const godUse = (round.skills ?? []).find(use => use.actorType === 'god' && use.animalKey === chosenAnimalKey);
  assert.ok(godUse?.payload?.targetId, 'the targeted God ability was declared with a real target');
  assert.ok(players.has(godUse.payload.targetId));
});
