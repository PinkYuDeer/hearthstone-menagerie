import test from 'node:test';
import assert from 'node:assert/strict';
import { roleId } from '#test/server/support/animals.mjs';
import { driver } from '#test/server/support/demo-views.mjs';

test('G18 targeted God ability settles under automatic binding without a stale target', () => {
  const f = driver({ plannedRounds: 2, seed: 29, title: 'flamingo binding guard' });
  f.act('draw');
  f.act('advance');
  let chosen = false;
  for (let steps = 0; steps < 400; steps++) {
    const current = f.raw();
    if (current.phase === 'finished') break;
    if (current.roundNumber === 2 && current.phase === 'pregame' && !current.current.god.borrowedRoleId) {
      const banned = Object.values(current.current.bans ?? {}).flat();
      const picked = Object.values(current.current.picks ?? {}).map(value => Number(value));
      assert.ok(!banned.includes(roleId('flamingo')) && !picked.includes(roleId('flamingo')),
        'the fixed seed leaves the targeted God animal available in round two');
      f.act('choose_god_role', { roleId: roleId('flamingo') });
      chosen = true;
      continue;
    }
    const plan = f.controller.plan(current, f.judge.token)
      ?? f.controller.judgePlan(current, f.judge.token)
      ?? f.controller.stagePlan(current, f.judge.token);
    assert.ok(plan, `no demo plan at ${current.roundNumber}:${current.phase} (${f.controller.waiting(current)})`);
    f.controller.applyPlan(f.room.id, f.judge.token, plan, current);
  }
  const view = f.view();
  const finished = f.raw();
  assert.equal(chosen, true);
  assert.equal(view.phase, 'finished');
  assert.equal(view.rounds.length, 2);
  const round = view.rounds[1];
  assert.equal(round.god.borrowedRoleId, roleId('flamingo'));
  assert.equal(round.god.manualBinding, null, 'round two binds automatically');
  assert.equal(round.god.boundPlayerId, round.godResult.boundPlayerId, 'archived binding matches the settlement result');
  assert.equal(finished.current.god.boundPlayerId, round.god.boundPlayerId, 'finished projection keeps the archived binding');
  const players = new Set(view.players.map(player => player.id));
  assert.ok(players.has(round.god.boundPlayerId));
  const godUse = (round.skills ?? []).find(use => use.actorType === 'god' && Number(use.roleId) === roleId('flamingo'));
  assert.ok(godUse?.payload?.targetId, 'the targeted God ability was declared with a real target');
  assert.ok(players.has(godUse.payload.targetId));
});
