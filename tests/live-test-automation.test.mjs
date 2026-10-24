import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { reduceLiveTestFacts, LIVE_TEST_PROJECTION_VERSION } from '../lib/live-test-automation.mjs';

const localAccount = { hi: '18446744073709551600', lo: '9007199254740993' };
const remoteAccount = { hi: '18446744073709551600', lo: '9007199254740994' };
const options = { captureId: 'capture', runId: 'run', ownerPlayerId: 'human',
  otherPlayerIds: Array.from({ length: 7 }, (_, index) => `bot-${index + 1}`) };
const fact = (sequence, kind, data = {}, extra = {}) => ({ factId: `fact-${sequence}`, kind,
  payload: { eventId: `event-${sequence}`, sequence, kind, sessionId: 'session', phase: 'unknown',
    observedAt: '2026-10-15T08:00:00Z', sourceId: 'source', offset: sequence * 10,
    historical: false, data, ...extra }, status: 'observed',
  evidenceRefs: { inputSeq: '2', sourceEpoch: 'source', offset: String(sequence * 10) },
  coverage: { hasGap: false, windowComplete: false } });
const project = (facts, previous = null, extra = {}) => reduceLiveTestFacts(previous, { ...options, ...extra, facts });
const base = () => [fact(1, 'game_started', { identityPending: true }),
  fact(2, 'player_registered', { entityId: 23, playerId: 8, account: localAccount }),
  fact(3, 'player_registered', { entityId: 24, playerId: 16, account: { hi: '0', lo: '0' } }),
  fact(4, 'identity_observed', { battleTag: '本机#1000', account: localAccount,
    players: [], source: 'battlegrounds_log_local' }),
  fact(5, 'player_snapshot', { boundary: 'initial', quality: 'observed_partial',
    players: [{ playerId: 8, name: '本机#1000', account: localAccount, health: 30, armor: 10, placement: 2 },
      { playerId: 4, name: '对手#2000', health: 30, armor: 12, placement: 1 }],
    perspective: { source: 'unconfirmed' } }, { gameRound: 2, phase: 'combat' }),
  fact(6, 'round_changed', { turn: 4, round: 2, phase: 'combat' }, { gameRound: 2, phase: 'combat' })];
const result = (sequence = 7, data = {}, gameRound = 2) => fact(sequence, 'combat_result', {
  round: gameRound, localPlayerId: 8, opponentPlayerId: 4, outcome: 'loss',
  damageApplied: 3, healthLost: 0, armorLost: 3, lethal: false,
  quality: 'partial', issues: ['log_local_binding'], perspective: { source: 'unconfirmed' },
  source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, ...data,
}, { gameRound, phase: 'combat' });
const death = (sequence = 7, gameRound = 8) => fact(sequence, 'player_changed', {
  playerId: 4, after: { playerId: 4, health: 0, placement: 3 },
}, { gameRound, phase: 'combat' });
const finalOutcome = (sequence = 8, data = {}, gameRound = 8) => fact(sequence, 'player_outcome', {
  playerId: 4, placement: 3, finalPlacement: 7, eliminated: true, placementStatus: 'final',
  evidence: ['stable_outcome_boundary:elimination_rank'], ...data,
}, { gameRound, phase: 'combat' });

function terminalFixture() {
  let sequence = 0;
  const next = (kind, data, extra = {}) => fact(++sequence, kind, data, extra);
  const players = Array.from({ length: 8 }, (_, index) => ({ playerId: index + 1,
    name: index === 7 ? '本机#1000' : `终局对手${index + 1}#2000`, health: 30, placement: index + 1 }));
  const prior = [next('game_started', {}), next('player_registered', { playerId: 8, account: localAccount }),
    next('identity_observed', { account: localAccount, battleTag: '本机#1000' }),
    next('player_snapshot', { boundary: 'initial', players }, { gameRound: 1, phase: 'recruit' }),
    next('round_changed', { round: 1, phase: 'recruit', turn: 1 }, { gameRound: 1, phase: 'recruit' })];
  for (let playerId = 1; playerId <= 7; playerId++) {
    const gameRound = playerId === 5 || playerId === 6 ? 10 : playerId === 7 ? 12 : 4 + playerId;
    prior.push(next('player_changed', { playerId, after: { health: 0, placement: 9 - playerId } }, { gameRound, phase: 'combat' }),
      next('player_outcome', { playerId, placement: 9 - playerId, finalPlacement: 9 - playerId,
        eliminated: true, placementStatus: 'final', evidence: ['stable_outcome_boundary:elimination_rank'] },
      { gameRound, phase: 'combat' }));
  }
  const terminalPlayers = players.map(player => ({ ...player, health: player.playerId === 8 ? 12 : 0,
    placement: player.playerId === 5 ? 3 : player.playerId === 6 ? 4 : 9 - player.playerId }));
  const terminal = terminalPlayers.map(player => next('player_outcome', { playerId: player.playerId,
    placement: player.placement, finalPlacement: player.placement, eliminated: player.health <= 0, placementStatus: 'final',
    evidence: ['stable_outcome_boundary:game_end', 'complete_eight_player_terminal_leaderboard'] }, { gameRound: 13, phase: 'combat' }));
  terminal.push(next('player_snapshot', { boundary: 'game_end', players: terminalPlayers }, { gameRound: 13, phase: 'combat' }),
    next('game_ended', {}, { gameRound: 13, phase: 'complete' }));
  return { prior, terminal, next };
}

test('a complete terminal proof atomically corrects same-round ranks and preserves their original death round', () => {
  const { prior, terminal } = terminalFixture();
  const immediate = project(prior);
  assert.equal(immediate.effects.filter(effect => effect.type === 'elimination').length, 7);
  assert.equal(immediate.participants[5].finalPlacement, 4);
  assert.equal(immediate.participants[6].finalPlacement, 3);
  const corrected = project(terminal, immediate);
  assert.equal(corrected.reviewRequired, false);
  assert.equal(corrected.effects.length, 1);
  const group = corrected.effects[0];
  assert.equal(group.type, 'terminal_rankings');
  assert.equal(group.snapshotFactId, terminal.at(-2).factId);
  assert.equal(group.endedFactId, terminal.at(-1).factId);
  assert.equal(group.evidenceFactId, terminal.at(-1).factId);
  assert.deepEqual(group.placements.map(item => item.rank), [1, 2, 3, 4, 5, 6, 7, 8]);
  for (const [gamePlayerId, rank] of [[5, 3], [6, 4]]) {
    const item = group.placements.find(item => item.gamePlayerId === gamePlayerId);
    assert.equal(item.rank, rank); assert.equal(item.gameRound, 10);
    assert.equal(item.evidenceFactId, prior.find(fact => fact.kind === 'player_changed' && fact.payload.data.playerId === gamePlayerId).factId);
    assert.equal(item.placementEvidenceFactId, terminal.find(fact => fact.payload.data.playerId === gamePlayerId).factId);
    assert.equal(corrected.participants[gamePlayerId].finalPlacement, rank);
    assert.equal(corrected.participants[gamePlayerId].firstObservedDeathRound, 10);
    assert.equal(corrected._effectProposals[`elimination:session:${gamePlayerId}`].rank, rank);
  }
  assert.deepEqual(corrected.bindings, immediate.bindings);
  assert.deepEqual(project(terminal, corrected).effects, []);
  assert.deepEqual(project([], JSON.parse(JSON.stringify(corrected))).effects, []);
  const combined = project([...prior, ...terminal]);
  assert.deepEqual(combined.effects, [group]);
  assert.equal(combined.reviewRequired, false);
});

