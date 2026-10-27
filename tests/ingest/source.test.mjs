import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSourceReducer } from '../../services/ingest/source-reducer.mjs';
import { createIngestStore } from '../../services/ingest/store.mjs';

const event = (seq, kind, round, payload, extra = {}) => ({ seq, kind, gameRound: round,
  phase: 'recruit', payload, visibility: 'public', evidence: { eventId: `source:${seq}`, line: seq }, ...extra });

test('scheduled boundary pairing survives duo substitutions and four batchings while late entry falls back', () => {
  const inputs = [
    event(1, 'combat_pairing', 1, { playerId: 6, opponentPlayerId: 5,
      boundary: 'scheduled_at_combat_boundary', pairingScope: 'scheduled_at_combat_boundary' }),
    event(2, 'combat_result', 1, { localPlayerId: 6, opponentPlayerId: 4, outcome: 'loss',
      pairingScope: 'actual_participant_result' }),
    event(3, 'combat_pairing', 2, { playerId: 6, opponentPlayerId: 5, ghost: true,
      boundary: 'scheduled_at_combat_boundary', pairingScope: 'scheduled_at_combat_boundary' }),
    event(4, 'combat_result', 2, { localPlayerId: 6, opponentPlayerId: 4, ghost: true,
      pairingScope: 'actual_participant_result' }),
    event(5, 'combat_result', 3, { localPlayerId: 6, opponentPlayerId: 3,
      pairingScope: 'actual_participant_result' }),
  ];
  const groups = [[inputs], inputs.map(e => [e]), [inputs.slice(0, 2), inputs.slice(2)], [[...inputs].reverse()]];
  const summaries = groups.map(batches => {
    const source = createSourceReducer({ captureId: 'source' });
    for (const batch of batches) source.applyBatch(batch);
    return source.getSummary();
  });
  for (const summary of summaries) {
    assert.deepEqual(summary.rounds, summaries[0].rounds);
    assert.equal(summary.rounds[1].claims.find(c => c.kind === 'battle.pair').value, 5);
    assert.equal(summary.rounds[1].battles[1].value.opponentPlayerId, 4);
    assert.equal(summary.rounds[1].battles[1].value.pairingScope, 'actual_participant_result');
    assert.equal(summary.rounds[2].claims.find(c => c.kind === 'battle.pair').value, 5);
    assert.equal(summary.rounds[2].battles[1].value.ghost, true);
    assert.equal(summary.rounds[3].claims.find(c => c.kind === 'battle.pair').value, 3);
  }
});

test('Core final outcome schema preserves proof without inventing an elimination round', () => {
  const source = createSourceReducer({ captureId: 'source' });
  const proof = ['entity:42:PLAYER_LEADERBOARD_PLACE', 'stable_outcome_boundary:game_end'];
  const eliminationEvidence = { heroEntityId: 42, transitionRound: 8, transitionLine: 108401,
    healthBefore: 7, healthAfter: -5, transitionTag: 'DAMAGE', confirmationRound: 9,
    confirmationLine: 109167, confirmationBoundary: 'next_recruitment_boundary' };
  source.applyBatch([
    event(1, 'player_outcome', 9, { playerId: 6, placementStatus: 'final', finalPlacement: 5,
      placement: 5, eliminated: true, evidence: proof }),
    event(2, 'player_outcome', 9, { playerId: 7, placementStatus: 'final', finalPlacement: 6,
      playState: 'WON', eliminated: true, evidence: proof }),
    event(3, 'player_outcome', 9, { playerId: 8, placementStatus: 'final', finalPlacement: 8,
      playState: 'LOST', eliminated: true, evidence: proof }),
    event(4, 'player_outcome', 9, { playerId: 5, placementStatus: 'final', finalPlacement: 7,
      eliminationRound: 8, eliminationEvidence, evidence: proof }),
    event(5, 'player_outcome', 9, { playerId: 4, placementStatus: 'unknown', placement: null,
      eliminated: true, eliminationRound: 8, eliminationEvidence, evidence: proof }),
  ]);
  const round = source.getRound(9);
  const placement = round.claims.find(c => c.kind === 'placement.final' && c.subjectPlayerId === 6);
  assert.equal(placement.value, 5);
  assert.equal(placement.placementStatus, 'final');
  assert.equal(placement.eliminated, true);
  assert.deepEqual(placement.outcomeEvidence, proof);
  assert.equal(placement.evidenceRefs[0].eventId, 'source:1');
  assert.deepEqual(round.players[6].latest.evidence, proof);
  assert.deepEqual(round.placements[0].value.outcomeEvidence, proof);
  assert(!round.claims.some(c => c.kind === 'elimination.round' && [6, 7].includes(c.subjectPlayerId)));
  assert.equal(round.claims.find(c => c.kind === 'elimination.round' && c.subjectPlayerId === 8).value, 9);
  assert.equal(round.claims.find(c => c.kind === 'elimination.round' && c.subjectPlayerId === 5).value, 8);
  assert.deepEqual(round.claims.find(c => c.kind === 'elimination.round' && c.subjectPlayerId === 5).eliminationEvidence,
    eliminationEvidence);
  assert.equal(round.claims.find(c => c.kind === 'elimination.round' && c.subjectPlayerId === 4).value, 8);
  assert(!round.claims.some(c => c.kind === 'placement.final' && c.subjectPlayerId === 4));
});

