import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { createLiveTestRoom, LIVE_TEST_ROLES, matchSummary, applyLiveTestEffects } from '../lib/live-test-room.mjs';
import { reduceLiveTestFacts } from '../lib/live-test-automation.mjs';

const act = (engine, roomId, token, type, payload = {}) => engine.action(roomId, token,
  { ...payload, type, revision: engine.getPrivateRoom(roomId).revision });

function terminalRoomFixture({ immediate = true } = {}) {
  const engine = new TournamentEngine();
  const created = createLiveTestRoom(engine, { accountName: '本人#1234' });
  const current = () => engine.getPrivateRoom(created.roomId);
  let sequence = 0;
  const next = (kind, data, extra = {}) => ({ factId: `terminal-${++sequence}`, kind,
    payload: { kind, sequence, sessionId: 'terminal-game', historical: false, data, ...extra } });
  const account = { hi: '1', lo: '8' };
  const players = Array.from({ length: 8 }, (_, index) => ({ playerId: index + 1,
    name: index === 7 ? '本人#1234' : `终局对手${index + 1}#2000`, health: 30, placement: index + 1 }));
  const prior = [next('game_started', {}), next('player_registered', { playerId: 8, account }),
    next('identity_observed', { account, battleTag: '本人#1234' }),
    next('player_snapshot', { boundary: 'initial', players }, { gameRound: 1, phase: 'recruit' })];
  for (let playerId = 1; playerId <= 7; playerId++) {
    const gameRound = playerId === 5 || playerId === 6 ? 10 : playerId === 7 ? 12 : 4 + playerId;
    prior.push(next('player_changed', { playerId, after: { health: 0, placement: 9 - playerId } }, { gameRound, phase: 'combat' }),
      next('player_outcome', { playerId, placement: 9 - playerId, finalPlacement: 9 - playerId, eliminated: true,
        placementStatus: 'final', evidence: ['stable_outcome_boundary:elimination_rank'] }, { gameRound, phase: 'combat' }));
  }
  const finalPlayers = players.map(player => ({ ...player, health: player.playerId === 8 ? 12 : 0,
    placement: player.playerId === 5 ? 3 : player.playerId === 6 ? 4 : 9 - player.playerId }));
  const terminal = finalPlayers.map(player => next('player_outcome', { playerId: player.playerId,
    placement: player.placement, finalPlacement: player.placement, eliminated: player.health <= 0, placementStatus: 'final',
    evidence: ['stable_outcome_boundary:game_end', 'complete_eight_player_terminal_leaderboard'] }, { gameRound: 13, phase: 'combat' }));
  terminal.push(next('player_snapshot', { boundary: 'game_end', players: finalPlayers }, { gameRound: 13, phase: 'combat' }),
    next('game_ended', {}, { gameRound: 13, phase: 'complete' }));
  const project = (facts, apply = true) => {
    const room = current();
    room.liveTest.automation = reduceLiveTestFacts(room.liveTest.automation ?? null, { captureId: 'capture', runId: 'run',
      ownerPlayerId: created.playerId, ownerAccountName: '本人#1234', otherPlayerIds: created.managedPlayerIds, facts });
    const effects = room.liveTest.automation.effects;
    if (apply) applyLiveTestEffects(engine, created.roomId, effects);
    return effects;
  };
  project(prior, immediate);
  const original = structuredClone(current().current);
  const [effect] = project(terminal, false);
  assert.equal(effect.type, 'terminal_rankings');
  return { engine, created, current, original, prior, terminal, effect, project, next };
}

test('terminal ranking corrections atomically swap ranks in play and postgame, preserving timing and skill records', () => {
  for (const postgame of [false, true]) {
    const { engine, created, current, original, effect } = terminalRoomFixture();
    if (postgame) act(engine, created.roomId, created.judgeToken, 'finish_game');
    assert.equal(current().phase, postgame ? 'postgame' : 'playing');
    const before = structuredClone(current());
    applyLiveTestEffects(engine, created.roomId, [effect]);
    const room = current();
    assert.equal(room.revision, before.revision + 1);
    assert.equal(room.phase, before.phase);
    assert.deepEqual(room.current.rankings, effect.placements.map(item => item.playerId));
    assert.deepEqual(room.current.eliminationRounds, original.eliminationRounds);
    assert.deepEqual(room.current.skills, before.current.skills);
    assert.deepEqual(room.current.battleReports, before.current.battleReports);
    assert.equal(room.rounds.length, 0);
    assert.equal(room.liveTest.effectIssues?.length ?? 0, 0);
    const audit = room.liveTest.terminalRankingCorrections[0];
    assert.equal(audit.previousRevision, before.revision);
    assert.equal(audit.revision, room.revision);
    assert.deepEqual(audit.previousRankings, original.rankings);
    assert.deepEqual(audit.rankings, room.current.rankings);
    for (const gamePlayerId of [5, 6]) {
      const changed = audit.changes.find(item => item.gamePlayerId === gamePlayerId);
      assert.equal(changed.previousRank, gamePlayerId === 5 ? 4 : 3);
      assert.equal(changed.rank, gamePlayerId === 5 ? 3 : 4);
      assert.equal(changed.gameRound, 10);
      const evidence = room.liveTest.eliminationEvidence[changed.playerId];
      assert.equal(evidence.gameRound, 10);
      assert.ok(evidence.evidenceFactIds.includes(effect.snapshotFactId));
      assert.ok(evidence.evidenceFactIds.includes(effect.endedFactId));
    }
    const revision = room.revision;
    applyLiveTestEffects(engine, created.roomId, [effect, { ...effect, placements: effect.placements.toReversed() }]);
    assert.equal(current().revision, revision);
    const restored = new TournamentEngine(engine.serialize());
    applyLiveTestEffects(restored, created.roomId, [effect]);
    assert.equal(restored.getPrivateRoom(created.roomId).revision, revision);
    assert.equal(restored.getPrivateRoom(created.roomId).liveTest.terminalRankingCorrections.length, 1);
  }
});

