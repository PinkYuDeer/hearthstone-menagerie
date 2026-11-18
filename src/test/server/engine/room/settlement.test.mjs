import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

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
  const ids = stored(raw()).players.map(player => player.id);
  const waivedPre = stored(raw()).live.preparation.waitingIds;
  act('start_game', { skipPregamePlayerIds: waivedPre });
  act('bind_god', { gameRound: 8, rankings: ids });
  for (const [index, playerId] of ids.entries()) act('rank', { rank: index + 1, playerId });
  for (const playerId of ids.slice(1)) act('set_elimination_round', { playerId, gameRound: 20 });
  act('record_rule_fact', { kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 20 }, operationId: 'settlement-terminal-operation-01' });
  const settle = () => {
    act('finish_game');
    if (stored(raw()).phase === 'postgame') act('prepare_settlement', { skipPostgamePlayerIds: stored(raw()).live.postgamePreparation.waitingIds });
    assert.equal(stored(raw()).phase, 'settlement');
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
  setStored(room, 'testRoom', { enabled: true, started: true, fullCompanionTest, requiredCompanions: 8 });
  stored(room).players.forEach((player, index) => {
    if (index >= bots) return;
    player.testBot = true; player.betaPlaceholderName = `人机${index + 1}`;
    player.name = `OldBot${index + 1}#1`; player.betaIdentityRound = 1;
  });
  f.engine.restore(state);
}

test('real public finish and preparation → confirmation freezes eight results and the God result without deriving again', () => {
  const f = game(); f.settle(); const previous = f.raw(), results = stored(previous).live.skillResults, god = stored(previous).live.godResult, count = f.calls();
  f.act('confirm_settlement', { operationId: 'settlement-confirm-operation-0001' });
  const current = f.raw(); assert.equal(stored(current).phase, 'finished'); assert.equal(stored(current).games.length, 1);
  assert.deepEqual(stored(current).games[0].results, results); assert.deepEqual(stored(current).games[0].godResult, god);
  assert.deepEqual(stored(current).games[0].records.facts.physicalPlacements, stored(previous).facts.physicalPlacements);
  assert.equal(stored(current).games[0].confirmedAt, at); assert.equal(f.calls(), count);
  assert.equal(stored(current).games[0].results.length, 8);
  assert.equal(current.totals[f.ids[0]], results.find(row => row.playerId === f.ids[0]).finalScore);
  assert.equal(current.totals[god.playerId], god.finalScore); assert.ok(current.winnerIds.length > 0);
  const archive = JSON.stringify(stored(current).games), snapshot = f.engine.serialize();
  f.engine.getRoomPage(f.roomId, f.judge.token); f.engine.getRoomPage(f.roomId); assert.deepEqual(f.engine.serialize(), snapshot);
  f.engine.restore(snapshot); assert.equal(JSON.stringify(stored(f.raw()).games), archive);
  assert.deepEqual(stored(f.raw()).games[0].results, results); assert.deepEqual(stored(f.raw()).games[0].godResult, god);
});

test('confirmation before the planned last round resets only live inputs and enters the real next draft; prior archive stays byte-identical', () => {
  const f = game({ plannedRounds: 2 }); f.settle(); f.act('confirm_settlement');
  assert.equal(stored(f.raw()).phase, 'ban'); assert.equal(stored(f.raw()).game, 2); assert.equal(stored(f.raw()).games.length, 1);
  const archive = JSON.stringify(stored(f.raw()).games);
  assert.deepEqual(stored(f.raw()).receipts.declarationReceipts, []); assert.deepEqual(stored(f.raw()).facts.entries ?? [], []);
  assert.deepEqual(stored(f.raw()).draft.picks, {}); assert.equal(stored(f.raw()).decisions.godBinding, null);
  assert.equal(Object.keys(stored(f.raw()).receipts.obligations ?? {}).length, 0);
  const playerId = stored(f.raw()).live.draftTurnId;
  assert.ok(playerId && f.ids.includes(playerId));
  assert.throws(() => f.act('pick', { playerId, animalKey: 'mouse' }), { status: 409 });
  assert.equal(JSON.stringify(stored(f.raw()).games), archive);
  const state = f.engine.serialize(); f.engine.restore(state); assert.equal(JSON.stringify(stored(f.raw()).games), archive);
});

