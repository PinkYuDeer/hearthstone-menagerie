import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';

const at = '2026-11-08T20:00:00.000Z';
const projectedFields = ['skillResults', 'godResult', 'skillTrace', 'rankings', 'results', 'autoWinnerId', 'notices',
  'ruleProjection', 'preparation', 'postgamePreparation', 'obligations', 'pickOrder', 'banOrder', 'draftTurnId',
  'lockedPickIds', 'animalRefreshOpensAt', 'winnerIds', 'totals', 'postgameSkipped', 'earlyGameEndConfirmation',
  'combatCoverageRequirements', 'timingRequiredPlayerIds', 'timingMissingPlayerIds', 'duckBindings', 'duckBindingsState',
  'skillTargetImmunity', 'skillTargetImmunityState', 'skillTargetImmunityOutcomes'];
function game({ plannedRounds = 1, guard = false, beta = false } = {}) {
  const draws = ['mouse', 'deer', 'weasel', 'cat', 'rabbit', 'fox', 'peacock', 'viper', 'owl', 'goshawk', 'spider', 'flamingo', 'monkey'];
  let counter = 0, calls = 0, deriveImpl = (set, input) => deriveScores(set, input);
  const options = { now: () => at, id: () => `settlement-test-${++counter}`, randomInt: max => max - 1, joinCodeRandomInt: max => max - 1,
    // The engine requires a fifteen-animal pool; the two unused tail animals never reach the identity draw.
    allowedAnimalKeys: [...draws, 'elephant', 'turtle'].map(key => key),
    ...(guard ? { formalSettlementGuard() {} } : {}), betaTestRoomsEnabled: beta,
    derive(set, input) { calls++; return deriveImpl(set, input); } };
  const engine = new RoomEngine({}, options), judge = engine.createSession({ name: 'SettlementJudge#1', role: 'judge' });
  const roomId = engine.createRoom(judge.token, { title: 'Synthetic public settlement flow', plannedRounds }).id;
  const players = [];
  const raw = () => engine.getPrivateRoom(roomId);
  const act = (type, payload = {}, session = judge) => engine.action(roomId, session.token, { type, revision: engine.roomRevision(roomId), ...payload });
  for (let seat = 1; seat <= 8; seat++) {
    const session = engine.createSession({ name: `SettlementPlayer${seat}#1`, role: 'player' }); players.push(session); act('join', { seat }, session);
  }
  act('draw'); act('advance'); act('choose_god_role', { animalKey: 'monkey' });
  const ids = raw().players.map(player => player.id);
  const waivedPre = raw().current.preparation.waitingIds;
  act('start_game', { skipPregamePlayerIds: waivedPre });
  act('bind_god', { gameRound: 8, rankings: ids });
  for (const [index, playerId] of ids.entries()) act('rank', { rank: index + 1, playerId });
  for (const playerId of ids.slice(1)) act('set_elimination_round', { playerId, gameRound: 20 });
  act('record_rule_fact', { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 20 }, operationId: 'settlement-terminal-operation-01' });
  const settle = () => {
    act('finish_game');
    if (raw().meta.phase === 'postgame') act('prepare_settlement', { skipPostgamePlayerIds: raw().current.postgamePreparation.waitingIds });
    assert.equal(raw().meta.phase, 'settlement');
  };
  return { engine, options, judge, players, ids, roomId, raw, act, settle, calls: () => calls,
    setDerive(fn) { deriveImpl = fn; } };
}
function unchanged(f, action, status = 409) {
  const before = f.engine.serialize(), calls = f.calls();
  assert.throws(action, { status });
  assert.deepEqual(f.engine.serialize(), before); assert.equal(f.calls(), calls);
}
function markBeta(f, { fullCompanionTest = true, bots = 2 } = {}) {
  const state = f.engine.serialize(), room = state.rooms[f.roomId];
  room.meta.testRoom = { enabled: true, started: true, fullCompanionTest, requiredCompanions: 8 };
  room.players.forEach((player, index) => {
    if (index >= bots) return;
    player.testBot = true; player.betaPlaceholderName = `人机${index + 1}`;
    player.name = `OldBot${index + 1}#1`; player.betaIdentityRound = 1;
  });
  f.engine.restore(state);
}