test('terminal effects independently reject incomplete mappings, forged ranks, timing, evidence and terminal proof', () => {
  const invalid = [
    ({ effect }) => { effect.placements.pop(); },
    ({ effect }) => { effect.placements[1] = structuredClone(effect.placements[0]); },
    ({ effect }) => { effect.placements[1].rank = effect.placements[0].rank; },
    ({ effect }) => { effect.placements[1].playerId = 'foreign-room-player'; },
    ({ effect }) => { effect.placements[1].gamePlayerId = 999; },
    ({ effect }) => { effect.placements[1].gameRound++; },
    ({ effect }) => { effect.placements[1].evidenceFactId = 'wrong-death'; },
    ({ effect }) => { effect.placements[1].placementEvidenceFactId = 'wrong-outcome'; },
    ({ effect }) => { effect.snapshotFactId = 'foreign-snapshot'; },
    ({ effect }) => { effect.endedFactId = 'foreign-end'; },
    ({ effect }) => { effect.evidenceFactId = 'foreign-evidence'; },
    ({ effect }) => { effect.sessionId = 'foreign-session'; },
    ({ current }) => { current().liveTest.automation.participants[5].fullBattleTag = null; },
    ({ current }) => { current().liveTest.automation.participants[5].health = 3; },
    ({ current }) => { current().liveTest.automation.bindings[5] = 'foreign-room-player'; },
    ({ current }) => { current().liveTest.automation.identity.status = 'account_mismatch'; },
    ({ current }) => { current().liveTest.automation._journal = current().liveTest.automation._journal
      .filter(fact => fact.kind !== 'player_outcome' || fact.payload.data.playerId !== 5); },
    ({ current, next }) => { current().liveTest.automation._journal.push(next('coverage_gap', { reason: 'missing_bytes' })); },
    ({ current, next }) => { current().liveTest.automation._journal.push(next('player_changed',
      { playerId: 5, after: { health: 5 } }, { gameRound: 13, phase: 'combat' })); },
    ({ current, effect }) => { current().current.eliminationRounds[effect.placements[1].playerId]++; },
    ({ current }) => { current().liveTest.automation.issues.push('elimination_conflict:5'); },
  ];
  for (const mutate of invalid) {
    const fixture = terminalRoomFixture(); mutate(fixture);
    const before = structuredClone(fixture.current().current);
    const applied = Object.keys(fixture.current().liveTest.appliedEffects).length;
    applyLiveTestEffects(fixture.engine, fixture.created.roomId, [fixture.effect]);
    assert.deepEqual(fixture.current().current, before);
    assert.equal(Object.keys(fixture.current().liveTest.appliedEffects).length, applied);
    assert.equal(fixture.current().liveTest.effectIssues.length, 1);
    assert.equal(fixture.current().liveTest.terminalRankingCorrections, undefined);
  }
});

test('terminal effect runtime failure rolls back the entire swap and can retry cleanly', () => {
  const { engine, created, current, effect } = terminalRoomFixture();
  const before = structuredClone(current());
  const getPrivateRoom = engine.getPrivateRoom.bind(engine);
  let fail = true;
  engine.getPrivateRoom = roomId => {
    const room = getPrivateRoom(roomId);
    if (fail && room.liveTest.terminalRankingCorrections?.length) {
      fail = false; throw new Error('终局保存故障');
    }
    return room;
  };
  assert.throws(() => applyLiveTestEffects(engine, created.roomId, [effect]), /终局保存故障/);
  engine.getPrivateRoom = getPrivateRoom;
  assert.deepEqual(current(), before);
  applyLiveTestEffects(engine, created.roomId, [effect]);
  assert.deepEqual(current().current.rankings, effect.placements.map(item => item.playerId));
  assert.equal(current().liveTest.terminalRankingCorrections.length, 1);
  assert.equal(current().liveTest.effectIssues, undefined);
});

