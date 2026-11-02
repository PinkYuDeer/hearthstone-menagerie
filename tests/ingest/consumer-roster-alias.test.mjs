import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createIngestStore } from '../../services/ingest/store.mjs';
import { createSourceReducer, SOURCE_REDUCER_VERSION } from '../../services/ingest/source-reducer.mjs';
import { createRoomConsumer } from '../../services/ingest/room-consumer.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const ids = Array.from({ length: 8 }, (_, index) => index);
const roomId = 'consumer-alias-room', alias = 'AlternateAccount#5678';
const players = ids.map(id => ({ id: `p${id}`, accountId: `a${id}`, fullBattleTag: `Player${id}#1234` }));
const context = { roomId, roomRound: 1, gameUuid: 'agent-s0', revision: 1, active: true, players, bindings: {},
  sourceGameUuids: Object.fromEntries(ids.map(id => [`s${id}`, `agent-s${id}`])) };
const playerRows = () => ids.map(id => ({ playerId: id + 1, fullBattleTag: id === 3 ? alias : players[id].fullBattleTag,
  account: { hi: '10', lo: String(100 + id) }, health: 30, armor: 10, heroCardId: `HERO_${id}`, tavernTier: 2 }));
const ownContext = id => ({ gameUuid: `agent-s${id}`, gameType: 'GT_BATTLEGROUNDS_FRIENDLY',
  localRole: 'player', localPlayerId: id + 1, perspectiveOwner: id + 1, isSpectating: false });
const event = (id, seq, kind, payload, extra = {}) => ({ seq, kind, gameRound: 4, phase: 'recruit', payload,
  observedAt: '2026-11-02T13:50:00Z', visibility: 'public', evidence: { eventId: `s${id}:${seq}` }, ...extra });
const privateCap = (id, seq, owner = id + 1) => event(id, seq, 'coin_cap_snapshot', {
  playerId: owner, coinCap: 10 + id, coinCapEvidence: 'battlegrounds_gold_cap:3148',
  trigger: 'tag_observed', stateQuality: 'observed_tag_state', final: false,
}, { visibility: 'owner_private', subjectPlayerId: owner, evidence: { eventId: `s${id}:${seq}`, ownerPlayerId: owner } });
const input = id => [event(id, 1, 'game_started', { gameUuid: `physical-own-${id}` }), event(id, 2, 'session_context', ownContext(id)),
  event(id, 3, 'identity_observed', { players: playerRows() }),
  event(id, 4, 'player_snapshot', { players: playerRows() }), privateCap(id, 5),
  event(id, 6, 'combat_pairing', { playerId: id + 1, opponentPlayerId: id % 2 ? id : id + 2,
    source: 'next_opponent_player_id', boundary: 'next_opponent_observed', pairingScope: 'scheduled_in_recruit' })];

async function fixture(t) {
  const parent = workPath('tmp', 'tests', 'consumer-roster-alias'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'alias-')), path = join(directory, 'ingest.sqlite');
  let store, consumer;
  const open = () => {
    store = createIngestStore({ path, sourceFactory: createSourceReducer, reducerVersion: SOURCE_REDUCER_VERSION });
    consumer = createRoomConsumer(store);
    store.setFrameHooks({ afterAppend: id => consumer.accept(id), onRollback: ids => consumer.invalidate(ids) });
  };
  open(); store.putRoomContext(roomId, context);
  for (const id of ids) store.createCapture({ captureId: `s${id}`, accountId: `a${id}`, gameUuid: `agent-s${id}`, context,
    sourceContext: { gameUuid: `agent-s${id}`, localRole: 'unknown', localPlayerId: null, perspectiveOwner: null } });
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  return { get store() { return store; }, get consumer() { return consumer; },
    send(id, events) {
      const result = store.appendFramesBatch([{ captureId: `s${id}`,
        frame: { firstSeq: events[0].seq, lastSeq: events.at(-1).seq, events } }])[0];
      assert.ifError(result.error); assert.equal(result.result.ack, events.at(-1).seq);
    },
    snapshot() { const ref = store.getLatestRuleSnapshotRef(roomId); return ref && store.getRuleSnapshot(ref.snapshotId); },
    restart() { store.close(); open(); },
  };
}
const coinCaps = snapshot => snapshot.sources.flatMap(source => source.rounds.flatMap(round => round.sections.coinCaps));
const roomFacts = store => store.readRoomEventsForRoom(roomId).filter(row => row.type === 'fact');