test('non-judge, client-forged result fields and changed facts cannot bypass the settlement commit gate or mutate archives', () => {
  const f = game(); f.settle(); const state = f.engine.serialize(), count = f.calls();
  assert.throws(() => f.act('confirm_settlement', {}, f.players[0]), { status: 403 });
  assert.throws(() => f.act('confirm_settlement', { results: [], force: true }), { status: 400 });
  assert.deepEqual(f.engine.serialize(), state); assert.equal(f.calls(), count);
  f.act('rank', { rank: 2, playerId: null });
  const missing = f.engine.serialize(); assert.throws(() => f.act('confirm_settlement'), { status: 409 });
  assert.deepEqual(f.engine.serialize(), missing); assert.deepEqual(stored(f.raw()).games, []);
});

test('the same authenticated confirmation operation replays without another archive or any derivation', () => {
  const f = game(); f.settle();
  f.act('confirm_settlement', { operationId: 'settlement-once-operation-00001' });
  const state = f.engine.serialize(), count = f.calls();
  f.act('confirm_settlement', { operationId: 'settlement-once-operation-00001' });
  assert.deepEqual(f.engine.serialize(), state); assert.equal(f.calls(), count); assert.equal(stored(f.raw()).games.length, 1);
  assert.throws(() => f.act('rank', { rank: 1, playerId: null }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), state);
});

test('judge adjustment records only its two input leaves and the settlement projection applies it once', () => {
  const f = game(); f.settle(); const before = f.raw(), playerId = f.ids[0];
  const row = stored(before).live.skillResults.find(item => item.playerId === playerId), count = f.calls();
  const records = { facts: stored(before).facts, receipts: stored(before).receipts };
  f.act('adjust', { playerId, value: 5, note: '裁判补分' });
  const after = f.raw();
  assert.equal(stored(after).decisions.scoreAdjustments[playerId], 5);
  assert.equal(stored(after).decisions.scoreNotes[playerId], '裁判补分');
  assert.equal(stored(after).live.skillResults.find(item => item.playerId === playerId).finalScore, row.finalScore + 5);
  assert.equal(f.calls() - count, 1);
  for (const [key, value] of Object.entries(records)) assert.deepEqual(stored(after).records[key], value, key);
  assert.deepEqual(stored(after).live.rounds, stored(before).live.rounds);
  unchanged(f, () => f.act('adjust', { playerId: 'missing-player', value: 1 }), 400);
  unchanged(f, () => f.act('adjust', { playerId, value: 1.5 }), 400);
  unchanged(f, () => f.act('adjust', { playerId, value: 1, source: 'client' }), 400);
  unchanged(f, () => f.act('adjust', { playerId, value: 1 }, f.players[0]), 403);
});