test('first terminal registrations use the engine timing action, including the hedgehog skill update', () => {
  const { engine, created, current, effect } = terminalRoomFixture({ immediate: false });
  const calls = [], action = engine.action.bind(engine);
  const before = structuredClone(current());
  const hedgehog = current().players.find(player => current().current.picks[player.id] === 2);
  const hedgehogPlacement = effect.placements.find(item => item.playerId === hedgehog.id);
  const hedgehogSkill = current().current.skills.find(item => item.playerId === hedgehog.id && item.roleId === 2);
  engine.action = (...args) => {
    calls.push(structuredClone(args[2])); return action(...args);
  };
  applyLiveTestEffects(engine, created.roomId, [effect]);
  assert.equal(calls.filter(item => item.type === 'set_elimination_round').length, 7);
  assert.deepEqual(current().current.rankings, effect.placements.map(item => item.playerId));
  assert.equal(current().current.eliminationRounds[hedgehog.id], hedgehogPlacement.gameRound);
  const updatedSkill = current().current.skills.find(item => item.id === hedgehogSkill.id);
  assert.equal(updatedSkill.payload.gameRound, hedgehogPlacement.gameRound);
  assert.equal(updatedSkill.judgeUpdates.at(-1).kind, 'elimination_timing');
  assert.equal(updatedSkill.judgeUpdates.at(-1).gameRound, hedgehogPlacement.gameRound);
  assert.equal(current().liveTest.terminalRankingCorrections[0].revision, current().revision);
  assert.ok(current().revision > before.revision);
  assert.equal(current().liveTest.effectIssues, undefined);
  const revision = current().revision;
  applyLiveTestEffects(engine, created.roomId, [effect]);
  assert.equal(current().revision, revision);
  assert.equal(calls.filter(item => item.type === 'set_elimination_round').length, 7);
});

test('a failure while adding terminal elimination timings rolls back all eight ranks and engine skill updates', () => {
  const { engine, created, current, effect } = terminalRoomFixture({ immediate: false });
  const before = structuredClone(current()), action = engine.action.bind(engine);
  let timingCount = 0;
  engine.action = (...args) => {
    if (args[2].type === 'set_elimination_round' && ++timingCount === 4) throw new Error('终局时点故障');
    return action(...args);
  };
  assert.throws(() => applyLiveTestEffects(engine, created.roomId, [effect]), /终局时点故障/);
  assert.deepEqual(current(), before);
  engine.action = action;
  applyLiveTestEffects(engine, created.roomId, [effect]);
  assert.deepEqual(current().current.rankings, effect.placements.map(item => item.playerId));
  assert.equal(Object.keys(current().current.eliminationRounds).length, 7);
  assert.equal(current().liveTest.terminalRankingCorrections.length, 1);
});

test('new contradictions revoke the applied terminal leaderboard once and cannot revoke another room', () => {
  for (const kind of ['death', 'identity', 'gap']) {
    const { engine, created, current, effect, project, next } = terminalRoomFixture();
    applyLiveTestEffects(engine, created.roomId, [effect]);
    const contradiction = kind === 'death' ? next('player_changed', { playerId: 5, after: { health: 5 } }, { gameRound: 13 })
      : kind === 'identity' ? next('player_name_observed', { playerId: 5, name: '矛盾身份#9999' })
      : next('coverage_gap', { reason: 'missing_bytes' });
    const [review, ...extra] = project([contradiction]);
    assert.equal(review.type, 'review_required');
    assert.equal(review.targetType, 'terminal_rankings');
    assert.deepEqual(extra, []);
    assert.ok(current().current.rankings.every(playerId => playerId === null));
    assert.deepEqual(current().current.eliminationRounds, {});
    assert.equal(current().liveTest.terminalRankingCorrections[0].invalidationEvidenceFactId, contradiction.factId);
    assert.equal(current().liveTest.effectIssues.length, 1);
    const revision = current().revision;
    assert.deepEqual(project([contradiction]), []);
    applyLiveTestEffects(engine, created.roomId, [review]);
    assert.equal(current().revision, revision);

    const other = createLiveTestRoom(engine, { accountName: '其他本人#2345' });
    const otherBefore = structuredClone(engine.getPrivateRoom(other.roomId).current);
    applyLiveTestEffects(engine, other.roomId, [review]);
    assert.deepEqual(engine.getPrivateRoom(other.roomId).current, otherBefore);
    assert.match(engine.getPrivateRoom(other.roomId).liveTest.effectIssues[0].message, /本房间/);
  }
});

test('terminal corrections and their later revocations cannot alter settled or finished domain results', () => {
  for (const applied of [false, true]) {
    const { engine, created, current, effect, project, next } = terminalRoomFixture();
    if (applied) applyLiveTestEffects(engine, created.roomId, [effect]);
    act(engine, created.roomId, created.judgeToken, 'finish_game');
    if (current().phase === 'postgame') act(engine, created.roomId, created.judgeToken, 'prepare_settlement');
    assert.equal(current().phase, 'settlement');
    const review = applied ? project([next('coverage_gap', { reason: 'missing_bytes' })], false)[0] : null;
    for (const finished of [false, true]) {
      if (finished) act(engine, created.roomId, created.judgeToken, 'confirm_settlement');
      const before = structuredClone(current());
      applyLiveTestEffects(engine, created.roomId, [review ?? effect]);
      assert.equal(current().phase, finished ? 'finished' : 'settlement');
      assert.deepEqual(current().current, before.current);
      assert.deepEqual(current().rounds, before.rounds);
      assert.deepEqual(current().totals, before.totals);
    }
  }
});

