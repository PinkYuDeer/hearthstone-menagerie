import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';
import { applyIngestRoomEvents, roundStartRanking } from '../../lib/ingest-room-projection.mjs';

const ids = Array.from({ length: 8 }, (_, index) => index + 1);
const context = { gameUuid: 'board-game', gameType: 'friendly', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 };
const roomContext = () => ({ roomId: 'board-room', roomRound: 1, gameUuid: 'board-game', revision: 1,
  players: ids.map(id => ({ playerId: `p${id}`, gamePlayerId: id, accountId: `a${id}` })) });
const event = (seq, round, payload, extra = {}) => ({ seq, kind: 'player_snapshot', gameRound: round,
  phase: 'recruit', visibility: 'public', observedAt: `2026-11-01T01:00:${String(seq).padStart(2, '0')}Z`,
  payload, evidence: { eventId: `board:${seq}` }, ...extra });
const source = (reducer, sourceId = 's1', accountId = 'a1') => ({ sourceId, accountId, summary: reducer.getSummary() });
function fixture() {
  const room = { id: 'board-room', roundNumber: 1, revision: 1, phase: 'playing',
    players: ids.map(id => ({ id: `p${id}`, seat: id, name: `榜位选手${id}` })),
    current: { rulesVersion: '1013', rankings: Array(8).fill(null), eliminationRounds: {}, skills: [] } };
  return { room, engine: { rooms: { 'board-room': room } }, cursor: 0 };
}
function apply(target, sealed) {
  applyIngestRoomEvents(target.engine, sealed.events.filter(item => item.type === 'fact')
    .map(item => ({ ...item, cursor: ++target.cursor })));
}
const row = (target, id) => target.room.formalCompanion?.rosterStatus.players.find(item => item.playerId === `p${id}`);
const board = places => places.map((leaderboardPlace, index) => ({ playerId: index + 1, leaderboardPlace,
  placement: leaderboardPlace, health: 30, armor: 5 }));
