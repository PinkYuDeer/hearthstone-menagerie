import test from 'node:test';
import assert from 'node:assert/strict';
import { formalEliminationOrder } from '../lib/formal-elimination-order.mjs';
import { formalPlayerEvidenceStreams } from '../lib/formal-shared-player-evidence.mjs';

function fixture() {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `Seat${i + 1}#1000` }));
  const room = { id: 'room', roundNumber: 1, players, current: { formalCompanion: { gameUuid: 'game' } } };
  const deathRounds = { p8: 2, p7: 2, p6: 3, p5: 3, p4: 4, p3: 4, p2: 5 };
  const hp = { p8: -12, p7: -3, p6: -15, p5: -5, p4: -8, p3: -1, p2: -2 };
  const journal = [], bindings = Object.fromEntries(players.map((player, i) => [i + 1, player.id]));
  let nextSequence = 0;
  const event = (kind, data, gameRound, phase = 'combat') => {
    const sequence = ++nextSequence;
    const fact = { kind, factId: `fact-${sequence}`, payload: { kind, sessionId: 'session', sequence, gameRound, phase, data } };
    journal.push(fact); return fact;
  };
  for (let round = 2; round <= 5; round++) {
    for (const [id, deathRound] of Object.entries(deathRounds)) if (deathRound === round) {
      const playerId = Number(id.slice(1));
      event('player_changed', { playerId, before: { playerId, heroEntityId: playerId * 100, health: 5, armor: 0 },
        after: { playerId, heroEntityId: playerId * 100, health: hp[id], armor: 0 } }, round);
    }
    event('public_combat_history', { gameUuid: 'game', round, mode: 'solo', evidence: 'game_round_history',
      players: players.map((player, i) => ({ playerId: i + 1, opponentPlayerId: 0, damageTaken: deathRounds[player.id] === round ? 20 : 0,
        dead: (deathRounds[player.id] ?? 100) <= round, diedThisRound: deathRounds[player.id] === round })) }, round);
  }
  const projection = { ownerPlayerId: 'p1', localGamePlayerId: 1, boundSessionId: 'session', gameUuid: 'game', roomId: 'room', roundNumber: 1,
    bindings, identity: { status: 'verified' }, issues: [], _journal: journal };
  const project = (projections = [projection], options) => formalEliminationOrder(room, formalPlayerEvidenceStreams(room, projections), options);
  return { room, projection, event, project, hp, deathRounds };
}

function addTerminal(f) {
  for (let playerId = 1; playerId <= 8; playerId++) f.event('player_outcome', { playerId, placement: playerId, finalPlacement: playerId,
    eliminated: playerId !== 1, placementStatus: 'final', evidence: ['stable_outcome_boundary:game_end', 'complete_eight_player_terminal_leaderboard'] }, 5);
  f.event('player_snapshot', { boundary: 'game_end', players: f.room.players.map((player, i) => ({ playerId: i + 1,
    heroEntityId: (i + 1) * 100, health: i === 0 ? 20 : f.hp[player.id], placement: i + 1 })) }, 5);
  f.event('game_ended', {}, 5, 'complete');
}

test('complete lobby ranks simultaneous eliminations by settled negative health independent of arrival and player ID', () => {
  const f = fixture(), before = structuredClone(f.projection), result = f.project();
  assert.equal(result.complete, true);
  assert.deepEqual(result.rankings, Array.from({ length: 8 }, (_, i) => `p${i + 1}`));
  assert.deepEqual(result.rounds.find(round => round.gameRound === 2).orderedPlayerIds, ['p7', 'p8']);
  assert.equal(result.placements.find(player => player.playerId === 'p8').postCombatHealth, -12);
  assert.equal(result.rounds.every(round => round.cohortComplete && round.orderComplete), true);
  assert.deepEqual(f.projection, before);
  f.projection._journal.reverse().forEach((fact, i) => { fact.payload.sequence = i + 1; });
  assert.deepEqual(f.project().rankings, result.rankings);
});

