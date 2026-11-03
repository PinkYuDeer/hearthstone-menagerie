import test from 'node:test';
import assert from 'node:assert/strict';
import { validNativeWarbandPayload, nativeWarbandTribe } from '../../services/ingest/native-warband.mjs';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';
import { applyIngestRoomEvents } from '../../lib/ingest-room-projection.mjs';

const context = { gameUuid: 'native-game', gameType: 'friendly', localRole: 'player',
  localPlayerId: 1, perspectiveOwner: 1, isSpectating: false };
const races = values => values.map(([raceId, count]) => ({ raceId, count }));
const payload = values => ({ gameUuid: 'native-game', players: [{ playerId: 3, races: races(values) }],
  evidence: 'client_native_race_counts', quality: 'supplementary', roundAssociation: 'unknown', autoAdjudication: false });
const event = (seq, values, gameRound = 4) => ({ seq, kind: 'native_warband_summary', gameRound, phase: 'recruit',
  visibility: 'public', observedAt: `2026-11-03T10:00:${String(seq).padStart(2, '0')}Z`,
  evidence: { eventId: `native-capture:${seq}` }, payload: payload(values) });
const roomContext = { roomId: 'native-room', roomRound: 1, revision: 1, gameUuid: 'native-game',
  players: Array.from({ length: 8 }, (_, i) => ({ playerId: `seat-${i + 1}`, gamePlayerId: i + 1, accountId: `account-${i + 1}` })) };

test('native SetRaces retains ALL, ties, empty counters and raw race enums without inventing minion counts', () => {
  for (const [values, expected] of [
    [[[20, 4], [15, 2]], { state: 'single', tribe: 'BEAST', count: 4 }],
    [[[20, 3], [26, 2]], { state: 'single', tribe: 'BEAST', count: 5 }],
    [[[20, 2], [15, 2], [26, 1]], { state: 'mixed', tribe: null }],
    [[[26, 3]], { state: 'mixed', tribe: null }],
    [[[26, 2], [20, 0]], { state: 'mixed', tribe: null }],
    [[[20, 0]], { state: 'unknown', tribe: null }], [[], { state: 'unknown', tribe: null }],
    [[[126, 3]], { state: 'single', tribe: 'ABERRATION', count: 3 }],
  ]) {
    assert.equal(validNativeWarbandPayload(payload(values)), true);
    assert.deepEqual(nativeWarbandTribe(races(values)), expected);
  }
  for (const values of [[[999, 3]], [[0, 3]], [[20, 8]], [[20, -1]], [[20, 1.5]], [[20, 4], [20, 3]], [[20, 7], [26, 1]]])
    assert.equal(validNativeWarbandPayload(payload(values)), false);
  for (const extra of [{ autoAdjudication: true }, { roundAssociation: 'previous' }, { quality: 'complete' },
    { evidence: 'board_derived' }, { minionCount: 7 }, { players: [{ playerId: 3, races: [], cardId: 'SECRET' }] }])
    assert.equal(validNativeWarbandPayload({ ...payload([]), ...extra }), false);
});

test('native summary uses game scope, latest source seq, peer conflict and unknown withdrawal independently of board-derived facts', () => {
  const reducer = createSourceReducer({ captureId: 'native-capture', sourceContext: context, verify: true });
  reducer.applyBatch([event(1, [[20, 4]])]);
  const agg = createRoomAggregator({ context: roomContext });
  const source = () => ({ sourceId: 'source-1', accountId: 'account-1', summary: reducer.getSummary() });
  const room = { id: 'native-room', roundNumber: 1, revision: 100, players: roomContext.players.map(player => ({ id: player.playerId })) };
  const engine = { rooms: { 'native-room': room } }; let cursor = 0;
  const seal = id => {
    const events = agg.seal({ sealId: id, gameRound: 5 }).events.filter(row => row.type === 'fact');
    applyIngestRoomEvents(engine, events.map(row => ({ ...row, cursor: ++cursor })));
    return room.formalCompanion.rosterStatus.players.find(row => row.playerId === 'seat-3');
  };
  agg.updateSource(source()); let row = seal('first');
  assert.deepEqual([row.nativeTribe.state, row.nativeTribe.tribe, row.nativeTribe.sourceRound, row.nativeTribe.observedRound], ['single', 'BEAST', null, 4]);
  assert.equal(row.tribe, undefined); assert.equal(row.tribeRound, undefined);
  const first = row.nativeTribe.firstObservedAt;
  reducer.applyBatch([event(2, [[15, 5]], 5)]); agg.updateSource(source()); row = seal('change');
  assert.equal(row.nativeTribe.tribe, 'DEMON'); assert.equal(row.nativeTribe.firstObservedAt, first);
  assert.equal(row.nativeTribe.changedObservedAt, event(2, []).observedAt);
  assert.equal(row.nativeTribe.observedRound, 5);
  const restored = createSourceReducer({ captureId: 'native-capture', snapshot: reducer.snapshot(), sourceContext: context });
  assert.deepEqual(restored.getSummary().claims, reducer.getSummary().claims);
  const other = createSourceReducer({ captureId: 'other', sourceContext: { ...context, localPlayerId: 2, perspectiveOwner: 2 } });
  other.applyBatch([event(1, [[20, 4]])]);
  agg.updateSource({ sourceId: 'source-2', accountId: 'account-2', summary: other.getSummary() }); row = seal('conflict');
  assert.equal(row.nativeTribe.state, 'conflict'); assert.equal(row.nativeTribe.tribe, null); assert.equal(row.nativeTribe.count, undefined);
  other.applyBatch([event(2, [[15, 5]], 5)]); agg.updateSource({ sourceId: 'source-2', accountId: 'account-2', summary: other.getSummary() });
  row = seal('resolved'); assert.equal(row.nativeTribe.tribe, 'DEMON');
  reducer.applyBatch([event(3, [], 5)]); agg.updateSource(source());
  other.applyBatch([event(3, [], 5)]); agg.updateSource({ sourceId: 'source-2', accountId: 'account-2', summary: other.getSummary() });
  row = seal('unknown'); assert.equal(row.nativeTribe.state, 'unknown'); assert.equal(row.nativeTribe.count, undefined);
});