test('real public finish and preparation → confirmation freezes eight results and the God result without deriving again', () => {
  const f = game(); f.settle(); const previous = f.raw(), results = previous.current.skillResults, god = previous.current.godResult, count = f.calls();
  f.act('confirm_settlement', { operationId: 'settlement-confirm-operation-0001' });
  const current = f.raw(); assert.equal(current.meta.phase, 'finished'); assert.equal(current.games.length, 1);
  assert.deepEqual(current.games[0].results, results); assert.deepEqual(current.games[0].godResult, god);
  assert.deepEqual(current.games[0].records.facts.physicalPlacements, previous.current.records.facts.physicalPlacements);
  assert.equal(current.games[0].confirmedAt, at); assert.equal(f.calls(), count);
  assert.equal(current.games[0].results.length, 8);
  assert.equal(current.totals[f.ids[0]], results.find(row => row.playerId === f.ids[0]).finalScore);
  assert.equal(current.totals[god.playerId], god.finalScore); assert.ok(current.winnerIds.length > 0);
  const archive = JSON.stringify(current.games), snapshot = f.engine.serialize();
  f.engine.getRoom(f.roomId, f.judge.token); f.engine.getRoom(f.roomId); assert.deepEqual(f.engine.serialize(), snapshot);
  f.engine.restore(snapshot); assert.equal(JSON.stringify(f.raw().games), archive);
  assert.deepEqual(f.raw().games[0].results, results); assert.deepEqual(f.raw().games[0].godResult, god);
});

test('confirmation before the planned last round resets only live inputs and enters the real next draft; prior archive stays byte-identical', () => {
  const f = game({ plannedRounds: 2 }); f.settle(); f.act('confirm_settlement');
  assert.equal(f.raw().meta.phase, 'ban'); assert.equal(f.raw().meta.gameNumber, 2); assert.equal(f.raw().games.length, 1);
  const archive = JSON.stringify(f.raw().games);
  assert.deepEqual(f.raw().current.records.receipts.declarationReceipts, []); assert.deepEqual(f.raw().current.records.facts.entries ?? [], []);
  assert.deepEqual(f.raw().current.records.draft.picks, {}); assert.equal(f.raw().current.records.decisions.godBinding, null);
  assert.equal(Object.keys(f.raw().current.records.receipts.obligations ?? {}).length, 0);
  const playerId = f.raw().current.draftTurnId;
  assert.ok(playerId && f.ids.includes(playerId));
  assert.throws(() => f.act('pick', { playerId, animalKey: 'mouse' }), { status: 409 });
  assert.equal(JSON.stringify(f.raw().games), archive);
  const state = f.engine.serialize(); f.engine.restore(state); assert.equal(JSON.stringify(f.raw().games), archive);
});

test('non-judge, client-forged result fields and changed facts cannot bypass the settlement commit gate or mutate archives', () => {
  const f = game(); f.settle(); const state = f.engine.serialize(), count = f.calls();
  assert.throws(() => f.act('confirm_settlement', {}, f.players[0]), { status: 403 });
  assert.throws(() => f.act('confirm_settlement', { results: [], force: true }), { status: 400 });
  assert.deepEqual(f.engine.serialize(), state); assert.equal(f.calls(), count);
  f.act('rank', { rank: 2, playerId: null });
  const missing = f.engine.serialize(); assert.throws(() => f.act('confirm_settlement'), { status: 409 });
  assert.deepEqual(f.engine.serialize(), missing); assert.deepEqual(f.raw().games, []);
});