test('the test page shows persistent death before placement without allocating a guessed rank', () => {
  const engine = new TournamentEngine();
  const created = createLiveTestRoom(engine, { accountName: '本人#1234' });
  const room = engine.getPrivateRoom(created.roomId), local = { hi: '1', lo: '8' };
  const fact = (sequence, kind, data, extra = {}) => ({ factId: `death-${sequence}`, kind,
    payload: { kind, sequence, sessionId: 'game', historical: false, data, ...extra } });
  const facts = [fact(1, 'game_started', {}), fact(2, 'player_registered', { playerId: 8, account: local }),
    fact(3, 'identity_observed', { account: local, battleTag: '本人#1234' }),
    fact(4, 'player_changed', { playerId: 4, after: { name: '对手#2000', health: 0, placement: 2 } }, { gameRound: 7 })];
  room.liveTest.automation = reduceLiveTestFacts(null, { captureId: 'capture', runId: 'run', ownerPlayerId: created.playerId,
    otherPlayerIds: created.managedPlayerIds, facts });
  const observed = matchSummary(room).participants.find(player => player.fullBattleTag === '对手#2000');
  assert.equal(observed.eliminated, true);
  assert.equal(observed.eliminationStatus, 'observed_rank_pending');
  assert.equal(observed.rank, null);
  assert.equal(observed.eliminationRound, 7);
  assert.equal(room.current.rankings.every(rank => rank === null), true);
  assert.deepEqual(room.liveTest.automation.effects, []);
});

test('the test room immediately confirms explicit final rank in combined and split batches and keeps both evidence records', () => {
  for (const split of [false, true]) {
    const engine = new TournamentEngine();
    const created = createLiveTestRoom(engine, { accountName: '本人#1234' });
    let room = engine.getPrivateRoom(created.roomId);
    const local = { hi: '1', lo: '8' };
    const fact = (sequence, kind, data, extra = {}) => ({ factId: `instant-${sequence}`, kind,
      payload: { kind, sequence, sessionId: 'game', historical: false, data, ...extra } });
    const facts = [fact(1, 'game_started', {}), fact(2, 'player_registered', { playerId: 8, account: local }),
      fact(3, 'identity_observed', { account: local, battleTag: '本人#1234' }),
      fact(4, 'player_snapshot', { boundary: 'initial', players: [{ playerId: 8, health: 30, placement: 1 },
        { playerId: 4, name: '对手#2000', health: 20, placement: 3 }] }, { gameRound: 7, phase: 'combat' }),
      fact(5, 'player_changed', { playerId: 4, after: { health: 0, placement: 3 } }, { gameRound: 7, phase: 'combat' })];
    const final = fact(6, 'player_outcome', { playerId: 4, placement: 3, finalPlacement: 8, eliminated: true,
      placementStatus: 'final', evidence: ['stable_outcome_boundary:elimination_rank'] }, { gameRound: 7, phase: 'combat' });
    const project = incoming => {
      room.liveTest.automation = reduceLiveTestFacts(room.liveTest.automation ?? null, { captureId: 'capture', runId: 'run',
        ownerPlayerId: created.playerId, otherPlayerIds: created.managedPlayerIds, facts: incoming });
      applyLiveTestEffects(engine, room.id, room.liveTest.automation.effects);
      room = engine.getPrivateRoom(created.roomId);
    };
    if (split) {
      project(facts);
      assert.equal(matchSummary(room).participants.find(player => player.fullBattleTag === '对手#2000').eliminationStatus, 'observed_rank_pending');
      project([final]);
    } else project([...facts, final]);
    const observed = matchSummary(room).participants.find(player => player.fullBattleTag === '对手#2000');
    assert.equal(room.liveTest.automation.ended, false);
    assert.equal(observed.eliminationStatus, 'rank_confirmed');
    assert.equal(observed.rank, 8);
    assert.equal(observed.eliminationRound, 7);
    assert.equal(room.current.rankings[7], observed.playerId);
    assert.deepEqual(room.liveTest.eliminationEvidence[observed.playerId], {
      rank: 8, gameRound: 7, evidenceFactId: 'instant-5', placementEvidenceFactId: 'instant-6',
      evidenceFactIds: ['instant-5', 'instant-6'],
    });
    const revision = room.revision;
    project([final]);
    assert.equal(room.revision, revision);
    assert.deepEqual(room.liveTest.automation.effects, []);
  }
});

