import test from 'node:test';
import assert from 'node:assert/strict';
import { projectRoundRankings, terminalLeaderboardProof } from '../lib/live-test-rankings.mjs';

const fact = (sequence, kind, data, gameRound = 1, phase = 'recruit', sessionId = 'game') => ({
  factId: `rank-${sequence}`, kind, payload: { sequence, kind, data, gameRound, phase, sessionId,
    historical: false, observedAt: '2026-10-19T08:00:00Z' },
});
const start = fact(1, 'game_started', {});
const players = () => Array.from({ length: 8 }, (_, index) => ({ playerId: index + 1, placement: index + 1, health: 30 }));

test('every round records living players and keeps live leaderboard places separate from final outcomes', () => {
  const rows = players(); rows[7].health = -2;
  const facts = [start, fact(2, 'player_snapshot', { players: rows }),
    fact(3, 'player_outcome', { playerId: 8, placement: 7, finalPlacement: 8, eliminated: true }, 1, 'combat'),
    fact(4, 'player_snapshot', { players: rows.map(p => ({ ...p, placement: 9 - p.placement })) }, 2),
    fact(5, 'round_changed', { round: 3, phase: 'recruit', turn: 5 }, 3)];
  const history = projectRoundRankings(facts);
  assert.equal(history[1].phases.recruit.players.length, 8);
  assert.equal(history[1].phases.recruit.coverage, 'complete');
  assert.equal(history[1].phases.recruit.players[0].eliminated, false);
  assert.equal(history[1].phases.recruit.players[0].placement, 1);
  assert.equal(history[1].phases.recruit.players[0].finalPlacement, null);
  assert.equal(history[1].phases.combat.players[0].placement, 7);
  assert.equal(history[1].phases.combat.players[0].finalPlacement, 8);
  assert.equal(history[2].phases.recruit.players[0].placement, 8);
  assert.equal(history[2].phases.recruit.players[7].finalPlacement, 8);
  assert.deepEqual(history[3].phases.recruit.players, []);
});

test('partial rounds never carry older ranks, invent final ranks, or count a dummy as a real player', () => {
  const history = projectRoundRankings([start, fact(2, 'player_registered', { playerId: 14, account: { hi: '0', lo: '0' } }),
    fact(3, 'player_snapshot', { players: players() }),
    fact(4, 'player_changed', { playerId: 2, after: { health: 0 } }, 2),
    fact(5, 'player_outcome', { playerId: 2, placement: 1, placementStatus: 'leaderboard_with_terminal_playstate', eliminated: true }, 2),
    fact(6, 'player_snapshot', { players: [{ playerId: 14, placement: 8, health: 0 }] }, 2)]);
  assert.deepEqual(history[2].phases.recruit.players.map(row => row.gamePlayerId), [2]);
  assert.equal(history[2].phases.recruit.players[0].placement, 1);
  assert.equal(history[2].phases.recruit.players[0].finalPlacement, null);
  assert.equal(history[2].phases.recruit.coverage, 'partial');
  assert.equal(history[1].phases.recruit.players[1].health, 30);
});

test('retry/order, phase, restoration aliases, historical data and gaps preserve the ranking evidence scope', () => {
  const row = fact(3, 'player_snapshot', { players: players() }, 2, 'combat', 'restore');
  const facts = [start, fact(2, 'player_snapshot', { players: players() }), row, row,
    fact(4, 'coverage_gap', { reason: 'restored_game_snapshot' }, 3, 'recruit', 'restore'),
    fact(5, 'player_snapshot', { players: players() }, 3, 'recruit', 'restore'),
    fact(6, 'player_snapshot', { players: players() }, 4, 'recruit', 'other'),
    { ...fact(7, 'player_snapshot', { players: players() }, 5), payload: { ...fact(7, 'player_snapshot', { players: players() }, 5).payload, historical: true } }];
  const isolated = projectRoundRankings(facts);
  assert.equal(isolated[2], undefined);
  const history = projectRoundRankings([...facts].reverse(), { sessionIds: ['game', 'restore'] });
  assert.equal(history[2].phases.combat.players.length, 8);
  assert.equal(history[2].phases.combat.evidenceFactIds.length, 1);
  assert.equal(history[3].phases.recruit.coverage, 'partial');
  assert.equal(history[3].phases.recruit.hasGap, true);
  assert.equal(history[4], undefined);
  assert.equal(history[5], undefined);
});

