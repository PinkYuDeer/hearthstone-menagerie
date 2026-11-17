import test from 'node:test';
import assert from 'node:assert/strict';

import { driver } from '#test/server/support/demo-views.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

/** The three assertions the retired pufferfish caches used to support:
 * the demo records the physical next-recruit board, every physical death is
 * dead on that board, and blast-only casualties are alive on it. Death round
 * and blast casualties now come from the public pufferfish notice (the former
 * pufferfishEndedRound / pufferfishAutomaticEliminations), cross-checked
 * against the physical elimination projection. */
function assertPufferBoard(view, rawRoom) {
  const notice = (view.current.notices ?? []).find(row => row.animalKey === 'pufferfish'
    && Number.isFinite(row.effectiveFromRound) && Array.isArray(row.targetIds));
  if (!notice) return false;
  const deathRound = notice.effectiveFromRound;
  const physical = (stored(rawRoom).live.ruleProjection?.physicalEliminations ?? [])
    .find(row => row.playerId === notice.sourceId);
  assert.equal(physical?.outcome?.value, deathRound, 'the death round is the recorded physical elimination round');
  const board = (view.current.ruleFacts ?? []).find(fact => fact.kind === 'board.recruitStart'
    && Number(fact.key?.gameRound) === deathRound + 1);
  assert.ok(board, 'the demo records the physical next-recruit board, not blast casualties');
  const deaths = (view.current.combatEvents ?? []).filter(event => event.lethal !== false && event.gameRound <= deathRound);
  for (const event of deaths) {
    assert.equal(board.value.players.find(row => row.playerId === event.victimId)?.health, 0);
  }
  const surviving = new Set(notice.survivingPlayerIds ?? []);
  const projected = notice.targetIds.filter(playerId => !surviving.has(playerId))
    .filter(playerId => !deaths.some(event => event.victimId === playerId));
  assert.ok(projected.length > 0, 'the fixed seed retains a living blast casualty');
  for (const playerId of projected) {
    assert.ok(board.value.players.find(row => row.playerId === playerId).health > 0);
  }
  return true;
}

test('G18 demo public driver → three archived rounds including postgame checks and score previews', () => {
  const f = driver({ plannedRounds: 3 });
  const real = f.engine.createRoom(f.judge.token, { title: 'real room remains untouched' });
  f.act('draw');
  f.act('advance');
  let visitedPostgame = false, checkedPufferBoard = false, steps = 0;
  for (; steps < 600; steps++) {
    const current = f.raw(), room = stored(current);
    if (room.phase === 'finished') break;
    if (room.phase === 'postgame') visitedPostgame = true;
    const plan = f.controller.plan(current, f.judge.token)
      ?? f.controller.judgePlan(current, f.judge.token)
      ?? f.controller.stagePlan(current, f.judge.token);
    assert.ok(plan, `no demo plan at ${room.game}:${room.phase} (${f.controller.waiting(current)})`);
    f.controller.applyPlan(f.room.id, f.judge.token, plan, current);
    const settled = f.raw();
    if (stored(settled).phase === 'settlement') {
      assert.equal(stored(settled).live.skillResults.length, 8);
      checkedPufferBoard ||= assertPufferBoard(f.view(), settled);
    }
  }
  const view = f.view();
  const finished = stored(f.raw());
  assert.equal(view.phase, 'finished');
  assert.equal(view.rounds.length, 3);
  assert.equal(visitedPostgame, true);
  assert.equal(checkedPufferBoard, true);
  assert.ok(view.rounds.every(round => round.results.length === 8));
  assert.ok(view.rounds.every(round => round.results.every(result => Number.isFinite(result.finalScore))));

  // Automatic God binding regression: rounds two and three bind from the scores
  // of completed rounds only, and the finished room reads the frozen archive.
  const players = new Set([...view.players, ...(view.formerPlayers ?? [])].map(player => player.id));
  for (const round of view.rounds) {
    assert.ok(players.has(round.god.boundPlayerId), `round ${round.number} archived God belongs to a real player`);
    assert.equal(round.god.boundPlayerId, round.godResult.boundPlayerId, 'archived binding matches its settlement result');
  }
  assert.ok(view.rounds[0].god.manualBinding, 'first-round binding is the demo referee fallback record');
  assert.equal(view.rounds[1].god.manualBinding, null, 'later rounds bind automatically without a manual record');
  assert.equal(view.rounds[2].god.manualBinding, null);
  assert.equal(finished.binding.boundPlayerId, view.rounds.at(-1).god.boundPlayerId,
    'the finished derivation reads the archived binding');

  assert.deepEqual(f.engine.getRoom(real.id), real);
});
