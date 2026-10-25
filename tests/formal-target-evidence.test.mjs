import test from 'node:test';
import assert from 'node:assert/strict';
import { formalTargetEvidenceConflicts } from '../lib/formal-target-evidence.mjs';
import { formalPlayerEvidenceStreams } from '../lib/formal-shared-player-evidence.mjs';

function fixture(roleId, mode = 'native') {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `Target${i + 1}#100${i + 1}` }));
  const god = mode === 'god' || mode === 'god-copy', copied = mode === 'copy' || mode === 'god-copy';
  const playerId = god ? 'p6' : copied ? 'p3' : 'p1';
  const initialArmorByPlayer = Object.fromEntries(players.map((player, i) => [player.id, i]));
  const payload = roleId === 1 ? { gameRound: 10 }
    : roleId === 13 ? { gameRound: 11, targetRank: 8, targetId: 'p8', hits: [{ gameRound: 11, targetRank: 8, targetId: 'p8' }] }
      : roleId === 16 ? { armorBased: true, initialArmorByPlayer }
        : { gameRound: 10, effectiveRound: 11, targetId: 'p8' };
  const request = { id: 'request', playerId, roleId: copied ? 7 : roleId,
    kind: 'use', status: 'approved', executionConfirmed: true, payload,
    ...(god ? { actorType: 'god', ownerId: 'god' } : {}) };
  const room = { id: 'target-room', roundNumber: 1, workflowVersion: 2, phase: 'playing', players,
    god: { id: 'god' }, current: { formalCompanion: { gameUuid: 'target-game' },
      god: { borrowedRoleId: request.roleId, boundPlayerId: 'p6', effectStartRound: 9 },
      picks: Object.fromEntries(players.map(player => [player.id, !god && player.id === playerId ? request.roleId : 3])),
      skills: [request], rankings: Array(8).fill(null), eliminationRounds: {}, combatEvents: [] } };
  if (copied) {
    room.current.picks.p1 = roleId;
    room.current.skills.unshift({ id: 'copy', playerId, roleId: 7, kind: 'copy', status: 'approved',
      payload: { targetId: 'p1', copiedRoleId: roleId }, ...(god ? { actorType: 'god', ownerId: 'god' } : {}) });
  }
  if (roleId === 1) room.current.eliminationRounds.p8 = 11;
  if (roleId === 1) room.current.formalLionTargets = { 11: { byRequestId: { request: {
    requestId: request.id, source: 'companion', selection: 'last_actual_elimination',
    noElimination: false, phase: 'recruit', boundary: 'round_start', gameRound: 11, targetId: 'p8',
  } } } };
  if (roleId === 10) request.foxWindow = { effectRound: 11, closeRound: 12, closedAt: 'already-closed' };
  const fullPlayers = () => players.map((_, i) => ({ playerId: i + 1, placement: i + 1, health: 30, armor: i }));
  function projection(owner = 1, contradict = false) {
    const sessionId = `target-session-${owner}`;
    const data = roleId === 10 ? { round: 11, playerId: Number(playerId.slice(1)), opponentPlayerId: contradict ? 7 : 8 }
      : { round: roleId === 16 ? 1 : 11, boundary: 'round_start', players: fullPlayers() };
    if (contradict && roleId !== 10) {
      if (roleId === 16) data.players[7].armor = 0;
      else { data.players[6].placement = 8; data.players[7].placement = 7; }
    }
    if (roleId === 1) {
      data.round = contradict ? 10 : 11; data.playerId = 8; data.eliminated = true; data.playState = 'LOST';
      delete data.players;
    }
    const kind = roleId === 1 ? 'player_outcome' : roleId === 10 ? 'combat_pairing' : 'player_snapshot';
    return { roomId: room.id, roundNumber: 1, ownerPlayerId: `p${owner}`, localGamePlayerId: owner,
      boundSessionId: sessionId, identity: { status: 'verified' }, gameUuid: 'target-game', issues: [],
      bindings: Object.fromEntries(players.map((player, i) => [i + 1, player.id])),
      _journal: [{ factId: `${sessionId}-boundary`, kind, payload: { kind, sessionId, sequence: 1,
        gameRound: data.round, phase: 'recruit', historical: false, data } }] };
  }
  const project = (sources = [projection(), projection(2, true)], options) => formalTargetEvidenceConflicts(room, sources, options);
  return { room, request, playerId, projection, project };
}