test('an arriving paired alias witness rebuilds cached peer sources and survives persistent consumer restart', async t => {
  const f = await fixture(t);
  for (const id of ids.filter(id => id !== 3)) f.send(id, input(id));
  assert.equal(f.consumer.status(roomId).sources.filter(source => source.eligible).length, 7,
    'a member using another name does not block other authenticated website seats');
  assert.equal(coinCaps(f.snapshot()).length, 7);
  f.send(3, input(3));
  assert.equal(f.consumer.status(roomId).sources.filter(source => source.eligible).length, 8);
  assert.deepEqual(coinCaps(f.snapshot()).map(row => row.playerId).sort(), ids.map(id => `p${id}`));
  assert.equal(new Set(roomFacts(f.store).filter(row => row.key.includes('/battle.pair/')).map(row => row.key.split('/').at(-1))).size, 8);
  assert(roomFacts(f.store).some(row => row.key.endsWith('/player.hero/p3') && row.value === 'HERO_3'));
  assert.doesNotMatch(JSON.stringify(roomFacts(f.store)), /coinCap|battlegrounds_gold_cap/);
  assert.deepEqual(f.store.getRoomContext(roomId), context, 'derived aliases never overwrite the website roster or persist as authority');
  const snapshot = f.store.getLatestRuleSnapshotRef(roomId), before = f.store.readRoomEventsForRoom(roomId);
  f.restart();
  assert.equal(f.consumer.status(roomId).sources.filter(source => source.eligible).length, 8);
  assert.equal(f.consumer.accept('s3').duplicate, true);
  assert.deepEqual(f.store.getLatestRuleSnapshotRef(roomId), snapshot);
  assert.deepEqual(f.store.readRoomEventsForRoom(roomId), before, 'reconstruction does not re-emit accepted evidence');
});

test('switching the alias owner to a watched view cannot authorize a peer’s private data', async t => {
  const f = await fixture(t); for (const id of ids) f.send(id, input(id));
  const previous = f.snapshot(), previousId = f.store.getLatestRuleSnapshotRef(roomId).snapshotId;
  f.send(3, [event(3, 7, 'session_context', { ...ownContext(3),
    localRole: 'player_eliminated_watching', perspectiveOwner: 2, isSpectating: true }), privateCap(3, 8, 2)]);
  const current = f.snapshot();
  assert(!coinCaps(current).some(row => row.proof.eventId === 's3:8'), 'watching a peer never supplies that peer’s private cap');
  assert.deepEqual(f.store.getRuleSnapshot(previousId), previous, 'existing snapshots remain immutable');
  f.restart();
  assert.equal(f.consumer.accept('s3').duplicate, true);
});

test('a later outside watched game cannot replace the retained own game or borrow its private cap', async t => {
  const f = await fixture(t); for (const id of ids) f.send(id, input(id));
  const outside = playerRows().map(row => ({ ...row, account: { ...row.account, lo: String(Number(row.account.lo) + 1000) } }));
  f.send(3, [event(3, 7, 'game_started', { gameUuid: 'physical-outside-3' }), event(3, 8, 'session_context', {
    ...ownContext(3), localRole: 'player_eliminated_watching', perspectiveOwner: 2, isSpectating: true }),
  event(3, 9, 'identity_observed', { players: outside }), privateCap(3, 10, 2)]);
  assert.equal(f.consumer.status(roomId).sources.filter(source => source.eligible).length, 8,
    'all eight own game views remain usable after watching another lobby');
  assert.equal(coinCaps(f.snapshot()).length, 8);
  assert(!coinCaps(f.snapshot()).some(row => row.proof.eventId === 's3:10'));
  assert(f.consumer.status(roomId).sources.some(source => source.sourceId === 's3@7' && source.eligible === false));
  f.restart();
  assert.equal(f.consumer.status(roomId).sources.filter(source => source.eligible).length, 8);
  assert.equal(coinCaps(f.snapshot()).length, 8);
});

