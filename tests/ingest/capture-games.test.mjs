import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createIngestStore } from '../../services/ingest/store.mjs';
import { createRoomConsumer } from '../../services/ingest/room-consumer.mjs';
import { resolveIngestCapture } from '../../lib/ingest-authority.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const event = (seq, kind, round, payload, observedAt = '2026-10-31T07:00:00Z') => ({ seq, kind, gameRound: round,
  phase: 'recruit', payload, observedAt, visibility: 'public', evidence: { eventId: `source:${seq}`, line: seq } });
const snapshot = (seq, round, health) => event(seq, 'player_snapshot', round, { players: [{ playerId: 1, health }] });
const identity = (seq, name, gameUuid) => event(seq, 'identity_observed', null, { gameUuid, players: [{ playerId: 1, name }] });
// One companion capture spans every game it sees.
const earlier = [
  event(1, 'game_started', null, {}, '2026-10-28T13:43:00Z'),
  identity(2, 'Earlier#1111', 'game-earlier'),
  snapshot(3, 1, 30),
  event(4, 'round_changed', 2, { round: 2 }),
  snapshot(5, 2, 12),
  event(6, 'game_ended', 2, { players: [] }),
];
const current = [
  event(7, 'game_started', null, {}, '2026-10-31T07:01:00Z'),
  identity(8, 'Current#2222', 'game-current'),
  snapshot(9, 1, 40),
];
const reconnect = [event(10, 'session_interrupted', 1, {}), event(11, 'game_started', null, {}), snapshot(12, 2, 35)];
// A restarted companion opens a new session in the same Hearthstone game.
const restart = [event(13, 'game_started', null, {}), identity(14, 'Current#2222', 'game-current')];
const health = (summary, round) => summary.rounds[round]?.claims.find(claim => claim.kind === 'player.health_observed')?.value;

for (const persistent of [false, true]) test(`a capture summarizes only its current game; reconnects and restarts keep it (${persistent ? 'indexed' : 'in memory'})`, () => {
  const durable = [];
  const loadRoundEvents = persistent ? round => durable.filter(e => (e.gameRound ?? 0) === round) : undefined;
  const source = createSourceReducer({ captureId: 'capture', loadRoundEvents, verify: true });
  const apply = events => { durable.push(...events); source.applyBatch(events); return source.getSummary(); };
  let summary = apply(earlier);
  assert.equal(health(summary, 2), 12);
  summary = apply(current);
  assert.deepEqual(summary.game, { startSeq: 7, uuid: 'game-current', startedAt: '2026-10-31T07:01:00Z', gameType: null });
  assert.equal(summary.rounds[2], undefined, 'the earlier game\'s rounds are gone');
  assert.equal(health(summary, 1), 40);
  assert.deepEqual(Object.values(summary.identities).map(player => player.fullBattleTag), ['Current#2222']);
  summary = apply(reconnect);
  assert.equal(summary.game.startSeq, 7, 'a reconnect continues the game');
  assert.equal(health(summary, 2), 35);
  summary = apply(restart.slice(0, 1));
  assert.equal(summary.game.startSeq, 13, 'an unknown new session first looks like a new game');
  const resumed = createSourceReducer({ captureId: 'capture', loadRoundEvents, snapshot: source.snapshot(), verify: true });
  for (const reducer of [source, resumed]) {
    reducer.applyBatch(restart.slice(1));
    summary = reducer.getSummary();
    assert.equal(summary.game.startSeq, 7, 'the same Hearthstone game rejoins its earlier rounds');
    assert.equal(health(summary, 1), 40);
    assert.equal(health(summary, 2), 35);
  }
});

