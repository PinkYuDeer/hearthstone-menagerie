import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { applyIngestRoomEvents, roundStartRanking } from '../../lib/ingest-room-projection.mjs';
import { calcSettlement, pendingViperTargets } from '../../lib/skills.mjs';
import { settlementEvidenceBlockers } from '../../lib/ingest-settlement-status.mjs';

function fixture({ role = 13, phase = 'pregame', randomInt = () => 5 } = {}) {
  const engine = new TournamentEngine({}, { randomInt, autoConfirmScoreSkills: true });
  const judge = engine.createSession({ name: 'LedgerJudge', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `Ledger${index}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: 'Settlement ledger', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(id);
  const action = (actor, type, values = {}) => engine.action(id, actor.token, { type, revision: room().revision, ...values });
  for (const [index, actor] of actors.entries()) action(actor, 'join', { seat: index + 1 });
  const ids = room().players.map(player => player.id);
  room().phase = phase;
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId,
    index === 0 ? role : [1, 8, 9, 10, 16, 17, 18].filter(value => value !== role)[index - 1] ?? 14]));
  let cursor = 0;
  const event = (kind, playerId, value, gameRound = null, type = 'fact', observedAt = '2026-11-01T12:00:00Z') => ({
    roomId: id, roomRev: ++cursor, cursor, contextRevision: room().revision, eventId: `ledger-${cursor}`, sealId: `seal-${cursor}`,
    key: [...(type === 'review' ? ['review'] : []), id, 1, 'ledger-game', gameRound ?? 'game', kind, playerId].map(encodeURIComponent).join('/'),
    value, evidence: [{ observedAt }] });
  const feed = events => applyIngestRoomEvents(engine, events);
  const board = (round, order = ids, options = {}) => feed([event('leaderboard.snapshot', ids[0], {
    phase: 'recruit', boundary: 'round_start', players: order.map((playerId, index) => ({ playerId, place: index + 1,
      health: options.dead?.includes(playerId) ? 0 : 30 })) }, round, 'fact', options.observedAt)]);
  const rankAll = () => ids.forEach((playerId, index) => action(judge, 'rank', { playerId, rank: index + 1 }));
  const request = () => room().current.skills.find(skill => skill.playerId === ids[0] && skill.kind !== 'copy');
  const declare = payload => { action(actors[0], 'request_skill', { payload }); room().phase = 'playing'; return request(); };
  const pending = () => settlementEvidenceBlockers(room());
  return { engine, judge, actors, ids, id, room, action, event, feed, board, rankAll, request, declare, pending };
}

test('complete cyclic physical corrections atomically replace only automatic rank slots and replay without new writes', () => {
  const g = fixture({ role: 14, phase: 'playing' });
  g.feed(g.ids.map((playerId, index) => g.event('placement.final', playerId, index + 1)));
  assert.deepEqual(g.room().current.rankings, g.ids);
  const order = [...g.ids.slice(1), g.ids[0]];
  const corrections = order.map((playerId, index) => g.event('placement.final', playerId, index + 1));
  g.feed(corrections); assert.deepEqual(g.room().current.rankings, order); assert.equal(g.pending().length, 0);
  const before = structuredClone(g.room().current.ingestSettlementLedger);
  g.feed(corrections); assert.deepEqual(g.room().current.ingestSettlementLedger, before);
});

test('a same-value human rank and explicit empty slot both retain ownership against later automatic correction', () => {
  for (const clear of [false, true]) {
    const g = fixture({ role: 14, phase: 'playing' });
    g.feed(g.ids.map((playerId, index) => g.event('placement.final', playerId, index + 1)));
    g.action(g.judge, 'rank', { rank: 7, playerId: clear ? null : g.ids[6] });
    const order = g.ids.map((id, index) => index === 6 ? g.ids[7] : index === 7 ? g.ids[6] : id);
    g.feed(order.map((playerId, index) => g.event('placement.final', playerId, index + 1)));
    assert.equal(g.room().current.rankings[6], clear ? null : g.ids[6]);
    assert.ok(g.pending().some(item => item.requirement === 'final_placements'));
  }
});

test('same-value, deletion and same-position move actions take timing ownership as well as rank ownership', () => {
  for (const type of ['set_elimination_round', 'move_elimination', 'undo_elimination']) {
    const g = fixture({ role: 14, phase: 'playing' });
    g.feed([g.event('placement.final', g.ids[7], 8), g.event('elimination.round', g.ids[7], 5)]);
    g.action(g.judge, type, { playerId: g.ids[7], ...(type === 'set_elimination_round' ? { gameRound: 5 } : type === 'move_elimination' ? { rank: 8 } : {}) });
    g.feed([g.event('elimination.round', g.ids[7], 6)]);
    assert.equal(g.room().current.eliminationRounds[g.ids[7]], type === 'undo_elimination' ? undefined : 5);
    assert.ok(g.pending().some(item => item.requirement === 'elimination_round'));
  }
});

test('viper requires one atomic eight-player start board and never stitches scalar places', () => {
  const g = fixture(); g.declare({ gameRound: 6, targetRank: 2 });
  g.feed(g.ids.map((playerId, index) => g.event('player.leaderboard_place', playerId, index + 1, 6)));
  assert.equal(roundStartRanking(g.room(), 6), null); assert.equal(g.request().payload.targetId, undefined);
  g.board(6); assert.equal(g.request().payload.targetId, g.ids[1]);
  const reversed = [...g.ids]; [reversed[1], reversed[2]] = [reversed[2], reversed[1]];
  g.board(6, reversed, { observedAt: '2026-11-01T11:59:00Z' });
  assert.equal(g.request().payload.targetId, g.ids[2], 'a newly accepted board version is not rejected by wall-clock order');
  assert.equal(g.room().current.ingestSettlementLedger.registrations[`viper:${g.request().id}:0`].status, 'recorded');
});

test('disputed confirmed poison stops scoring immediately; stale or injected review candidates are rejected atomically', () => {
  const g = fixture(); g.declare({ gameRound: 6, targetRank: 2 }); g.board(6); g.rankAll();
  assert.equal(calcSettlement(g.room()).results.find(row => row.playerId === g.ids[1]).skillScore, -2);
  g.feed([g.event('leaderboard.snapshot', g.ids[0], { reason: 'source_conflict', candidates: [] }, 6, 'review')]);
  assert.equal(pendingViperTargets(g.room()).length, 1);
  assert.equal(calcSettlement(g.room()).results.find(row => row.playerId === g.ids[1]).skillScore, 0);
  const review = g.pending().find(item => item.requirement === 'viper_target'), before = structuredClone(g.room());
  assert.throws(() => g.action(g.judge, 'review_ingest_settlement', { reviewId: review.id, digest: 'stale', decision: 'keep' }), /已更新/);
  assert.deepEqual(g.room(), before);
  assert.throws(() => g.action(g.judge, 'review_ingest_settlement', { reviewId: review.id, digest: review.digest,
    decision: 'use_current', currentValue: { targetId: g.ids[4] } }), /额外参数/);
  assert.deepEqual(g.room(), before);
  g.action(g.judge, 'review_ingest_settlement', { reviewId: review.id, digest: review.digest, decision: 'keep', note: '核对历史真实榜位' });
  assert.equal(g.pending().length, 0); assert.equal(pendingViperTargets(g.room()).length, 0);
  assert.equal(calcSettlement(g.room()).results.find(row => row.playerId === g.ids[1]).skillScore, -2);
});

test('same-target human binding survives an automatic board correction and adopting the current candidate uses the real action', () => {
  const g = fixture(); const skill = g.declare({ gameRound: 6, targetRank: 2 }); g.board(6);
  g.action(g.judge, 'confirm_viper_target', { requestId: skill.id, payload: { targetId: g.ids[1] } });
  const order = [...g.ids]; [order[1], order[2]] = [order[2], order[1]]; g.board(6, order);
  assert.equal(g.request().payload.targetId, g.ids[1]); const review = g.pending().find(item => item.requirement === 'viper_target');
  assert.equal(review.canUseCurrent, true);
  g.action(g.judge, 'review_ingest_settlement', { reviewId: review.id, digest: review.digest, decision: 'use_current' });
  assert.equal(g.request().payload.targetId, g.ids[2]); assert.equal(g.pending().length, 0);
});

test('historical multiple poison hits bind and suspend independently without retaining a disputed score', () => {
  const g = fixture(); g.declare({ gameRound: 6, targetRank: 2 });
  const request = g.request(); request.payload = { hits: [{ gameRound: 6, targetRank: 2 }, { gameRound: 7, targetRank: 3 }] };
  g.board(6); assert.equal(g.request().payload.hits[0].targetId, g.ids[1]);
  assert.equal(g.request().payload.hits[1].targetId, undefined);
  g.board(7); g.rankAll();
  g.feed([g.event('leaderboard.snapshot', g.ids[0], { reason: 'source_conflict' }, 6, 'review')]);
  const results = calcSettlement(g.room()).results;
  assert.equal(results.find(row => row.playerId === g.ids[1]).skillScore, 0);
  assert.equal(results.find(row => row.playerId === g.ids[2]).skillScore, -2);
});

test('an accepted earlier complete game closes a future poison hit without inventing a target or score', () => {
  const g = fixture(); g.declare({ gameRound: 6, targetRank: 2 }); g.rankAll();
  g.feed([g.event('game.clock', g.ids[0], { available: true, gameRound: 5, phase: 'complete', evidenceFactId: 'complete-five' })]);
  assert.equal(g.request().payload.targetId, undefined); assert.equal(g.pending().length, 0);
  assert.equal(pendingViperTargets(g.room()).length, 0);
  assert.ok(calcSettlement(g.room()).results.every(row => row.skillScore === 0));
  g.action(g.judge, 'finish_game'); assert.equal(g.room().phase, 'settlement');
});

test('panda withdrawal cannot convert unknown same-round order into a completed zero; a real manual adjudication resolves it', () => {
  const g = fixture({ role: 20, phase: 'playing' }); g.action(g.judge, 'rank', { playerId: g.ids[0], rank: 4 });
  g.feed([g.event('elimination.round', g.ids[0], 5), g.event('elimination.round', g.ids[3], 5)]);
  const review = g.pending().find(item => item.requirement === 'panda_order'); assert.ok(review);
  g.action(g.judge, 'review_ingest_settlement', { reviewId: review.id, digest: review.digest, decision: 'withdraw' });
  assert.ok(g.pending().some(item => item.requirement === 'panda_order'));
  assert.throws(() => g.action(g.judge, 'finish_game'), error => error.status === 409);
  g.action(g.judge, 'adjudicate_panda', { requestId: g.request().id, payload: { overrides: [{ playerId: g.ids[3], delta: 1, reason: '裁判核对先出局' }] } });
  g.engine.applyIngestSettlementEvidence(g.id);
  assert.equal(g.pending().length, 0); assert.equal(g.request().payload.overrides[0].delta, 1);
});

test('a suspended automatic panda order retains its auditable value for an explicit keep decision', () => {
  const g = fixture({ role: 20, phase: 'playing' });
  g.feed([g.event('placement.final', g.ids[0], 4), g.event('placement.final', g.ids[3], 3),
    g.event('elimination.round', g.ids[0], 5), g.event('elimination.round', g.ids[3], 5)]);
  // Exercise the domain's pure-proof input; complete physical proof is tested through real HTTP separately.
  g.room().current.ingestSettlementLedger.proof = { digest: 'accepted-test-group', conflicts: [], settledOrders: [
    { sourceId: 'verified-source', id: 'verified-group', evidenceRefs: [], players: [
      { playerId: g.ids[0], rank: 3, previousRank: 4, eliminationRound: 5 },
      { playerId: g.ids[3], rank: 4, previousRank: 3, eliminationRound: 5 }] }] };
  g.engine.applyIngestSettlementEvidence(g.id);
  assert.equal(g.request().payload.overrides.find(row => row.playerId === g.ids[3]).delta, 1);
  g.feed([g.event('placement.final', g.ids[3], { reason: 'source_conflict', candidates: [] }, null, 'review')]);
  assert.deepEqual(g.request().payload.overrides, []);
  const review = g.pending().find(row => row.requirement === 'panda_order'); assert.equal(review.canKeep, true);
  g.action(g.judge, 'review_ingest_settlement', { reviewId: review.id, digest: review.digest, decision: 'keep' });
  assert.equal(g.request().payload.overrides.find(row => row.playerId === g.ids[3]).delta, 1);
  assert.ok(!g.pending().some(row => row.requirement === 'panda_order'));
});

test('koi rejects an invalid phase before RNG and never rerolls a rejected stored roll', () => {
  let calls = 0; const g = fixture({ role: 28, randomInt: () => { calls++; return 5; } });
  const before = structuredClone(g.room());
  assert.throws(() => g.action(g.actors[0], 'request_skill', { payload: { dice: [6, 6] } }));
  assert.equal(calls, 0); assert.deepEqual(g.room(), before);
  g.engine.autoConfirmScoreSkills = false;
  g.room().phase = 'postgame'; g.action(g.actors[0], 'request_skill', { payload: { dice: [1, 1] } });
  const roll = structuredClone(g.request().koiRoll); assert.equal(calls, 2);
  g.action(g.judge, 'resolve_skill', { requestId: g.request().id, approved: false });
  assert.throws(() => g.action(g.actors[0], 'request_skill', { payload: {} }), /不能重新掷骰/);
  assert.equal(calls, 2); assert.deepEqual(g.request().koiRoll, roll);
});
