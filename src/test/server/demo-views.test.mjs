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
function assertPufferBoard(rawRoom) {
  const room = stored(rawRoom);
  const notice = (room.live.notices ?? []).find(row => row.animalKey === 'pufferfish'
    && Number.isFinite(row.effectiveFromRound) && Array.isArray(row.targetIds));
  if (!notice) return false;
  const deathRound = notice.effectiveFromRound;
  const physical = (room.live.ruleProjection?.physicalEliminations ?? [])
    .find(row => row.playerId === notice.sourceId);
  assert.equal(physical?.outcome?.value, deathRound, 'the death round is the recorded physical elimination round');
  const board = (room.facts.entries ?? []).find(fact => fact.kind === 'board.recruitStart'
    && Number(fact.key?.gameRound) === deathRound + 1);
  assert.ok(board, 'the demo records the physical next-recruit board, not blast casualties');
  const deaths = room.reports('combatEvents').filter(event => event.lethal !== false && event.gameRound <= deathRound);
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
  const realBefore = structuredClone(f.engine.storedRoom(real.id));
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
      checkedPufferBoard ||= assertPufferBoard(settled);
    }
  }
  const finished = stored(f.raw()), games = finished.games;
  assert.equal(finished.phase, 'finished');
  assert.equal(games.length, 3);
  assert.equal(visitedPostgame, true);
  assert.equal(checkedPufferBoard, true);
  assert.ok(games.every(round => round.results.length === 8));
  assert.ok(games.every(round => round.results.every(result => Number.isFinite(result.finalScore))));

  // Automatic God binding regression: rounds two and three bind from the scores
  // of completed rounds only, and the finished room reads the frozen archive.
  const players = new Set([...finished.players, ...(finished.formerPlayers ?? [])].map(player => player.id));
  // An archived game keeps its manual binding decision; the settled binding is its God result.
  const manualBinding = round => round.records.decisions.godBinding ?? null;
  for (const round of games) {
    assert.ok(players.has(round.godResult.boundPlayerId), `round ${round.number} archived God belongs to a real player`);
  }
  assert.ok(manualBinding(games[0]), 'first-round binding is the demo referee fallback record');
  assert.equal(manualBinding(games[1]), null, 'later rounds bind automatically without a manual record');
  assert.equal(manualBinding(games[2]), null);
  assert.equal(finished.binding.boundPlayerId, games.at(-1).godResult.boundPlayerId,
    'the finished derivation reads the archived binding');

  assert.deepEqual(f.engine.storedRoom(real.id), realBefore);
});
