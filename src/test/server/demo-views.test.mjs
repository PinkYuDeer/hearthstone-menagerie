import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { DemoController } from '#server/tournament/demo.mjs';
import { roleId } from '#test/server/support/animals.mjs';

const seeded = seed => () => { seed = Math.imul(seed, 1664525) + 1013904223 >>> 0; return seed / 4294967296; };

/** Both tests drive the isolated demo with ordinary public room commands. The
 * judge room view carries rule facts, notices and archived rounds; the private
 * room is only read for the executor's stored derivation result. */
function driver({ plannedRounds = 3, seed = 29, title = 'public demo guard' }) {
  const random = seeded(seed);
  const engine = createTestEngine({}, { randomInt: max => Math.floor(random() * max) });
  const judge = engine.createSession({ name: 'DemoGuard#1001', role: 'judge' });
  const room = engine.createRoom(judge.token, { title, plannedRounds });
  const controller = new DemoController(engine, { random });
  for (let seat = 0; seat < 8; seat++) controller.fillSeat(room.id, judge.token);
  const view = () => engine.getRoom(room.id, judge.token);
  const raw = () => controller.privateRoom(room.id);
  const act = (type, payload = {}) => controller.act(room.id, judge.token, { type, ...payload });
  return { engine, judge, room, controller, view, raw, act };
}

/** The three assertions the retired pufferfish caches used to support:
 * the demo records the physical next-recruit board, every physical death is
 * dead on that board, and blast-only casualties are alive on it. Death round
 * and blast casualties now come from the public pufferfish notice (the former
 * pufferfishEndedRound / pufferfishAutomaticEliminations), cross-checked
 * against the physical elimination projection. */
function assertPufferBoard(view, rawRoom) {
  const notice = (view.current.notices ?? []).find(row => Number(row.roleId) === roleId('pufferfish')
    && Number.isFinite(row.effectiveFromRound) && Array.isArray(row.targetIds));
  if (!notice) return false;
  const deathRound = notice.effectiveFromRound;
  const physical = (rawRoom.current.ruleProjection?.physicalEliminations ?? [])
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
    const current = f.raw();
    if (current.phase === 'finished') break;
    if (current.phase === 'postgame') visitedPostgame = true;
    const plan = f.controller.plan(current, f.judge.token)
      ?? f.controller.judgePlan(current, f.judge.token)
      ?? f.controller.stagePlan(current, f.judge.token);
    assert.ok(plan, `no demo plan at ${current.roundNumber}:${current.phase} (${f.controller.waiting(current)})`);
    f.controller.applyPlan(f.room.id, f.judge.token, plan, current);
    const settled = f.raw();
    if (settled.phase === 'settlement') {
      assert.equal(settled.current.skillResults.length, 8);
      checkedPufferBoard ||= assertPufferBoard(f.view(), settled);
    }
  }
  const view = f.view();
  const finished = f.raw();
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
  assert.equal(finished.current.god.boundPlayerId, view.rounds.at(-1).god.boundPlayerId,
    'the finished derivation reads the archived binding');

  assert.deepEqual(f.engine.getRoom(real.id), real);
});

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