test('an explicit final winner with a different live leaderboard registers only after game_ended', () => {
  const engine = new TournamentEngine();
  const created = createLiveTestRoom(engine, { accountName: '本人#1234' });
  let room = engine.getPrivateRoom(created.roomId);
  const local = { hi: '1', lo: '8' };
  const fact = (sequence, kind, data, extra = {}) => ({ factId: `winner-${sequence}`, kind,
    payload: { kind, sequence, sessionId: 'game', historical: false, data, ...extra } });
  const project = facts => {
    room.liveTest.automation = reduceLiveTestFacts(room.liveTest.automation ?? null, { captureId: 'capture', runId: 'run',
      ownerPlayerId: created.playerId, otherPlayerIds: created.managedPlayerIds, facts });
    applyLiveTestEffects(engine, room.id, room.liveTest.automation.effects);
    room = engine.getPrivateRoom(created.roomId);
  };
  project([fact(1, 'game_started', {}), fact(2, 'player_registered', { playerId: 8, account: local }),
    fact(3, 'identity_observed', { account: local, battleTag: '本人#1234' }),
    fact(4, 'player_snapshot', { boundary: 'initial', players: [{ playerId: 8, health: 12, placement: 3 }] },
      { gameRound: 9, phase: 'combat' }),
    fact(5, 'player_outcome', { playerId: 8, placement: 3, finalPlacement: 1, eliminated: false, placementStatus: 'final' },
      { gameRound: 9, phase: 'combat' })]);
  assert.equal(room.current.rankings[0], null);
  project([fact(6, 'game_ended', {}, { gameRound: 9, phase: 'complete' })]);
  assert.equal(room.current.rankings[0], created.playerId);
  assert.equal(room.liveTest.automation.participants[8].placement, 3);
  assert.equal(room.liveTest.automation.participants[8].finalPlacement, 1);
  assert.equal(room.liveTest.effectIssues?.length ?? 0, 0);
});

test('the live test initializes an owl owner and seven managed animals through real skill validators', () => {
  const engine = new TournamentEngine();
  const calls = [];
  const action = engine.action.bind(engine);
  engine.action = (...args) => { calls.push(args[2].type); return action(...args); };
  const created = createLiveTestRoom(engine, { accountName: '实测本人#1234' });
  const room = engine.getPrivateRoom(created.roomId);
  assert.equal(room.phase, 'playing');
  assert.equal(room.plannedRounds, 1);
  assert.deepEqual(room.players.map(player => room.current.picks[player.id]), LIVE_TEST_ROLES);
  assert.equal(room.liveTest.ownerPlayerId, created.playerId);
  assert.equal(room.liveTest.gameStarted, false);
  assert.equal(room.liveTest.status, 'waiting_for_game');
  assert.equal(room.players.filter(player => player.managed).length, 7);
  assert.ok(room.players.filter(player => player.managed).every(player => !player.name.includes('#')));
  assert.equal(room.players.find(player => player.id === created.playerId).sessionToken, created.playerToken);
  assert.equal(room.settings.godWorkflowVersion, 1);
  assert.equal(engine.godWorkflowVersion, 2, 'formal room defaults remain unchanged');
  assert.equal(room.current.god.borrowedRoleId, null);
  assert.equal(room.current.skills.length, 8);
  assert.ok(room.current.skills.every(skill => skill.status === 'approved' && !skill.collaboration));
  assert.equal(room.current.skills.find(skill => skill.playerId === created.playerId).payload.gameRound, 6);
  assert.equal(calls.filter(type => type === 'join').length, 8);
  assert.equal(calls.filter(type => type === 'request_skill').length, 4);
  assert.equal(calls.filter(type => type === 'start_game').length, 1);
  const summary = matchSummary(room);
  assert.equal(summary.pendingSkills, 0);
  assert.equal(summary.waitingCollaborations, 0);
  assert.equal(summary.playerId, created.playerId);
  assert.equal(summary.webPath, '/live-test.html?roomId=' + encodeURIComponent(room.id));
  assert.equal(summary.status, 'waiting_for_game');
  assert.equal(summary.phase, 'waiting');
  assert.ok(summary.participants.every(player => player.fullBattleTag === null));
  assert.ok(summary.participants.every(player => player.playerId === player.id));
  assert.ok(summary.participants.filter(player => player.managed).every(player => player.displayName === '等待识别的对手'));
  assert.equal(JSON.stringify(summary).includes(created.playerToken), false);
  assert.equal(JSON.stringify(summary).includes(created.judgeToken), false);
});

test('explicit judge approvals also use the original validators when score auto-confirmation is disabled', () => {
  const engine = new TournamentEngine({}, { autoConfirmScoreSkills: false });
  const created = createLiveTestRoom(engine, { accountName: '手动确认兼容#123' });
  const room = engine.getPrivateRoom(created.roomId);
  assert.equal(room.phase, 'playing');
  assert.equal(room.current.skills.filter(skill => skill.status === 'approved').length, 8);
  assert.ok(room.current.skills.filter(skill => [23, 4, 12, 19].includes(skill.roleId))
    .every(skill => Number.isSafeInteger(skill.approvedOrder)));
});

