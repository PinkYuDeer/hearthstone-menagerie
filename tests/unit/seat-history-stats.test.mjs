import test from 'node:test';
import assert from 'node:assert/strict';
import { accountPlayerRounds, accountStats } from '../../lib/account-stats.mjs';

function result(playerId, rank, finalScore, roleId) {
  return { playerId, rank, finalScore, baseScore: finalScore, skillScore: 0, adjustment: 0, trace: [], roleId };
}

test('inherited seats keep each account\'s historical rounds separate', () => {
  const oldName = '旧席位选手#1000';
  const newName = '接续席位选手#2000';
  const room = {
    id: 'seat-history', title: '席位继承', phase: 'finished', createdAt: '2026-10-15T00:00:00Z', roundNumber: 2,
    players: [{ id: 'new-id', name: newName }, { id: 'opponent', name: '对手#3000' }],
    formerPlayers: [{ id: 'old-id', name: oldName, seat: null, lastSeat: 1 }],
    god: { id: 'god', name: '上帝#4000' }, judges: [], judgeName: '上帝#4000',
    rounds: [
      { number: 1, confirmedAt: '2026-10-15T00:01:00Z', picks: { 'old-id': 21, opponent: 22 }, results: [result('old-id', 2, 7, 21), result('opponent', 1, 9, 22)] },
      { number: 2, confirmedAt: '2026-10-15T00:02:00Z', picks: { 'new-id': 21, opponent: 22 }, results: [result('new-id', 1, 9, 21), result('opponent', 2, 7, 22)] },
    ],
  };
  const engine = { rooms: { [room.id]: room } };
  const oldStats = accountStats(engine, oldName);
  const newStats = accountStats(engine, newName);
  assert.equal(oldStats.summary.rounds, 1);
  assert.equal(oldStats.summary.totalScore, 7);
  assert.equal(oldStats.matches[0].details[0].round, 1);
  assert.equal(newStats.summary.rounds, 1);
  assert.equal(newStats.summary.totalScore, 9);
  assert.equal(newStats.matches[0].details[0].round, 2);
  assert.equal(accountPlayerRounds(engine, oldName), 1);
  assert.equal(accountPlayerRounds(engine, newName), 1);
});
