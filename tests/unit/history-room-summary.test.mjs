import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';

function archive(scores, godScores = [-100]) {
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: '历史裁判#1000', role: 'judge' });
  const created = engine.createRoom(judge.token, { title: '历史获胜者', plannedRounds: 3 });
  const room = engine.rooms[created.id];
  room.phase = 'finished';
  room.players = Object.keys(scores).map((id, index) => ({
    id, name: `${id}#1000`, seat: index + 1, number: index + 1,
    connected: false, sessionToken: `private-${id}`,
  }));
  room.god.name = '局外上帝#9000';
  const valid = value => typeof value === 'number' && Number.isFinite(value);
  const total = values => values.filter(valid).reduce((sum, value) => sum + value, 0);
  room.totals = { ...Object.fromEntries(Object.entries(scores).map(([id, values]) => [id, total(values)])), [room.god.id]: total(godScores) };
  room.roundNumber = Math.max(godScores.length, ...Object.values(scores).map(values => values.length));
  room.rounds = Array.from({ length: room.roundNumber }, (_, index) => ({
    results: Object.entries(scores).filter(([, values]) => valid(values[index])).map(([playerId, values]) => ({ playerId, finalScore: values[index], privateSkill: 'secret' })),
    godResult: valid(godScores[index]) ? { playerId: room.god.id, finalScore: godScores[index] } : null,
  }));
  room.current.skillResults = [{ playerId: room.players[0]?.id, finalScore: 9999, payload: 'private-preview' }];
  room.winnerIds = ['stale-winner'];
  return { engine, room, summary: () => engine.listRooms()[0] };
}

test('archive summaries use the official highest-round tie breaker, not stale winners or editable scores', () => {
  const { summary } = archive({ peak: [12, -2], steady: [6, 4] });
  assert.deepEqual(summary().winners, [{ id: 'peak', name: 'peak#1000', score: 10 }]);
});

test('archive summaries resolve equal totals and peaks by walking backwards through settled games', () => {
  const { summary } = archive({ earlier: [8, 2, 4, 4], later: [2, 8, 4, 4] });
  assert.deepEqual(summary().winners, [{ id: 'later', name: 'later#1000', score: 18 }]);
});

test('archive summaries retain all genuine tied winners including the ninth competitor', () => {
  const { room, summary } = archive({ first: [7.5, 2.5], second: [7.5, 2.5] }, [7.5, 2.5]);
  assert.deepEqual(summary().winners, [
    { id: 'first', name: 'first#1000', score: 10 },
    { id: 'second', name: 'second#1000', score: 10 },
    { id: room.god.id, name: '局外上帝#9000', score: 10 },
  ]);
});

test('archive summaries can identify God as the sole final winner', () => {
  const { room, summary } = archive({ player: [5, 3] }, [6, 3]);
  assert.deepEqual(summary().winners, [{ id: room.god.id, name: '局外上帝#9000', score: 9 }]);
});

test('archive winner totals preserve negative and half-point scores', () => {
  const { summary } = archive({ winner: [-2.5, -1], other: [-4, -0.5] }, [-5, -5]);
  assert.deepEqual(summary().winners, [{ id: 'winner', name: 'winner#1000', score: -3.5 }]);
});

test('finished events without settled rounds expose genuine zero totals without invented scores', () => {
  const { room, summary } = archive({ player: [] }, []);
  assert.deepEqual(summary().winners, [
    { id: 'player', name: 'player#1000', score: 0 },
    { id: room.god.id, name: '局外上帝#9000', score: 0 },
  ]);
});

test('room summaries disclose only winner names and totals and never mutate persistent room data', () => {
  const { engine, room, summary } = archive({ player: [8] });
  const before = engine.serialize();
  assert.deepEqual(Object.keys(summary()).sort(), ['id', 'joinCode', 'occupied', 'phase', 'plannedRounds', 'roundNumber', 'title', 'winners']);
  assert.deepEqual(Object.keys(summary().winners[0]).sort(), ['id', 'name', 'score']);
  assert.doesNotMatch(JSON.stringify(summary()), /private-|private-preview|secret|sessionToken|skillResults|judgeSessionToken/);
  const returned = summary();
  returned.winners[0].name = 'mutated';
  assert.equal(room.players[0].name, 'player#1000');
  assert.deepEqual(engine.serialize(), before);
});

test('all active phases omit final winners, including a finished event reopened for overtime', () => {
  const { room, summary } = archive({ player: [8] });
  assert.equal(summary().winners.length, 1);
  for (const phase of ['lobby', 'ban', 'draw', 'pick', 'pregame', 'playing', 'postgame', 'settlement']) {
    room.phase = phase;
    assert.equal(Object.hasOwn(summary(), 'winners'), false, phase);
  }
});