test('the same authenticated confirmation operation replays without another archive or any derivation', () => {
  const f = game(); f.settle();
  f.act('confirm_settlement', { operationId: 'settlement-once-operation-00001' });
  const state = f.engine.serialize(), count = f.calls();
  f.act('confirm_settlement', { operationId: 'settlement-once-operation-00001' });
  assert.deepEqual(f.engine.serialize(), state); assert.equal(f.calls(), count); assert.equal(f.raw().games.length, 1);
  assert.throws(() => f.act('rank', { rank: 1, playerId: null }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), state);
});

test('judge adjustment records only its two input leaves and the settlement projection applies it once', () => {
  const f = game(); f.settle(); const before = f.raw(), playerId = f.ids[0];
  const row = before.current.skillResults.find(item => item.playerId === playerId), count = f.calls();
  const records = { facts: before.current.records.facts, receipts: before.current.records.receipts };
  f.act('adjust', { playerId, value: 5, note: '裁判补分' });
  const after = f.raw();
  assert.equal(after.current.records.decisions.scoreAdjustments[playerId], 5);
  assert.equal(after.current.records.decisions.scoreNotes[playerId], '裁判补分');
  assert.equal(after.current.skillResults.find(item => item.playerId === playerId).finalScore, row.finalScore + 5);
  assert.equal(f.calls() - count, 1);
  for (const [key, value] of Object.entries(records)) assert.deepEqual(after.current.records[key], value, key);
  assert.deepEqual(after.current.rounds, before.current.rounds);
  unchanged(f, () => f.act('adjust', { playerId: 'missing-player', value: 1 }), 400);
  unchanged(f, () => f.act('adjust', { playerId, value: 1.5 }), 400);
  unchanged(f, () => f.act('adjust', { playerId, value: 1, source: 'client' }), 400);
  unchanged(f, () => f.act('adjust', { playerId, value: 1 }, f.players[0]), 403);
});

test('achievement report and judge resolution keep one human record with revision history and honest rejections', () => {
  const f = game(); f.settle(); const playerId = f.ids[2];
  f.act('report_achievement', { playerId, coinCap: 7, roundNumber: 1 }, f.players[2]);
  let reports = f.engine.getRoom(f.roomId, f.judge.token).current.achievementReports;
  assert.equal(reports.length, 1); assert.equal(reports[0].status, 'pending'); assert.equal(reports[0].revision, 1);
  assert.equal(reports[0].submittedBy.role, 'player'); assert.equal(reports[0].submittedBy.playerId, playerId);
  const reportId = reports[0].id, count = f.calls();
  f.act('resolve_achievement_report', { reportId, reportRevision: 1, approved: true, note: '已核对' });
  reports = f.engine.getRoom(f.roomId, f.judge.token).current.achievementReports;
  assert.equal(reports[0].status, 'approved'); assert.equal(reports[0].revision, 2);
  assert.equal(reports[0].resolvedBy.role, 'judge'); assert.equal(reports[0].judgeNote, '已核对');
  assert.equal(reports[0].revisions.length, 1); assert.equal(reports[0].revisions[0].coinCap, 7);
  assert.equal(f.calls() - count, 1);
  // An unchanged confirmed value needs no second review and no new revision.
  f.act('report_achievement', { playerId, coinCap: 7, roundNumber: 1 }, f.players[2]);
  assert.equal(f.raw().current.records.facts.achievementClaims[0].revision, 2);
  assert.equal(f.raw().current.records.decisions.reportReviews.achievementClaims[0].status, 'approved');
  unchanged(f, () => f.act('report_achievement', { playerId: f.ids[3], coinCap: 1 }, f.players[2]), 403);
  unchanged(f, () => f.act('report_achievement', { playerId, coinCap: 1001 }), 400);
  unchanged(f, () => f.act('report_achievement', { playerId, coinCap: 1, status: 'approved' }), 400);
  unchanged(f, () => f.act('report_achievement', { playerId, coinCap: 1, roundNumber: 2 }), 409);
  unchanged(f, () => f.act('report_achievement', { coinCap: 1 }), 400);
});

