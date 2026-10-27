import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createIngestStore } from '../../services/ingest/store.mjs';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomConsumer } from '../../services/ingest/room-consumer.mjs';

const work = resolve(process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work');
const roomId = 'restart-room', gameUuid = 'restart-game';
const players = [1, 2].map(seat => ({ playerId: `seat-${seat}`, gamePlayerId: seat, accountId: `account-${seat}`,
  fullBattleTag: `Anonymous${seat}#0000` }));
const context = { roomId, roomRound: 1, gameUuid, revision: 1, active: true, players,
  bindings: { 'capture-1': { 1: 'seat-1' }, 'capture-2': { 2: 'seat-2' } } };
const event = (captureId, seq, kind, gameRound, payload, phase = 'recruit') => ({ seq, kind, gameRound, phase,
  visibility: 'public', payload, evidence: { eventId: `${captureId}:${seq}` } });
// Two sources observe both players; capture-2 disagrees about seat-1's health in round 2.
function frames() {
  const list = [];
  for (const [index, captureId] of ['capture-1', 'capture-2'].entries()) {
    const seat = index + 1;
    const rows = [
      event(captureId, 1, 'session_context', 1, { gameUuid, gameType: 'normal', localRole: 'player', localPlayerId: seat, perspectiveOwner: seat }),
      event(captureId, 2, 'player_snapshot', 1, { players: [{ playerId: 1, name: 'Alpha#1111', health: 30 }, { playerId: 2, name: 'Beta#2222', health: 30 }] }),
      event(captureId, 3, 'round_changed', 2, { round: 2 }),
      event(captureId, 4, 'player_snapshot', 2, { players: [{ playerId: 1, health: seat === 1 ? 25 : 24 }, { playerId: 2, health: 28 }] }),
      event(captureId, 5, 'round_changed', 3, { round: 3 }),
      event(captureId, 6, 'player_snapshot', 3, { players: [{ playerId: 1, health: 20 }, { playerId: 2, health: 22 }] }),
    ];
    rows.forEach((row, offset) => list.push({ order: offset * 2 + index, captureId, frame: { firstSeq: row.seq, lastSeq: row.seq, events: [row] } }));
  }
  return list.sort((a, b) => a.order - b.order);
}
function open(path) {
  const store = createIngestStore({ path, sourceFactory: createSourceReducer, reducerVersion: 'restart-test' });
  return { store, consumer: createRoomConsumer(store) };
}
function prepare(store) {
  store.putRoomContext(roomId, context);
  for (const [index, captureId] of ['capture-1', 'capture-2'].entries()) store.createCapture({ captureId,
    accountId: `account-${index + 1}`, gameUuid, context, classification: 'player_primary',
    sourceContext: { gameUuid, gameType: 'normal', localRole: 'player', localPlayerId: index + 1, perspectiveOwner: index + 1 } });
}
const comparable = store => store.readRoomEvents({ cursor: 0, limit: 1000 })
  .map(({ cursor, ...value }) => value);

test('a restarted room consumer rebuilt from room_events emits exactly the uninterrupted events', async t => {
  const directory = await mkdtemp(join(work, 'ingest-room-restart-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const all = frames();

  const control = open(join(directory, 'control.sqlite')); prepare(control.store);
  for (const item of all) { control.store.appendFrame(item.captureId, item.frame); control.consumer.accept(item.captureId); }
  const expected = comparable(control.store); control.store.close();
  assert(expected.some(value => value.type === 'review' && value.key.includes('player.health_observed')), 'conflict review emitted');
  assert(expected.some(value => value.type === 'fact' && value.key.includes('identity.name')), 'identity fact emitted');

  const path = join(directory, 'restart.sqlite');
  let run = open(path); prepare(run.store);
  // Restart after the conflicting round-2 observation so later seals must
  // recognize the already-emitted review and facts from room_events.
  const split = all.findIndex(item => item.captureId === 'capture-2' && item.frame.firstSeq === 4) + 1;
  for (const item of all.slice(0, split)) { run.store.appendFrame(item.captureId, item.frame); run.consumer.accept(item.captureId); }
  run.store.close();
  run = open(path);
  for (const item of all.slice(split)) { run.store.appendFrame(item.captureId, item.frame); run.consumer.accept(item.captureId); }
  assert.deepEqual(comparable(run.store), expected);
  // A seal replayed after restart is recognized as a duplicate, not re-emitted.
  const before = comparable(run.store).length;
  run.consumer.accept('capture-1');
  assert.equal(comparable(run.store).length, before);
  run.store.close();
});