test('actual owl reports and final placements settle without managed player acknowledgements', () => {
  const engine = new TournamentEngine();
  const created = createLiveTestRoom(engine, { accountName: '实战猫头鹰#2468' });
  const current = () => engine.getPrivateRoom(created.roomId);
  const ids = current().players.map(player => player.id);
  const owl = current().current.skills.find(skill => skill.playerId === created.playerId);
  const judge = (type, payload) => act(engine, created.roomId, created.judgeToken, type, payload);
  judge('record_skill_battle', { skillRequestId: owl.id, gameRound: 5, opponentId: ids[1], outcome: 'loss' });
  judge('record_skill_battle', { skillRequestId: owl.id, gameRound: 7, opponentId: ids[1], outcome: 'win' });
  for (const [index, playerId] of ids.entries()) judge('rank', { rank: index + 1, playerId });
  judge('finish_game');
  if (current().phase === 'postgame') judge('prepare_settlement');
  assert.equal(current().phase, 'settlement');
  const owlTrace = current().current.skillTrace.filter(entry => entry.roleId === 23 && entry.playerId === created.playerId);
  assert.ok(owlTrace.some(entry => entry.effectRound === 5 && entry.delta === -0.5));
  assert.ok(owlTrace.some(entry => entry.effectRound === 7 && entry.delta === 0.5));
  judge('confirm_settlement');
  assert.equal(current().phase, 'finished');
  assert.equal(current().rounds.length, 1);
  assert.equal(current().rounds[0].results.length, 8);
  assert.ok(current().rounds[0].results.every(result => Number.isFinite(result.finalScore)));
  const restored = new TournamentEngine(engine.serialize());
  assert.deepEqual(matchSummary(restored.getPrivateRoom(created.roomId)), matchSummary(current()));
});

test('the internal factory validates the owner and removes new state when initialization fails', () => {
  const engine = new TournamentEngine();
  const existing = engine.createSession({ name: '保留选手#4321', role: 'player' });
  const before = engine.serialize();
  assert.throws(() => createLiveTestRoom(engine, { accountName: '不是完整战网名' }), error => error.code === 'BATTLETAG_INVALID');
  assert.deepEqual(engine.serialize(), before);
  const action = engine.action.bind(engine);
  engine.action = (...args) => {
    if (args[2].type === 'start_game') throw new Error('故障注入');
    return action(...args);
  };
  assert.throws(() => createLiveTestRoom(engine, { accountName: existing.name }), /故障注入/);
  assert.deepEqual(engine.serialize(), before);
});

test('unknown and incomplete effects record issues without changing battle facts', () => {
  const engine = new TournamentEngine();
  const created = createLiveTestRoom(engine, { accountName: '事实待接入#789' });
  const before = structuredClone(engine.getPrivateRoom(created.roomId).current);
  assert.equal(applyLiveTestEffects(engine, created.roomId).id, created.roomId);
  const effects = [null, { type: 'untrusted' },
    { type: 'skill_battle', gameRound: 7, outcome: 'win', opponentId: created.managedPlayerIds[0] },
    { type: 'elimination', playerId: created.managedPlayerIds[0], gameRound: 10, evidenceFactId: 'missing-rank' },
    { type: 'elimination', playerId: created.managedPlayerIds[0], rank: 8, evidenceFactId: 'missing-round' }];
  applyLiveTestEffects(engine, created.roomId, effects);
  const room = engine.getPrivateRoom(created.roomId);
  assert.deepEqual(room.current, before);
  assert.equal(Object.keys(room.liveTest.appliedEffects ?? {}).length, 0);
  assert.equal(room.liveTest.effectIssues.length, effects.length);
  const revision = room.revision;
  applyLiveTestEffects(engine, created.roomId, effects);
  assert.equal(engine.getPrivateRoom(created.roomId).revision, revision, 'duplicate issues do not mutate the room again');
});

test('trusted skill effects call the real judge action, retain evidence and ignore retries', () => {
  const engine = new TournamentEngine();
  const created = createLiveTestRoom(engine, { accountName: '事实战斗#789' });
  const effect = { type: 'skill_battle', gameRound: 7, outcome: 'win',
    opponentId: created.managedPlayerIds[0], evidenceFactId: 'battle-proof-7' };
  const room = applyLiveTestEffects(engine, created.roomId, [effect]);
  assert.equal(room.current.battleReports.length, 1);
  assert.equal(room.current.battleReports[0].status, 'approved');
  assert.equal(room.current.battleReports[0].submittedBy.role, 'judge');
  assert.equal(room.current.battleReports[0].evidenceFactId, effect.evidenceFactId);
  const revision = room.revision;
  applyLiveTestEffects(engine, created.roomId, [effect, { ...effect, key: 'client-key-changed' }]);
  assert.equal(engine.getPrivateRoom(created.roomId).revision, revision);
  const restored = new TournamentEngine(engine.serialize());
  const restoredRevision = restored.getPrivateRoom(created.roomId).revision;
  applyLiveTestEffects(restored, created.roomId, [effect]);
  assert.equal(restored.getPrivateRoom(created.roomId).revision, restoredRevision);
  assert.equal(restored.getPrivateRoom(created.roomId).current.battleReports.length, 1);
  applyLiveTestEffects(engine, created.roomId, [{ ...effect, evidenceFactId: 'same-battle-second-proof' }]);
  const updated = engine.getPrivateRoom(created.roomId);
  assert.equal(updated.current.battleReports.length, 1);
  assert.deepEqual(updated.current.battleReports[0].evidenceFactIds, ['battle-proof-7', 'same-battle-second-proof']);
  applyLiveTestEffects(engine, created.roomId, [{ ...effect, outcome: 'loss', evidenceFactId: 'contradictory-proof' }]);
  assert.equal(engine.getPrivateRoom(created.roomId).current.battleReports[0].outcome, 'win');
  assert.match(engine.getPrivateRoom(created.roomId).liveTest.effectIssues[0].message, /不同的战斗/);
});

