import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';
import { applyIngestRoomEvents } from '../../lib/ingest-room-projection.mjs';

const context = () => ({ roomId: 'end-room', roomRound: 1, gameUuid: 'end-game', revision: 1,
  players: [1, 2].map(id => ({ playerId: `seat-${id}`, gamePlayerId: id, accountId: `account-${id}` })) });
const sourceContext = { gameUuid: 'end-game', gameType: 'friendly', localRole: 'player',
  localPlayerId: 1, perspectiveOwner: 1 };
const event = (seq, kind, payload, extra = {}) => ({ seq, kind, gameRound: 10, phase: 'complete',
  observedAt: `2026-10-28T01:10:${String(seq).padStart(2, '0')}Z`, visibility: 'public',
  payload, evidence: { eventId: `end-capture:${seq}`, line: seq }, ...extra });
function pipeline(events, scoped = sourceContext, accountId = 'account-1') {
  const reducer = createSourceReducer({ captureId: 'end-capture', sourceContext: scoped });
  reducer.applyBatch(events);
  const aggregator = createRoomAggregator({ context: context() });
  aggregator.updateSource({ sourceId: 'end-source', accountId, summary: reducer.getSummary() });
  const sealed = aggregator.seal({ sealId: 'ended', gameRound: 10, final: true });
  return { reducer, aggregator, sealed };
}
const previewFacts = sealed => sealed.events.filter(value => value.type === 'fact'
  && ['/game.ended/', '/player.ended/'].some(kind => value.key.includes(kind)));
function website() {
  const room = { id: 'end-room', roundNumber: 1, revision: 20, phase: 'playing',
    players: [1, 2].map(id => ({ id: `seat-${id}`, seat: id })) };
  return { room, engine: { rooms: { 'end-room': room }, applyCompanionAction() {
    assert.fail('display termination must not apply a ranking or settle a room');
  } }, cursor: 0 };
}
function apply(target, events) {
  applyIngestRoomEvents(target.engine, events.map(value => ({ ...value, cursor: ++target.cursor })));
}
function fact(kind, gameRound, value, at) {
  return { roomId: 'end-room', roomRev: 1, contextRevision: 1, eventId: `${kind}:${gameRound}:${at}`,
    sealId: 'fact-seal', key: ['end-room', 1, 'end-game', gameRound ?? 'game', kind, 'seat-1']
      .map(encodeURIComponent).join('/'), value, evidence: at ? [{ observedAt: at }] : [] };
}

test('an authenticated local game-ended boundary reaches the website without a complete placement proof', () => {
  const { aggregator, sealed } = pipeline([event(1, 'game_ended', { players: [{ playerId: 1, health: 0 }] })]);
  const events = previewFacts(sealed);
  assert.equal(events.length, 1);
  assert.equal(aggregator.finalPlacementProof().complete, false);
  assert.deepEqual(events[0].value, { ended: true });
  const target = website();
  apply(target, [fact('player.health_observed', 10, 3, '2026-10-28T01:09:00Z'), ...events]);
  assert.deepEqual(target.room.formalCompanion.gameOver, {
    at: '2026-10-28T01:10:01Z', localPlayerId: 'seat-1' });
  assert.equal(target.room.formalCompanion.rosterStatus.gameRound, 10, 'the final observed round stays historical');
  assert.equal(target.room.phase, 'playing', 'display termination is independent of website settlement');
});

test('a proven local outcome shows its final placement and game-over while other known final ranks remain separate', () => {
  const { sealed } = pipeline([event(1, 'player_outcome', { playerId: 1, placementStatus: 'final',
    placement: 3, finalPlacement: 3, eliminated: true, evidence: ['stable_outcome_boundary:game_end'] })]);
  const target = website(); apply(target, previewFacts(sealed));
  assert.deepEqual(target.room.formalCompanion.gameOver, {
    at: '2026-10-28T01:10:01Z', localPlayerId: 'seat-1', placement: 3 });
  assert.deepEqual(target.room.formalCompanion.rosterStatus.players[0], {
    playerId: 'seat-1', gameRank: 3, eliminated: true });
  assert.equal(target.room.formalCompanion.rosterStatus.players[1].gameRank, null);
});