test('an already resolved achievement report cannot be re-resolved or silently revised', () => {
  const f = game(); f.settle(); const playerId = f.ids[4];
  f.act('report_achievement', { playerId, coinCap: 3 }, f.players[4]);
  const reportId = f.raw().current.records.decisions.reportReviews.achievementClaims[0].id;
  unchanged(f, () => f.act('resolve_achievement_report', { reportId, reportRevision: 2, approved: true }), 409);
  unchanged(f, () => f.act('resolve_achievement_report', { reportId, reportRevision: 1, approved: 'yes' }), 400);
  unchanged(f, () => f.act('resolve_achievement_report', { reportId, reportRevision: 1, approved: true }, f.players[4]), 403);
  f.act('resolve_achievement_report', { reportId, reportRevision: 1, approved: false, note: '请重新登记' });
  assert.equal(f.raw().current.records.decisions.reportReviews.achievementClaims[0].status, 'rejected');
  unchanged(f, () => f.act('resolve_achievement_report', { reportId, reportRevision: 2, approved: true }), 409);
  unchanged(f, () => f.act('resolve_achievement_report', { reportId: 'missing', reportRevision: 0, approved: true }), 409);
});

test('settle_match is the judge header shortcut: playing follows the finish gates, postgame goes to settlement, settlement only revalidates', () => {
  const f = game(); const count = f.calls();
  f.act('settle_match'); assert.equal(f.raw().meta.phase, 'postgame');
  assert.equal(f.calls() - count, 2); assert.equal(f.raw().current.records.decisions.phaseTransitions[0].action, 'settle_match');
  const countPostgame = f.calls();
  assert.throws(() => f.act('settle_match'), { status: 409 });
  assert.equal(f.calls(), countPostgame);
  f.act('settle_match', { skipPostgamePlayerIds: f.raw().current.postgamePreparation.waitingIds });
  assert.equal(f.raw().meta.phase, 'settlement'); assert.equal(f.raw().current.skillResults.length, 8);
  assert.equal(f.raw().current.postgameSkipped, false);
  const records = f.engine.serialize();
  f.act('settle_match'); assert.equal(f.raw().meta.phase, 'settlement');
  const after = f.engine.serialize().rooms[f.roomId];
  assert.deepEqual({ ...after, meta: { ...after.meta, revision: records.rooms[f.roomId].meta.revision } },
    records.rooms[f.roomId]);
  const h = game(); h.act('rank', { rank: 2, playerId: null });
  unchanged(h, () => h.act('settle_match'));
  unchanged(h, () => h.act('settle_match', {}, h.players[0]), 403);
});

test('finish_match restores the last frozen archive as the finished current without rewriting it', () => {
  const f = game({ plannedRounds: 2 }); f.settle(); f.act('confirm_settlement');
  const before = f.raw(), archive = JSON.stringify(before.games), totals = before.totals, count = f.calls();
  f.act('finish_match');
  const after = f.raw();
  assert.equal(after.meta.phase, 'finished'); assert.equal(after.meta.gameNumber, before.games.at(-1).number);
  assert.equal(JSON.stringify(after.games), archive);
  assert.deepEqual(after.totals, totals);
  assert.deepEqual(after.current.records.facts.physicalPlacements, before.games.at(-1).records.facts.physicalPlacements);
  assert.deepEqual(after.current.records.decisions.scoreAdjustments, Object.fromEntries(before.games.at(-1).results.map(row => [row.playerId, row.adjustment ?? 0])));
  assert.deepEqual(after.current.skillResults, before.games.at(-1).results);
  assert.ok(after.winnerIds.length > 0);
  assert.equal(f.calls(), count);
  const state = f.engine.serialize(); f.engine.restore(state); assert.deepEqual(f.engine.serialize(), state);
  unchanged(f, () => f.act('finish_match'));
  const g = game();
  unchanged(g, () => g.act('finish_match'));
  unchanged(g, () => g.act('finish_match', {}, g.players[0]), 403);
});