for (const roleId of [1, 13, 16, 10]) for (const mode of ['native', 'copy', 'god', 'god-copy']) {
  test(`${mode} role ${roleId} rechecks completed or closed bindings without changing targets or receipts`, () => {
    const g = fixture(roleId, mode), sources = [g.projection(), g.projection(2, true)];
    assert.deepEqual(g.project([sources[0]]), []);
    const before = structuredClone({ room: g.room, sources });
    const [conflict] = g.project(sources);
    assert.ok(conflict); assert.equal(conflict.roleId, roleId); assert.equal(conflict.requestId, 'request');
    assert.equal(conflict.gameRound, roleId === 16 ? 1 : 11);
    assert.deepEqual(conflict.evidenceFactIds, ['target-session-1-boundary', 'target-session-2-boundary']);
    assert.deepEqual(conflict.ownerPlayerIds, ['p1', 'p2']);
    assert.match(conflict.digest, /^[a-f0-9]{64}$/);
    assert.ok(conflict.candidateTargetIds.includes(roleId === 1 ? 'p8' : 'p7'));
    if (roleId === 1) assert.deepEqual(conflict.candidateGameRounds, [10, 11]);
    if (roleId !== 16) {
      assert.equal(conflict.registeredTargetId, 'p8');
      assert.deepEqual(conflict.candidateTargetIds, roleId === 1 ? ['p8'] : ['p7', 'p8']);
    } else {
      assert.deepEqual(conflict.changedPlayerIds, ['p8']);
      assert.equal(conflict.candidateInitialStates.length, 2);
      assert.equal(conflict.effectStartRound, mode.startsWith('god') ? 9 : 1);
    }
    assert.deepEqual(g.project(sources.toReversed()), [conflict], 'capture arrival order must not choose a target');
    const [lateOnly] = g.project([sources[1]]);
    assert.ok(lateOnly, 'a new complete contradictory frame must reopen the saved fact even if its old source is unavailable');
    assert.notEqual(lateOnly.digest, conflict.digest);
    assert.deepEqual({ room: g.room, sources }, before, 'a diagnostic never rewrites a target, execution result or notification');
  });
}

for (const roleId of [1, 13, 16, 10]) test(`role ${roleId} ignores missing, partial and wrong-boundary observations`, () => {
  const g = fixture(roleId);
  assert.deepEqual(g.project([]), []);
  const mutations = roleId === 1 ? [
    fact => { fact.payload.data.eliminated = false; },
    fact => { fact.payload.data.playState = 'PLAYING'; },
    fact => { fact.payload.data.playerId = 4; },
    fact => { fact.payload.gameRound = 0; },
    fact => { fact.kind = fact.payload.kind = 'player_snapshot'; },
  ] : roleId === 10 ? [
    fact => { fact.payload.gameRound = 10; fact.payload.data.round = 10; },
    fact => { fact.payload.data.round = 12; },
    fact => { fact.payload.phase = 'hero_selection'; },
    fact => { delete fact.payload.data.opponentPlayerId; },
    fact => { fact.payload.data.playerId = 4; },
  ] : [
    fact => { fact.payload.data.players.pop(); },
    fact => { fact.payload.phase = 'combat'; },
    fact => { fact.payload.data.boundary = 'initial'; },
    fact => { fact.payload.gameRound++; fact.payload.data.round++; },
    fact => { fact.payload.data.round++; },
    fact => { delete fact.payload.data.players[0].health; },
    fact => { fact.payload.data.players[1].playerId = 1; },
    ...(roleId === 16 ? [fact => { delete fact.payload.data.players[0].armor; }]
      : [fact => { fact.payload.data.players[0].placement = 8; }]),
  ];
  for (const mutate of mutations) {
    const source = g.projection(2, true); mutate(source._journal[0]);
    assert.deepEqual(g.project([source]), [], mutate.toString());
  }
});