test('terminal playstate can stop the local clock but its provisional leaderboard cannot fill a final rank', () => {
  const first = pipeline([event(1, 'player_outcome', { playerId: 1,
    placementStatus: 'leaderboard_with_terminal_playstate', placement: 3, playState: 'LOST' })]);
  const target = website(); apply(target, previewFacts(first.sealed));
  assert.deepEqual(target.room.formalCompanion.gameOver, { at: '2026-10-28T01:10:01Z', localPlayerId: 'seat-1' });
  assert.equal(target.room.formalCompanion.rosterStatus.players[0].gameRank, null);
  first.reducer.applyBatch([event(2, 'player_outcome', { playerId: 1,
    placementStatus: 'final', finalPlacement: 5, evidence: ['stable_outcome_boundary:game_end'] })]);
  first.aggregator.updateSource({ sourceId: 'end-source', accountId: 'account-1', summary: first.reducer.getSummary() });
  const confirmed = first.aggregator.seal({ sealId: 'final-placement', gameRound: 10, final: true });
  const previews = previewFacts(confirmed);
  assert.equal(previews.length, 1);
  assert(!confirmed.events.some(value => value.type === 'review' && value.key.includes('/player.ended/')));
  apply(target, previews);
  assert.deepEqual(target.room.formalCompanion.gameOver, {
    at: '2026-10-28T01:10:01Z', localPlayerId: 'seat-1', placement: 5 });
  assert.equal(target.room.formalCompanion.rosterStatus.players[0].gameRank, 5);
});

test('dynamic leaderboard, unknown timestamps and another player outcome cannot declare the local game over', () => {
  for (const events of [
    [event(1, 'player_outcome', { playerId: 1, placementStatus: 'observed_leaderboard', placement: 3,
      final: true, finalPlacement: 3, playState: 'LOST', terminalEvidence: 'legacy' })],
    [event(1, 'game_ended', { players: [] }, { observedAt: null })],
    [event(1, 'player_outcome', { playerId: 2, placementStatus: 'final', finalPlacement: 8 })],
  ]) assert.deepEqual(previewFacts(pipeline(events).sealed), []);
});

test('spectator termination, a different paired account and unbound local identities cannot end a player game', () => {
  for (const [scoped, accountId] of [
    [{ ...sourceContext, localRole: 'spectator' }, 'account-1'],
    [sourceContext, 'account-2'],
    [{ ...sourceContext, localPlayerId: 99 }, 'account-1'],
  ]) assert.deepEqual(previewFacts(pipeline([event(1, 'game_ended', { players: [] })], scoped, accountId).sealed), []);
});

test('an eliminated local player may finish after observing a different player without attributing that player as local', () => {
  const scoped = { ...sourceContext, localRole: 'player_eliminated_watching', perspectiveOwner: 2 };
  const { sealed } = pipeline([event(1, 'game_ended', { players: [] })], scoped);
  assert.equal(previewFacts(sealed).length, 1);
  const target = website(); apply(target, previewFacts(sealed));
  assert.equal(target.room.formalCompanion.gameOver.localPlayerId, 'seat-1');
});

test('round observation time is the earliest proven time for the greatest round and survives late older facts', () => {
  const target = website();
  apply(target, [fact('player.health_observed', 5, 30, '2026-10-28T01:05:10Z'),
    fact('player.armor', 5, 3, '2026-10-28T01:05:20Z')]);
  assert.equal(target.room.formalCompanion.rosterStatus.observedAt, '2026-10-28T01:05:10Z');
  apply(target, [fact('player.health_observed', 6, 25, '2026-10-28T01:06:10Z'),
    fact('player.armor', 6, 1, '2026-10-28T01:06:00Z'),
    fact('player.armor', 2, 5, '2026-10-28T01:02:00Z')]);
  assert.equal(target.room.formalCompanion.rosterStatus.gameRound, 6);
  assert.equal(target.room.formalCompanion.rosterStatus.observedAt, '2026-10-28T01:06:00Z');
  assert.equal(target.room.formalCompanion.rosterStatus.players[0].armor, 5, 'deferred health/loadout ordering is unchanged');
});

test('source restoration retains terminal evidence and old website rounds cannot terminate the new round', () => {
  const first = pipeline([event(1, 'game_ended', { players: [] })]);
  const restored = createSourceReducer({ captureId: 'end-capture', sourceContext,
    snapshot: first.reducer.snapshot() });
  const aggregator = createRoomAggregator({ context: context() });
  aggregator.updateSource({ sourceId: 'end-source', accountId: 'account-1', summary: restored.getSummary() });
  assert.deepEqual(previewFacts(aggregator.seal({ sealId: 'ended', gameRound: 10, final: true })),
    previewFacts(first.sealed));
  const target = website(); target.room.roundNumber = 2; apply(target, previewFacts(first.sealed));
  assert.equal(target.room.formalCompanion, undefined);
});