test('observed Core leaderboard cannot become final through terminal flags', () => {
  const source = createSourceReducer({ captureId: 'source' });
  source.applyBatch([event(1, 'player_outcome', 4, { playerId: 1,
    placementStatus: 'observed_leaderboard', placement: 3, finalPlacement: 3, final: true,
    terminalEvidence: 'legacy', playState: 'LOST', eliminated: true, evidence: ['observed'] })]);
  assert(!source.getRound(4).claims.some(c => ['placement.final', 'elimination.round'].includes(c.kind)));
  assert.equal(source.getRound(4).placements.length, 0);
  source.applyBatch([event(2, 'player_outcome', 4, { playerId: 2,
    placementStatus: 'leaderboard_with_terminal_playstate', placement: 8, playState: 'LOST' })]);
  assert.equal(source.getRound(4).claims.find(c => c.kind === 'placement.final').value, 8);
});

test('exact observed BattleTags reach identities and claims while display names remain unbound', () => {
  const source = createSourceReducer({ captureId: 'source' });
  source.applyBatch([
    event(1, 'player_name_observed', 1, { playerId: 1, name: 'Anonymous#0000' }),
    event(2, 'player_name_observed', 1, { playerId: 2, name: 'Display Only' }),
  ]);
  const summary = source.getSummary();
  assert.equal(summary.identities[1].fullBattleTag, 'Anonymous#0000');
  assert.equal(summary.identities[2].fullBattleTag, undefined);
  assert.equal(summary.claims.find(c => c.kind === 'identity.fullBattleTag').value, 'Anonymous#0000');
  assert.equal(summary.claims.filter(c => c.kind === 'identity.fullBattleTag').length, 1);
});

test('perspective transitions preserve explicit null and accept the Core watched-player field', () => {
  const source = createSourceReducer({ captureId: 'source' });
  source.applyBatch([event(1, 'session_context', null, { localRole: 'spectator', perspectiveOwner: 1 })]);
  source.applyBatch([event(2, 'perspective_changed', null, { after: null })]);
  assert.equal(source.getSummary().context.perspectiveOwner, null);
  source.applyBatch([event(3, 'perspective_changed', null, { isSpectating: true, watchedPlayerId: 2 })]);
  assert.equal(source.getSummary().context.perspectiveOwner, 2);
  source.applyBatch([event(4, 'perspective_changed', null, { isSpectating: false, watchedPlayerId: null })]);
  assert.equal(source.getSummary().context.perspectiveOwner, null);
});