test('achievement report and judge resolution keep one human record with revision history and honest rejections', () => {
  const f = game(); f.settle(); const playerId = f.ids[2];
  f.act('report_achievement', { playerId, coinCap: 7, roundNumber: 1 }, f.players[2]);
  let reports = stored(f.engine.getPrivateRoom(f.roomId)).reports('achievementClaims');
  assert.equal(reports.length, 1); assert.equal(reports[0].status, 'pending'); assert.equal(reports[0].revision, 1);
  assert.equal(reports[0].submittedBy.role, 'player'); assert.equal(reports[0].submittedBy.playerId, playerId);
  const reportId = reports[0].id, count = f.calls();
  f.act('resolve_achievement_report', { reportId, reportRevision: 1, approved: true, note: '已核对' });
  reports = stored(f.engine.getPrivateRoom(f.roomId)).reports('achievementClaims');
  assert.equal(reports[0].status, 'approved'); assert.equal(reports[0].revision, 2);
  assert.equal(reports[0].resolvedBy.role, 'judge'); assert.equal(reports[0].judgeNote, '已核对');
  assert.equal(reports[0].revisions.length, 1); assert.equal(reports[0].revisions[0].coinCap, 7);
  assert.equal(f.calls() - count, 1);
  // An unchanged confirmed value needs no second review and no new revision.
  f.act('report_achievement', { playerId, coinCap: 7, roundNumber: 1 }, f.players[2]);
  assert.equal(stored(f.raw()).facts.achievementClaims[0].revision, 2);
  assert.equal(stored(f.raw()).decisions.reportReviews.achievementClaims[0].status, 'approved');
  unchanged(f, () => f.act('report_achievement', { playerId: f.ids[3], coinCap: 1 }, f.players[2]), 403);
  unchanged(f, () => f.act('report_achievement', { playerId, coinCap: 1001 }), 400);
  unchanged(f, () => f.act('report_achievement', { playerId, coinCap: 1, status: 'approved' }), 400);
  unchanged(f, () => f.act('report_achievement', { playerId, coinCap: 1, roundNumber: 2 }), 409);
  unchanged(f, () => f.act('report_achievement', { coinCap: 1 }), 400);
});

test('an already resolved achievement report cannot be re-resolved or silently revised', () => {
  const f = game(); f.settle(); const playerId = f.ids[4];
  f.act('report_achievement', { playerId, coinCap: 3 }, f.players[4]);
  const reportId = stored(f.raw()).decisions.reportReviews.achievementClaims[0].id;
  unchanged(f, () => f.act('resolve_achievement_report', { reportId, reportRevision: 2, approved: true }), 409);
  unchanged(f, () => f.act('resolve_achievement_report', { reportId, reportRevision: 1, approved: 'yes' }), 400);
  unchanged(f, () => f.act('resolve_achievement_report', { reportId, reportRevision: 1, approved: true }, f.players[4]), 403);
  f.act('resolve_achievement_report', { reportId, reportRevision: 1, approved: false, note: '请重新登记' });
  assert.equal(stored(f.raw()).decisions.reportReviews.achievementClaims[0].status, 'rejected');
  unchanged(f, () => f.act('resolve_achievement_report', { reportId, reportRevision: 2, approved: true }), 409);
  unchanged(f, () => f.act('resolve_achievement_report', { reportId: 'missing', reportRevision: 0, approved: true }), 409);
});

test('settle_match is the judge header shortcut: playing follows the finish gates, postgame goes to settlement, settlement only revalidates', () => {
  const f = game(); const count = f.calls();
  f.act('settle_match'); assert.equal(stored(f.raw()).phase, 'postgame');
  assert.equal(f.calls() - count, 2); assert.equal(stored(f.raw()).decisions.phaseTransitions[0].action, 'settle_match');
  const countPostgame = f.calls();
  assert.throws(() => f.act('settle_match'), { status: 409 });
  assert.equal(f.calls(), countPostgame);
  f.act('settle_match', { skipPostgamePlayerIds: stored(f.raw()).live.postgamePreparation.waitingIds });
  assert.equal(stored(f.raw()).phase, 'settlement'); assert.equal(stored(f.raw()).live.skillResults.length, 8);
  assert.equal(stored(f.raw()).live.postgameSkipped, false);
  const records = f.engine.serialize();
  f.act('settle_match'); assert.equal(stored(f.raw()).phase, 'settlement');
  const after = f.engine.serialize().rooms[f.roomId];
  const expected = setStored(structuredClone(after), 'revision', stored(records.rooms[f.roomId]).revision);
  assert.deepEqual(expected, records.rooms[f.roomId]);
  const h = game(); h.act('rank', { rank: 2, playerId: null });
  unchanged(h, () => h.act('settle_match'));
  unchanged(h, () => h.act('settle_match', {}, h.players[0]), 403);
});

