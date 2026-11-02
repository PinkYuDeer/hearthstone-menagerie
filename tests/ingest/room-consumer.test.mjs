import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createIngestStore } from '../../services/ingest/store.mjs';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createRoomConsumer } from '../../services/ingest/room-consumer.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const roomId = 'restart-room', gameUuid = 'restart-game';
const players = [1, 2].map(seat => ({ playerId: `seat-${seat}`, gamePlayerId: seat, accountId: `account-${seat}`,
  fullBattleTag: `Anonymous${seat}#0000` }));
const context = { roomId, roomRound: 1, gameUuid, revision: 1, active: true, players,
  bindings: { 'capture-1': { 1: 'seat-1' }, 'capture-2': { 2: 'seat-2' } } };
const event = (captureId, seq, kind, gameRound, payload, phase = 'recruit') => ({ seq, kind, gameRound, phase,
  visibility: 'public', payload, evidence: { eventId: `${captureId}:${seq}` } });
// Spectator mode gives both observers equal priority for seat-1 in round 2.
const spectatorContext = { gameUuid, gameType: 'normal', localRole: 'spectator', localPlayerId: null, perspectiveOwner: 1 };
function frames({ spectators = false } = {}) {
  const list = [];
  for (const [index, captureId] of ['capture-1', 'capture-2'].entries()) {
    const seat = index + 1;
    const rows = [
      event(captureId, 1, 'session_context', 1, spectators ? spectatorContext
        : { gameUuid, gameType: 'normal', localRole: 'player', localPlayerId: seat, perspectiveOwner: seat }),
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
async function fixture(t, name) {
  const parent = workPath('tmp', 'tests', 'room-consumer');
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, `${name}-`));
  const stores = new Set();
  t.after(async () => {
    const results = await Promise.allSettled([...stores].map(store => Promise.resolve().then(() => store.close())));
    await rm(directory, { recursive: true, force: true });
    const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
    if (errors.length) throw new AggregateError(errors, 'Could not close room-consumer test stores');
  });
  return { directory, open(path) {
    const store = createIngestStore({ path, sourceFactory: createSourceReducer, reducerVersion: 'restart-test' });
    stores.add(store);
    return { store, consumer: createRoomConsumer(store) };
  } };
}
function prepare(store, { spectators = false } = {}) {
  store.putRoomContext(roomId, context);
  for (const [index, captureId] of ['capture-1', 'capture-2'].entries()) store.createCapture({ captureId,
    accountId: `account-${index + 1}`, gameUuid, context,
    classification: spectators ? 'spectator_corroboration' : 'player_primary',
    sourceContext: spectators ? spectatorContext
      : { gameUuid, gameType: 'normal', localRole: 'player', localPlayerId: index + 1, perspectiveOwner: index + 1 } });
}
const comparable = store => store.readRoomEvents({ cursor: 0, limit: 1000 })
  .map(({ cursor, ...value }) => value);

test('a restarted room consumer rebuilt from room_events emits exactly the uninterrupted events', async t => {
  const { directory, open } = await fixture(t, 'restart');
  const all = frames({ spectators: true });

  const control = open(join(directory, 'control.sqlite')); prepare(control.store, { spectators: true });
  for (const item of all) { control.store.appendFrame(item.captureId, item.frame); control.consumer.accept(item.captureId); }
  assert.deepEqual(control.consumer.status(roomId).sources.map(source => source.classification),
    ['spectator_corroboration', 'spectator_corroboration']);
  const expected = comparable(control.store); control.store.close();
  assert(expected.some(value => value.type === 'review' && value.key.includes('player.health_observed')
    && value.value.reason === 'source_conflict'), 'peer source conflict review emitted');
  assert(expected.some(value => value.type === 'fact' && value.key.includes('identity.name')), 'identity fact emitted');

  const path = join(directory, 'restart.sqlite');
  let run = open(path); prepare(run.store, { spectators: true });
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

test('a recovered same-value conflict stays closed after SQLite event recovery and an unrelated later frame', async t => {
  const { directory, open } = await fixture(t, 'review-recovery');
  const path = join(directory, 'review-recovery.sqlite'); let run = open(path); prepare(run.store, { spectators: true });
  const append = (id, seq, payload) => {
    run.store.appendFrame(id, { firstSeq: seq, lastSeq: seq, events: [event(id, seq, 'player_snapshot', 1, payload)] });
    run.consumer.accept(id);
  };
  append('capture-1', 1, { playerId: 1, health: 30 });
  append('capture-2', 1, { playerId: 1, health: 30 });
  append('capture-2', 2, { playerId: 1, health: 29 });
  append('capture-2', 3, { playerId: 1, health: 30 });
  const health = () => comparable(run.store).filter(row => row.key.includes('/player.health_observed/'));
  const before = health(); assert.equal(before.filter(row => row.type === 'fact').length, 2);
  run.store.close(); run = open(path);
  append('capture-1', 2, { playerId: 1, health: 30, armor: 1 });
  assert.deepEqual(health(), before, 'accepted recovery must not resurrect its earlier review on restart');
  run.store.close(); run = open(path);
  append('capture-1', 3, { playerId: 1, health: 30, armor: 2 });
  assert.deepEqual(health(), before);
});

test('a room seal commits atomically with its frame inside a group commit', async t => {
  const { directory, open } = await fixture(t, 'atomic');
  const { store, consumer } = open(join(directory, 'atomic.sqlite')); prepare(store);
  let fail = false;
  store.setFrameHooks({ afterAppend: captureId => { if (fail) throw new Error('seal failed'); consumer.accept(captureId); },
    onRollback: ids => consumer.invalidate(ids) });
  const [first, second] = frames();
  assert.equal(store.appendFramesBatch([{ captureId: first.captureId, frame: first.frame }])[0].result.ack, 1);
  assert.equal(store.readControlRecords(roomId).length, 1);
  fail = true;
  const [failed] = store.appendFramesBatch([{ captureId: second.captureId, frame: second.frame }]);
  assert.equal(failed.error.message, 'seal failed');
  assert.equal(store.getCapture(second.captureId).ack, 0);
  assert.equal(store.readControlRecords(roomId).length, 1);
  fail = false;
  assert.equal(store.appendFramesBatch([{ captureId: second.captureId, frame: second.frame }])[0].result.ack, 1);
  assert.equal(store.readControlRecords(roomId).length, 2);
  store.close();
});

test('a key with a source conflict and an applied-value change is not re-reviewed when re-examined', async t => {
  const { directory, open } = await fixture(t, 'review-slots');
  const { store, consumer } = open(join(directory, 'reviews.sqlite')); prepare(store, { spectators: true });
  store.setFrameHooks({ afterAppend: id => consumer.accept(id), onRollback: ids => consumer.invalidate(ids) });
  const health = (captureId, seq, value) => ({ captureId, frame: { firstSeq: seq, lastSeq: seq, events: [
    event(captureId, seq, 'player_snapshot', 2, { players: [{ playerId: 1, health: value }] })] } });
  const setup = captureId => ({ captureId, frame: { firstSeq: 1, lastSeq: 1, events: [event(captureId, 1, 'session_context', 2,
    spectatorContext)] } });
  for (const item of [setup('capture-1'), setup('capture-2'), health('capture-1', 2, 25), health('capture-2', 2, 24),
    health('capture-1', 3, 26)]) assert(store.appendFramesBatch([item])[0].result);
  const reasons = () => store.readRoomEvents({ cursor: 0, limit: 1000 }).filter(e => e.type === 'review').map(e => e.value.reason);
  const before = reasons();
  assert(before.includes('source_conflict') && before.includes('applied_value_changed'));
  consumer.invalidate();
  assert(store.appendFramesBatch([health('capture-2', 3, 24)])[0].result);
  assert.deepEqual(reasons(), before);
  store.close();
});

test('a newer room context pushed mid-game remaps sources to the new roster', async t => {
  const { directory, open } = await fixture(t, 'context');
  const { store, consumer } = open(join(directory, 'context.sqlite'));
  // Seat 2 is a placeholder until the website renames it to the observed BattleTag.
  const placeholder = { ...context, bindings: { 'capture-1': { 1: 'seat-1' } },
    players: [players[0], { playerId: 'seat-2', accountId: 'account-2', fullBattleTag: 'Placeholder#9999' }] };
  const renamed = [players[0], { playerId: 'seat-2', accountId: 'account-2', fullBattleTag: 'Anonymous2#0000' }];
  store.putRoomContext(roomId, placeholder);
  store.createCapture({ captureId: 'capture-1', accountId: 'account-1', gameUuid, context: placeholder, classification: 'player_primary',
    sourceContext: { gameUuid, gameType: 'normal', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 } });
  store.setFrameHooks({ afterAppend: id => consumer.accept(id), onRollback: ids => consumer.invalidate(ids) });
  const send = (seq, kind, round, payload) => assert(store.appendFramesBatch([{ captureId: 'capture-1',
    frame: { firstSeq: seq, lastSeq: seq, events: [event('capture-1', seq, kind, round, payload)] } }])[0].result);
  send(1, 'session_context', 1, { gameUuid, gameType: 'normal', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 });
  send(2, 'player_name_observed', 1, { playerId: 2, name: 'Anonymous2#0000', fullBattleTag: 'Anonymous2#0000' });
  const seat2 = () => store.readRoomEvents({ cursor: 0, limit: 1000 }).filter(e => e.key.endsWith('/seat-2'));
  assert.equal(seat2().length, 0);
  store.putRoomContext(roomId, { ...placeholder, revision: 2, players: renamed });
  send(3, 'player_snapshot', 1, { players: [{ playerId: 2, health: 29 }] });
  assert(seat2().some(e => e.key.includes('identity.fullBattleTag') && e.value === 'Anonymous2#0000'));
  assert(seat2().some(e => e.key.includes('player.health_observed') && e.value === 29));
  store.close();
});

test('a same-revision source binding becomes primary without losing already sealed roster facts', async t => {
  const { directory, open } = await fixture(t, 'same-revision');
  const { store, consumer } = open(join(directory, 'same-revision.sqlite'));
  const first = { ...context, players: players.map(({ gamePlayerId, ...player }) => ({ ...player,
    accountId: player.playerId === 'seat-1' ? 'account-1' : null })), bindings: { 'capture-1': { 1: 'seat-1' } } };
  store.putRoomContext(roomId, first);
  for (const [index, captureId] of ['capture-1', 'capture-2'].entries()) store.createCapture({ captureId,
    accountId: `account-${index + 1}`, gameUuid, context: first,
    sourceContext: { gameUuid, gameType: 'normal', localRole: 'player', localPlayerId: index + 1, perspectiveOwner: index + 1 } });
  store.setFrameHooks({ afterAppend: id => consumer.accept(id), onRollback: ids => consumer.invalidate(ids) });
  const send = (captureId, seq, playerId, health) => assert(store.appendFramesBatch([{ captureId,
    frame: { firstSeq: seq, lastSeq: seq, events: [event(captureId, seq, 'player_snapshot', 1,
      { players: [{ playerId, health }] })] } }])[0].result);
  send('capture-1', 1, 1, 27);
  send('capture-2', 1, 2, 29);
  assert.equal(consumer.status(roomId).sources.find(source => source.sourceId === 'capture-2').classification, 'unknown');
  const before = comparable(store);
  const second = { ...first, players: first.players.map(player => ({ ...player,
    accountId: player.playerId === 'seat-2' ? 'account-2' : null })), bindings: { 'capture-2': { 2: 'seat-2' } } };
  store.putResolvedRoomContext(roomId, second, { captureId: 'capture-2', accountId: 'account-2' });
  assert.equal(consumer.status(roomId).sources.find(source => source.sourceId === 'capture-2').classification, 'player_primary',
    'status remaps a new binding even though the shared website revision did not change');
  send('capture-2', 2, 2, 29);
  const after = comparable(store);
  assert.deepEqual(after.slice(0, before.length), before, 'already sealed first-player facts remain intact');
  assert(after.some(value => value.type === 'fact' && value.key.includes('/player.health_observed/seat-2') && value.value === 29));
  assert.deepEqual(store.getRoomContext(roomId).bindings, { 'capture-1': { 1: 'seat-1' }, 'capture-2': { 2: 'seat-2' } });
});

test('after a judge test restart only captures bound to the new attempt reach the room', async t => {
  const { directory, open } = await fixture(t, 'attempt');
  const { store, consumer } = open(join(directory, 'attempt.sqlite'));
  store.setFrameHooks({ afterAppend: id => consumer.accept(id), onRollback: ids => consumer.invalidate(ids) });
  const first = { ...context, attemptId: 'attempt-a', bindings: { 'capture-1': { 1: 'seat-1' } } };
  store.putRoomContext(roomId, first);
  store.createCapture({ captureId: 'capture-1', accountId: 'account-1', gameUuid, context: first, classification: 'player_primary',
    sourceContext: { gameUuid, gameType: 'normal', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 } });
  const send = (captureId, seq, kind, round, payload) => assert(store.appendFramesBatch([{ captureId,
    frame: { firstSeq: seq, lastSeq: seq, events: [event(captureId, seq, kind, round, payload)] } }])[0].result);
  send('capture-1', 1, 'session_context', 2, { gameUuid, gameType: 'normal', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 });
  send('capture-1', 2, 'player_snapshot', 2, { players: [{ playerId: 1, name: 'Alpha#1111', health: 25 }] });
  // The website restarts the test game: same round, new attempt and game.
  const second = { ...context, gameUuid: 'restart-game-b', revision: 2, attemptId: 'attempt-b', bindings: { 'capture-3': { 1: 'seat-1' } } };
  store.putRoomContext(roomId, second);
  store.createCapture({ captureId: 'capture-3', accountId: 'account-1', gameUuid: 'restart-game-b', context: second,
    classification: 'player_primary', sourceContext: { gameUuid: 'restart-game-b', gameType: 'normal', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 } });
  send('capture-3', 1, 'session_context', 2, { gameUuid: 'restart-game-b', gameType: 'normal', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 });
  send('capture-3', 2, 'player_snapshot', 2, { players: [{ playerId: 1, name: 'Alpha#1111', health: 24 }] });
  const fresh = store.readRoomEvents({ cursor: 0, limit: 1000 }).filter(item => item.key.includes('/restart-game-b/'));
  assert.equal(fresh.some(item => item.type === 'review'), false);
  assert(fresh.some(item => item.key.includes('player.health_observed') && item.value === 24));
  // A late frame of the discarded attempt cannot reach the new game.
  send('capture-1', 3, 'player_snapshot', 2, { players: [{ playerId: 1, health: 3 }] });
  assert.equal(consumer.accept('capture-1').reason, 'earlier_attempt');
  assert.equal(store.readRoomEvents({ cursor: 0, limit: 1000 }).some(item => item.key.includes('/restart-game-b/') && item.value === 3), false);
  store.close();
});