test('same terminal outcome observed again does not create a time-only review or reset game-over time', () => {
  const first = pipeline([event(1, 'player_outcome', { playerId: 1, placementStatus: 'final', finalPlacement: 3 })]);
  first.reducer.applyBatch([event(2, 'player_outcome', { playerId: 1, placementStatus: 'final', finalPlacement: 3 })]);
  first.aggregator.updateSource({ sourceId: 'end-source', accountId: 'account-1', summary: first.reducer.getSummary() });
  const again = first.aggregator.seal({ sealId: 'ended-again', gameRound: 10, final: true });
  assert(!again.events.some(value => value.key.includes('/player.ended/')));
  const target = website(); apply(target, previewFacts(first.sealed)); apply(target, previewFacts(again));
  assert.equal(target.room.formalCompanion.gameOver.at, '2026-10-28T01:10:01Z');
});

test('a review cannot advance the live round and malformed terminal preview values cannot end a game', () => {
  const target = website(); apply(target, [fact('player.armor', 2, 3, '2026-10-28T01:02:00Z')]);
  const review = fact('player.armor', 9, { reason: 'source_conflict' }, '2026-10-28T01:09:00Z');
  review.key = `review/${review.key}`;
  apply(target, [review, fact('player.ended', null, { placement: 0 }, '2026-10-28T01:10:00Z'),
    fact('game.ended', null, { ended: false }, '2026-10-28T01:10:00Z')]);
  assert.equal(target.room.formalCompanion.rosterStatus.gameRound, 2);
  assert.equal(target.room.formalCompanion.rosterStatus.observedAt, '2026-10-28T01:02:00Z');
  assert.equal(target.room.formalCompanion.gameOver, undefined);
});

test('an earlier game-ended boundary keeps a proven placement only for the same local player', () => {
  const target = website();
  apply(target, [fact('player.ended', null, { ended: true, placement: 4 }, '2026-10-28T01:10:00Z'),
    fact('game.ended', null, { ended: true }, '2026-10-28T01:09:00Z')]);
  assert.deepEqual(target.room.formalCompanion.gameOver, {
    at: '2026-10-28T01:09:00Z', localPlayerId: 'seat-1', placement: 4 });
  const otherPlayer = fact('game.ended', null, { ended: true }, '2026-10-28T01:08:00Z');
  otherPlayer.key = otherPlayer.key.replace('/seat-1', '/seat-2');
  apply(target, [otherPlayer]);
  assert.deepEqual(target.room.formalCompanion.gameOver, { at: '2026-10-28T01:08:00Z', localPlayerId: 'seat-2' });
  assert.equal(target.room.formalCompanion.rosterStatus.players[0].gameRank, 4);
});

test('a local concession ends the local game and registers its worst open place and round on the website', () => {
  // Hearthstone writes no final state to Power.log for a mid-game concession;
  // the companion reports it from the network log as a conceded final outcome.
  const conceded = { playerId: 1, playState: 'CONCEDED', eliminated: true, placement: 8, finalPlacement: 8,
    placementStatus: 'final', eliminationRound: 5,
    evidence: ['game_net_log:player_conceded', 'complete_eight_player_roster_worst_open_place'] };
  const { sealed } = pipeline([event(1, 'player_outcome', conceded, { gameRound: 5, phase: 'recruit' }),
    event(2, 'game_ended', { players: [], reason: 'local_concession' }, { gameRound: 5, phase: 'complete' })]);
  const facts = sealed.events.filter(value => value.type === 'fact');
  const valueOf = kind => facts.find(value => value.key.includes(`/${kind}/`))?.value;
  assert.equal(valueOf('placement.final'), 8);
  assert.equal(valueOf('elimination.round'), 5);
  assert.deepEqual(valueOf('game.ended'), { ended: true });
  const room = { id: 'end-room', roundNumber: 1, revision: 20, phase: 'playing',
    players: [1, 2].map(id => ({ id: `seat-${id}`, seat: id })), current: { rankings: Array(8).fill(null), eliminationRounds: {} } };
  const actions = [];
  const engine = { rooms: { 'end-room': room }, getPrivateRoom: () => room,
    applyCompanionAction(roomId, action) { actions.push(action); } };
  let cursor = 0;
  applyIngestRoomEvents(engine, sealed.events.map(value => ({ ...value, cursor: ++cursor })));
  assert.deepEqual(actions.filter(action => ['rank', 'set_elimination_round'].includes(action.type)), [
    { type: 'rank', playerId: 'seat-1', rank: 8 },
    { type: 'set_elimination_round', playerId: 'seat-1', gameRound: 5 },
  ]);
});
