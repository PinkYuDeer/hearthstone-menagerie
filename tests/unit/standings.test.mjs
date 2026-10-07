import test from 'node:test';
import assert from 'node:assert/strict';
import { standingStats, compareStanding, standingWinners } from '../../lib/standings.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { confirmEntryNotices } from '../helpers/unit-flow-entry-notices.mjs';

function history(scores, godScores = []) {
  const ids = Object.keys(scores);
  const count = Math.max(...Object.values(scores).map(values => values.length), godScores.length);
  const valid = value => typeof value === 'number' && Number.isFinite(value);
  return {
    players: ids.map((id, index) => ({ id, name: id, number: index + 1, seat: index + 1 })),
    god: { id: 'god', name: '裁判' },
    totals: { ...Object.fromEntries(ids.map(id => [id, scores[id].filter(valid).reduce((sum, value) => sum + value, 0)])), god: godScores.filter(valid).reduce((sum, value) => sum + value, 0) },
    rounds: Array.from({ length: count }, (_, index) => ({
      number: index + 1,
      confirmedAt: `2026-10-04T0${index}:00:00Z`,
      results: ids.map(id => ({ playerId: id, finalScore: scores[id][index] })),
      ...(index < godScores.length ? { godResult: { playerId: 'god', finalScore: godScores[index] } } : {}),
    })),
  };
}

test('total remains the first comparison, even against a higher best or last score', () => {
  const room = history({ high: [10, 1], steady: [6, 6] });
  assert.deepEqual(standingWinners(room), ['steady']);
});

test('equal total compares the highest full settlement, including negative games', () => {
  const room = history({ peak: [12, -2], steady: [6, 4] });
  assert.deepEqual(standingWinners(room), ['peak']);
  assert.deepEqual(standingStats(room).peak, { total: 10, highest: 12, last: -2, rounds: 2, scores: [12, -2] });
});

test('equal total and highest compare the final confirmed game, regardless of score arrival order', () => {
  const room = history({ strongLast: [8, 2, 4], earlyPeak: [4, 8, 2] });
  assert.deepEqual(standingWinners(room), ['strongLast']);
});

test('equal final score compares the previous settlement before declaring tied champions', () => {
  const room = history({ first: [8, 2, 4], second: [2, 8, 4] });
  assert.deepEqual(standingWinners(room), ['second']);
  assert.equal(compareStanding(standingStats(room).first, standingStats(room).second), -1);
});

test('God uses its own godResult history rather than host ranks or the current borrowed animal', () => {
  const room = history({ player: [10, 0] }, [12, -2]);
  room.rounds[0].godResult.boundPlayerId = 'player';
  assert.deepEqual(standingStats(room).god, { total: 10, highest: 12, last: -2, rounds: 2, scores: [12, -2] });
  assert.deepEqual(standingWinners(room), ['god']);
});

test('unconfirmed settlement previews never change standing statistics or tie breakers', () => {
  const room = history({ player: [7, -1] }, [7, -1]);
  const before = standingStats(room);
  room.phase = 'settlement';
  room.current = { skillResults: [{ playerId: 'player', finalScore: 100 }], godResult: { playerId: 'god', finalScore: 200 }, rankings: ['player'] };
  assert.deepEqual(standingStats(room), before);
  assert.deepEqual(standingWinners(room), ['player', 'god']);
});

test('missing historical scores stay null and cannot replace an actual negative maximum with zero', () => {
  const room = history({ scored: [undefined, -3, undefined], other: [-2, -1, -1] });
  const stats = standingStats(room);
  assert.deepEqual(stats.scored, { total: -3, highest: -3, last: null, rounds: 1, scores: [null, -3, null] });
  assert.deepEqual(stats.other, { total: -4, highest: -1, last: -1, rounds: 3, scores: [-2, -1, -1] });
  assert.deepEqual(standingWinners(room), ['god'], 'an unscored God retains its separately persisted zero total');
  assert.equal(compareStanding({ total: -3, highest: -3, last: null }, { total: -3, highest: -3, last: -8 }), -1);
});

test('a wholly negative field still uses its real highest and final scores', () => {
  const room = history({ stronger: [-9, -1], weaker: [-8, -2] }, [-5, -5]);
  assert.deepEqual(standingWinners(room), ['stronger']);
  assert.equal(standingStats(room).stronger.highest, -1);
});

test('comparison walks backwards through any number of equally scoring recent games', () => {
  const room = history({ earlier: [9, 2, 4, 5, 5, 5], later: [2, 9, 4, 5, 5, 5] });
  assert.deepEqual(standingWinners(room), ['later']);
  const stats = standingStats(room);
  assert.equal(compareStanding(stats.earlier, stats.later), -1);
  assert.equal(compareStanding(stats.later, stats.earlier), 1);
});

test('all historical scores must match to remain tied; draw numbers never separate identical histories', () => {
  const room = history({ first: [8, 2, 4, 4], second: [8, 2, 4, 4] }, [8, 2, 4, 4]);
  assert.deepEqual(standingWinners(room), ['first', 'second', 'god']);
  assert.equal(compareStanding(standingStats(room).first, standingStats(room).second), 0);
});

test('the single highest score remains more important than every recent historical score', () => {
  const room = history({ peak: [12, -1, -1, 0], recent: [3, 3, 2, 2] });
  assert.deepEqual(standingWinners(room), ['peak']);
});

test('historical comparison preserves half points and negative scores without replacing missing entries by zero', () => {
  const room = history({ first: [7.5, -2.5, 1, 1], second: [-2.5, 7.5, 1, 1] });
  assert.deepEqual(standingWinners(room), ['second']);
  assert.equal(compareStanding({ total: 0, highest: 3, scores: [null, 3] }, { total: 0, highest: 3, scores: [-2, 3] }), -1);
});