test('spectators, wrong UUID, unbound subjects and forged authoritative flags cannot produce native public facts', () => {
  for (const [sourceContext, change] of [
    [{ ...context, localRole: 'spectator' }, {}], [{ ...context, isSpectating: true }, {}],
    [{ ...context, perspectiveOwner: 2 }, {}], [context, { gameUuid: 'other-game' }],
    [context, { autoAdjudication: true }], [context, { players: [{ playerId: 99, races: races([[20, 4]]) }] }],
  ]) {
    const reducer = createSourceReducer({ captureId: 'bad-native', sourceContext });
    reducer.applyBatch([{ ...event(1, [[20, 4]]), payload: { ...payload([[20, 4]]), ...change } }]);
    const agg = createRoomAggregator({ context: roomContext });
    agg.updateSource({ sourceId: 'source-bad', accountId: 'account-1', summary: reducer.getSummary() });
    assert.equal(agg.seal({ sealId: 'bad' }).events.some(row => row.key.includes('player.tribe_native')), false);
  }
});

test('physical UUID evidence is event-time scoped, cannot come from native itself, and resets at CREATE_GAME', () => {
  const reducer = createSourceReducer({ captureId: 'capture', sourceContext: { ...context, gameUuid: 'agent-capture' }, verify: true });
  reducer.applyBatch([event(1, [[20, 4]])]);
  assert.equal(reducer.getSummary().claims.some(claim => claim.kind === 'player.tribe_native'), false);
  reducer.applyBatch([{ seq: 2, kind: 'identity_observed', payload: { gameUuid: 'native-game', players: [] } }, event(3, [[20, 4]])]);
  let claims = reducer.getSummary().claims.filter(claim => claim.kind === 'player.tribe_native');
  assert.equal(claims.length, 1); assert.equal(claims[0].sourceSeq, 3);
  reducer.applyBatch([{ seq: 4, kind: 'game_started', gameRound: 1, payload: {} },
    { seq: 5, kind: 'session_context', gameRound: 1, payload: { ...context, gameUuid: 'agent-capture' } }, event(6, [[20, 4]], 1)]);
  claims = reducer.getSummary().claims.filter(claim => claim.kind === 'player.tribe_native');
  assert.deepEqual(claims, [], 'the previous physical UUID is unavailable in a new game until independently observed');
});

test('retrospective spectator correction and identity remapping withdraw the old native seat without inventing a read', () => {
  for (const mode of ['spectator', 'identity']) {
    const reducer = createSourceReducer({ captureId: 'native-capture', sourceContext: context });
    reducer.applyBatch([event(1, [[20, 4]])]);
    const agg = createRoomAggregator({ context: roomContext });
    const source = () => ({ sourceId: 'source-1', accountId: 'account-1', summary: reducer.getSummary() });
    const room = { id: 'native-room', roundNumber: 1, revision: 100, players: roomContext.players.map(player => ({ id: player.playerId })) };
    const engine = { rooms: { 'native-room': room } }; let cursor = 0;
    const seal = id => {
      const events = agg.seal({ sealId: id, gameRound: 4 }).events.filter(row => row.type === 'fact');
      applyIngestRoomEvents(engine, events.map(row => ({ ...row, cursor: ++cursor })));
      return events;
    };
    const seat = id => room.formalCompanion.rosterStatus.players.find(row => row.playerId === id);
    agg.updateSource(source()); seal('initial');
    assert.equal(seat('seat-3').nativeTribe.tribe, 'BEAST');
    if (mode === 'spectator') {
      reducer.applyBatch([{ seq: 2, kind: 'session_context', payload: { localRole: 'spectator', appliesFromSeq: 1 } }]);
      assert.equal(reducer.getSummary().claims.some(claim => claim.kind === 'player.tribe_native'), false);
      agg.updateSource(source());
    } else {
      agg.updateContext({ ...roomContext, revision: 2, bindings: { 'source-1': { 3: 'seat-4' } } });
    }
    const changes = seal('corrected');
    assert.equal(seat('seat-3').nativeTribe.state, 'unknown');
    assert.equal(seat('seat-3').nativeTribe.tribe, null);
    assert.equal(seat('seat-3').nativeTribe.observedAt, event(1, []).observedAt);
    assert.equal(changes.find(row => row.key.endsWith('/player.tribe_native/seat-3')).evidence.length, 0);
    if (mode === 'identity') assert.equal(seat('seat-4').nativeTribe.tribe, 'BEAST');
    assert.equal(seal('idle').some(row => row.key.includes('player.tribe_native')), false);
  }
});