test('add_overtime in settlement freezes the played round, extends the plan and opens a fresh draft', () => {
  const f = game(); f.settle(); const before = f.raw(), results = before.current.skillResults;
  f.act('add_overtime');
  const after = f.raw();
  assert.equal(after.meta.phase, 'ban'); assert.equal(after.meta.plannedGames, 2);
  assert.equal(after.meta.gameNumber, 2); assert.equal(after.games.length, 1);
  assert.deepEqual(after.games[0].results, results);
  assert.equal(after.current.records.receipts.declarationReceipts.length, 0); assert.equal(after.current.records.draft.picks && Object.keys(after.current.records.draft.picks).length, 0);
  unchanged(f, () => f.act('add_overtime', {}, f.players[0]), 403);
  const g = game();
  unchanged(g, () => g.act('add_overtime'));
});

test('add_overtime from the finished archive only extends the plan and reopens the draft; rounds stay frozen', () => {
  const f = game(); f.settle(); f.act('confirm_settlement'); const before = f.raw(), archive = JSON.stringify(before.games);
  assert.equal(before.meta.phase, 'finished');
  f.act('add_overtime');
  const after = f.raw();
  assert.equal(after.meta.phase, 'ban'); assert.equal(after.meta.plannedGames, 2); assert.equal(after.meta.gameNumber, 2);
  assert.equal(JSON.stringify(after.games), archive); assert.deepEqual(after.totals, before.totals);
  assert.equal(after.current.records.receipts.declarationReceipts.length, 0);
  const state = f.engine.serialize(), room = state.rooms[f.roomId]; room.meta.plannedGames = 99; room.meta.phase = 'finished'; f.engine.restore(state);
  unchanged(f, () => f.act('add_overtime'));
});

test('restart_beta_game archives the discarded attempt as records only and starts a pristine attempt from the completed draft', () => {
  const f = game({ beta: true }); markBeta(f); const before = f.raw();
  f.act('restart_beta_game');
  const after = f.raw();
  assert.equal(after.meta.phase, 'pregame'); assert.equal(after.meta.gameNumber, 1);
  assert.equal(after.meta.discardedAttempts.length, 1);
  const attempt = after.meta.discardedAttempts[0];
  assert.equal(attempt.roundNumber, 1); assert.equal(attempt.attemptId, 'legacy'); assert.equal(attempt.archivedAt, at);
  for (const key of projectedFields) assert.equal(key in attempt.current, false, key);
  assert.deepEqual(attempt.current.records.draft.picks, before.current.records.draft.picks);
  assert.deepEqual(attempt.current.records.facts.physicalPlacements, before.current.records.facts.physicalPlacements);
  assert.deepEqual(attempt.current.records.receipts.declarationReceipts, before.current.records.receipts.declarationReceipts);
  assert.deepEqual(after.current.records.draft.picks, before.current.records.draft.picks);
  assert.equal(after.current.records.observations.attempt.id == null, false);
  assert.equal(typeof after.current.records.observations.attempt.id, 'string');
  assert.notEqual(after.current.records.observations.attempt.id, 'legacy');
  assert.notEqual(after.current.records.observations.attempt.id, attempt.attemptId);
  assert.equal(after.current.records.observations.attempt.startedAt, at);
  assert.deepEqual(after.current.records.receipts.declarationReceipts, []); assert.deepEqual(after.current.records.facts.physicalPlacements, Array(8).fill(null));
  assert.equal(after.formalCompanion, undefined);
  assert.equal(after.meta.testRoom.identityRound, null);
  assert.deepEqual(after.players.filter(player => player.testBot).map(player => player.name),
    before.players.filter(player => player.testBot).map((player, index) => `人机${index + 1}`));
  assert.deepEqual(f.engine.serialize().rooms[f.roomId].meta.discardedAttempts, after.meta.discardedAttempts);
});

