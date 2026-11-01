import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { projectFormalDemoCompanion } from '../../lib/formal-demo-adapter.mjs';

const runtime = {};
runInNewContext(readFileSync(new URL('../../dist/js/formal-companion.js', import.meta.url), 'utf8'), runtime);
const people = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, seat: index + 1, name: `同甲选手${index + 1}` }));
const fixture = rows => ({ id: 'board-ui', phase: 'playing', roundNumber: 1, players: structuredClone(people).reverse(),
  current: { rankings: [] }, formalCompanion: { enabled: true, rosterStatus: { gameRound: 6, players: rows } } });
const render = (room, viewer = { isJudge: true }) => runtime.ZooFormalCompanion.rosterStatusMarkup(room, viewer);
const order = html => [...html.matchAll(/<li class="formal-roster-player[^"]*" data-player="([^"]+)"/g)].map(match => match[1]);

test('equal life follows the observed game board, while unequal life and confirmed eliminations keep their order', () => {
  const room = fixture([
    { playerId: 'p1', health: 30, armor: 9, leaderboardPlace: 2, place: 1, gameRank: 1 },
    { playerId: 'p2', health: 30, armor: 9, leaderboardPlace: 1, place: 2, gameRank: 2 },
    { playerId: 'p3', health: 39, armor: 0, leaderboardPlace: 3 },
    { playerId: 'p4', health: 20, armor: 0, leaderboardPlace: 1 },
    { playerId: 'p5', leaderboardPlace: 1 },
    { playerId: 'p7', eliminated: true, gameRank: 7, health: 100, leaderboardPlace: 1 },
    { playerId: 'p8', eliminated: true, gameRank: 8, health: 200, leaderboardPlace: 2 },
  ]);
  const before = structuredClone(room);
  assert.deepEqual(order(render(room)), ['p2', 'p1', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']);
  assert.deepEqual(room, before, 'rendering does not rewrite roster identities or observed data');
  room.formalCompanion.rosterStatus.players[0].leaderboardPlace = 1;
  room.formalCompanion.rosterStatus.players[1].leaderboardPlace = 2;
  assert.deepEqual(order(render(room)), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']);
});

test('invalid current places fall back to observed opening places, with stable room order only when no board exists', () => {
  const room = fixture([
    { playerId: 'p1', health: 30, armor: 5, leaderboardPlace: 0, place: 2 },
    { playerId: 'p2', health: 30, armor: 5, leaderboardPlace: '1', place: 1 },
    { playerId: 'p3', health: 30, armor: 5, leaderboardPlace: 9 },
    { playerId: 'p4', health: 30, armor: 5, leaderboardPlace: null },
  ]);
  assert.deepEqual(order(render(room)), ['p2', 'p1', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']);
});

test('player tutorial, judge tutorial, automatic demo and test perspective use the same tie ordering and isolated assets', () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const viewer = ['judge', 'auto'].includes(mode) ? { isJudge: true } : { playerId: 'p1' };
    const room = fixture([]);
    room.players.reverse();
    room.current = { picks: {}, skills: [], rankings: [], battleReports: [], combatEvents: [], damageReports: [], postgameCombatChecks: [], god: {} };
    const before = structuredClone(room);
    const projection = projectFormalDemoCompanion({ room, viewer, mode });
    assert.equal(projection.rosterStatus.players[0].leaderboardPlace, 1);
    assert.equal(projection.rosterStatus.players[0].leaderboardPlaceRound, 6);
    const rows = projection.rosterStatus.players;
    Object.assign(rows[0], { health: 30, armor: 5, leaderboardPlace: 2 });
    Object.assign(rows[1], { health: 30, armor: 5, leaderboardPlace: 1 });
    const simulated = { ...room, formalCompanion: projection, demo: { mode, refreshCoins: 99 } };
    assert.deepEqual(order(render(simulated, viewer)).slice(0, 2), ['p2', 'p1'], mode);
    assert.equal(simulated.demo.refreshCoins, 99);
    assert.deepEqual(order(render(simulated, viewer)), order(render({ ...room, formalCompanion: projection }, viewer)), mode);
    assert.deepEqual(room, before);
  }
});
