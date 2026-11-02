import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createIngestStore } from '../../services/ingest/store.mjs';
import { createRoomConsumer } from '../../services/ingest/room-consumer.mjs';
import { resolveIngestCapture } from '../../lib/ingest-authority.mjs';
import { bindTestBotsFromObservedTags, observedTagsFromIngestStatus } from '../../lib/test-bot-room.mjs';

const startedAt = '2026-11-02T12:52:06Z';
const event = (seq, kind, observedAt, payload = {}, gameRound = null) => ({ seq, kind, observedAt, payload, gameRound,
  phase: gameRound ? 'recruit' : 'unknown', visibility: 'public', evidence: { eventId: `capture:${seq}`, line: seq } });
const game = (seq, at, uuid, other = 'OldOpponent#9999') => [
  event(seq, 'game_started', at),
  event(seq + 1, 'session_context', at, { gameType: 'GT_BATTLEGROUNDS', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 }),
  event(seq + 2, 'identity_observed', at, { gameUuid: uuid, players: [
    { playerId: 1, name: 'Human#1111' }, { playerId: 2, name: other },
  ] }),
];

function fixture(t, { floor = startedAt } = {}) {
  const store = createIngestStore({ sourceFactory: createSourceReducer });
  t.after(() => store.close());
  const room = { id: 'new-room', phase: 'lobby', createdAt: startedAt, roundNumber: 1, revision: 1, current: {},
    betaTest: { enabled: true, started: true }, players: [
      { id: 'human', seat: 1, name: 'Human#1111', accountId: 'account' },
      { id: 'bot', seat: 2, name: '人机1', betaPlaceholderName: '人机1', testBot: true },
    ] };
  const context = { roomId: room.id, roomRound: 1, gameUuid: 'agent-capture', revision: 1,
    players: room.players.map(p => ({ ...p, playerId: p.id })), bindings: { capture: { 1: 'human' } } };
  store.putRoomContext(room.id, context);
  store.putRoomWebState(room.id, { state: 'in_room', roomId: room.id, ...(floor ? { roundStartedAt: floor } : {}) });
  store.createCapture({ captureId: 'capture', accountId: 'account', gameUuid: context.gameUuid, context,
    classification: 'player_primary', sourceContext: { gameUuid: context.gameUuid, localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 } });
  const consumer = createRoomConsumer(store);
  const send = events => store.appendFramesBatch([{ captureId: 'capture',
    frame: { firstSeq: events[0].seq, lastSeq: events.at(-1).seq, events } }]);
  const bind = () => bindTestBotsFromObservedTags(room, observedTagsFromIngestStatus(room, consumer.status(room.id)));
  return { store, room, context, consumer, send, bind };
}

test('lobby capture resolution supplies the room creation boundary before the draw exists', () => {
  const room = { id: 'new-room', phase: 'lobby', createdAt: startedAt, roundNumber: 1, current: {},
    players: [{ id: 'human', seat: 1, name: 'Human#1111', accountId: 'account' }] };
  const resolve = () => resolveIngestCapture({ rooms: { [room.id]: room }, account: { id: 'account', name: 'Human#1111' } });
  assert.equal(resolve().webState.roundStartedAt, startedAt);
  room.current.drawStartedAt = '2026-11-02T12:52:15Z';
  assert.equal(resolve().webState.roundStartedAt, room.current.drawStartedAt);
  room.current.companionAttemptStartedAt = '2026-11-02T13:00:00Z';
  assert.equal(resolve().webState.roundStartedAt, room.current.companionAttemptStartedAt);
});

test('a recent previous game cannot name new-room bots through status or context remapping without uploads', t => {
  const f = fixture(t);
  f.send([...game(1, '2026-11-02T12:47:06Z', 'old-game'), event(4, 'game_ended', '2026-11-02T12:51:00Z', {}, 1)]);
  assert.equal(f.bind(), true, 'only the identity-round placeholder reset changes the room');
  assert.equal(f.room.players[1].name, '人机1');
  assert.deepEqual(f.consumer.status(f.room.id).sources, []);
  assert.equal(f.consumer.accept('capture').reason, 'earlier_game');
  f.consumer.contextChanged(f.room.id);
  assert.equal(f.store.getLatestRuleSnapshotRef(f.room.id), null);
  assert.equal(f.store.readRoomEvents({ cursor: 0, limit: 1000 }).length, 0);
  assert.deepEqual(createRoomConsumer(f.store).status(f.room.id).sources, [], 'a restart applies the same boundary');

  f.send(game(5, '2026-11-02T12:53:00Z', 'new-game', 'NewOpponent#2222'));
  f.consumer.accept('capture');
  assert.equal(f.bind(), true);
  assert.equal(f.room.players[1].name, 'NewOpponent#2222');
  const snapshot = f.store.getLatestRuleSnapshotRef(f.room.id);
  assert.ok(snapshot, 'only the new game creates rule evidence');
  assert.ok(!JSON.stringify(f.store.getRuleSnapshot(snapshot.snapshotId)).includes('OldOpponent#9999'));
});

test('a newly supplied boundary evicts cached old-game names even when the context is unchanged', t => {
  const f = fixture(t, { floor: null });
  f.send(game(1, '2026-11-02T09:27:18Z', 'old-game'));
  assert.equal(f.consumer.status(f.room.id).sources.length, 1, 'legacy boundaryless context was already cached');
  f.store.putRoomWebState(f.room.id, { state: 'in_room', roomId: f.room.id, roundStartedAt: startedAt });
  f.bind();
  assert.equal(f.room.players[1].name, '人机1');
  assert.deepEqual(f.consumer.status(f.room.id).sources, []);
  assert.equal(f.consumer.accept('capture').reason, 'earlier_game');
});

test('same-game reconnection and companion restart retain current-room identities', t => {
  const f = fixture(t);
  f.send(game(1, '2026-11-02T12:53:00Z', 'current-game', 'NewOpponent#2222'));
  f.consumer.accept('capture');
  assert.equal(f.bind(), true);
  assert.equal(f.room.players[1].name, 'NewOpponent#2222');
  f.send([event(4, 'session_interrupted', '2026-11-02T12:54:00Z'), event(5, 'game_started', '2026-11-02T12:54:00Z')]);
  f.consumer.accept('capture');
  assert.ok(observedTagsFromIngestStatus(f.room, f.consumer.status(f.room.id)).includes('NewOpponent#2222'));
  f.send(game(6, '2026-11-02T12:55:00Z', 'current-game', 'NewOpponent#2222'));
  f.consumer.accept('capture');
  assert.equal(f.store.getSourceSummary('capture').game.startedAt, '2026-11-02T12:53:00Z');
  assert.ok(observedTagsFromIngestStatus(f.room, createRoomConsumer(f.store).status(f.room.id)).includes('NewOpponent#2222'));
});