test('elimination effects use exact placements, reject conflicts and infer only the sole survivor', () => {
  const engine = new TournamentEngine();
  const created = createLiveTestRoom(engine, { accountName: '事实出局#654' });
  const effects = created.managedPlayerIds.map((playerId, index) => ({ type: 'elimination', playerId,
    rank: 8 - index, gameRound: 8 + index, evidenceFactId: `death-${index}` }));
  const calls = [];
  const action = engine.action.bind(engine);
  engine.action = (...args) => { calls.push(args[2].type); return action(...args); };
  applyLiveTestEffects(engine, created.roomId, [effects[0]]);
  const recorded = () => engine.getPrivateRoom(created.roomId);
  assert.equal(recorded().current.rankings[7], created.managedPlayerIds[0]);
  assert.equal(recorded().current.rankings[0], null);
  const revision = recorded().revision;
  applyLiveTestEffects(engine, created.roomId, [effects[0]]);
  assert.equal(recorded().revision, revision);
  applyLiveTestEffects(engine, created.roomId, [{ ...effects[0], playerId: created.managedPlayerIds[1], evidenceFactId: 'wrong-person' },
    { ...effects[0], rank: 7, evidenceFactId: 'wrong-rank' },
    { ...effects[0], gameRound: 30, evidenceFactId: 'wrong-round' }]);
  assert.equal(recorded().liveTest.effectIssues.length, 3);
  assert.equal(recorded().current.eliminationRounds[created.managedPlayerIds[0]], 8);
  applyLiveTestEffects(engine, created.roomId, effects.slice(1));
  assert.equal(recorded().current.rankings[0], created.playerId);
  assert.equal(recorded().current.autoWinnerId, created.playerId);
  assert.equal(recorded().phase, 'playing', 'automatic evidence does not settle the game');
  assert.equal(recorded().rounds.length, 0);
  assert.equal(Object.keys(recorded().liveTest.appliedEffects).length, 7);
  assert.equal(calls.includes('record_elimination'), false);
  assert.equal(calls.filter(type => type === 'rank').length, 7);
  assert.equal(calls.filter(type => type === 'set_elimination_round').length, 7);
});

test('an elimination effect rolls back both actions when recording its timing fails', () => {
  const engine = new TournamentEngine();
  const created = createLiveTestRoom(engine, { accountName: '出局原子性#321' });
  const before = structuredClone(engine.getPrivateRoom(created.roomId).current);
  const action = engine.action.bind(engine);
  engine.action = (...args) => {
    if (args[2].type === 'set_elimination_round') throw new Error('记录回合故障');
    return action(...args);
  };
  const effects = [{ type: 'elimination', playerId: created.managedPlayerIds[0],
    rank: 8, gameRound: 8, evidenceFactId: 'atomic-death' }];
  assert.throws(() => applyLiveTestEffects(engine, created.roomId, effects), /记录回合故障/);
  const room = engine.getPrivateRoom(created.roomId);
  assert.deepEqual(room.current, before);
  assert.equal(Object.keys(room.liveTest.appliedEffects ?? {}).length, 0);
  assert.equal(room.liveTest.effectIssues, undefined);
  engine.action = action;
  applyLiveTestEffects(engine, created.roomId, effects);
  assert.equal(engine.getPrivateRoom(created.roomId).current.rankings[7], created.managedPlayerIds[0]);
});

test('old partial owl records recover only unanimous same-session opponent labels without scoring', () => {
  const engine = new TournamentEngine(); const created = createLiveTestRoom(engine, { accountName: '摘要本人#123' });
  const room = engine.getPrivateRoom(created.roomId);
  const old = { boundSessionId: 'game', localGamePlayerId: 8, participants: {
    4: { gamePlayerId: 4, roomPlayerId: created.managedPlayerIds[0], name: '已知对手', fullBattleTag: '已知对手#22' } },
    battles: { 3: { gameRound: 3, status: 'pending', pendingReasons: ['no_damage_observed'] } },
    _journal: [{kind:'combat_result',payload:{sessionId:'game',gameRound:3,data:{localPlayerId:8,opponentPlayerId:4}}}] };
  room.liveTest.automation = old; const copy = structuredClone(old);
  const battle = matchSummary(room).battles[0];
  assert.equal(battle.opponentName, '已知对手#22'); assert.equal(battle.status, 'pending'); assert.equal(battle.reportId, null);
  assert.deepEqual(old, copy);
  old._journal.push({kind:'combat_result',payload:{sessionId:'foreign',gameRound:3,data:{localPlayerId:8,opponentPlayerId:5}}});
  assert.equal(matchSummary(room).battles[0].opponentName, '已知对手#22');
  old._journal.push({kind:'combat_result',payload:{sessionId:'game',gameRound:3,data:{localPlayerId:8,opponentPlayerId:5}}});
  assert.equal(matchSummary(room).battles[0].opponentName, '对手待确认');
});