test('a room skips a source whose current game began before the round, then takes its next game', async t => {
  const parent = workPath('tmp', 'tests', 'capture-games');
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'room-'));
  const store = createIngestStore({ path: join(directory, 'ingest.sqlite'), sourceFactory: createSourceReducer, reducerVersion: 'games-test' });
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  const consumer = createRoomConsumer(store);
  store.setFrameHooks({ afterAppend: id => consumer.accept(id), onRollback: ids => consumer.invalidate(ids) });
  const roomId = 'room-games', gameUuid = 'agent-capture';
  const context = { roomId, roomRound: 1, gameUuid, revision: 1, active: true, bindings: { capture: { 1: 'seat-1' } },
    players: [{ playerId: 'seat-1', gamePlayerId: 1, accountId: 'account-1', fullBattleTag: 'Current#2222' }] };
  store.putRoomContext(roomId, context);
  store.putRoomWebState(roomId, { state: 'in_room', roomId, roundStartedAt: '2026-10-31T06:56:19Z' });
  store.createCapture({ captureId: 'capture', accountId: 'account-1', gameUuid, context, classification: 'player_primary',
    sourceContext: { gameUuid, gameType: 'normal', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 } });
  const send = events => store.appendFramesBatch([{ captureId: 'capture',
    frame: { firstSeq: events[0].seq, lastSeq: events.at(-1).seq, events } }]);
  // A backlog from three days earlier arrives first: none of it reaches the room.
  send(earlier);
  assert.equal(consumer.accept('capture').reason, 'earlier_game');
  assert.equal(store.readRoomEvents({ cursor: 0, limit: 1000 }).length, 0);
  // A new physical game must confirm its own role instead of borrowing the
  // previous game's seeded player context.
  send([...current.slice(0, 2), event(9, 'session_context', null,
    { gameUuid, gameType: 'normal', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 }), snapshot(10, 1, 40)]);
  const values = store.readRoomEvents({ cursor: 0, limit: 1000 }).filter(item => item.type !== 'review').map(item => item.value);
  assert(values.includes(40), 'the game started after the round reaches the room');
  assert(!values.includes(12) && !values.includes(30), 'nothing of the earlier game reaches the room');
});

test('the website tells ingest when the round (or a beta restart attempt) began', () => {
  const account = { id: 'account-1', name: 'Current#2222' };
  const room = current => ({ id: 'room-1', phase: 'playing', roundNumber: 1, revision: 3, current,
    players: [{ id: 'p1', seat: 1, name: account.name, membership: 'active' }] });
  const resolve = value => resolveIngestCapture({ rooms: { a: room(value) }, account, capture: { captureId: 'c' } }).webState.roundStartedAt;
  assert.equal(resolve({ drawStartedAt: '2026-10-31T06:56:19Z' }), '2026-10-31T06:56:19Z');
  assert.equal(resolve({ drawStartedAt: '2026-10-31T06:56:19Z', companionAttemptStartedAt: '2026-10-31T07:30:00Z' }), '2026-10-31T07:30:00Z');
  assert.equal(resolve({}), undefined);
});

test('only Battlegrounds enters a room: a ranked match played while waiting stays out', async t => {
  const parent = workPath('tmp', 'tests', 'capture-games');
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'mode-'));
  const store = createIngestStore({ path: join(directory, 'ingest.sqlite'), sourceFactory: createSourceReducer, reducerVersion: 'games-test' });
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  const consumer = createRoomConsumer(store);
  store.setFrameHooks({ afterAppend: id => consumer.accept(id), onRollback: ids => consumer.invalidate(ids) });
  const roomId = 'room-mode', gameUuid = 'agent-capture';
  const context = { roomId, roomRound: 1, gameUuid, revision: 1, active: true, bindings: { capture: { 1: 'seat-1' } },
    players: [{ playerId: 'seat-1', gamePlayerId: 1, accountId: 'account-1', fullBattleTag: 'Current#2222' }] };
  store.putRoomContext(roomId, context);
  store.putRoomWebState(roomId, { state: 'in_room', roomId, roundStartedAt: '2026-10-31T06:56:19Z' });
  store.createCapture({ captureId: 'capture', accountId: 'account-1', gameUuid, context, classification: 'player_primary',
    sourceContext: { gameUuid, localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 } });
  const send = events => store.appendFramesBatch([{ captureId: 'capture', frame: { firstSeq: events[0].seq, lastSeq: events.at(-1).seq, events } }]);
  const type = (seq, gameType) => event(seq, 'session_context', null, { gameType, localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 });
  const values = () => store.readRoomEvents({ cursor: 0, limit: 1000 }).filter(item => item.type !== 'review').map(item => item.value);
  send([event(1, 'game_started', null, {}, '2026-10-31T07:26:43Z'), snapshot(2, 1, 30)]);
  assert.equal(consumer.accept('capture').reason, undefined, 'a source that never reports game types is not held back');
  send([type(3, 'GT_RANKED'), snapshot(4, 2, 21)]);
  assert.equal(consumer.accept('capture').reason, 'not_battlegrounds');
  assert(!values().includes(21), 'the ranked match never reaches the room');
  send([event(5, 'game_started', null, {}, '2026-10-31T07:40:00Z'), snapshot(6, 2, 39)]);
  assert.equal(consumer.accept('capture').reason, 'not_battlegrounds', 'a new game waits until it reports its type');
  assert(!values().includes(39));
  send([type(7, 'GT_BATTLEGROUNDS'), snapshot(8, 3, 37)]);
  assert(values().includes(37), 'the Battlegrounds game enters once its type is known');
});
