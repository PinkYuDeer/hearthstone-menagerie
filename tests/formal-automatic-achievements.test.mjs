import test from 'node:test';
import assert from 'node:assert/strict';
import { godServiceEvents, godBureauParticipation } from '../lib/god-bureau.mjs';
import { gameplayAchievementEvents } from '../lib/gameplay-achievements.mjs';

function history() {
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index}`, name: `真人选手${index}#${1000 + index}` }));
  const godName = '占位神#9999';
  const rounds = [1, 2].map(number => ({ number, confirmedAt: `2026-10-${20 + number}T12:00:00.000Z`,
    picks: Object.fromEntries(players.map(player => [player.id, 3])), skills: [], skillTrace: [],
    results: players.map((player, index) => ({ playerId: player.id, rank: index + 1, baseScore: 9 - index,
      skillScore: 0, finalScore: 9 - index, trace: [] })),
    god: { automatic: true, judgeName: godName, borrowedRoleId: null, boundPlayerId: players[0].id },
    godResult: { kind: 'god', playerId: 'god', automatic: true, judgeName: godName, rank: 1,
      borrowedRoleId: 24, boundPlayerId: players[0].id, skillScore: 0, finalScore: 9, trace: [] },
    achievementReports: [{ playerId: players[0].id, status: 'approved', coinCap: 99 }],
  }));
  return { id: 'formal-automatic-history', phase: 'finished', plannedRounds: 2, roundNumber: 2,
    players, judges: [], rounds, god: { id: 'god', name: godName, automatic: true }, current: rounds[1] };
}

test('automatic God yields no human service event even with a valid tag, retained role or legacy fallback', () => {
  for (const marker of ['both', 'god', 'result']) {
    const room = history();
    for (const round of room.rounds) {
      if (marker === 'god') delete round.godResult.automatic;
      if (marker === 'result') delete round.god.automatic;
      round.referees = [{ name: room.god.name, role: 'god' }, { name: '实际辅助#8888', role: 'auxiliary' }];
    }
    assert.deepEqual(godServiceEvents(room).map(event => [event.name, event.role]), [
      ['实际辅助#8888', 'auxiliary'], ['实际辅助#8888', 'auxiliary']]);
    room.rounds.forEach(round => { delete round.referees; });
    assert.deepEqual(godServiceEvents(room), []);
  }
});

test('automatic God is absent from gameplay honors while real player scores, participation and honors continue', () => {
  const room = history(), originalScores = structuredClone(room.rounds.map(round => round.results));
  const events = gameplayAchievementEvents(room);
  assert.ok(events.some(event => event.name === room.players[0].name && event.id === 'golden_miner'));
  assert.ok(events.some(event => event.name === room.players[0].name && event.id === 'million_pounds'));
  assert.ok(events.some(event => event.name === room.players[0].name && event.id === 'hello_npc'));
  assert.ok(events.every(event => event.name !== room.god.name));
  const participation = godBureauParticipation(room);
  assert.equal(participation.size, 8);
  assert.equal(participation.has(room.god.name), false);
  assert.equal(participation.get(room.players[0].name).totalParticipatedRounds, 2);
  assert.equal(participation.get(room.players[0].name).lastParticipationRole, 'player');
  assert.deepEqual(room.rounds.map(round => round.results), originalScores);
});

test('automatic markings exclude even a stale God rooster scoring trace without hiding native player achievements', () => {
  for (const marker of ['god', 'result']) {
    const room = history();
    room.rounds = [room.rounds[0]];
    const round = room.rounds[0];
    if (marker === 'god') delete round.godResult.automatic;
    else delete round.god.automatic;
    round.picks.p0 = 24;
    for (const actorType of ['player', 'god']) for (const virtue of ['文', '武', '勇', '仁']) {
      round.results[0].trace.push({ requestId: `${actorType}-rooster`, roleId: 24, playerId: 'p0', sourceId: 'p0',
        ...(actorType === 'god' ? { actorType: 'god', ownerId: 'god' } : {}), label: `雄鸡·五德·${virtue}`, delta: 1 });
    }
    const events = gameplayAchievementEvents(room);
    assert.ok(events.some(event => event.name === room.players[0].name && event.id === 'true_five_virtues_rooster'));
    assert.ok(events.every(event => event.name !== room.god.name));
  }
});