export function terminalFacts() {
  const rows = players().map(player => ({ ...player, health: player.playerId === 1 ? 18 : -3,
    placement: player.playerId === 3 ? 4 : player.playerId === 4 ? 3 : player.playerId }));
  const outcomes = rows.map((player, index) => fact(20 + index, 'player_outcome', {
    playerId: player.playerId, placement: player.placement, finalPlacement: player.placement,
    placementStatus: 'final', eliminated: player.health <= 0,
    evidence: ['stable_outcome_boundary:game_end', 'complete_eight_player_terminal_leaderboard'],
  }, 10, 'combat'));
  return [...outcomes, fact(28, 'player_snapshot', { boundary: 'game_end', players: rows, quality: 'observed' }, 10, 'combat'),
    fact(29, 'game_ended', {}, 10, 'complete')];
}

test('a whole terminal proof corrects the last frame without rewriting earlier elimination observations', () => {
  const early = [start, fact(2, 'player_snapshot', { players: players() }, 5, 'combat'),
    fact(3, 'player_outcome', { playerId: 3, placement: 3, finalPlacement: 3, eliminated: true }, 5, 'combat'),
    fact(4, 'player_outcome', { playerId: 4, placement: 4, finalPlacement: 4, eliminated: true }, 5, 'combat')];
  const terminal = terminalFacts();
  assert.equal(terminalLeaderboardProof([...early, ...terminal.slice(0, -1)]), null);
  const partial = projectRoundRankings([...early, ...terminal.slice(0, 4)]);
  assert.equal(partial[10].phases.combat.players[2].finalPlacement, 3, 'an individual terminal claim cannot override a rank');
  const proof = terminalLeaderboardProof([...early, ...terminal]);
  assert.equal(proof.players.find(player => player.gamePlayerId === 3).rank, 4);
  const ledger = projectRoundRankings([...early, ...terminal]);
  const latest = ledger[10].phases.combat;
  assert.equal(latest.coverage, 'complete');
  assert.equal(latest.players[2].finalPlacement, 4);
  assert.equal(latest.players[3].finalPlacement, 3);
  assert.equal(latest.players[2].finalPlacementConflict, false);
  assert.equal(latest.players[0].eliminated, false);
  assert.equal(ledger[5].phases.combat.players[2].finalPlacement, 3);
  assert.equal(ledger[5].phases.combat.players[3].finalPlacement, 4);
  assert.equal(latest.evidenceFactIds.includes('rank-22'), true);
  assert.deepEqual(projectRoundRankings([...terminal, ...early].reverse()), ledger);
  const blocked = projectRoundRankings([...early, ...terminal], { allowTerminalCorrection: false });
  assert.equal(blocked[10].phases.combat.players[2].finalPlacement, null);
  assert.equal(blocked[10].phases.combat.players[2].finalPlacementConflict, true);
  assert.equal(blocked[5].phases.combat.players[2].finalPlacement, 3);
});

test('terminal proof rejects incomplete, contradictory, gapped or differently scoped leaderboards', () => {
  const mutate = change => { const facts = structuredClone([start, ...terminalFacts()]); change(facts); return facts; };
  for (const facts of [
    mutate(facts => facts.splice(2, 1)),
    mutate(facts => facts[3].payload.data.evidence = []),
    mutate(facts => facts[3].payload.data.finalPlacement = 3),
    mutate(facts => facts[3].payload.sessionId = 'foreign'),
    mutate(facts => facts[3].payload.gameRound = 9),
    mutate(facts => facts[3].payload.data.eliminated = false),
    mutate(facts => facts[9].payload.data.players[3].placement = 4),
    mutate(facts => facts[9].payload.data.players[3].playerId = 3),
    mutate(facts => facts[9].payload.data.players[0].health = 0),
    mutate(facts => facts[9].payload.data.players[2].health = 1),
    mutate(facts => facts[9].payload.sessionId = 'foreign'),
    mutate(facts => facts[10].payload.sessionId = 'foreign'),
    mutate(facts => facts.push(fact(11, 'coverage_gap', { reason: 'lost_data' }))),
    mutate(facts => facts.push(fact(11, 'player_registered', { playerId: 4, account: { hi: '0', lo: '0' } }))),
  ]) assert.equal(terminalLeaderboardProof(facts), null);
  const original = [start, ...terminalFacts()];
  assert.deepEqual(terminalLeaderboardProof([...original, original[1]]), terminalLeaderboardProof(original));
  assert.equal(terminalLeaderboardProof([...original, { ...original[1], factId: 'same-sequence-conflict' }]), null);
});