test('the summary maps reducer participants and battles without returning raw state or credentials', () => {
  const engine = new TournamentEngine();
  const created = createLiveTestRoom(engine, { accountName: '摘要本人#123' });
  const room = engine.getPrivateRoom(created.roomId);
  room.liveTest.displayName = '本人显示名';
  room.liveTest.updatedAt = '2026-10-15T12:00:00.000Z';
  room.liveTest.automation = { boundSessionId: 'game-session', gameRound: 7, phase: 'combat',
    token: created.judgeToken, participants: { 2: { gamePlayerId: 2, roomPlayerId: created.managedPlayerIds[0],
      name: '真实对手', fullBattleTag: '真实对手#456', health: 20, armor: 3, token: created.playerToken } },
    battles: { 7: { gameRound: 7, status: 'proven', outcome: 'win', opponentId: created.managedPlayerIds[0],
      evidenceFactId: 'summary-battle', evidenceFactIds: ['summary-battle'], token: created.judgeToken } } };
  const summary = matchSummary(room);
  assert.equal(summary.roomTitle, room.title);
  assert.equal(summary.animalName, '猫头鹰');
  assert.equal(summary.gameRound, 7);
  assert.equal(summary.gameSessionId, 'game-session');
  assert.equal(summary.phase, 'combat');
  assert.equal(summary.status, 'collecting');
  assert.equal(summary.updatedAt, '2026-10-15T12:00:00.000Z');
  assert.equal(summary.gameStarted, true);
  assert.equal(summary.participants[1].displayName, '真实对手#456');
  assert.equal(summary.participants[1].fullBattleTag, '真实对手#456');
  assert.equal(summary.participants[1].health, 20);
  assert.equal(summary.participants[1].armor, 3);
  assert.equal(summary.participants[1].animalName, '大象');
  assert.equal(summary.participants[1].managed, true);
  assert.equal(summary.battles[0].evidenceFactId, 'summary-battle');
  assert.equal(summary.battles[0].opponentName, '真实对手#456');
  assert.equal(summary.battles[0].skillDelta, null);
  assert.equal(summary.battles[0].reportId, null);
  assert.notEqual(summary.battles[0].status, 'effective');
  assert.equal(JSON.stringify(summary).includes(created.playerToken), false);
  assert.equal(JSON.stringify(summary).includes(created.judgeToken), false);
});

test('summary scores are backed by approved engine reports and local completion still requires review', () => {
  const engine = new TournamentEngine();
  const created = createLiveTestRoom(engine, { accountName: '摘要计分#987' });
  const effects = [{ type: 'skill_battle', gameRound: 5, outcome: 'loss', opponentId: created.managedPlayerIds[0], evidenceFactId: 'day-proof' },
    { type: 'skill_battle', gameRound: 7, outcome: 'win', opponentId: created.managedPlayerIds[0], evidenceFactId: 'night-proof' }];
  applyLiveTestEffects(engine, created.roomId, effects);
  const room = engine.getPrivateRoom(created.roomId);
  room.liveTest.displayName = '本人显示名';
  room.liveTest.automation = { boundSessionId: 'test-session', phase: 'complete', gameRound: 10,
    identity: { status: 'observed_full_battletag' }, issues: ['coverage_gap:missing_bytes'],
    battles: Object.fromEntries(effects.map(effect => [effect.gameRound, { ...effect, status: 'proven' }])) };
  const summary = matchSummary(room);
  assert.equal(summary.participants[0].displayName, '本人显示名');
  assert.equal(summary.participants[0].fullBattleTag, null);
  assert.deepEqual(summary.battles.map(battle => battle.baseDelta), [-0.5, 0.5]);
  assert.deepEqual(summary.battles.map(battle => battle.skillDelta), [null, null]);
  assert.ok(summary.battles.every(battle => battle.status === 'effective' && typeof battle.reportId === 'string'));
  assert.equal(summary.phase, 'complete');
  assert.equal(summary.status, 'review_required');
  assert.ok(summary.rankings.some(rank => rank === null));
  assert.ok(summary.issues[0].includes('资料出现缺口'));
  assert.equal(summary.issues.some(issue => issue.includes('coverage_gap')), false);
});

test('identity waiting is a summary state and completed requires a finished domain match', () => {
  const engine = new TournamentEngine();
  const created = createLiveTestRoom(engine, { accountName: '身份等待#753' });
  const room = engine.getPrivateRoom(created.roomId);
  room.liveTest.automation = { boundSessionId: 'identity-session', gameRound: 1, phase: 'recruit',
    identity: { status: 'pending_full_battletag' }, participants: {} };
  assert.equal(matchSummary(room).status, 'identity_pending');
  assert.equal(matchSummary(room).phase, 'recruit');
  room.phase = 'finished';
  assert.equal(matchSummary(room).status, 'completed');
  assert.equal(matchSummary(room).phase, 'complete');
});