test('finish_match restores the last frozen archive as the finished current without rewriting it', () => {
  const f = game({ plannedRounds: 2 }); f.settle(); f.act('confirm_settlement');
  const before = f.raw(), archive = JSON.stringify(stored(before).games), totals = before.totals, count = f.calls();
  f.act('finish_match');
  const after = f.raw();
  assert.equal(stored(after).phase, 'finished'); assert.equal(stored(after).game, stored(before).games.at(-1).number);
  assert.equal(JSON.stringify(stored(after).games), archive);
  assert.deepEqual(after.totals, totals);
  assert.deepEqual(stored(after).facts.physicalPlacements, stored(before).games.at(-1).records.facts.physicalPlacements);
  assert.deepEqual(stored(after).decisions.scoreAdjustments, Object.fromEntries(stored(before).games.at(-1).results.map(row => [row.playerId, row.adjustment ?? 0])));
  assert.deepEqual(stored(after).live.skillResults, stored(before).games.at(-1).results);
  assert.ok(after.winnerIds.length > 0);
  assert.equal(f.calls(), count);
  const state = f.engine.serialize(); f.engine.restore(state); assert.deepEqual(f.engine.serialize(), state);
  unchanged(f, () => f.act('finish_match'));
  const g = game();
  unchanged(g, () => g.act('finish_match'));
  unchanged(g, () => g.act('finish_match', {}, g.players[0]), 403);
});

test('add_overtime in settlement freezes the played round, extends the plan and opens a fresh draft', () => {
  const f = game(); f.settle(); const before = f.raw(), results = stored(before).live.skillResults;
  f.act('add_overtime');
  const after = f.raw();
  assert.equal(stored(after).phase, 'ban'); assert.equal(stored(after).plannedGames, 2);
  assert.equal(stored(after).game, 2); assert.equal(stored(after).games.length, 1);
  assert.deepEqual(stored(after).games[0].results, results);
  assert.equal(stored(after).receipts.declarationReceipts.length, 0); assert.equal(stored(after).draft.picks && Object.keys(stored(after).draft.picks).length, 0);
  unchanged(f, () => f.act('add_overtime', {}, f.players[0]), 403);
  const g = game();
  unchanged(g, () => g.act('add_overtime'));
});

test('add_overtime from the finished archive only extends the plan and reopens the draft; rounds stay frozen', () => {
  const f = game(); f.settle(); f.act('confirm_settlement'); const before = f.raw(), archive = JSON.stringify(stored(before).games);
  assert.equal(stored(before).phase, 'finished');
  f.act('add_overtime');
  const after = f.raw();
  assert.equal(stored(after).phase, 'ban'); assert.equal(stored(after).plannedGames, 2); assert.equal(stored(after).game, 2);
  assert.equal(JSON.stringify(stored(after).games), archive); assert.deepEqual(after.totals, before.totals);
  assert.equal(stored(after).receipts.declarationReceipts.length, 0);
  const state = f.engine.serialize(), room = state.rooms[f.roomId]; setStored(room, 'plannedGames', 99); setStored(room, 'phase', 'finished'); f.engine.restore(state);
  unchanged(f, () => f.act('add_overtime'));
});

