import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { loadRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { combatFixture, ids } from '#test/server/engine/rules/support/source-fixture.mjs';

// Rules layer (stage 08b task 5): the public combat game's picks and inert God as a
// rules fixture; declarations through the production validator, deaths and boards
// through the production judge fact ledger. No room or engine.
const rules = loadRuleSet();
let operation = 0;
/** The publicCombatGame() interface over a rules fixture. */
function publicCombatGame({ picks }) {
  const s = combatFixture({ picks, id: `puffer-${++operation}`, ruleSet: rules });
  let uses = 0;
  return { s, ids, judge: 'judge', room: () => s.productRoom(), start() {},
    declare(index, payload) { const id = `puffer-use-${++uses}`; s.request(ids[index], payload, { id, stage: 'pre' }); return id; },
    rankings(order = ids) {
      for (const [index, playerId] of order.entries()) s.record('placement.final', { playerId }, { rank: index + 1 }, { id: `rank-${playerId}` });
      if (!s.input.current.ruleFacts.some(row => row.kind === 'eliminationRound' && row.key.playerId === order[1] && row.status === 'accepted'))
        s.record('eliminationRound', { playerId: order[1] }, { gameRound: 20 }, { id: `runner-up-${order[1]}` });
    } };
}
const record = (g, kind, key, value) => {
  g.s.record(kind, key, value, { id: `puffer-generic-fact-${++operation}` });
  return g.s.input.current.ruleFacts.at(-1);
};
const death = (g, index = 0, gameRound = 10) =>
  record(g, 'eliminationRound', { playerId: g.ids[index] }, { gameRound });
function board(g, gameRound = 11, alive = [1, 2, 3, 4, 5, 6, 7], order = [...alive, ...g.ids.map((_, i) => i).filter(i => !alive.includes(i))]) {
  return record(g, 'board.recruitStart', { gameRound }, { players: order.map((index, place) =>
    ({ playerId: g.ids[index], place: place + 1, health: alive.includes(index) ? 20 : 0 })) });
}
const evaluate = g => deriveScores(rules, g.room());
const rank = (result, g, index) => result.placements.find(row => row.playerId === g.ids[index]).outcome;
const points = (result, key) => result.effects.filter(row => row.source.animalKey === key && row.kind === 'score');
const start = (picks = { 0: 'pufferfish' }) => { const g = publicCombatGame({ picks }); g.start(); return g; };
const revise = (g, row, value, key = row.key) => g.s.revise(row.id, key, value);
const withdraw = (g, row) => g.s.withdraw(row.id);

test('puffer generic death: noncombat death triggers from next recruit board and all downstream consumers share placements', () => {
  const g = start({ 0: 'pufferfish', 3: 'elephant' }); death(g); board(g);
  const before = structuredClone(g.room()), result = evaluate(g);
  assert.equal(result.settlement.state, 'ready'); assert.equal(result.terminal.value, 10);
  assert.equal(rank(result, g, 0).value, 8); assert.equal(rank(result, g, 3).value, 3);
  const scored = result.settlement.results.find(row => row.playerId === g.ids[3]);
  assert.equal(scored.rank, 3); assert.equal(scored.baseScore, 6);
  assert.equal(result.facts.get('placement.final', { playerId: g.ids[3] }).value, 3);
  assert.equal(result.timeline.eliminationRound(g.ids[3]).value, 10);
  assert.deepEqual(g.room().current.combatEvents, []); assert.deepEqual(g.room(), before);
});

test('puffer generic death: missing death remains unknown rather than no-trigger', () => {
  const g = start(); board(g);
  const result = evaluate(g);
  assert.equal(result.blasts.length, 0); assert.equal(result.settlement.state, 'blocked');
  assert.ok(result.needs.some(row => row.query.kind === 'eliminationRound'));
});

test('puffer next boundary: missing or wrong recruit round cannot use final standings as a blast board', () => {
  for (const supplied of [null, 10, 12]) {
    const g = start(); death(g); g.rankings();
    if (supplied) board(g, supplied);
    const result = evaluate(g);
    assert.equal(result.blasts.length, 0); assert.equal(result.settlement.state, 'blocked');
    assert.ok(result.needs.some(row => row.query.kind === 'board.recruitStart' && row.query.key.gameRound === 11));
  }
});

test('puffer next boundary: live subject or a dead player above a live player is a conflict', () => {
  for (const [alive, order] of [
    [[0, 1, 2, 3, 4, 5, 6, 7], [0, 1, 2, 3, 4, 5, 6, 7]],
    [[1, 2, 3, 4, 5, 6], [7, 1, 2, 3, 4, 5, 6, 0]],
  ]) {
    const g = start(); death(g); board(g, 11, alive, order);
    assert.ok(evaluate(g).needs.some(row => row.state === 'conflict'));
  }
});

test('puffer same-round ordinary deaths: preserve the entire dead suffix in its observed relative order', () => {
  const g = start({ 0: 'pufferfish', 7: 'bear' });
  death(g); death(g, 7); board(g, 11, [1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6, 7, 0]);
  const result = evaluate(g);
  assert.equal(rank(result, g, 7).value, 7); assert.equal(rank(result, g, 0).value, 8);
  assert.equal(result.blasts[0].protectedPlayerIds.includes(g.ids[7]), false);
  assert.equal(result.terminal.value, 10);
});

test('puffer reflection: protected survivor and real interceptor source earn one nonrecursive reward', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 2: 'skunk' } });
  const useId = g.declare(2, { targetId: g.ids[3] }); g.start(); death(g); board(g);
  const result = evaluate(g), reward = points(result, 'skunk');
  assert.equal(rank(result, g, 3).value, 1); assert.equal(result.terminal.value, 10);
  assert.equal(reward.length, 1); assert.equal(reward[0].source.useId, useId);
  assert.equal(reward[0].delta, 0.5); assert.equal(reward[0].reflected, undefined);
  assert.equal(reward[0].nonScoreReflection, true);
});