for (const roleId of [1, 13, 16, 10]) test(`role ${roleId} never upgrades untrusted observations into target conflicts`, () => {
  const g = fixture(roleId);
  const changes = [
    source => { source.identity.status = 'pending_full_battletag'; },
    source => { source.reviewRequired = true; },
    source => { source.gameUuid = 'another-game'; },
    source => { source.roomId = 'another-room'; },
    source => { source.roundNumber = 2; },
    source => { source.bindings[2] = 'p1'; },
    source => { source._journal[0].payload.historical = true; },
    source => { source._journal[0].payload.sessionId = 'foreign-session'; },
    source => { source._journal[0].payload.data.perspective = { isSpectating: true }; },
    source => { source.issues = ['coverage_gap']; },
    source => { const gap = structuredClone(source._journal[0]); gap.kind = gap.payload.kind = 'coverage_gap';
      gap.factId = 'gap'; gap.payload.sequence = 2; gap.payload.data = {}; source._journal.push(gap); },
  ];
  for (const mutate of changes) {
    const source = g.projection(2, true); mutate(source);
    assert.deepEqual(g.project([source]), [], mutate.toString());
    assert.deepEqual(g.project([], { streams: [{ projection: source }] }), [], 'optional streams are revalidated');
  }
  const sources = [g.projection(), g.projection(2, true)];
  assert.deepEqual(g.project([], { streams: formalPlayerEvidenceStreams(g.room, sources) }), g.project(sources));
});

for (const roleId of [1, 13, 16, 10]) test(`role ${roleId} gives manual review a stable digest for exactly the relevant evidence`, () => {
  const g = fixture(roleId), sources = [g.projection(), g.projection(2, true)];
  const [initial] = g.project(sources);
  const unrelated = structuredClone(sources[0]._journal[0]);
  unrelated.factId = 'later-unrelated-round'; unrelated.payload.sequence = 2;
  unrelated.payload.gameRound = unrelated.payload.data.round = 20;
  if (roleId === 1) unrelated.payload.data.playerId = 3;
  sources[0]._journal.push(unrelated, structuredClone(sources[0]._journal[0]));
  assert.equal(g.project(sources)[0].digest, initial.digest, 'unrelated rounds and duplicate delivery do not invalidate a review');
  if (roleId === 1) g.room.current.formalLionTargets[11].byRequestId.request.targetId = 'p7'; // Saved audit cannot select a different authority target.
  if (roleId === 13) g.request.payload.targetId = g.request.payload.hits[0].targetId = 'p7';
  if (roleId === 16) g.request.payload.initialArmorByPlayer.p8 = 0;
  if (roleId === 10) g.request.payload.targetId = 'p7';
  g.request.formalTargetReview = { digest: initial.digest, reviewedAt: 'manual-review' };
  const [reviewed] = g.project(sources);
  assert.equal(reviewed.digest, initial.digest, 'correcting the binding cannot disguise unchanged contradictory evidence');
  assert.equal(reviewed.scope, initial.scope);
  const newWitness = g.projection(4, true);
  assert.notEqual(g.project([...sources, newWitness])[0].digest, initial.digest, 'new relevant evidence requires a new review');
});

for (const roleId of [1, 13, 16, 10]) test(`role ${roleId} excludes pending, rejected, copy-only, ineffective and unbound God requests`, () => {
  for (const status of ['pending', 'rejected']) {
    const g = fixture(roleId); g.request.status = status; assert.deepEqual(g.project(), []);
  }
  const inactive = fixture(roleId); inactive.request.effectStatus = 'ineffective'; assert.deepEqual(inactive.project(), []);
  const copy = fixture(roleId, 'copy'); copy.room.current.skills = [copy.room.current.skills[0]]; assert.deepEqual(copy.project(), []);
  const god = fixture(roleId, 'god'); delete god.room.current.god.boundPlayerId; assert.deepEqual(god.project(), []);
  const earlyEnd = fixture(roleId, 'god'); earlyEnd.room.current.rankings = earlyEnd.room.players.map(player => player.id);
  earlyEnd.room.current.eliminationRounds.p2 = 8; assert.deepEqual(earlyEnd.project(), []);
});

