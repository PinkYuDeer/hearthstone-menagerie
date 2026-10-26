import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createIngestStore } from '../../services/ingest/store.mjs';

const event = (seq, kind, round, payload, extra = {}) => ({ seq, kind, gameRound: round,
  phase: 'recruit', payload, visibility: 'public', evidence: { eventId: `source:${seq}`, line: seq }, ...extra });
const events = [event(1, 'session_context', null, { gameUuid: 'game', gameType: 'friendly', localRole: 'player', perspectiveOwner: 1 }),
  event(2, 'player_snapshot', 1, { players: [{ playerId: 1, heroCardId: 'hero', health: 30, tavernTier: 1 }, { playerId: 2, health: 28 }] }),
  event(3, 'board_snapshot', 1, { localPlayerId: 1, opponentPlayerId: 2, friendlyBoardComplete: true,
    friendlyBoard: [{ entityId: 4, cardId: 'minion', controller: 1, attack: 3, tags: { HAS_DARK_GIFT: 1 } }], secretShop: 'omit' }),
  event(4, 'combat_result', 1, { localPlayerId: 1, opponentPlayerId: 2, outcome: 'win', damageApplied: 3 }, { phase: 'combat' }),
  event(5, 'player_changed', 1, { playerId: 2, after: { health: 25 } }),
  event(6, 'round_changed', 2, { round: 2, boundary: 'round_start' }),
  event(7, 'selection_snapshot', 2, { choiceId: 'choice', category: 'trinket', offered: ['a', 'b'] }),
  event(8, 'selection_picked', 2, { choiceId: 'choice', selected: 'b', quality: 'server_confirmed' }),
  event(9, 'tavern_upgrade_affordability', 2, { playerId: 1, canUpgrade: true, tier: 2, gold: 5, cost: 4 },
    { visibility: 'owner_private', evidence: { eventId: 'source:9', ownerPlayerId: 1 } }),
  event(10, 'recruitment_snapshot', 2, { viewPlayerId: 1, board: [{ entityId: 4, cardId: 'minion', darkGifts: ['gift'], effects: [{ kind: 'dark_gift', cardId: 'gift' }] }] }),
  event(11, 'player_activity', 2, { playerId: 1, action: 'play_minion', secretShop: 'omit' }),
  event(12, 'player_outcome', 2, { playerId: 2, playState: 'LOST', rank: 8 }),
  event(13, 'game_state', 2, { scene: 'GAMEPLAY', stage: 'combat', round: 2 }),
  event(14, 'game_state', 2, { stage: 'game_over', round: null }),
  event(15, 'identity_observed', null, { playerId: 1, name: 'anonymous', fullBattleTag: 'fixture-owner' }),
];
const comparable = summary => ({ context: summary.context, identities: summary.identities,
  gameState: summary.gameState, rounds: summary.rounds, throughSeq: summary.throughSeq });

test('source preserves occurrence boundaries and all rule summary families through four batchings and reordering', () => {
  const groupings = [[events], events.map(e => [e]), [events.slice(0, 3), events.slice(3, 8), events.slice(8)],
    [[...events].reverse()]];
  const results = groupings.map(groups => {
    const source = createSourceReducer({ captureId: 'source', verify: true });
    for (const group of groups) source.applyBatch(group);
    return comparable(source.getSummary());
  });
  for (const result of results) assert.deepEqual(result, results[0]);
  const r = results[0].rounds;
  assert.equal(r[1].combatOpenings.length, 1); assert.equal(r[1].battles.length, 1);
  assert.equal(r[2].selections.choice.length, 2); assert.equal(r[2].affordability.length, 1);
  assert.equal(r[2].recruitment[0].value.board[0].darkGifts[0], 'gift');
  assert.equal(r[2].activities.length, 1); assert.equal(r[2].eliminations.length, 1);
  assert(!JSON.stringify(r).includes('secretShop'));
  assert.equal(r[1].claims.find(c => c.kind === 'player.health_end' && c.subjectPlayerId === 2).value, 25);
  assert.equal(results[0].gameState.scene, 'GAMEPLAY'); assert.equal(results[0].gameState.round, null);
});

test('only dirty rounds change identity and no-op duplicate input preserves references', () => {
  const source = createSourceReducer({ captureId: 'source' }); source.applyBatch(events.slice(0, 14));
  const old = source.getRound(1), prior2 = source.getRound(2);
  const change = source.applyBatch([event(15, 'player_changed', 2, { playerId: 2, after: { health: 22 } })]);
  assert.deepEqual(change.dirtyRounds, [2]); assert.equal(source.getRound(1), old); assert.notEqual(source.getRound(2), prior2);
  source.applyBatch([event(15, 'player_changed', 2, { playerId: 2, after: { health: 22 } })]);
  assert.equal(source.getRound(1), old);
  assert.throws(() => source.applyBatch([event(15, 'player_changed', 2, { playerId: 2, after: { health: 21 } })]), /content conflict/);
});