test('God competes using its own earlier full settlements when the latest score and maximum tie', () => {
  const room = history({ player: [8, 2, 4, 4] }, [2, 8, 4, 4]);
  assert.deepEqual(standingWinners(room), ['god']);
});

function game(plannedRounds = 3) {
  const engine = new TournamentEngine({}, { randomInt: max => max - 1, godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '排名裁判', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `排名选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(judge.token, { title: '同分排名验证', plannedRounds });
  const action = (type, payload = {}, actor = judge) => {
    room = engine.action(room.id, actor.token, { type, ...payload, revision: room.revision });
    return room;
  };
  for (const [index, actor] of players.entries()) action('join', { seat: index + 1 }, actor);
  const ids = room.players.map(player => player.id);
  const start = () => {
    if (room.roundNumber === 1) {
      action('begin_ban');
      room.current.banOrder.forEach((playerId, index) => action('ban', { playerId, roles: [index + 1] }));
      action('advance'); action('draw'); action('advance');
    } else {
      room.current.banOrder.forEach((playerId, index) => action('ban', { playerId, roles: index ? [5, 6, 7, 8] : [1, 2, 3, 4] }));
      action('advance');
      room.current.pickOrder.forEach((playerId, index) => action('pick', { playerId, roleId: index + 9 }));
      action('advance');
    }
    room = confirmEntryNotices(engine, room.id, judge);
    action('start_game');
  };
  const settle = scores => {
    ids.forEach((playerId, index) => action('rank', { rank: index + 1, playerId }));
    action('finish_game'); action('prepare_settlement');
    scores.forEach((score, index) => action('adjust', { playerId: ids[index], value: score - room.baseScores[index] }));
    action('confirm_settlement');
  };
  return { engine, judge, ids, action, start, settle, get room() { return room; } };
}

test('actual confirmed corrections feed BAN/PICK and later God binding via highest then last', () => {
  const g = game();
  g.start();
  g.settle([8, 4, 2, 5, 5, 5, 5, 5]);
  g.start();
  g.settle([2, 6, 8, 5, 5, 5, 5, 5]);
  // Everyone totals ten: stable five-point histories are lowest, then max six,
  // then max eight with last-score two before last-score eight.
  assert.deepEqual(g.room.current.pickOrder, [...g.ids.slice(3), g.ids[1], g.ids[0], g.ids[2]]);
  assert.deepEqual(g.room.current.banOrder, [g.ids[3], g.ids[4]]);
  g.start();
  assert.equal(g.room.current.god.boundPlayerId, g.ids[7], 'God chooses the last draw-number player within the fully tied lowest group, never its own zero total');
  const state = g.engine.serialize();
  assert.equal(Object.hasOwn(state.rooms[g.room.id], 'standingStats'), false, 'derived ranking statistics do not mutate saved room data');
  const restored = new TournamentEngine(state).getRoom(g.room.id);
  assert.deepEqual(restored.standingStats, g.room.standingStats);
  assert.deepEqual(restored.rounds, g.room.rounds);
});

test('earlier tie breakers consistently feed next BAN/PICK and God binding before draw-number fallback', () => {
  const g = game(5);
  g.start(); g.settle([8, 2, 2, 2, 2, 2, 2, 2]);
  g.start(); g.settle([2, 8, 8, 8, 8, 8, 8, 8]);
  g.start(); g.settle([4, 4, 4, 4, 4, 4, 4, 4]);
  g.start(); g.settle([4, 4, 4, 4, 4, 4, 4, 4]);
  // Same total/max/latest/two-latest: player 0 loses on the second game;
  // draw numbers only order players 1–7 with identical complete histories.
  assert.deepEqual(g.room.current.pickOrder, g.ids);
  assert.deepEqual(g.room.current.banOrder, [g.ids[0], g.ids[1]]);
  g.start();
  assert.equal(g.room.current.god.boundPlayerId, g.ids[0], 'a uniquely lower historical score defeats every draw-number fallback');
});

test('restored finished champions apply the extended backwards comparison without rewriting saved rounds', () => {
  const g = game(3);
  g.start(); g.settle([8, 2, 0, 0, 0, 0, 0, 0]);
  g.start(); g.settle([2, 8, 0, 0, 0, 0, 0, 0]);
  g.start(); g.settle([4, 4, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(g.room.winnerIds, [g.ids[1]]);
  const saved = g.engine.serialize(); saved.rooms[g.room.id].winnerIds = [g.ids[0], g.ids[1]];
  const before = structuredClone(saved), restored = new TournamentEngine(saved).getRoom(g.room.id);
  assert.deepEqual(restored.winnerIds, [g.ids[1]]);
  assert.deepEqual(restored.rounds, before.rooms[g.room.id].rounds);
  assert.deepEqual(saved, before);
});

test('finished restored snapshots update formerly total-only champions without rewriting history or saved data', () => {
  const g = game(2);
  g.start(); g.settle([12, 6, 0, 0, 0, 0, 0, 0]);
  g.start(); g.settle([-2, 4, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(g.room.winnerIds, [g.ids[0]]);
  const state = g.engine.serialize();
  state.rooms[g.room.id].winnerIds = [g.ids[0], g.ids[1]];
  const before = structuredClone(state);
  const engine = new TournamentEngine(state);
  const restored = engine.getRoom(g.room.id);
  assert.deepEqual(restored.winnerIds, [g.ids[0]]);
  assert.deepEqual(restored.rounds, before.rooms[g.room.id].rounds);
  assert.deepEqual(state, before, 'normalization never edits the caller storage object');
  assert.deepEqual(engine.serialize().rooms[g.room.id].winnerIds, [g.ids[0], g.ids[1]], 'read-only snapshot correction leaves legacy saved winners intact until normal game writes');
});