test('split terminal outcomes and snapshot retain earlier ranks until the full game-end proof arrives', () => {
  const { prior, terminal } = terminalFixture();
  let state = project(prior);
  for (const batch of [terminal.slice(0, 6), terminal.slice(6, 8), [terminal.at(-2)]]) {
    state = project(batch, state);
    assert.deepEqual(state.effects, []);
    assert.equal(state.reviewRequired, false);
    assert.equal(state.participants[5].finalPlacement, 4);
    assert.equal(state.participants[6].finalPlacement, 3);
    assert.equal(state.participants[8].finalPlacement, null);
  }
  state = project([terminal.at(-1)], state);
  assert.equal(state.effects.length, 1);
  assert.equal(state.effects[0].type, 'terminal_rankings');
  assert.equal(state.participants[8].finalPlacement, 1);
  assert.equal(state.reviewRequired, false);
});

test('incomplete, duplicate, foreign and gapped terminal leaderboards cannot override earlier ranks', () => {
  const variants = [
    terminal => terminal.splice(0, 1),
    terminal => {
      terminal[4].payload.data.placement = terminal[4].payload.data.finalPlacement = 4;
      terminal.at(-2).payload.data.players.find(player => player.playerId === 5).placement = 4;
    },
    terminal => terminal.forEach(fact => { fact.payload.sessionId = 'foreign'; }),
    (terminal, next) => terminal.push(next('coverage_gap', { reason: 'missing_bytes' }, { gameRound: 13, phase: 'complete' })),
  ];
  for (const mutate of variants) {
    const { prior, terminal, next } = terminalFixture();
    const initial = project(prior); mutate(terminal, next);
    const state = project(terminal, initial);
    assert.equal(state.effects.some(effect => effect.type === 'terminal_rankings'), false);
    assert.equal(state.reviewRequired, false);
    assert.equal(state.participants[5].finalPlacement, 4);
    assert.equal(state.participants[6].finalPlacement, 3);
  }
});

test('ordinary final contradictions and a single terminal marker retain manual-review protection', () => {
  for (const singleMarker of [false, true]) {
    const { prior, terminal, next } = terminalFixture();
    let state = project(prior);
    if (singleMarker) terminal[4].payload.data.evidence = ['complete_eight_player_terminal_leaderboard'];
    else {
      const contradiction = next('player_outcome', { playerId: 5, placement: 3, finalPlacement: 3,
        eliminated: true, placementStatus: 'final', evidence: ['stable_outcome_boundary:elimination_rank'] },
      { gameRound: 10, phase: 'combat' });
      // Put an ordinary contradiction before the terminal observations, so a
      // later internally consistent terminal proof cannot erase that conflict.
      contradiction.payload.sequence = prior.at(-1).payload.sequence + 1;
      for (const fact of terminal) fact.payload.sequence++;
      terminal.unshift(contradiction);
    }
    state = project(terminal, state);
    assert.equal(state.effects.some(effect => effect.type === 'terminal_rankings'), false);
    assert.equal(state.reviewRequired, true);
    assert.ok(state.effects.some(effect => effect.type === 'review_required' && effect.targetType === 'elimination'));
    assert.equal(state.participants[5].finalPlacement, null);
    assert.equal(state.roundRankings[13].phases.combat.players.find(player => player.gamePlayerId === 5).finalPlacement, null);
    assert.equal(state.roundRankings[13].phases.combat.players.find(player => player.gamePlayerId === 5).finalPlacementConflict, true);
  }
});

test('a later identity conflict revokes the terminal group and its definitive ledger ranks together', () => {
  const { prior, terminal, next } = terminalFixture();
  const complete = project([...prior, ...terminal]);
  assert.equal(complete.roundRankings[13].phases.combat.players.find(player => player.gamePlayerId === 5).finalPlacement, 3);
  const contradiction = next('player_name_observed', { playerId: 5, name: '另一位玩家#9000' });
  const conflicted = project([contradiction], complete);
  assert.equal(conflicted.reviewRequired, true);
  assert.deepEqual(conflicted.effects.map(effect => [effect.type, effect.targetType]), [['review_required', 'terminal_rankings']]);
  assert.ok(conflicted.roundRankings[13].phases.combat.players.every(player =>
    player.finalPlacement === null && player.finalPlacementConflict === true));
  assert.equal(conflicted.roundRankings[13].phases.combat.players.find(player => player.gamePlayerId === 5).placement, 3);
  assert.equal(conflicted.roundRankings[10].phases.combat.players.find(player => player.gamePlayerId === 5).finalPlacement, 4);
  assert.deepEqual(project([contradiction], conflicted).effects, []);
  const saved = structuredClone(conflicted);
  saved.version = 3;
  for (const player of saved.roundRankings[13].phases.combat.players) {
    player.finalPlacement = player.placement; player.finalPlacementConflict = false;
  }
  const upgraded = project([], saved);
  assert.equal(upgraded.version, LIVE_TEST_PROJECTION_VERSION);
  assert.deepEqual(upgraded.effects, []);
  assert.ok(upgraded.roundRankings[13].phases.combat.players.every(player =>
    player.finalPlacement === null && player.finalPlacementConflict === true));
});

test('BG fixture semantics bind the real local account and opponent, preserving large account strings', () => {
  const input = [...base(), result()];
  const copy = structuredClone(input);
  const state = project(input.toReversed(), null, { ownerAccountName: '本机#1000' });
  assert.equal(state.boundSessionId, 'session');
  assert.equal(state.localGamePlayerId, 8);
  assert.equal(state.bindings[8], 'human');
  assert.equal(state.bindings[4], 'bot-1');
  assert.equal(state.bindings[16], undefined);
  assert.equal(state.participants[8].account.lo, '9007199254740993');
  assert.equal(state.identity.status, 'verified');
  assert.equal(state.gameRound, 2);
  assert.equal(state.phase, 'combat');
  assert.deepEqual(state.effects, [{ type: 'skill_battle', gameRound: 2, outcome: 'loss',
    opponentId: 'bot-1', evidenceFactId: 'fact-7' }]);
  assert.deepEqual(input, copy);
});

test('retries and later equivalent observations cannot duplicate battle effects or move frozen seats', () => {
  const state = project([...base(), result()]);
  const copy = structuredClone(state);
  const retry = project([...base(), result()], state);
  assert.deepEqual(retry.effects, []);
  const next = project([result(8), fact(9, 'player_name_observed', { playerId: 1, name: '后来#3000' })], retry);
  assert.equal(next.bindings[4], 'bot-1');
  assert.equal(next.bindings[1], 'bot-2');
  assert.deepEqual(next.effects, []);
  assert.deepEqual(state, copy);
});

test('a confirmed double-clear tie is registered without treating arbitrary zero damage as a tie', () => {
  const tie = { outcome: 'tie', damageApplied: 0, healthLost: 0, armorLost: 0,
    source: { kind: 'combat_board_clear', evidence: 'observed_both_boards_eliminated' } };
  const state = project([...base(), result(7, tie)]);
  assert.equal(state.battles[2].status, 'proven');
  assert.equal(state.effects[0].outcome, 'tie');
  assert.deepEqual(project([result(7, tie)], state).effects, []);
  const noEvidence = project([...base(), result(7, { ...tie, source: null })]);
  assert.equal(noEvidence.battles[2].status, 'pending'); assert.deepEqual(noEvidence.effects, []);
});