test('several same-room spectators fill an unconnected seat and yield to its own companion when it arrives', async t => {
  const f = await fixture(t);
  for (const id of ids.filter(id => id !== 4)) f.send(id, input(id));
  const watchedRows = playerRows().map(row => row.playerId === 5 ? { ...row, health: 7 } : row);
  for (const id of [3, 6]) f.send(id, [
    event(id, 7, 'game_started', { gameUuid: `watched-same-lobby-${id}` }),
    event(id, 8, 'session_context', { ...ownContext(id), localRole: 'player_eliminated_watching',
      perspectiveOwner: 5, isSpectating: true }),
    event(id, 9, 'identity_observed', { players: playerRows() }),
    event(id, 10, 'player_snapshot', { players: watchedRows }), privateCap(id, 11, 5),
  ]);
  const watchers = f.consumer.status(roomId).sources.filter(source => ['s3@7', 's6@7'].includes(source.sourceId));
  assert.equal(watchers.length, 2);
  assert(watchers.every(source => source.eligible && source.classification === 'spectator_corroboration'));
  const health = () => roomFacts(f.store).filter(row => row.key.endsWith('/player.health_observed/p4')).at(-1)?.value;
  assert.equal(health(), 7, 'targeted watchers lead over the other players’ public observations');
  assert.equal(coinCaps(f.snapshot()).length, 7, 'watchers supply no private cap for the missing player');
  assert(!coinCaps(f.snapshot()).some(row => row.playerId === 'p4'));
  f.send(4, input(4));
  assert.equal(health(), 30, 'the authenticated own companion supersedes its spectators');
  assert.equal(coinCaps(f.snapshot()).length, 8);
  f.restart();
  assert.equal(coinCaps(f.snapshot()).length, 8);
  assert.equal(f.consumer.status(roomId).sources.filter(source => source.eligible).length, 10);
});

test('a new watched view never borrows the previous game player context before its explicit role arrives', async t => {
  const f = await fixture(t); for (const id of ids) f.send(id, input(id));
  f.send(3, [event(3, 7, 'game_started', { gameUuid: 'watched-unconfirmed' }),
    event(3, 8, 'identity_observed', { players: playerRows() }), privateCap(3, 9)]);
  assert(!coinCaps(f.snapshot()).some(row => row.proof.eventId === 's3:9'));
  assert.notEqual(f.consumer.status(roomId).sources.find(source => source.sourceId === 's3@7')?.eligible, true);
  f.send(3, [event(3, 10, 'session_context', { ...ownContext(3), localRole: 'player_eliminated_watching',
    perspectiveOwner: 2, isSpectating: true }), event(3, 11, 'player_snapshot', { players: playerRows() })]);
  assert.equal(f.consumer.status(roomId).sources.find(source => source.sourceId === 's3@7')?.classification, 'spectator_corroboration');
  assert(!coinCaps(f.snapshot()).some(row => row.proof.eventId === 's3:9'), 'later context cannot authorize the earlier unconfirmed private event');
  assert.equal(coinCaps(f.snapshot()).length, 8);
});

for (const gameType of ['GT_RANKED', null]) {
  test(`a delayed batch seals its retained own game when the latest game is ${gameType ?? 'unclassified'}`, async t => {
    const f = await fixture(t);
    for (const id of ids) {
      const outside = playerRows().map(row => ({ ...row, health: 99,
        account: { ...row.account, lo: String(Number(row.account.lo) + 1000) } }));
      f.send(id, [...input(id), event(id, 7, 'game_started', { gameUuid: `later-physical-${id}` }),
        event(id, 8, 'session_context', { ...ownContext(id), gameType }),
        event(id, 9, 'identity_observed', { players: outside }),
        event(id, 10, 'player_snapshot', { players: outside }), privateCap(id, 11)]);
    }
    assert.equal(f.consumer.status(roomId).sources.filter(source => source.eligible).length, 8);
    assert.equal(coinCaps(f.snapshot()).length, 8, 'all original own caps enter despite the later non-room game');
    assert(coinCaps(f.snapshot()).every(row => row.proof.eventId.endsWith(':5')),
      'the later game cannot contribute private facts');
    const facts = roomFacts(f.store);
    const health = facts.filter(row => row.key.includes('/player.health_observed/'));
    assert.equal(new Set(health.map(row => row.key.split('/').at(-1))).size, 8);
    assert(health.every(row => row.value === 30), 'the later non-room roster never replaces the original values');
    assert(f.consumer.status(roomId).sources.every(source => !source.sourceId.includes('@')),
      'unclassified and ranked views stay outside the room');
    const snapshot = f.store.getLatestRuleSnapshotRef(roomId), before = f.store.readRoomEventsForRoom(roomId);
    f.restart();
    for (const id of ids) {
      const restored = f.consumer.accept(`s${id}`);
      assert.equal(restored.emitted, 0, 'newly corroborated peer bindings do not re-emit earlier capture facts');
      assert.equal(f.consumer.accept(`s${id}`).duplicate, true);
    }
    assert.deepEqual(f.store.getLatestRuleSnapshotRef(roomId), snapshot);
    assert.deepEqual(f.store.readRoomEventsForRoom(roomId), before, 'restart and repeated acceptance are idempotent');
  });
}