test('explicit persistent health transitions reconcile late negative updates; contradictory captures never select minimum or last', () => {
  const f = fixture();
  f.event('player_changed', { playerId: 8, before: { heroEntityId: 800, health: -12, armor: 0 },
    after: { heroEntityId: 800, health: -20, armor: 0 } }, 2);
  let result = f.project();
  assert.equal(result.complete, true);
  assert.equal(result.placements.find(player => player.playerId === 'p8').postCombatHealth, -20);
  const other = structuredClone(f.projection);
  other.ownerPlayerId = 'p2'; other.localGamePlayerId = 2;
  other._journal.find(fact => fact.kind === 'player_changed' && fact.payload.data.playerId === 8).payload.data.after.health = -30;
  result = f.project([f.projection, other]);
  assert.equal(result.complete, false);
  assert.ok(result.conflicts.some(conflict => conflict.kind === 'post_combat_health' && conflict.playerIds.includes('p8')));
  assert.equal(result.rounds.find(round => round.gameRound === 2).orderedPlayerIds, null);
});

test('same health, missing health and unclosed or contradictory cohorts remain unresolved', () => {
  for (const mutate of [
    f => { f.projection._journal.find(fact => fact.kind === 'player_changed' && fact.payload.data.playerId === 7).payload.data.after.health = -12; },
    f => { f.projection._journal = f.projection._journal.filter(fact => !(fact.kind === 'player_changed' && fact.payload.data.playerId === 7)); },
    f => { f.projection._journal = f.projection._journal.filter(fact => !(fact.kind === 'public_combat_history' && fact.payload.gameRound === 2)); },
    f => { const history = structuredClone(f.projection._journal.find(fact => fact.kind === 'public_combat_history' && fact.payload.gameRound === 2));
      history.factId = 'contradiction'; history.payload.sequence = 90;
      const p7 = history.payload.data.players.find(player => player.playerId === 7); p7.dead = false; p7.diedThisRound = false;
      f.projection._journal.push(history); },
  ]) {
    const f = fixture(); mutate(f); const result = f.project();
    assert.equal(result.complete, false, mutate.toString());
    assert.ok(!result.placements.some(player => ['p7', 'p8'].includes(player.playerId)), mutate.toString());
  }
});

test('combat result computes exact post-combat health only from explicit pre-combat health and complete applied losses', () => {
  const f = fixture();
  f.projection._journal.splice(f.projection._journal.findIndex(fact => fact.kind === 'player_changed' && fact.payload.data.playerId === 8), 1);
  f.event('board_snapshot', { trigger: 'combat_setup_complete', localPlayerId: 1, opponentPlayerId: 8,
    players: [{ playerId: 8, heroEntityId: 800, health: 6, armor: 4 }] }, 2);
  const result = f.event('combat_result', { round: 2, localPlayerId: 1, opponentPlayerId: 8, outcome: 'win', lethal: true,
    damageApplied: 22, healthLost: 18, armorLost: 4, quality: 'observed', issues: [],
    source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } }, 2);
  assert.equal(f.project().complete, true);
  assert.equal(f.project().placements.find(player => player.playerId === 'p8').postCombatHealth, -12);
  for (const change of [data => { delete data.healthLost; }, data => { data.armorLost = 3; }, data => { data.quality = 'guessed'; },
    data => { data.source.evidence = 'health_delta'; }, data => { data.localPlayerId = 2; }, data => { data.issues = ['coverage_gap']; }]) {
    const original = structuredClone(result.payload.data); change(result.payload.data);
    assert.equal(f.project().complete, false, change.toString()); result.payload.data = original;
  }
});

test('a terminal leaderboard resolves equal health and a contrary terminal order requires review', () => {
  const f = fixture();
  const death = f.projection._journal.find(fact => fact.kind === 'player_changed' && fact.payload.data.playerId === 7);
  death.payload.data.after.health = -12;
  addTerminal(f);
  assert.equal(f.project().complete, true);
  death.payload.data.after.health = -20;
  const result = f.project();
  assert.equal(result.complete, false);
  assert.ok(result.conflicts.some(conflict => conflict.kind === 'terminal_health_order'));
});