test('nicknames never become full BattleTags; explicit local perspective can wait for identity', () => {
  const input = base();
  input[3].payload.data.battleTag = '本机';
  input[4].payload.data.players[0].name = '本机';
  input[4].payload.data.players[1].name = '对手';
  const pending = project([...input, result()]);
  assert.equal(pending.identity.scope, 'local_perspective');
  assert.equal(pending.identity.status, 'pending_full_battletag');
  assert.equal(pending.participants[4].fullBattleTag, null);
  assert.equal(pending.battles[2].status, 'pending');
  assert.deepEqual(pending.effects, []);
  const resolved = project([fact(8, 'player_name_observed', { playerId: 4, name: '对手#2000' })], pending);
  assert.equal(resolved.participants[4].fullBattleTag, '对手#2000');
  assert.equal(resolved.effects.length, 1);
  assert.equal(resolved.effects[0].evidenceFactId, 'fact-7');
});

test('a partial no-damage result retains its known opponent without claiming an owl outcome', () => {
  const state = project([...base(), result(7, { outcome: 'unknown', damageApplied: null,
    source: null, issues: ['log_local_binding', 'no_damage_observed'] })]);
  assert.equal(state.battles[2].opponentGamePlayerId, 4);
  assert.equal(state.battles[2].opponentId, 'bot-1');
  assert.equal(state.battles[2].status, 'pending');
  assert.equal(state.participants[4].fullBattleTag, '对手#2000');
  assert.deepEqual(state.effects, []);
});

test('an observed hero attack prevented by immunity proves the owl outcome without inventing life loss', () => {
  const data = { damageApplied: 0, healthLost: 0, armorLost: 0, attackValue: 15,
    source: { kind: 'hero_attack', evidence: 'observed_hero_attack_prevented' } };
  const state = project([...base(), result(7, data)]);
  assert.equal(state.battles[2].outcome, 'loss'); assert.equal(state.battles[2].damageApplied, 0);
  assert.equal(state.effects[0].type, 'skill_battle');
  assert.deepEqual(project([...base(), result(7, { ...data, source: {kind:'hero_attack'} })]).effects, []);
});

test('same-session restored names resolve old opponent evidence and preserve its original fact', () => {
  const input = base(); input[4].payload.data.players[1].name = '对手';
  const pending = project([...input, result()]);
  const foreign = project([fact(8, 'player_names_restored', { expectedSessionId: 'other', players: [{playerId: 4, name: '错误#99'}] })], pending);
  assert.equal(foreign.participants[4].fullBattleTag, null);
  const resolved = project([fact(9, 'player_names_restored', { expectedSessionId: 'session',
    players: [{ playerId: 4, name: '对手', fullBattleTag: '对手#2000' }] })], foreign);
  assert.equal(resolved.participants[4].fullBattleTag, '对手#2000');
  assert.equal(resolved.effects[0].evidenceFactId, 'fact-7');
});

test('local ownership comes from positive account or explicit local ID, never player ordering or name', () => {
  const input = base().filter(value => value.kind !== 'identity_observed');
  const pending = project(input);
  assert.equal(pending.boundSessionId, null);
  const bound = project([result()], pending);
  assert.equal(bound.localGamePlayerId, 8);
  assert.equal(bound.bindings[8], 'human');
  assert.equal(bound.bindings[4], 'bot-1');
  const unknownAccount = input.filter(value => value.kind !== 'player_registered');
  assert.equal(project([...unknownAccount, result()]).boundSessionId, null);
});

test('an explicit owner BattleTag mismatch blocks scoring; test account labels are not authentication', () => {
  const mismatch = project([...base(), result()], null, { ownerAccountName: '别的账号#1000' });
  assert.equal(mismatch.identity.status, 'account_mismatch');
  assert.ok(mismatch.issues.includes('owner_battletag_mismatch'));
  assert.deepEqual(mismatch.effects, []);
  const noExpected = project([...base(), result()]);
  assert.equal(noExpected.identity.status, 'observed_full_battletag');
  assert.equal(noExpected.effects.length, 1);
});

test('identity_candidate cannot bind the current game or borrow its session', () => {
  const candidate = { factId: 'candidate', kind: 'identity_candidate', status: 'pending_association',
    payload: { kind: 'identity_observation', payload: { battleTag: '本机#1000', account: localAccount, gameUuid: 'old' } } };
  const state = project([...base().filter(value => value.kind !== 'identity_observed'), candidate]);
  assert.equal(state.boundSessionId, null);
  assert.deepEqual(state.effects, []);
});

test('missing CREATE_GAME, historical facts, spectators, and contradictory local IDs cannot score', () => {
  assert.equal(project([...base().slice(1), result()]).boundSessionId, null);
  const historical = [...base(), result()].map(value => ({ ...value, payload: { ...value.payload, historical: true } }));
  assert.equal(project(historical).boundSessionId, null);
  const spectator = [...base(), result()];
  spectator[4].payload.data.perspective.isSpectating = true;
  assert.equal(project(spectator).boundSessionId, null);
  const priorSpectator = fact(1, 'perspective_changed', { isSpectating: true }, { sessionId: null });
  const shifted = [...base(), result()].map(value => ({ ...value, factId: `shifted-${value.factId}`,
    payload: { ...value.payload, sequence: value.payload.sequence + 1 } }));
  assert.equal(project([priorSpectator, ...shifted]).boundSessionId, null);
  const conflict = [...base(), fact(7, 'player_registered', { playerId: 4, account: remoteAccount }),
    result(8, { localPlayerId: 4, opponentPlayerId: 8 })];
  assert.equal(project(conflict).boundSessionId, null);
});

test('a bound session does not silently follow the next CREATE_GAME or a different run', () => {
  const state = project([...base(), result()]);
  const later = [...base(), result()].map(value => ({ ...value, factId: `next-${value.factId}`,
    payload: { ...value.payload, sessionId: 'next-session', sequence: value.payload.sequence + 20 } }));
  later.push(fact(28, 'player_snapshot', { boundary: 'round_start', players: [{ playerId: 8, placement: 7, health: 20 }] },
    { sessionId: 'next-session', gameRound: 11, phase: 'recruit' }));
  const next = project(later, state);
  assert.equal(next.boundSessionId, 'session');
  assert.deepEqual(next.effects, []);
  assert.ok(next.issues.includes('foreign_session:next-session'));
  assert.equal(next.roundRankings[11], undefined, 'foreign-session ranks never enter the bound game ledger');
  const anotherRun = project([result(8)], state, { runId: 'another-run' });
  assert.equal(anotherRun.runId, 'run');
  assert.ok(anotherRun.issues.includes('stream_changed_reset_required'));
  assert.deepEqual(anotherRun.effects, []);
});

test('session gaps invalidate affected positive results, even when the Worker wrapper falsely says observed', () => {
  const gap = fact(7, 'coverage_gap', { reason: 'restored_game_snapshot' }, { gameRound: 2, phase: 'combat' });
  const state = project([...base(), gap, result(8)]);
  assert.equal(state.battles[2].status, 'pending');
  assert.ok(state.issues.includes('coverage_gap:restored_game_snapshot'));
  assert.deepEqual(state.effects, []);
  // A from-now partial capture can have a control gap before the next CREATE_GAME.
  // The Worker retains hasGap=true forever; new-session positive observations remain useful.
  const controlGap = fact(1, 'coverage_gap', { reason: 'source_started_partial' }, { sessionId: null });
  const newGame = [...base(), result()].map(value => ({ ...value, factId: `new-${value.factId}`,
    payload: { ...value.payload, sequence: value.payload.sequence + 1 },
    status: 'incomplete', coverage: { hasGap: true, windowComplete: false } }));
  assert.equal(project([controlGap, ...newGame]).effects.length, 1);
});