test('puffer self reflection and bear: no fabricated income, multiple survivors need later standings and terminal', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear', 2: 'skunk' } });
  g.declare(2, { targetId: g.ids[2] }); g.start(); death(g); board(g);
  const open = evaluate(g);
  assert.deepEqual(new Set(open.blasts[0].protectedPlayerIds), new Set([g.ids[1], g.ids[2]]));
  assert.equal(open.terminal.state, 'unknown'); assert.equal(rank(open, g, 1).state, 'unknown');
  assert.deepEqual(points(open, 'skunk'), []);
  record(g, 'placement.final', { playerId: g.ids[1] }, { rank: 1 });
  record(g, 'placement.final', { playerId: g.ids[2] }, { rank: 2 });
  death(g, 2, 14);
  const closed = evaluate(g);
  assert.equal(closed.terminal.value, 14); assert.equal(rank(closed, g, 1).value, 1);
});

test('puffer subject reflection: reverse only new blast casualties; original dead suffix never moves', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 2: 'skunk' } });
  g.declare(2, { targetId: g.ids[0] }); g.start(); death(g); death(g, 7, 9);
  board(g, 11, [1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6, 0, 7]);
  const result = evaluate(g);
  assert.equal(rank(result, g, 6).value, 1); assert.equal(rank(result, g, 1).value, 6);
  assert.equal(rank(result, g, 0).value, 7); assert.equal(rank(result, g, 7).value, 8);
});

test('puffer terminal projection: later bird reports are excluded while original private reports remain untouched', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 2: 'peacock' } });
  const use = g.declare(2, { gameRounds: [7, 9, 11], tribes: ['野兽'] }); g.start();
  for (const gameRound of [7, 9]) record(g, 'tribe.count', { playerId: g.ids[2], gameRound, tribes: ['野兽'] },
    { opponentId: g.ids[1], selfCount: 2, opponentCount: 2 });
  death(g, 0, 8); board(g, 9);
  const before = structuredClone(g.room().current.ruleFacts), result = evaluate(g);
  assert.ok(use);
  assert.equal(result.terminal.value, 8);
  assert.deepEqual(points(result, 'peacock').map(row => row.round), [7, 7]);
  assert.deepEqual(g.room().current.ruleFacts, before);
});

test('puffer chain: copied survivor explodes on a later boundary; withdrawing the later death reopens the game', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear', 2: 'skunk', 3: 'parrot' } });
  g.declare(2, { targetId: g.ids[3] }); g.declare(3, { mode: 'copy', targetId: g.ids[0] }); g.start();
  death(g, 0, 8); board(g, 9);
  const second = death(g, 3, 12); board(g, 13, [1, 2, 4, 5, 6, 7], [1, 2, 4, 5, 6, 7, 3, 0]);
  const result = evaluate(g);
  assert.deepEqual(result.blasts.map(row => row.event.gameRound), [8, 12]);
  assert.equal(rank(result, g, 3).value, 2); assert.equal(rank(result, g, 0).value, 8);
  assert.equal(result.terminal.value, 12);
  withdraw(g, second);
  const open = evaluate(g);
  assert.equal(open.settlement.state, 'blocked'); assert.equal(open.terminal.state, 'unknown');
});