test('late interval and bounded sequence corrections cannot overwrite later spectator owner B', () => {
  const source = createSourceReducer({ captureId: 'source' });
  const inputs = [
    event(1, 'session_context', 1, { gameUuid: 'game', gameType: 'friendly', localRole: 'spectator',
      perspectiveOwner: null, intervalId: 'view-A' }),
    event(2, 'player_snapshot', 1, { players: [{ playerId: 1, health: 28 }] }),
    event(3, 'perspective_changed', 2, { after: 2 }),
    event(4, 'player_snapshot', 2, { players: [{ playerId: 2, health: 30 }] }),
    event(5, 'session_context', null, { perspectiveOwner: 1, appliesFromSeq: 1, appliesThroughSeq: 2,
      targetIntervalId: 'view-A' }),
  ];
  source.applyBatch(inputs);
  let summary = source.getSummary();
  assert.equal(summary.rounds[1].claims.find(c => c.kind === 'player.health_observed').sourceContext.perspectiveOwner, 1);
  assert.equal(summary.rounds[2].claims.find(c => c.kind === 'player.health_observed').sourceContext.perspectiveOwner, 2);
  assert.equal(summary.context.perspectiveOwner, 2);
  assert.equal(summary.context.intervalId, 'perspective:3');
  // Interval identity also guards against an incorrectly broad range: the
  // correction targets A even though the supplied upper bound reaches B.
  source.applyBatch([event(6, 'session_context', null, { perspectiveOwner: 1, appliesFromSeq: 1,
    appliesThroughSeq: 4, intervalId: 'view-A' })]);
  summary = source.getSummary();
  assert.equal(summary.context.perspectiveOwner, 2);
  assert.equal(summary.rounds[2].claims.find(c => c.kind === 'player.health_observed').sourceContext.perspectiveOwner, 2);
  const restored = createSourceReducer({ captureId: 'source', snapshot: source.snapshot() });
  assert.deepEqual(restored.getSummary().claims, summary.claims);
  assert.equal(restored.getSummary().context.perspectiveOwner, 2);
  assert.throws(() => source.applyBatch([event(7, 'session_context', null, {
    perspectiveOwner: 1, appliesFromSeq: 3, appliesThroughSeq: 2 })]), /Invalid context correction sequence range/);
});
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
  let seed = 17;
  const randomBatches = [];
  for (let i = 0; i < events.length;) {
    seed = (seed * 16807) % 2147483647;
    const size = 1 + seed % 5;
    randomBatches.push(events.slice(i, i + size)); i += size;
  }
  const groupings = [[events.slice(0, 3), events.slice(3, 8), events.slice(8)],
    events.map(e => [e]), randomBatches, [events], [[...events].reverse()]];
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

test('cross-batch disorder and restart preserve pending gaps and late identity correction', () => {
  const baseline = createSourceReducer({ captureId: 'source', verify: true });
  baseline.applyBatch(events);
  let source = createSourceReducer({ captureId: 'source', verify: true });
  source.applyBatch(events.slice(8));
  assert.equal(source.getSummary().throughSeq, 0);
  assert.equal(source.getSummary().claims.length, 0);
  source.applyBatch(events.slice(0, 3));
  assert.equal(source.getSummary().throughSeq, 3);
  source = createSourceReducer({ captureId: 'source', verify: true, snapshot: source.snapshot() });
  source.applyBatch(events.slice(5, 8));
  assert.equal(source.getSummary().throughSeq, 3);
  // A duplicate later packet cannot jump the gap, including after recovery.
  source.applyBatch(events.slice(10));
  assert.equal(source.getSummary().throughSeq, 3);
  source.applyBatch(events.slice(3, 5));
  assert.deepEqual(comparable(source.getSummary()), comparable(baseline.getSummary()));
  assert.equal(source.getSummary().identities[1].fullBattleTag, 'fixture-owner');
  const before = source.getRound(1);
  source.applyBatch(events.slice(8));
  assert.equal(source.getRound(1), before);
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
test('source context seeds every event-time claim before an explicit correction', () => {
  const context = { gameUuid: 'game-seeded', gameTypeRaw: 'GT_BATTLEGROUNDS_FRIENDLY',
    localRole: 'player', perspectiveOwner: { playerId: 8, fullBattleTag: 'Player#1001' } };
  const source = createSourceReducer({ captureId: 'source', sourceContext: context });
  source.applyBatch([event(1, 'player_snapshot', 1,
    { players: [{ playerId: 8, name: 'Player#1001', health: 40 }] })]);
  const summary = source.getSummary();
  assert.deepEqual(summary.context, context);
  assert.deepEqual(summary.rounds[1].claims.find(claim => claim.kind === 'player.health_observed').sourceContext,
    context);
});