test('unknown, incomplete, contradictory results remain pending or conflicted, and twilight produces no effect', () => {
  for (const data of [{ outcome: 'unknown', damageApplied: undefined, issues: ['hero_attack_not_observed'] },
    { issues: ['missing_health_or_armor'] }, { damageApplied: 0 }, { opponentPlayerId: null }]) {
    const state = project([...base(), result(7, data)]);
    assert.deepEqual(state.effects, []);
    assert.equal(state.battles[2].status, 'pending');
  }
  const conflict = project([...base(), result(), result(8, { outcome: 'win' })]);
  assert.equal(conflict.battles[2].status, 'conflict');
  assert.deepEqual(conflict.effects, []);
  const twilight = project([...base(), result(7, {}, 6)]);
  assert.equal(twilight.battles[6].status, 'proven');
  assert.deepEqual(twilight.effects, []);
});

test('a round boundary confirms placement without replacing the original observed death round', () => {
  const livingRank = fact(7, 'player_snapshot', { boundary: 'intra_round_change', players: [
    { playerId: 4, name: '对手#2000', health: 12, placement: 8 }] }, { gameRound: 2, phase: 'combat' });
  assert.deepEqual(project([...base(), livingRank]).effects, []);
  const deadWithoutRank = fact(8, 'player_changed', { playerId: 4, after: { playerId: 4, health: 0 } }, { gameRound: 2, phase: 'combat' });
  assert.deepEqual(project([...base(), livingRank, deadWithoutRank]).effects, []);
  const dead = fact(9, 'player_changed', { playerId: 4, before: { playerId: 4, health: 12 },
    after: { playerId: 4, name: '对手#2000', health: 0, placement: 8 } }, { gameRound: 2, phase: 'combat' });
  assert.deepEqual(project([...base(), livingRank, dead]).effects, []);
  const boundary = fact(10, 'player_snapshot', { boundary: 'round_start', players: [
    { playerId: 4, name: '对手#2000', health: 0, placement: 8 }] }, { gameRound: 3, phase: 'recruit' });
  const state = project([...base(), livingRank, dead, boundary]);
  assert.deepEqual(state.effects, [{ type: 'elimination', playerId: 'bot-1', rank: 8,
    gameRound: 2, evidenceFactId: 'fact-9', placementEvidenceFactId: 'fact-10' }]);
  assert.deepEqual(project([dead], state).effects, []);
});

test('raw player_state and transient leaderboard snapshots do not create deaths or champions', () => {
  const raw = fact(7, 'player_state', { players: [{ playerId: 4, name: '对手#2000', health: 0, placement: 8 }] }, { gameRound: 2 });
  assert.deepEqual(project([...base(), raw]).effects, []);
  const end = fact(7, 'player_snapshot', { boundary: 'game_end', players: [
    { playerId: 8, name: '本机#1000', account: localAccount, health: 12, placement: 1 }] }, { gameRound: 9, phase: 'combat' });
  const waitingForEnd = project([...base(), end]);
  assert.deepEqual(waitingForEnd.effects, []);
  const complete = fact(8, 'game_ended', {}, { gameRound: 9, phase: 'complete' });
  assert.deepEqual(project([complete], waitingForEnd).effects, [], 'a partial final snapshot cannot prove a champion');
  const mereEnd = fact(7, 'game_ended', { players: [{ playerId: 8, health: 12, placement: 1 }] }, { gameRound: 9, phase: 'complete' });
  assert.deepEqual(project([...base(), mereEnd]).effects, []);
});

test('placement conflicts and revived persistent state block automatic elimination', () => {
  const dead = fact(7, 'player_snapshot', { boundary: 'round_start', players: [
    { playerId: 4, name: '对手#2000', health: 0, placement: 8 },
    { playerId: 2, name: '另一个#3000', health: 0, placement: 8 }] }, { gameRound: 2, phase: 'combat' });
  const conflict = project([...base(), dead]);
  assert.deepEqual(conflict.effects, []);
  assert.ok(conflict.issues.includes('placement_conflict:8'));
  const deadOne = fact(7, 'player_snapshot', { boundary: 'intra_round_change', players: [
    { playerId: 4, name: '对手#2000', health: 0, placement: 8 }] }, { gameRound: 2, phase: 'combat' });
  const revived = fact(8, 'player_snapshot', { boundary: 'intra_round_change', players: [
    { playerId: 4, name: '对手#2000', health: 12, placement: 2 }] }, { gameRound: 2, phase: 'combat' });
  assert.deepEqual(project([...base(), deadOne, revived]).effects, []);
});

test('a late full BattleTag keeps the earliest death evidence across later snapshots', () => {
  const input = base(); input[4].payload.data.players[1].name = '对手';
  const death = fact(7, 'player_changed', { playerId: 4, after: { playerId: 4, health: 0, placement: 2 } },
    { gameRound: 8, phase: 'combat' });
  let state = project([...input, death]);
  assert.deepEqual(state.effects, []);
  const boundary = fact(8, 'player_snapshot', { boundary: 'round_start', players: [
    { playerId: 4, health: 0, placement: 8 }] }, { gameRound: 9, phase: 'recruit' });
  state = project([boundary], state);
  assert.deepEqual(state.effects, []);
  state = project([fact(9, 'player_name_observed', { playerId: 4, name: '对手#2000' },
    { gameRound: 10, phase: 'recruit' })], state);
  assert.deepEqual(state.effects, [{ type: 'elimination', playerId: 'bot-1', rank: 8,
    gameRound: 8, evidenceFactId: 'fact-7', placementEvidenceFactId: 'fact-8' }]);
});

test('separate health and rank updates cannot register the previous living leaderboard place', () => {
  const death = fact(7, 'player_changed', { playerId: 4, after: { playerId: 4, health: 0, placement: 4 } },
    { gameRound: 8, phase: 'combat' });
  let state = project([...base(), death]);
  assert.deepEqual(state.effects, []);
  state = project([fact(8, 'player_changed', { playerId: 4, after: { playerId: 4, health: 0, placement: 8 } },
    { gameRound: 8, phase: 'combat' })], state);
  assert.deepEqual(state.effects, []);
  state = project([fact(9, 'player_snapshot', { boundary: 'round_start', players: [
    { playerId: 4, health: 0, placement: 8 }] }, { gameRound: 9, phase: 'recruit' })], state);
  assert.equal(state.effects[0].rank, 8);
  assert.equal(state.effects[0].gameRound, 8);
});

test('explicit final outcome immediately registers its final rank and separate original death proof in one batch', () => {
  const state = project([...base(), death(), finalOutcome()].toReversed());
  assert.equal(state.ended, false);
  assert.equal(state.participants[4].placement, 3, 'the live leaderboard remains independent');
  assert.equal(state.participants[4].finalPlacement, 7);
  assert.equal(state.participants[4].eliminated, true);
  assert.deepEqual(state.effects, [{ type: 'elimination', playerId: 'bot-1', rank: 7,
    gameRound: 8, evidenceFactId: 'fact-7', placementEvidenceFactId: 'fact-8' }]);
  assert.equal(state.roundRankings[8].phases.combat.players.find(player => player.gamePlayerId === 4).finalPlacement, 7);
});

test('a split or delayed final outcome keeps the earliest death round and survives retries and restart', () => {
  const pending = project([...base(), death()]);
  assert.deepEqual(pending.effects, []);
  const state = project([finalOutcome(8, {}, 9)], pending);
  assert.deepEqual(state.effects, [{ type: 'elimination', playerId: 'bot-1', rank: 7,
    gameRound: 8, evidenceFactId: 'fact-7', placementEvidenceFactId: 'fact-8' }]);
  const restored = JSON.parse(JSON.stringify(state));
  assert.deepEqual(project([death(), finalOutcome(8, {}, 9)], restored).effects, []);
  const equivalent = project([finalOutcome(9, {}, 10)], restored);
  assert.deepEqual(equivalent.effects, []);
  assert.equal(equivalent.reviewRequired, false);
  assert.equal(equivalent.participants[4].firstObservedDeathRound, 8);
});

