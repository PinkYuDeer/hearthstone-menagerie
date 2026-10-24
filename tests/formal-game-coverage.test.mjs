import test from 'node:test';
import assert from 'node:assert/strict';
import { formalGameCoverage } from '../lib/formal-game-coverage.mjs';
import { formalPlayerEvidenceStreams } from '../lib/formal-shared-player-evidence.mjs';

function ghostLobby() {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `Seat${i + 1}#1000` }));
  const room = { id: 'ghost', roundNumber: 1, players, current: { formalCompanion: { gameUuid: 'game' } } };
  const bindings = Object.fromEntries(players.map((p, i) => [i + 1, p.id]));
  const deathRounds = { p8: 1, p7: 2, p6: 2, p5: 2, p4: 2, p2: 3, p3: 4 };
  const pairs = { 1: [[1, 8], [2, 7], [3, 6], [4, 5]], 2: [[1, 7], [2, 6], [3, 5], [4, 8]],
    3: [[1, 2], [3, 8]], 4: [[1, 3]] };
  const rankings = ['p1', 'p3', 'p2', 'p4', 'p5', 'p6', 'p7', 'p8'];
  const battles = Object.entries(pairs).flatMap(([key, roundPairs]) => roundPairs.filter(pair => !(Number(key) > 1 && pair.includes(8)))
    .map(([a, b]) => { const gameRound = Number(key), lethal = deathRounds[`p${b}`] === gameRound;
      return { gameRound, pair: [`p${a}`, `p${b}`].sort(), outcome: lethal ? 'win' : 'tie', killerId: lethal ? `p${a}` : null,
        victimId: lethal ? `p${b}` : null, lethal, damage: lethal ? 40 : 0, damageComplete: true,
        evidenceFactIds: [`battle-${gameRound}-${a}-${b}`], ownerPlayerIds: [`p${a}`, `p${b}`] }; }));
  const projections = players.map((p, i) => {
    const sessionId = `session-${i + 1}`, journal = [];
    const event = (kind, data, gameRound, phase = 'combat') => { const sequence = journal.length + 1;
      journal.push({ kind, factId: `${sessionId}-${sequence}`, payload: { kind, data, sequence, sessionId, gameRound, phase } }); };
    event('game_started', { gameUuid: 'game' }, 0, 'hero_selection');
    for (let round = 1; round <= (deathRounds[p.id] ?? 4); round++) {
      event('player_snapshot', { boundary: 'round_start', players: [{ playerId: i + 1, health: 40, armor: 0 }] }, round, 'recruit');
      if (round === 2 && i === 3 || round === 3 && i === 2) event('combat_result', {
        round, localPlayerId: i + 1, opponentPlayerId: 8, outcome: i === 3 ? 'loss' : 'win', damageApplied: 40,
        healthLost: 40, armorLost: 0, lethal: true, quality: 'observed', issues: [],
        source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' },
      }, round);
      event('public_combat_history', { gameUuid: 'game', round, mode: 'solo', evidence: 'game_round_history',
        players: players.map((player, j) => ({ playerId: j + 1,
          opponentPlayerId: pairs[round].find(pair => pair.includes(j + 1))?.find(id => id !== j + 1) ?? 0,
          damageTaken: deathRounds[player.id] === round ? 40 : 0, dead: (deathRounds[player.id] ?? 100) <= round,
          diedThisRound: deathRounds[player.id] === round })) }, round);
    }
    if (i === 0) {
      for (let playerId = 1; playerId <= 8; playerId++) {
        const placement = rankings.indexOf(`p${playerId}`) + 1;
        event('player_outcome', { playerId, placement, finalPlacement: placement, eliminated: playerId !== 1,
          placementStatus: 'final', evidence: ['stable_outcome_boundary:game_end', 'complete_eight_player_terminal_leaderboard'] }, 4);
      }
      event('player_snapshot', { boundary: 'game_end', players: players.map((player, j) => ({ playerId: j + 1,
        placement: rankings.indexOf(player.id) + 1, health: j === 0 ? 40 : -1 })) }, 4);
      event('game_ended', {}, 4, 'complete');
    }
    return { ownerPlayerId: p.id, roomId: room.id, roundNumber: 1, gameUuid: 'game', localGamePlayerId: i + 1,
      boundSessionId: sessionId, identity: { status: 'verified' }, bindings: { ...bindings }, issues: [], _journal: journal };
  });
  const project = () => formalGameCoverage(room, formalPlayerEvidenceStreams(room, projections), battles);
  const ghost = (id = 3) => projections[id - 1]._journal.find(fact => fact.kind === 'combat_result');
  return { room, projections, battles, project, ghost };
}

test('eight sources close real and ghost rounds without crediting a corpse with another kill or death', () => {
  const f = ghostLobby(), before = structuredClone(f.projections), result = f.project();
  assert.equal(result.complete, true);
  assert.equal(result.deaths.length, 7);
  assert.equal(result.deaths.find(death => death.playerId === 'p8').gameRound, 1);
  assert.equal(result.deaths.find(death => death.playerId === 'p4').gameRound, 2);
  const win = result.players.find(player => player.playerId === 'p3').rounds.find(round => round.gameRound === 3);
  const loss = result.players.find(player => player.playerId === 'p4').rounds.find(round => round.gameRound === 2);
  assert.equal(win.ghost, true); assert.equal(win.killComplete, true); assert.equal(loss.ghost, true);
  assert.equal(f.battles.some(battle => battle.killerId === 'p8'), false);
  assert.deepEqual(f.projections, before);
  f.projections[2]._journal.push(structuredClone(f.ghost()));
  assert.equal(f.project().complete, true);
});

test('ghost results require a known prior corpse, authentic local result and unambiguous observed opponent', () => {
  for (const change of [
    f => { f.projections[2]._journal = f.projections[2]._journal.filter(fact => fact.kind !== 'combat_result'); },
    f => { f.ghost().payload.data.source.evidence = 'guessed_pairing'; },
    f => { f.ghost().payload.data.localPlayerId = 2; },
    f => { f.ghost().payload.data.opponentPlayerId = 7; },
    f => { f.ghost().payload.data.issues = ['coverage_gap']; },
    f => { f.ghost().payload.data.perspective = { isSpectating: true }; },
    f => { f.ghost(4).payload.data.lethal = null; },
    f => { f.projections.pop(); },
    f => { f.battles.push({ ...f.battles.find(battle => battle.gameRound === 3), pair: ['p1', 'p3'] }); },
    f => { const conflicting = structuredClone(f.ghost()); conflicting.factId = 'conflicting'; conflicting.payload.sequence = 80;
      conflicting.payload.data.outcome = 'loss'; f.projections[2]._journal.push(conflicting); },
  ]) {
    const f = ghostLobby(); change(f);
    assert.equal(f.project().complete, false, change.toString());
  }
});

test('a fully observed ghost tie closes coverage; zero-damage public history cannot replace the actual result', () => {
  const f = ghostLobby();
  Object.assign(f.ghost().payload.data, { outcome: 'tie', damageApplied: 0, healthLost: 0, armorLost: 0, lethal: false,
    source: { kind: 'combat_board_clear', evidence: 'observed_both_boards_eliminated' } });
  assert.equal(f.project().complete, true);
  delete f.ghost().payload.data.source;
  assert.equal(f.project().complete, false);
});