test('evicted closed round loads from indexed persistence for a late fact and snapshot recovery', () => {
  const durable = events.slice(0, 6), loads = [];
  const loadRoundEvents = round => { loads.push(round); return durable.filter(e => (e.gameRound ?? 0) === round); };
  const source = createSourceReducer({ captureId: 'source', loadRoundEvents }); source.applyBatch(durable);
  assert(!source.snapshot().activeEvents.some(([round]) => round === 1));
  const late = event(7, 'player_changed', 1, { playerId: 2, after: { health: 24 } });
  durable.push(late); source.applyBatch([late]);
  assert.deepEqual(loads, [1]);
  assert.equal(source.getRound(1).claims.find(c => c.kind === 'player.health_end' && c.subjectPlayerId === 2).value, 24);
  const restored = createSourceReducer({ captureId: 'source', loadRoundEvents, snapshot: source.snapshot() });
  restored.applyBatch([event(8, 'game_state', 2, { stage: 'combat' })]);
  assert.equal(restored.getSummary().throughSeq, 8);
  assert.equal(restored.getRound(1).claims.find(c => c.kind === 'player.health_end' && c.subjectPlayerId === 2).value, 24);
});

test('late context correction remaps affected evidence and anticipated opponent tags do not claim a current pairing', () => {
  const source = createSourceReducer({ captureId: 'source' }); source.applyBatch(events.slice(0, 6));
  source.applyBatch([event(7, 'session_context', null, { perspectiveOwner: 2, appliesFromSeq: 1 }),
    event(8, 'player_changed', 2, { playerId: 1, after: { nextOpponentPlayerId: 3 } })]);
  assert.equal(source.getRound(1).claims[0].perspectiveOwner, 2);
  assert(!source.getRound(2).claims.some(c => c.kind === 'battle.pair'));
});

test('build and game-state patches preserve omitted fields and explicit null across snapshots', () => {
  const source = createSourceReducer({ captureId: 'source' });
  source.applyBatch([event(1, 'game_build_observed', null, { build: 123, catalogHash: 'catalog' }),
    event(2, 'game_build_observed', null, { catalogHash: null }),
    event(3, 'game_state', null, { scene: 'GAMEPLAY', round: 1 }),
    event(4, 'game_state', null, { round: null })]);
  const restored = createSourceReducer({ captureId: 'source', snapshot: source.snapshot() });
  assert.deepEqual(restored.getSummary().buildState, { build: 123, catalogHash: null });
  assert.deepEqual(restored.getSummary().gameState, { scene: 'GAMEPLAY', round: null });
});

test('source transaction rollback and store sourceFactory restore checkpoint/tails without full-state cloning per frame', async t => {
  const root = process.env.ZOO_WORK_ROOT || 'C:/Users/pinky/Documents/ChatGPT/zoo-work';
  const directory = await mkdtemp(join(root, 'source-store-test-')), path = join(directory, 'store.sqlite');
  let snapshots = 0;
  const factory = options => { const source = createSourceReducer(options), snapshot = source.snapshot;
    source.snapshot = () => { snapshots++; return snapshot(); }; return source; };
  let store = createIngestStore({ path, sourceFactory: factory, checkpointEvery: 4, checkpointMs: 1e9 });
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  store.createCapture({ captureId: 'source' });
  const frame = values => ({ firstSeq: values[0].seq, lastSeq: values.at(-1).seq, events: values });
  store.appendFrame('source', frame(events.slice(0, 2))); assert.equal(snapshots, 0);
  store.appendFrame('source', frame(events.slice(2, 6))); assert.equal(snapshots, 1);
  store.close(); store = createIngestStore({ path, sourceFactory: factory, checkpointEvery: 4, checkpointMs: 1e9 });
  assert.equal(store.getSourceSummary('source').throughSeq, 6);
  assert.equal(store.getSourceSummary('source').rounds[1].claims.find(c => c.kind === 'player.health_end' && c.subjectPlayerId === 2).value, 25);
  const late = event(7, 'player_changed', 1, { playerId: 2, after: { health: 24 } });
  store.appendFrame('source', frame([late]));
  store.close(); store = createIngestStore({ path, sourceFactory: factory, checkpointEvery: 4, checkpointMs: 1e9 });
  assert.equal(store.recovery[0].throughSeq, 6); assert.equal(store.recovery[0].replayedThrough, 7);
  assert.equal(store.getSourceSummary('source').rounds[1].claims.find(c => c.kind === 'player.health_end' && c.subjectPlayerId === 2).value, 24);
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE bad_parent(id PRIMARY KEY); CREATE TABLE bad_child(id REFERENCES bad_parent(id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER fail_source_commit AFTER INSERT ON frames BEGIN INSERT INTO bad_child VALUES('absent'); END;`); db.close();
  assert.throws(() => store.appendFramesBatch([{ captureId: 'source', frame: frame([events[7]]) }]), /FOREIGN KEY/);
  assert.equal(store.getSourceSummary('source').throughSeq, 7); assert.equal(store.getCapture('source').ack, 7);
});