test('a final outcome can itself prove elimination even before a health snapshot catches up', () => {
  const state = project([...base(), finalOutcome(7)]);
  assert.equal(state.participants[4].health, 30, 'earlier health cannot contradict a later explicit outcome');
  assert.equal(state.participants[4].eliminated, true);
  assert.deepEqual(state.effects, [{ type: 'elimination', playerId: 'bot-1', rank: 7,
    gameRound: 8, evidenceFactId: 'fact-7', placementEvidenceFactId: 'fact-7' }]);
  const revived = project([fact(8, 'player_changed', { playerId: 4, after: { health: 12 } },
    { gameRound: 8, phase: 'combat' })], state);
  assert.equal(revived.reviewRequired, true);
  assert.equal(revived.effects[0].targetType, 'elimination');
});

test('legacy final status is accepted and an explicit final placement takes precedence over its leaderboard', () => {
  for (const [data, rank] of [[{ finalPlacement: null, placement: 8 }, 8],
    [{ finalPlacement: 7, placement: 8 }, 7]]) {
    const state = project([...base(), death(), finalOutcome(8, data)]);
    assert.equal(state.effects[0].rank, rank);
    assert.equal(state.participants[4].finalPlacement, rank);
  }
  const noDeath = project([...base(), finalOutcome(7, { eliminated: undefined })]);
  assert.deepEqual(noDeath.effects, [], 'a final rank alone cannot invent an elimination round');
});

test('terminal playstate with an old leaderboard never becomes final placement or an automatic rank', () => {
  for (const finalPlacement of [null, undefined, 0, -1, 9, '7']) {
    const state = project([...base(), death(), finalOutcome(8, {
      placement: 3, finalPlacement, playState: 'LOST', placementStatus: 'leaderboard_with_terminal_playstate',
    }), fact(9, 'game_ended', {}, { gameRound: 8, phase: 'complete' })]);
    assert.equal(state.participants[4].finalPlacement, null);
    assert.equal(state.participants[4].eliminated, true);
    assert.deepEqual(state.effects, []);
  }
});

test('a confirmed final rank survives later leaderboard snapshots and nonfinal terminal observations', () => {
  const initial = project([...base(), death(), finalOutcome()]);
  const state = project([
    fact(9, 'player_snapshot', { boundary: 'round_start', players: [{ playerId: 4, health: 0, placement: 6 }] },
      { gameRound: 9, phase: 'recruit' }),
    finalOutcome(10, { finalPlacement: null, placement: 5, placementStatus: 'leaderboard_with_terminal_playstate' }, 9),
  ], initial);
  assert.equal(state.participants[4].placement, 5);
  assert.equal(state.participants[4].finalPlacement, 7);
  assert.deepEqual(state.effects, []);
  assert.equal(state.reviewRequired, false);
});

test('conflicting final ranks cannot overwrite an automatic elimination, including across batches', () => {
  const conflict = finalOutcome(9, { finalPlacement: 8 });
  const sameBatch = project([...base(), death(), finalOutcome(), conflict]);
  assert.deepEqual(sameBatch.effects, []);
  assert.equal(sameBatch.participants[4].finalPlacement, null);
  assert.ok(sameBatch.issues.includes('elimination_conflict:4'));
  const prior = project([...base(), death(), finalOutcome()]);
  const state = project([conflict], prior);
  assert.equal(state.reviewRequired, true);
  assert.deepEqual(state.effects, [{ type: 'review_required', targetType: 'elimination', gameRound: 8,
    playerId: 'bot-1', reason: 'evidence_conflict', evidenceFactId: 'fact-9', previousEvidenceFactId: 'fact-7' }]);
  assert.deepEqual(project([conflict, finalOutcome(10)], state).effects, []);
  assert.equal(project([finalOutcome(11)], state).participants[4].finalPlacement, null);
  const noDeathYet = project([...base(), finalOutcome(7, { eliminated: undefined })]);
  const laterDifferentFinal = project([finalOutcome(8, { finalPlacement: 8 })], noDeathYet);
  assert.deepEqual(laterDifferentFinal.effects, [], 'conflicting final facts cannot be reconciled by a later death observation');
  assert.equal(laterDifferentFinal.participants[4].finalPlacement, null);
  const duplicateRank = project([finalOutcome(9, { playerId: 2, name: '另一个#3000', finalPlacement: 7 })], prior);
  assert.ok(duplicateRank.issues.includes('placement_conflict:7'));
  assert.equal(duplicateRank.effects.filter(effect => effect.type === 'elimination').length, 0);
  assert.equal(duplicateRank.effects[0].type, 'review_required');
});

test('new final outcomes retain gap, identity, revival and session isolation protections', () => {
  for (const contradiction of [
    fact(9, 'player_name_observed', { playerId: 4, name: '冲突#3000' }),
    finalOutcome(9, { finalPlacement: null, eliminated: false, placementStatus: 'unknown' }),
    fact(9, 'player_changed', { playerId: 4, after: { health: 12 } }, { gameRound: 8 }),
  ]) {
    const prior = project([...base(), death(), finalOutcome()]);
    const state = project([contradiction], prior);
    assert.equal(state.reviewRequired, true, contradiction.kind);
    assert.equal(state.effects[0].targetType, 'elimination');
    assert.deepEqual(project([contradiction], state).effects, []);
  }
  const beforeGap = project([...base(), death(), fact(8, 'coverage_gap', { reason: 'test_gap' })]);
  assert.deepEqual(project([finalOutcome(9)], beforeGap).effects, []);
  const afterGap = project([fact(9, 'coverage_gap', { reason: 'test_gap' }, { gameRound: 8 })],
    project([...base(), death(), finalOutcome()]));
  assert.deepEqual(afterGap.effects, [], 'a later source gap cannot erase proof already complete before the gap');
  assert.equal(afterGap.reviewRequired, false);
  const foreign = finalOutcome(9); foreign.payload.sessionId = 'foreign';
  assert.deepEqual(project([foreign], project([...base(), death()])).effects, []);
  assert.deepEqual(project([finalOutcome()], project([...base(), death()]), { runId: 'foreign' }).effects, []);
  const dummy = project([...base(), finalOutcome(7, { playerId: 16, name: '虚拟#9999' })]);
  assert.equal(dummy.participants[16], undefined);
  assert.deepEqual(dummy.effects, []);
});

test('an unnamed opponent waits for the observed full BattleTag without losing its final rank or death round', () => {
  const input = base(); input[4].payload.data.players[1].name = '对手';
  const pending = project([...input, death(), finalOutcome()]);
  assert.equal(pending.participants[4].fullBattleTag, null);
  assert.equal(pending.participants[4].finalPlacement, 7);
  assert.deepEqual(pending.effects, []);
  const resolved = project([fact(9, 'player_names_restored', { expectedSessionId: 'session',
    players: [{ playerId: 4, fullBattleTag: '对手#2000' }] }, { gameRound: 10 })], pending);
  assert.deepEqual(resolved.effects, [{ type: 'elimination', playerId: 'bot-1', rank: 7,
    gameRound: 8, evidenceFactId: 'fact-7', placementEvidenceFactId: 'fact-8' }]);
});