const runtime = {};
runInNewContext(readFileSync(new URL('../../dist/js/formal-companion.js', import.meta.url), 'utf8'), runtime);
const order = room => [...runtime.ZooFormalCompanion.rosterStatusMarkup({ ...room,
  formalCompanion: { ...room.formalCompanion, enabled: true } }, { isJudge: true })
  .matchAll(/<li class="formal-roster-player[^"]*" data-player="([^"]+)"/g)].map(match => match[1]);

test('current observed board reaches the website at hero selection and updates immediately without changing round-start rules', () => {
  const reducer = createSourceReducer({ captureId: 'board-capture', sourceContext: context });
  const aggregator = createRoomAggregator({ context: roomContext() }), target = fixture();
  reducer.applyBatch([event(1, 0, { boundary: 'intra_round_change', players: board([2, 1, 3, 4, 5, 6, 7, 8]) }, { phase: 'hero_select' })]);
  aggregator.updateSource(source(reducer)); apply(target, aggregator.seal({ sealId: 'heroes', gameRound: 0 }));
  assert.equal(row(target, 1).leaderboardPlace, 2); assert.equal(row(target, 1).leaderboardPlaceRound, 0);
  assert.equal(target.room.formalCompanion.roundStartPlaces, undefined);
  assert.deepEqual(order(target.room), ['p2', 'p1', ...ids.slice(2).map(id => `p${id}`)]);

  reducer.applyBatch([event(2, 3, { boundary: 'round_start', players: board([2, 1, 3, 4, 5, 6, 7, 8]) })]);
  aggregator.updateSource(source(reducer)); apply(target, aggregator.seal({ sealId: 'start-3', gameRound: 3 }));
  const opening = structuredClone(target.room.formalCompanion.roundStartPlaces);
  assert.equal(row(target, 1).place, 2); assert.equal(row(target, 1).placeRound, 3);
  assert.equal(roundStartRanking(target.room, 3)[0].playerId, 'p2');

  reducer.applyBatch([event(3, 3, { boundary: 'intra_round_change', players: board([1, 2, 3, 4, 5, 6, 7, 8]) })]);
  aggregator.updateSource(source(reducer));
  const changed = aggregator.seal({ sealId: 'live-3', gameRound: 3 });
  assert(!changed.events.some(item => item.type === 'review'));
  assert(changed.events.some(item => item.type === 'fact' && item.key.includes('/player.leaderboard_current/')));
  apply(target, changed);
  assert.deepEqual(order(target.room), ids.map(id => `p${id}`));
  assert.equal(row(target, 1).leaderboardPlace, 1);
  assert.equal(row(target, 1).place, 2);
  assert.deepEqual(target.room.formalCompanion.roundStartPlaces, opening);
  assert.equal(roundStartRanking(target.room, 3)[0].playerId, 'p2', 'Viper/God still consume the opening board');
  assert.equal(row(target, 1).gameRank, null); assert.equal(row(target, 1).eliminated, false);

  reducer.applyBatch([event(4, 3, { playerId: 1, after: { leaderboardPlace: 2 } }, { kind: 'player_changed' }),
    event(5, 3, { playerId: 2, after: { leaderboardPlace: 1 } }, { kind: 'player_changed' })]);
  aggregator.updateSource(source(reducer)); apply(target, aggregator.seal({ sealId: 'patch-3', gameRound: 3 }));
  assert.deepEqual(order(target.room), ['p2', 'p1', ...ids.slice(2).map(id => `p${id}`)]);
  assert.deepEqual(target.room.formalCompanion.roundStartPlaces, opening, 'field-change patches only update the display board');
});

test('a late older-round display update cannot replace the current-round board or its rules snapshot', () => {
  const reducer = createSourceReducer({ captureId: 'board-capture', sourceContext: context });
  const aggregator = createRoomAggregator({ context: roomContext() }), target = fixture();
  reducer.applyBatch([event(1, 3, { boundary: 'round_start', players: board([1, 2, 3, 4, 5, 6, 7, 8]) }),
    event(2, 4, { boundary: 'round_start', players: board([2, 1, 3, 4, 5, 6, 7, 8]) })]);
  aggregator.updateSource(source(reducer)); apply(target, aggregator.seal({ sealId: 'round-4', gameRound: 4 }));
  reducer.applyBatch([event(3, 3, { boundary: 'intra_round_change', players: [{ playerId: 1, leaderboardPlace: 8 }] })]);
  aggregator.updateSource(source(reducer)); apply(target, aggregator.seal({ sealId: 'late-3', gameRound: 4 }));
  assert.equal(row(target, 1).leaderboardPlace, 2); assert.equal(row(target, 1).leaderboardPlaceRound, 4);
  assert.equal(row(target, 1).place, 2); assert.equal(row(target, 1).placeRound, 4);
  assert.deepEqual(order(target.room), ['p2', 'p1', ...ids.slice(2).map(id => `p${id}`)]);
});

test('current display board keeps public-source ownership, privacy and conflict restrictions', () => {
  const reducer = createSourceReducer({ captureId: 'board-capture', sourceContext: context });
  const aggregator = createRoomAggregator({ context: roomContext() }), target = fixture();
  reducer.applyBatch([event(1, 5, { players: [{ playerId: 2, leaderboardPlace: 1 }] }),
    event(2, 5, { players: [{ playerId: 3, leaderboardPlace: 2 }] }, { visibility: 'owner_private', evidence: { ownerPlayerId: 1 } }),
    event(3, 5, { players: [{ playerId: 99, leaderboardPlace: 3 }, { playerId: 4, leaderboardPlace: 0 },
      { playerId: 5, leaderboardPlace: 9 }, { playerId: 6, leaderboardPlace: '4' }] })]);
  aggregator.updateSource(source(reducer)); apply(target, aggregator.seal({ sealId: 'public-5', gameRound: 5 }));
  assert.equal(row(target, 2).leaderboardPlace, 1, 'one bound source may report another player’s public board position');
  for (const id of [1, 3, 4, 5, 6, 7, 8]) assert.equal(row(target, id).leaderboardPlace, undefined);
  assert.equal(target.room.formalCompanion.rosterStatus.players.length, 8);

  const wrongAccount = createSourceReducer({ captureId: 'wrong-account', sourceContext: context });
  wrongAccount.applyBatch([event(1, 5, { players: [{ playerId: 7, leaderboardPlace: 1 }] })]);
  aggregator.updateSource(source(wrongAccount, 'bad', 'not-a-room-account'));
  const denied = aggregator.seal({ sealId: 'untrusted-5', gameRound: 5 });
  assert(!denied.events.some(item => item.type === 'fact' && item.key.includes('/player.leaderboard_current/')));

  const other = createSourceReducer({ captureId: 'other-capture', sourceContext: { ...context, localPlayerId: 2, perspectiveOwner: 2 } });
  other.applyBatch([event(1, 5, { players: [{ playerId: 2, leaderboardPlace: 2 }] })]);
  aggregator.updateSource(source(other, 's2', 'a2'));
  const primary = aggregator.seal({ sealId: 'primary-5', gameRound: 5 });
  assert(!primary.events.some(item => item.type === 'review'));
  apply(target, primary);
  assert.equal(row(target, 2).leaderboardPlace, 2, 'the own source supersedes another player’s public display observation');
  const peer = createSourceReducer({ captureId: 'same-level-capture', sourceContext: { ...context, localPlayerId: 2, perspectiveOwner: 2 } });
  peer.applyBatch([event(1, 5, { players: [{ playerId: 2, leaderboardPlace: 3 }] })]);
  aggregator.updateSource(source(peer, 'peer2', 'a2'));
  const conflict = aggregator.seal({ sealId: 'disputed-5', gameRound: 5 });
  assert(conflict.events.some(item => item.type === 'review' && item.key.includes('/player.leaderboard_current/')
    && item.value.reason === 'source_conflict'));
  apply(target, conflict);
  assert.equal(row(target, 2).leaderboardPlace, 2, 'a conflicting source at the same authority does not silently replace the accepted position');
});