test('puffer chain: earlier casualty cannot trigger another blast and raw source records are preserved', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 3: 'parrot' } });
  g.declare(3, { mode: 'copy', targetId: g.ids[0] }); g.start();
  const first = death(g, 0, 8); board(g, 9);
  death(g, 3, 12); board(g, 13, [1, 2, 4, 5, 6, 7], [1, 2, 4, 5, 6, 7, 3, 0]);
  const before = structuredClone(g.room().current.ruleFacts), result = evaluate(g);
  assert.deepEqual(result.blasts.map(row => row.event.gameRound), [8]);
  assert.equal(result.terminal.value, 8); assert.deepEqual(g.room().current.ruleFacts, before);
  withdraw(g, first);
  assert.equal(evaluate(g).settlement.state, 'blocked');
  assert.ok(evaluate(g).needs.some(row => row.query.kind === 'eliminationRound' && row.query.key.playerId === g.ids[0]));
});

test('puffer facts revision: changing death turn requires the new next board; withdrawing board never restores its history', () => {
  const g = start(), saved = death(g); const old = board(g);
  revise(g, saved, { gameRound: 12 });
  assert.ok(evaluate(g).needs.some(row => row.query.kind === 'board.recruitStart' && row.query.key.gameRound === 13));
  const current = board(g, 13); assert.equal(evaluate(g).terminal.value, 12);
  withdraw(g, current); assert.equal(evaluate(g).settlement.state, 'blocked');
  assert.equal(g.room().current.ruleFacts.find(row => row.id === old.id).status, 'accepted');
});

test('puffer 用户确认2026-11-06：同回合死亡按下一招募榜名次更后者先爆炸，反弹只改变当次新死者', () => {
  for (const worse of [0, 3]) for (const reflected of [0, 3]) {
    const g = publicCombatGame({ picks: { 0: 'pufferfish', 2: 'skunk', 3: 'parrot' } });
    g.declare(2, { targetId: g.ids[reflected] });
    g.declare(3, { mode: 'copy', targetId: g.ids[0] }); g.start();
    death(g); death(g, 3);
    const alive = [1, 2, 4, 5, 6, 7], better = worse === 0 ? 3 : 0;
    board(g, 11, alive, [...alive, better, worse]);
    const result = evaluate(g);
    assert.equal(result.settlement.state, 'ready');
    assert.deepEqual(result.blasts.map(row => row.event.victimId), [g.ids[worse], g.ids[better]]);
    assert.deepEqual(result.blasts.map(row => row.reversed), [worse === reflected, better === reflected]);
    assert.equal(result.blasts[0].alivePlayerIds.length, alive.length);
    assert.deepEqual(result.blasts[1].alivePlayerIds, []);
    const casualties = worse === reflected ? alive.toReversed() : alive;
    for (const [place, index] of [...casualties, better, worse].entries())
      assert.equal(rank(result, g, index).value, place + 1);
    assert.equal(result.terminal.value, 10);
    assert.deepEqual(points(result, 'skunk').map(row => row.delta), [0.5]);
    const reversed = structuredClone(g.room());
    reversed.current.ruleFacts.reverse(); reversed.current.skills.reverse();
    const replay = deriveScores(rules, reversed);
    assert.deepEqual(replay.placements, result.placements);
    assert.deepEqual(replay.blasts, result.blasts);
  }
});

test('puffer 同回合顺序仍需完整死亡后榜，缺榜或其他河豚仍活着不可按来源顺序爆炸', () => {
  for (const alive of [null, [1, 2, 3, 4, 5, 6, 7]]) {
    const g = publicCombatGame({ picks: { 0: 'pufferfish', 3: 'parrot' } });
    g.declare(3, { mode: 'copy', targetId: g.ids[0] }); g.start(); death(g); death(g, 3);
    if (alive) board(g, 11, alive);
    const result = evaluate(g);
    assert.equal(result.settlement.state, 'blocked'); assert.equal(result.blasts.length, 0);
    assert.ok(result.needs.some(row => row.query.kind === 'board.recruitStart'));
  }
});