for (const roleId of [1, 10, 16]) test(`role ${roleId} has no target-review conflict when its current whole effect is immune`, () => {
  const g = fixture(roleId);
  for (const id of roleId === 16 ? ['p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'] : ['p8']) g.room.current.picks[id] = 11;
  assert.deepEqual(g.project(), []);
});

test('Viper still reviews rank facts when the previously registered hit targets an immune Bear', () => {
  const g = fixture(13); g.room.current.picks.p8 = 11;
  assert.equal(g.project().length, 1, 'Bear immunity changes the hit score, not the historical target fact');
});

test('Lion compares actual death timing and ignores a living ranking as target authority', () => {
  const g = fixture(1), source = g.projection();
  assert.deepEqual(g.project([source]), [], 'a matching actual death needs no correction');
  const other = g.projection(2, true);
  const [conflict] = g.project([source, other]);
  assert.deepEqual(conflict.candidateTargetIds, ['p8']);
  assert.deepEqual(conflict.candidateGameRounds, [10, 11], 'a contradictory actual death round requires review');
  other._journal[0].kind = other._journal[0].payload.kind = 'player_snapshot';
  other._journal[0].payload.data = { round: 11, boundary: 'round_start', players: Array.from({ length: 8 }, (_, i) => ({ playerId: i + 1, placement: 8 - i, health: 20 })) };
  assert.deepEqual(g.project([other]), [], 'a recruit-start ranking cannot override the actual death target');
});

test('Lion preserves historical directed declarations without reinterpreting their target', () => {
  const g = fixture(1); g.request.payload.targetId = 'p8';
  assert.deepEqual(g.project(), []);
});

test('Viper ignores hits before the actual first-game symbiosis window and does not treat an absent living target as a conflict', () => {
  const g = fixture(13, 'god'); g.request.payload.hits[0].gameRound = 8;
  assert.deepEqual(g.project(), []);
  const native = fixture(13), source = native.projection(2, true);
  source._journal[0].payload.data.players[6].health = 0;
  assert.deepEqual(native.project([source]), []);
});

test('Hawk cannot stitch partial openings, read hero selection, or treat a later recruit as the initial lobby', () => {
  const g = fixture(16), a = g.projection(), b = g.projection(2, true);
  a._journal[0].payload.data.players = a._journal[0].payload.data.players.slice(0, 4);
  b._journal[0].payload.data.players = b._journal[0].payload.data.players.slice(4);
  assert.deepEqual(g.project([a, b]), []);
  const selection = g.projection(2, true); selection._journal[0].payload.phase = 'hero_selection';
  assert.deepEqual(g.project([selection]), []);
  const later = g.projection(2, true); later._journal[0].payload.gameRound = later._journal[0].payload.data.round = 2;
  assert.deepEqual(g.project([later]), []);
});

test('Hawk also exposes contradictory explicit opening health without pretending armor has changed', () => {
  const g = fixture(16), a = g.projection(), b = g.projection(2);
  b._journal[0].payload.data.players[7].health = 35;
  const [conflict] = g.project([a, b]);
  assert.deepEqual(conflict.fields, ['initialHealthByPlayer']);
  assert.deepEqual(conflict.changedPlayerIds, ['p8']);
});

test('Fox compares original pairing around reflections, including immutable combat boards and closed windows', () => {
  const g = fixture(10);
  g.room.current.picks.p2 = 12;
  g.room.current.skills.push({ id: 'reflect', playerId: 'p2', roleId: 12, kind: 'use', status: 'approved', payload: { targetId: 'p8' } });
  const source = g.projection(2, true), fact = source._journal[0];
  fact.kind = fact.payload.kind = 'board_snapshot'; fact.payload.phase = 'combat';
  fact.payload.data = { round: 11, trigger: 'combat_setup_complete', localPlayerId: 1, opponentPlayerId: 7 };
  assert.deepEqual(g.project([source])[0].candidateTargetIds, ['p7']);
  fact.payload.data.trigger = 'combat_damage';
  assert.deepEqual(g.project([source]), []);
});