test('restart_beta_game rejects non-test rooms, other phases, incomplete drafts and non-judges without writing', () => {
  const f = game({ beta: true });
  unchanged(f, () => f.act('restart_beta_game'), 403); assert.equal(f.raw().meta.phase, 'playing');
  const g = game({ beta: true }); markBeta(g, { fullCompanionTest: false });
  unchanged(g, () => g.act('restart_beta_game'), 403);
  const h = game({ beta: true }); markBeta(h); h.settle();
  unchanged(h, () => h.act('restart_beta_game'));
  const i = game({ beta: true }); markBeta(i);
  const state = i.engine.serialize(), room = state.rooms[i.roomId], removed = room.players.at(-1).id;
  delete room.current.records.draft.picks[removed]; i.engine.restore(state);
  unchanged(i, () => i.act('restart_beta_game'));
  const j = game({ beta: true }); markBeta(j);
  unchanged(j, () => j.act('restart_beta_game', {}, j.players[0]), 403);
});

test('results and godResult read the frozen archive when finished and the last projection otherwise, always without deriving', () => {
  const f = game(); f.settle(); const live = f.raw(), count = f.calls();
  assert.deepEqual(f.engine.results(live), live.current.skillResults);
  assert.deepEqual(f.engine.godResult(live), live.current.godResult);
  assert.equal(f.calls(), count);
  f.act('confirm_settlement');
  const finished = f.raw(), countFinished = f.calls();
  assert.deepEqual(f.engine.results(finished), finished.games[0].results);
  assert.deepEqual(f.engine.godResult(finished), finished.games[0].godResult);
  assert.equal(f.calls(), countFinished);
  const detached = f.engine.results(finished); detached[0].finalScore = 12345;
  assert.notEqual(f.raw().games[0].results[0]?.finalScore, 12345);
});

test('gates validate against the last stored projection: no derivation happens during rejected settlement commands', () => {
  const f = game(); f.settle();
  f.setDerive(() => { throw new Error('validation must not derive'); });
  assert.throws(() => f.act('adjust', { playerId: 'missing', value: 1 }), { status: 400 });
  assert.throws(() => f.act('report_achievement', { playerId: f.ids[0], coinCap: 1, roundNumber: 2 }), { status: 409 });
  assert.throws(() => f.act('add_overtime', { force: true }), { status: 400 });
});

test('a room restored without its stored projection cannot be validated into a settlement commit', () => {
  const f = game(); f.settle(); const state = f.engine.serialize();
  let armed = false, calls = 0;
  const other = new RoomEngine({ sessions: state.sessions, rooms: { [f.roomId]: state.rooms[f.roomId] } }, {
    now: () => at, id: () => 'restored-projection-check', project(room, derivation) { return { 'current.obligations': derivation.obligationState }; },
    derive(set, input) { calls++; if (armed) throw new Error('validation must not derive'); return deriveScores(set, input); } });
  armed = true; const before = calls;
  assert.equal(other.getPrivateRoom(f.roomId).current.ruleProjection, undefined);
  assert.throws(() => other.action(f.roomId, f.judge.token, { type: 'confirm_settlement', revision: other.roomRevision(f.roomId) }), { status: 409 });
  assert.equal(calls, before);
});

test('a judge reporting an achievement approves it immediately as one human record', () => {
  const f = game(); f.settle(); const playerId = f.ids[5];
  f.act('report_achievement', { playerId, coinCap: 5, roundNumber: 1 });
  const report = f.engine.getRoom(f.roomId, f.judge.token).current.achievementReports[0];
  assert.equal(report.status, 'approved'); assert.equal(report.revision, 1);
  assert.equal(report.submittedBy.role, 'judge'); assert.equal(report.resolvedBy.role, 'judge');
});