test('restart_beta_game archives the discarded attempt as records only and starts a pristine attempt from the completed draft', () => {
  const f = game({ beta: true }); markBeta(f); const before = f.raw();
  f.act('restart_beta_game');
  const after = f.raw();
  assert.equal(stored(after).phase, 'pregame'); assert.equal(stored(after).game, 1);
  assert.equal(stored(after).discardedAttempts.length, 1);
  const attempt = stored(after).discardedAttempts[0];
  assert.equal(attempt.roundNumber, 1); assert.equal(attempt.attemptId, 'legacy'); assert.equal(attempt.archivedAt, at);
  for (const key of projectedFields) assert.equal(key in attempt.current, false, key);
  assert.deepEqual(attempt.current.records.draft.picks, stored(before).draft.picks);
  assert.deepEqual(attempt.current.records.facts.physicalPlacements, stored(before).facts.physicalPlacements);
  assert.deepEqual(attempt.current.records.receipts.declarationReceipts, stored(before).receipts.declarationReceipts);
  assert.deepEqual(stored(after).draft.picks, stored(before).draft.picks);
  assert.equal(stored(after).observations.attempt.id == null, false);
  assert.equal(typeof stored(after).observations.attempt.id, 'string');
  assert.notEqual(stored(after).observations.attempt.id, 'legacy');
  assert.notEqual(stored(after).observations.attempt.id, attempt.attemptId);
  assert.equal(stored(after).observations.attempt.startedAt, at);
  assert.deepEqual(stored(after).receipts.declarationReceipts, []); assert.deepEqual(stored(after).facts.physicalPlacements, Array(8).fill(null));
  assert.equal(after.formalCompanion, undefined);
  assert.equal(stored(after).testRoom.identityRound, null);
  assert.deepEqual(stored(after).players.filter(player => player.testBot).map(player => player.name),
    stored(before).players.filter(player => player.testBot).map((player, index) => `人机${index + 1}`));
  assert.deepEqual(stored(f.engine.serialize().rooms[f.roomId]).discardedAttempts, stored(after).discardedAttempts);
});

test('restart_beta_game rejects non-test rooms, other phases, incomplete drafts and non-judges without writing', () => {
  const f = game({ beta: true });
  unchanged(f, () => f.act('restart_beta_game'), 403); assert.equal(stored(f.raw()).phase, 'playing');
  const g = game({ beta: true }); markBeta(g, { fullCompanionTest: false });
  unchanged(g, () => g.act('restart_beta_game'), 403);
  const h = game({ beta: true }); markBeta(h); h.settle();
  unchanged(h, () => h.act('restart_beta_game'));
  const i = game({ beta: true }); markBeta(i);
  const state = i.engine.serialize(), room = state.rooms[i.roomId], removed = stored(room).players.at(-1).id;
  delete stored(room).draft.picks[removed]; i.engine.restore(state);
  unchanged(i, () => i.act('restart_beta_game'));
  const j = game({ beta: true }); markBeta(j);
  unchanged(j, () => j.act('restart_beta_game', {}, j.players[0]), 403);
});

test('results and godResult read the frozen archive when finished and the last projection otherwise, always without deriving', () => {
  const f = game(); f.settle(); const live = f.raw(), count = f.calls();
  assert.deepEqual(f.engine.results(live), stored(live).live.skillResults);
  assert.deepEqual(f.engine.godResult(live), stored(live).live.godResult);
  assert.equal(f.calls(), count);
  f.act('confirm_settlement');
  const finished = f.raw(), countFinished = f.calls();
  assert.deepEqual(f.engine.results(finished), stored(finished).games[0].results);
  assert.deepEqual(f.engine.godResult(finished), stored(finished).games[0].godResult);
  assert.equal(f.calls(), countFinished);
  const detached = f.engine.results(finished); detached[0].finalScore = 12345;
  assert.notEqual(stored(f.raw()).games[0].results[0]?.finalScore, 12345);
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
  assert.equal(stored(other.getPrivateRoom(f.roomId)).live.ruleProjection, undefined);
  assert.throws(() => other.action(f.roomId, f.judge.token, { type: 'confirm_settlement', revision: other.roomRevision(f.roomId) }), { status: 409 });
  assert.equal(calls, before);
});

test('a judge reporting an achievement approves it immediately as one human record', () => {
  const f = game(); f.settle(); const playerId = f.ids[5];
  f.act('report_achievement', { playerId, coinCap: 5, roundNumber: 1 });
  const report = stored(f.engine.getPrivateRoom(f.roomId)).reports('achievementClaims')[0];
  assert.equal(report.status, 'approved'); assert.equal(report.revision, 1);
  assert.equal(report.submittedBy.role, 'judge'); assert.equal(report.resolvedBy.role, 'judge');
});
