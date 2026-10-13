import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';

function fixture({ randomInt = max => max - 1, workflowVersion = 2, draftWorkflowVersion = 3 } = {}) {
  const engine = new TournamentEngine({}, { randomInt, godWorkflowVersion: 1, draftWorkflowVersion });
  const judge = engine.createSession({ name: '随机裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `随机选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '首局随机', plannedRounds: 3 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (type, payload = {}) => engine.action(id, judge.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => engine.action(id, actor.token, { type: 'join', seat: index + 1, revision: room().revision }));
  room().workflowVersion = workflowVersion;
  return { engine, judge, actors, id, act, get room() { return room(); } };
}

function assertDraw(room, banned = []) {
  const picks = Object.values(room.current.picks);
  assert.equal(picks.length, 8);
  assert.equal(new Set(picks).size, 8);
  assert.ok(picks.every(role => role >= 2 && role <= ANIMAL_ROLE_COUNT && role !== 14 && !banned.includes(role)));
  assert.deepEqual(room.players.map(player => player.number).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
}

test('first draw and repeated draws never assign lion or monkey, while every other animal remains in the pool', () => {
  const observed = new Set();
  for (const start of ['draw', 'begin_ban']) {
    for (let seed = 1; seed <= 8; seed++) {
      let state = seed;
      const g = fixture({ randomInt: max => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state % max; } });
      g.act(start);
      for (let repeat = 0; repeat < 16; repeat++) {
        assertDraw(g.room);
        Object.values(g.room.current.picks).forEach(role => observed.add(role));
        g.act('draw');
      }
      const restored = new TournamentEngine(g.engine.serialize(), { randomInt: max => max - 1 });
      restored.action(g.id, g.judge.token, { type: 'draw', revision: restored.getPrivateRoom(g.id).revision });
      assertDraw(restored.getPrivateRoom(g.id));
    }
  }
  assert.deepEqual([...observed].sort((a, b) => a - b), Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(role => role !== 1 && role !== 14));
});

for (const workflowVersion of [1, 2]) test(`older workflow ${workflowVersion} excludes lion and monkey after first-game bans`, () => {
  const g = fixture({ workflowVersion, draftWorkflowVersion: 2 });
  if (workflowVersion === 1) g.act('draw');
  g.act('begin_ban');
  const banned = g.room.current.banOrder.map((_, index) => index + 2);
  g.room.current.banOrder.forEach((playerId, index) => g.act('ban', { playerId, roles: [banned[index]] }));
  g.act('advance');
  assertDraw(g.room, banned);
  if (workflowVersion === 2) {
    g.act('draw');
    assertDraw(g.room, banned);
  }
});

test('later-game selection still permits lion and monkey', () => {
  const g = fixture();
  g.act('draw');
  const current = g.room.current;
  g.room.roundNumber = 2;
  g.room.phase = 'pick';
  current.picks = {};
  current.pickOrder = g.room.players.map(player => player.id);
  g.act('pick', { playerId: g.room.players[0].id, roleId: 1 });
  assert.equal(g.room.current.picks[g.room.players[0].id], 1);
  g.act('pick', { playerId: g.room.players[1].id, roleId: 14 });
  assert.equal(g.room.current.picks[g.room.players[1].id], 14);
});