test('complete persistent next-recruit boundaries and the final terminal boundary close cohorts without public history', () => {
  const f = fixture();
  const histories = f.projection._journal.filter(fact => fact.kind === 'public_combat_history');
  for (const history of histories) f.projection._journal.splice(f.projection._journal.indexOf(history), 1);
  for (let round = 2; round <= 4; round++) f.event('player_snapshot', { boundary: 'round_start',
    players: f.room.players.map((player, i) => ({ playerId: i + 1, heroEntityId: (i + 1) * 100,
      health: (f.deathRounds[player.id] ?? 100) <= round ? f.hp[player.id] : 30, armor: 0 })) }, round + 1, 'recruit');
  addTerminal(f);
  const result = f.project();
  assert.equal(result.complete, true);
  assert.ok(result.rounds.every(round => round.complete));
  assert.deepEqual(result.rankings, Array.from({ length: 8 }, (_, i) => `p${i + 1}`));
});

test('terminal rankings cannot contradict known elimination rounds and an unpinned game never closes shared standings', () => {
  const f = fixture(); addTerminal(f);
  for (const fact of f.projection._journal) {
    if (fact.kind === 'player_outcome' && [3, 8].includes(fact.payload.data.playerId)) {
      fact.payload.data.placement = fact.payload.data.finalPlacement = fact.payload.data.playerId === 3 ? 8 : 3;
    }
    if (fact.kind === 'player_snapshot' && fact.payload.data.boundary === 'game_end')
      for (const player of fact.payload.data.players) if ([3, 8].includes(player.playerId)) player.placement = player.playerId === 3 ? 8 : 3;
  }
  const result = f.project();
  assert.equal(result.complete, false);
  assert.ok(result.conflicts.some(conflict => conflict.kind === 'terminal_elimination_order'));
  const g = fixture();
  delete g.projection.gameUuid;
  // A public history may pin the UUID through the accepted stream; without any
  // UUID evidence, session-local player numbers cannot join a shared game.
  g.projection._journal = g.projection._journal.filter(fact => fact.kind !== 'public_combat_history');
  assert.equal(g.project().complete, false);
});

test('late corpse snapshots and ghost combat copies never create a new elimination round', () => {
  const f = fixture();
  f.event('player_snapshot', { boundary: 'intra_round_change', players: [{ playerId: 8, heroEntityId: 800, health: -100, armor: 0 }] }, 4);
  const result = f.project(undefined, { battles: [{ gameRound: 4, victimId: 'p8', lethal: true, evidenceFactIds: ['ghost'], ownerPlayerIds: ['p1'] }] });
  assert.equal(result.complete, true);
  assert.equal(result.placements.find(player => player.playerId === 'p8').gameRound, 2);
  assert.equal(result.placements.find(player => player.playerId === 'p8').postCombatHealth, -12);
});

test('previously-dead flags do not fabricate an exact round, and later alive flags contradict exact known deaths', () => {
  const f = fixture();
  f.projection._journal = f.projection._journal.filter(fact => !(fact.payload.gameRound === 2
    && (fact.kind === 'public_combat_history' || fact.payload.data.playerId === 8)));
  const missing = f.project();
  assert.ok(!missing.placements.some(player => player.playerId === 'p8'));
  assert.ok(!missing.rounds.flatMap(round => round.players).some(player => player.playerId === 'p8'));
  assert.equal(missing.complete, false);
  const g = fixture();
  const row = g.projection._journal.find(fact => fact.kind === 'public_combat_history' && fact.payload.gameRound === 3)
    .payload.data.players.find(player => player.playerId === 8);
  row.dead = false;
  const contradicting = g.project();
  assert.equal(contradicting.complete, false);
  assert.ok(contradicting.conflicts.some(conflict => conflict.kind === 'elimination_cohort'));
});