test('an explicit winner with a different live leaderboard waits for game_ended', () => {
  const winner = finalOutcome(7, { playerId: 8, placement: 3, finalPlacement: 1, eliminated: false }, 9);
  const waiting = project([...base(), winner]);
  assert.equal(waiting.participants[8].finalPlacement, 1);
  assert.equal(waiting.participants[8].placement, 3);
  assert.deepEqual(waiting.effects, []);
  const ended = project([fact(8, 'game_ended', {}, { gameRound: 9, phase: 'complete' })], waiting);
  assert.deepEqual(ended.effects, [{ type: 'elimination', playerId: 'human', rank: 1,
    gameRound: 9, evidenceFactId: 'fact-7', placementEvidenceFactId: 'fact-7' }]);
  const input = base(); delete input[4].payload.data.players[0].health;
  const unknownHealth = project([...input, winner, fact(8, 'game_ended', {}, { gameRound: 9, phase: 'complete' })]);
  assert.deepEqual(unknownHealth.effects, [], 'winner must also be observed alive');
  const healthConfirmed = project([fact(9, 'player_changed', { playerId: 8, after: { health: 12 } },
    { gameRound: 9, phase: 'complete' })], unknownHealth);
  assert.equal(healthConfirmed.effects[0].rank, 1);
});

test('a local fifth-place game end cannot announce the remaining live leaderboard leader as champion', () => {
  const players = [4, 1, 2, 3, 8, 5, 6, 7].map((playerId, index) => ({ playerId,
    name: playerId === 8 ? '本机#1000' : playerId === 4 ? '对手#2000' : `对手${playerId}#2000`,
    placement: index + 1, health: index < 4 ? 20 : 0 }));
  const state = project([...base(), fact(7, 'player_snapshot', { boundary: 'game_end', players },
    { gameRound: 9, phase: 'combat' }), fact(8, 'game_ended', {}, { gameRound: 9, phase: 'complete' })]);
  assert.equal(state.ended, true);
  assert.ok(state.effects.some(effect => effect.type === 'elimination' && effect.playerId === 'human' && effect.rank === 5));
  assert.equal(state.effects.some(effect => effect.type === 'elimination' && effect.rank === 1), false);
});

test('a complete eight-player final snapshot can confirm only its sole living first-place winner after game end', () => {
  const players = [8, 4, 1, 2, 3, 5, 6, 7].map((playerId, index) => ({ playerId,
    name: playerId === 8 ? '本机#1000' : playerId === 4 ? '对手#2000' : `对手${playerId}#2000`,
    placement: index + 1, health: index === 0 ? 12 : 0 }));
  const snapshot = fact(7, 'player_snapshot', { boundary: 'game_end', players }, { gameRound: 9, phase: 'combat' });
  const waiting = project([...base(), snapshot]);
  assert.equal(waiting.effects.some(effect => effect.rank === 1), false);
  const ended = fact(8, 'game_ended', {}, { gameRound: 9, phase: 'complete' });
  const complete = project([ended], waiting);
  assert.deepEqual(complete.effects.filter(effect => effect.rank === 1), [{ type: 'elimination', playerId: 'human', rank: 1,
    gameRound: 9, evidenceFactId: 'fact-7', placementEvidenceFactId: 'fact-7' }]);
  for (const mutate of [
    roster => { roster[2].health = null; },
    roster => { roster[2].health = 1; },
    roster => { roster[2].playerId = 16; },
    roster => { roster[2].playerId = roster[3].playerId; },
  ]) {
    const changed = structuredClone(snapshot); mutate(changed.payload.data.players);
    assert.equal(project([...base(), changed, ended]).effects.some(effect => effect.rank === 1), false);
  }
});

test('the current version reprojects persisted final outcomes without waiting for fresh game events', () => {
  const saved = project([...base(), death()]);
  saved.version = 2;
  saved._journal.push(finalOutcome());
  saved.seenFactIds.push('fact-8');
  const state = project([], JSON.parse(JSON.stringify(saved)));
  assert.equal(state.version, LIVE_TEST_PROJECTION_VERSION);
  assert.deepEqual(state.effects, [{ type: 'elimination', playerId: 'bot-1', rank: 7,
    gameRound: 8, evidenceFactId: 'fact-7', placementEvidenceFactId: 'fact-8' }]);
  assert.deepEqual(project([], state).effects, []);
});

test('later battle contradictions explicitly invalidate an issued proposal exactly once', () => {
  const initial = project([...base(), result()]);
  const conflict = project([result(8, { outcome: 'win' })], initial);
  assert.equal(conflict.reviewRequired, true);
  assert.equal(conflict.battles[2].status, 'review_required');
  assert.deepEqual(conflict.effects, [{ type: 'review_required', targetType: 'skill_battle', gameRound: 2,
    opponentId: 'bot-1', reason: 'evidence_conflict', evidenceFactId: 'fact-8', previousEvidenceFactId: 'fact-7' }]);
  assert.deepEqual(project([result(8, { outcome: 'win' })], conflict).effects, []);
  assert.equal(project([], conflict).battles[2].status, 'review_required');
});

test('later spectator and local identity contradictions invalidate already issued proposals', () => {
  for (const value of [fact(8, 'perspective_changed', { isSpectating: true }),
    fact(8, 'player_registered', { playerId: 4, account: remoteAccount }),
    fact(8, 'player_name_observed', { playerId: 4, name: '另一个#4000' })]) {
    const prior = project([...base(), result()]);
    const extra = value.kind === 'player_registered' ? [value, result(9, { localPlayerId: 4, opponentPlayerId: 8 })] : [value];
    const state = project(extra, prior);
    assert.equal(state.reviewRequired, true);
    assert.equal(state.effects.filter(item => item.type === 'review_required').length, 1);
    assert.equal(state.effects.filter(item => item.type === 'skill_battle').length, 0);
  }
});

test('later revived health or conflicting stable placement invalidates issued eliminations', () => {
  const death = fact(7, 'player_snapshot', { boundary: 'round_start', players: [
    { playerId: 4, name: '对手#2000', health: 0, placement: 8 }] }, { gameRound: 8, phase: 'recruit' });
  const prior = project([...base(), death]);
  assert.equal(prior.effects[0].type, 'elimination');
  for (const player of [{ playerId: 4, health: 12, placement: 2 }, { playerId: 4, health: 0, placement: 7 }]) {
    const state = project([fact(8, 'player_snapshot', { boundary: 'round_start', players: [player] },
      { gameRound: 9, phase: 'recruit' })], prior);
    assert.equal(state.reviewRequired, true);
    assert.equal(state.effects[0].type, 'review_required');
    assert.equal(state.effects[0].targetType, 'elimination');
    assert.equal(state.effects[0].playerId, 'bot-1');
    assert.deepEqual(project([], state).effects, []);
  }
});

test('game rounds use explicit TURN parity and never infer missing rounds from time', () => {
  const bad = fact(7, 'round_changed', { turn: 5, round: 6, phase: 'combat' }, { gameRound: 6, phase: 'combat' });
  const next = fact(8, 'round_changed', { turn: 5, round: 3, phase: 'recruit' }, { gameRound: 3, phase: 'recruit' });
  const state = project([...base(), bad, next]);
  assert.equal(state.gameRound, 3);
  assert.equal(state.phase, 'recruit');
  assert.ok(state.issues.includes('invalid_game_round'));
});

test('dummy opponents and duplicate observed accounts cannot occupy real seats', () => {
  const dummy = project([...base(), result(7, { opponentPlayerId: 16 })]);
  assert.equal(dummy.bindings[16], undefined);
  assert.deepEqual(dummy.effects, []);
  const initial = base();
  initial[4].payload.data.players[1].account = remoteAccount;
  const bound = project([...initial, result()]);
  const duplicate = project([fact(8, 'player_snapshot', { boundary: 'intra_round_change', players: [
    { playerId: 2, name: '重复账号#3000', account: remoteAccount, health: 30 }] }, { gameRound: 2, phase: 'combat' }),
  result(9, { opponentPlayerId: 2 }, 3)], bound);
  assert.equal(duplicate.bindings[2], undefined);
  assert.ok(duplicate.issues.includes('player_account_conflict:2'));
  assert.equal(duplicate.effects.length, 1);
  assert.equal(duplicate.effects[0].type, 'review_required');
  assert.equal(duplicate.effects[0].targetType, 'skill_battle');
});

test('repository fixture itself retains the actual BG controller identity contract', async () => {
  const raw = await readFile(new URL('../tools/battle-collector/fixtures/live-bg-controller.powerlog', import.meta.url), 'utf8');
  assert.match(raw, /Player EntityID=23 PlayerID=8 GameAccountId=\[hi=1 lo=8\]/);
  assert.match(raw, /Player EntityID=24 PlayerID=16 GameAccountId=\[hi=0 lo=0\]/);
  assert.match(raw, /Entity=对手#2000 tag=BACON_CURRENT_COMBAT_PLAYER_ID value=4/);
  assert.match(raw, /tag=TURN value=4/);
  assert.match(raw, /tag=TURN value=5/);
});

test('an explicit restored board follows the same complete roster and account while preserving gaps and unknown death rank', () => {
  const roster = [8, 4, 1, 2, 3, 5, 6, 7].map((playerId, index) => ({ playerId,
    name: playerId === 8 ? '本机#1000' : playerId === 4 ? '对手#2000' : `对手${playerId}#2000`,
    ...(playerId === 8 ? { account: localAccount } : {}), health: 30, placement: index + 1 }));
  const before = [...base(), fact(7, 'player_snapshot', { boundary: 'round_start', players: roster }, { gameRound: 8, phase: 'recruit' }),
    fact(8, 'round_changed', { round: 8, phase: 'recruit', turn: 15 }, { gameRound: 8, phase: 'recruit' }),
    fact(9, 'session_interrupted', { reason: 'create_game_while_active' }, { gameRound: 8, phase: 'recruit' })];
  const restoredRoster = structuredClone(roster); restoredRoster[1].health = 0;
  const after = [fact(10, 'game_started', { identityPending: true }),
    fact(11, 'coverage_gap', { reason: 'restored_game_snapshot' }, { gameRound: 8 }),
    fact(12, 'player_registered', { playerId: 8, account: localAccount }),
    fact(13, 'identity_observed', { account: localAccount, battleTag: '本机#1000' }),
    fact(14, 'player_snapshot', { boundary: 'round_start', players: restoredRoster }, { gameRound: 8, phase: 'recruit' }),
    fact(15, 'round_changed', { round: 8, phase: 'recruit', turn: 15 }, { gameRound: 8, phase: 'recruit' }),
    fact(16, 'game_ended', {}, { gameRound: 8, phase: 'complete' })]
    .map(value => ({ ...value, payload: { ...value.payload, sessionId: 'restored' } }));
  const state = project(after, project(before));
  assert.equal(state.boundSessionId, 'session');
  assert.deepEqual(state.aliasSessionIds, ['restored']);
  assert.equal(state.ended, true);
  assert.equal(state.participants[4].eliminated, true);
  assert.equal(state.participants[4].deathEvidenceFactId, 'fact-14');
  assert.equal(state.participants[4].firstObservedDeathRound, undefined, 'restored snapshot cannot locate the original death round');
  assert.deepEqual(state.effects, [], 'coverage gaps cannot manufacture placement or skill proof');
  assert.ok(!state.issues.some(value => value.startsWith('foreign_session:')));
  const restoredFinal = finalOutcome(18, {}, 8); restoredFinal.payload.sessionId = 'restored';
  const afterFinal = project([restoredFinal], state);
  assert.equal(afterFinal.participants[4].finalPlacement, 7);
  assert.equal(afterFinal.participants[4].firstObservedDeathRound, undefined);
  assert.deepEqual(afterFinal.effects, [], 'restored final facts cannot invent a missing original death round');
  assert.equal(afterFinal.roundRankings[8].phases.combat.players.find(player => player.gamePlayerId === 4).finalPlacement, 7);
  for (const change of [
    facts => { facts[2].payload.data.account = remoteAccount; facts[3].payload.data.account = remoteAccount; },
    facts => { facts[4].payload.data.players.pop(); },
    facts => { facts[4].payload.data.players[1].name = '不同对手#1234'; },
    facts => { facts[1].payload.gameRound = 7; },
    facts => { facts[1].payload.data.reason = 'other_gap'; },
  ]) {
    const changed = structuredClone(after); change(changed);
    const rejected = project(changed, project(before));
    assert.deepEqual(rejected.aliasSessionIds, []);
    assert.equal(rejected.ended, false);
    assert.ok(rejected.issues.includes('foreign_session:restored'));
  }
  const endedBefore = [...before, fact(17, 'game_ended', {}, { gameRound: 8, phase: 'complete' })];
  assert.deepEqual(project(after, project(endedBefore)).aliasSessionIds, []);
});

function midgameFacts(sessionId = 'joined', sequence = 10, gameRound = 7) {
  const players = [8, 4, 1, 2, 3, 5, 6, 7].map(playerId => ({ playerId,
    name: playerId === 8 ? '本机#1000' : playerId === 4 ? '对手#2000' : `对手${playerId}#2000`,
    account: playerId === 8 ? localAccount : playerId === 4 ? remoteAccount : { hi: '1', lo: String(playerId) },
    health: playerId === 8 ? 22 : 30, placement: null }));
  const next = (kind, data, extra = {}) => fact(sequence++, kind, data, { sessionId, ...extra });
  return [next('game_started', { identityPending: true }), next('coverage_gap', { reason: 'started_mid_game' }),
    next('identity_observed', { account: localAccount, battleTag: '本机#1000', players, source: 'hsmod_presence_bridge' }, { gameRound, phase: 'recruit' }),
    next('round_changed', { round: gameRound, turn: gameRound * 2 - 1, phase: 'recruit' }, { gameRound, phase: 'recruit' }),
    next('player_snapshot', { boundary: 'midgame_start', quality: 'coverage_gap', players }, { gameRound, phase: 'recruit' })];
}

test('authority-approved mid-game aliases advance the original game without original registration events or an interruption', () => {
  const before = project([...base(), result()]);
  const facts = midgameFacts(), gameSessionAliases = { joined: 'session' };
  const state = project(facts, before, { gameSessionAliases });
  assert.equal(state.boundSessionId, 'session'); assert.equal(state.gameRound, 7); assert.equal(state.phase, 'recruit');
  assert.equal(state.participants[8].health, 22); assert.deepEqual(state.aliasSessionIds, ['joined']);
  assert.equal(state.battles[2].evidenceFactId, 'fact-7'); assert.equal(state.battles[2].status, 'proven');
  assert.deepEqual(state.effects, []); assert.deepEqual(state._effectKeys, before._effectKeys);
  assert.ok(!state.issues.some(value => value.startsWith('foreign_session:')));
  assert.equal(state._journal.length, before._journal.length + facts.length, 'The original evidence remains in the journal');
  assert.ok(state.gaps.some(gap => gap.reason === 'started_mid_game'));
  assert.deepEqual(project(facts, state, { gameSessionAliases }).effects, []);
  const firstJoin = project(midgameFacts('first-join', 1), null);
  assert.equal(firstJoin.boundSessionId, 'first-join'); assert.equal(firstJoin.localGamePlayerId, 8);
  assert.equal(firstJoin.gameRound, 7); assert.deepEqual(firstJoin.effects, []);
});

test('mid-game aliases reject unapproved sessions, roster conflicts, round rollback, spectators and ended predecessors', () => {
  const beforeFacts = base(); beforeFacts[4].payload.data.players[1].account = remoteAccount;
  const before = project([...beforeFacts, result()]);
  for (const mutate of [
    facts => { for (const item of facts) for (const player of item.payload.data.players ?? []) if (player.playerId === 4) player.name = '其他对手#1234'; },
    facts => { for (const item of facts) for (const player of item.payload.data.players ?? []) if (player.playerId === 4) player.account = { hi: '2', lo: '999' }; },
    facts => { for (const item of facts) if (item.payload.data.players) item.payload.data.players = item.payload.data.players.filter(player => player.playerId !== 4); },
    facts => { facts[2].payload.data.account = remoteAccount; },
    facts => { facts[2].payload.data.isSpectating = true; },
    facts => { facts[1].payload.data.reason = 'unrelated_gap'; },
    facts => { facts[3].payload.data.round = facts[3].payload.gameRound = 1; facts[3].payload.data.turn = 1; },
    facts => { facts[3].payload.data.round = facts[3].payload.gameRound = 2; facts[3].payload.data.turn = 3; },
    facts => { facts[3].payload.data.turn = 1; },
    facts => { facts[3].payload.gameRound = 9; },
    facts => { facts[3].payload.phase = 'combat'; },
  ]) {
    const facts = structuredClone(midgameFacts()); mutate(facts);
    const rejected = project(facts, before, { gameSessionAliases: { joined: 'session' } });
    assert.equal(rejected.gameRound, 2); assert.deepEqual(rejected.aliasSessionIds, []);
    assert.ok(rejected.issues.includes('foreign_session:joined'));
    assert.deepEqual(rejected.effects, [], 'An unmerged snapshot cannot invalidate existing proven effects');
  }
  const unapproved = project(midgameFacts(), before);
  assert.deepEqual(unapproved.aliasSessionIds, []); assert.ok(unapproved.issues.includes('foreign_session:joined'));
  const ended = project([...beforeFacts, result(), fact(8, 'game_ended', {}, { gameRound: 2, phase: 'complete' })]);
  assert.deepEqual(project(midgameFacts(), ended, { gameSessionAliases: { joined: 'session' } }).aliasSessionIds, []);
});

test('saved mid-game journals upgrade using the current authority alias map and support a later restart alias', () => {
  const before = project([...base(), result()]);
  const saved = project(midgameFacts(), before); saved.version = 4;
  const gameSessionAliases = { joined: 'session', restarted: 'joined' };
  const upgraded = project([], JSON.parse(JSON.stringify(saved)), { gameSessionAliases });
  assert.equal(upgraded.version, LIVE_TEST_PROJECTION_VERSION); assert.equal(upgraded.gameRound, 7);
  assert.deepEqual(upgraded.aliasSessionIds, ['joined']);
  assert.ok(!upgraded.issues.some(value => value.startsWith('foreign_session:')));
  const restarted = project(midgameFacts('restarted', 20, 9), upgraded, { gameSessionAliases });
  assert.equal(restarted.gameRound, 9); assert.deepEqual(restarted.aliasSessionIds, ['joined', 'restarted']);
  assert.equal(restarted.battles[2].evidenceFactId, 'fact-7'); assert.deepEqual(restarted.effects, []);
});

test('approved full-match restart backfill advances its tail without replaying old deaths or scoring proof', () => {
  const original = [...base(), result(), death(8, 2), finalOutcome(9, {}, 2)];
  original[4].payload.data.players[1].account = remoteAccount;
  for (const [index, item] of original.entries()) Object.assign(item.payload, {
    sourceId: 'old-log-epoch', offset: String(index * 100), logTime: `12:00:00.${String(index).padStart(7, '0')}`,
  });
  let state = project(original);
  assert.equal(state.participants[4].finalPlacement, 7);
  assert.equal(state.battles[2].status, 'proven');
  const firstBattleProof = state.battles[2].evidenceFactId, firstDeathProof = state.participants[4].deathEvidenceFactId;
  const aliases = {}, replayed = [...original];
  let sequence = 20;
  for (const [sessionId, gameRound] of [['joined', 7], ['restarted', 9]]) {
    aliases[sessionId] = 'session';
    const replay = replayed.map(item => structuredClone(item));
    replay.splice(1, 0, fact(0, 'coverage_gap', { reason: 'started_mid_game' }));
    for (const item of replay) {
      item.factId = `${sessionId}-${sequence}`;
      Object.assign(item.payload, { eventId: item.factId, sequence: sequence++, sessionId, sourceId: `${sessionId}-log-epoch` });
    }
    const current = midgameFacts(sessionId, sequence, gameRound).slice(2);
    for (const item of current) for (const player of item.payload.data.players ?? []) if (player.playerId === 4) player.health = 0;
    sequence = current.at(-1).payload.sequence + 1;
    state = project([...replay, ...current], state, { gameSessionAliases: aliases });
    assert.equal(state.gameRound, gameRound);
    assert.equal(state.phase, 'recruit');
    assert.equal(state.battles[2].status, 'proven');
    assert.equal(state.battles[2].evidenceFactId, firstBattleProof);
    assert.equal(state.participants[4].deathEvidenceFactId, firstDeathProof);
    assert.equal(state.participants[4].firstObservedDeathRound, 2);
    assert.equal(state.participants[4].finalPlacement, 7);
    assert.equal(state.reviewRequired, false);
    assert.deepEqual(state.effects, []);
    assert.ok(!state.issues.some(value => /foreign_session:|game_round_regression|elimination_conflict/.test(value)));
    assert.deepEqual(project([...replay, ...current], state, { gameSessionAliases: aliases }).effects, []);
  }
  assert.deepEqual(state.aliasSessionIds, ['joined', 'restarted']);
});

test('a clockless approved backfill uses its latest valid round and keeps old same-phase state from reviving a death', () => {
  const before = project([...base(), result(), death(8, 2), finalOutcome(9, {}, 2)]);
  const replay = midgameFacts('joined', 20, 7);
  replay.splice(2, 0,
    fact(0, 'round_changed', { round: 1, turn: 1, phase: 'recruit' }, { sessionId: 'joined', gameRound: 1, phase: 'recruit' }),
    fact(0, 'player_changed', { playerId: 4, after: { health: 30 } }, { sessionId: 'joined', gameRound: 2, phase: 'combat' }));
  for (const [index, item] of replay.entries()) {
    item.factId = `clockless-${index}`; item.payload.sequence = 20 + index;
    for (const player of item.payload.data.players ?? []) if (player.playerId === 4) player.health = 0;
  }
  const state = project(replay, before, { gameSessionAliases: { joined: 'session' } });
  assert.equal(state.gameRound, 7); assert.equal(state.participants[4].health, 0);
  assert.equal(state.participants[4].firstObservedDeathRound, 2);
  assert.equal(state.battles[2].status, 'proven'); assert.equal(state.reviewRequired, false);
  assert.ok(!state.issues.includes('game_round_regression')); assert.deepEqual(state.effects, []);
});

test('an approved restart during hero selection preserves round zero without fabricating a recruitment round', () => {
  const opening = base();
  Object.assign(opening[4].payload, { gameRound: 0, phase: 'hero_selection' });
  Object.assign(opening[5].payload, { gameRound: 0, phase: 'hero_selection' });
  opening[5].payload.data = { round: 0, turn: 0, phase: 'hero_selection' };
  const replay = midgameFacts('joined', 20, 0);
  for (const item of replay.slice(2)) item.payload.phase = 'hero_selection';
  replay[3].payload.data = { round: 0, turn: 0, phase: 'hero_selection' };
  const state = project(replay, project(opening), { gameSessionAliases: { joined: 'session' } });
  assert.equal(state.gameRound, 0); assert.equal(state.phase, 'hero_selection');
  assert.deepEqual(state.aliasSessionIds, ['joined']); assert.deepEqual(state.effects, []);
});
