import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson, createIngestStore, contentHash } from '../../services/ingest/store.mjs';
import { createSourceReducer, SOURCE_REDUCER_VERSION } from '../../services/ingest/source-reducer.mjs';
import { createRoomConsumer } from '../../services/ingest/room-consumer.mjs';
import { startIngest } from '../../services/ingest/main.mjs';
import { loadIngestConfig } from '../../services/ingest/config.mjs';
import { RULE_SNAPSHOT_VERSION, RULE_SNAPSHOT_EXTRACTION_REVISION, ruleSnapshotContextSignature, ruleSnapshotRosterDigest } from '../../services/ingest/rule-snapshot.mjs';
import { decodeRuleSnapshotManifest } from '../../services/ingest/rule-snapshot-storage.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const context = { roomId: 'rule-room', roomRound: 1, gameUuid: 'rule-game', attemptId: 'attempt-1', revision: 1,
  active: true, players: [1, 2].map(number => ({ playerId: `seat-${number}`, gamePlayerId: number,
    accountId: `account-${number}`, fullBattleTag: `Player${number}#1234` })),
  bindings: { 'rule-capture': { 1: 'seat-1', 2: 'seat-2' } } };
const sourceContext = { gameUuid: context.gameUuid, gameType: 'friendly', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1 };
const event = (seq, kind, gameRound, payload, extra = {}) => ({ seq, kind, gameRound, phase: 'recruit',
  visibility: 'public', payload, evidence: { eventId: `rule-capture:${seq}` }, ...extra });
const selection = (seq, card = 'PRIVATE_DARK_GIFT') => event(seq, 'selection_picked', 1,
  { kind: 'selection_picked', choiceId: 42, category: 'dark_gift', playerId: 1, quality: 'complete',
    selected: [{ cardId: card }], hand: ['PRIVATE_HAND'], shop: ['PRIVATE_SHOP'] },
  { visibility: 'owner_private', evidence: { eventId: `rule-capture:${seq}`, ownerPlayerId: 1 } });
const frame = values => ({ schema: 2, captureId: 'rule-capture', firstSeq: values[0].seq, lastSeq: values.at(-1).seq, events: values });
const marker = store => store.readRoomEvents({ limit: 1000 }).filter(value => value.type === 'rule_snapshot');

async function fixture(t, name) {
  const parent = workPath('tmp', 'tests', 'rule-snapshot-channel'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, `${name}-`)), path = join(directory, 'ingest.sqlite');
  let store, consumer; const databases = [];
  function open() {
    store = createIngestStore({ path, sourceFactory: createSourceReducer, reducerVersion: SOURCE_REDUCER_VERSION, now: () => 1000 });
    consumer = createRoomConsumer(store, { now: () => 1000 });
    store.setFrameHooks({ beforeAppend: (id, { receivedAt }) => consumer.heartbeat(id, receivedAt ?? 1000),
      afterAppend: id => consumer.accept(id), onRollback: ids => consumer.invalidate(ids) });
  }
  open(); store.putRoomContext(context.roomId, context);
  store.createCapture({ captureId: 'rule-capture', accountId: 'account-1', gameUuid: context.gameUuid,
    context, sourceContext });
  t.after(async () => { for (const database of databases) database.close(); store.close(); await rm(directory, { recursive: true, force: true }); });
  return { path, get store() { return store; }, get consumer() { return consumer; },
    database() { const database = new DatabaseSync(path); databases.push(database); return database; },
    append(values) { return store.appendFramesBatch([{ captureId: 'rule-capture', frame: frame(values), receivedAt: 1000 }])[0]; },
    restart() { store.close(); open(); } };
}

test('private-only frames persist one opaque notification with immutable seal-bound evidence', async t => {
  const f = await fixture(t, 'private-only');
  assert.equal(f.append([selection(1)]).result.ack, 1);
  const events = f.store.readRoomEvents({ limit: 1000 });
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'rule_snapshot');
  assert.equal(events[0].key, 'rule-room/1/rule-game/game/rule.snapshot/game');
  assert.deepEqual(Object.keys(events[0].value).sort(), ['digest', 'snapshotId']);
  assert.deepEqual(events[0].evidence, []);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_|ownerPlayerId|cardId|accountId|sourceWatermarks/);
  const snapshot = f.store.getRuleSnapshot(events[0].value.snapshotId);
  assert.equal(snapshot.sources[0].rounds[0].sections.selections[0].value.selected[0].cardId, 'PRIVATE_DARK_GIFT');
  assert.deepEqual(snapshot.sourceWatermarks, { 'rule-capture': 1 });
  const control = f.store.getControlRecord(events[0].sealId).payload;
  assert.deepEqual(control.ruleSnapshotRef, events[0].value);
  assert.deepEqual(control.sourceWatermarks, snapshot.sourceWatermarks);
  assert.equal(snapshot.rosterDigest, ruleSnapshotRosterDigest(context.players));
  assert.equal(f.append([selection(1)]).result.appended, 0);
  assert.equal(marker(f.store).length, 1);
});

test('real nullable Core selection fields and malformed nested values survive fixed snapshot commit and restart', async t => {
  const f = await fixture(t, 'nullable-selection');
  const first = selection(1);
  Object.assign(first.payload, { source: null, origin: null, opportunity: null,
    selected: [{ entityId: 20, cardId: 'CORE_CARD', effects: null, tags: null, metadata: null }] });
  assert.equal(f.append([first]).result.ack, 1);
  const original = marker(f.store)[0], fixed = JSON.stringify(f.store.getRuleSnapshot(original.value.snapshotId));
  let row = f.store.getRuleSnapshot(original.value.snapshotId).sources[0].rounds[0].sections.selections[0];
  for (const key of ['source', 'origin', 'opportunity']) assert.ok(row.missing.includes(`${key}:missing`));
  assert.equal(Object.hasOwn(row.value.selected[0], 'effects'), false);
  const second = selection(2);
  Object.assign(second.payload, { source: false, origin: 'malformed', opportunity: 3,
    selected: [{ entityId: 21, cardId: 'CORE_CARD', effects: [null], tags: 'malformed' }] });
  assert.equal(f.append([second]).result.ack, 2);
  const latest = marker(f.store).at(-1);
  row = f.store.getRuleSnapshot(latest.value.snapshotId).sources[0].rounds[0].sections.selections.find(item => item.seq === 2);
  for (const key of ['source', 'origin', 'opportunity']) assert.ok(row.missing.includes(`${key}:invalid`));
  assert.ok(row.missing.includes('selected.0.effects.0:missing'));
  f.restart();
  assert.equal(f.store.getCapture('rule-capture').ack, 2);
  assert.equal(JSON.stringify(f.store.getRuleSnapshot(original.value.snapshotId)), fixed);
  assert.equal(f.store.getRuleSnapshot(latest.value.snapshotId).sourceWatermarks['rule-capture'], 2);
  assert.equal(f.consumer.accept('rule-capture').duplicate, true);
  assert.doesNotMatch(JSON.stringify(f.store.readRoomEvents({})), /CORE_CARD|malformed|origin|opportunity/);
});

test('closed complete round getter restores sections, retains event-time owners and caches only immutable dirty rounds', async t => {
  const f = await fixture(t, 'full-round');
  assert.equal(f.append([selection(1), event(2, 'round_changed', 2, { round: 2 })]).result.ack, 2);
  assert.equal(f.store.getSourceSummary('rule-capture').rounds[1].slim, true);
  const full = f.store.getSourceRound('rule-capture', 1);
  assert.equal(full.selections[42][0].sourceContext.perspectiveOwner, 1);
  assert.equal(Object.isFrozen(full.selections[42][0].sourceContext), true);
  assert.equal(Object.isFrozen(full), true);
  const loaded = f.store.getSourceSummary('rule-capture').stats.loadedRounds;
  assert.equal(f.store.getSourceRound('rule-capture', 1), full);
  assert.equal(f.store.getSourceSummary('rule-capture').stats.loadedRounds, loaded);
  assert.equal(f.append([event(3, 'perspective_changed', 2, { after: 2 })]).result.ack, 3);
  assert.equal(f.store.getSourceRound('rule-capture', 1), full, 'an unrelated later view does not reload an older closed round');
  assert.equal(f.append([event(4, 'session_context', 2, { perspectiveOwner: null, appliesFromSeq: 1, appliesThroughSeq: 1 })]).result.ack, 4);
  const corrected = f.store.getSourceRound('rule-capture', 1);
  assert.notEqual(corrected, full);
  assert.equal(corrected.selections[42][0].sourceContext.perspectiveOwner, null);
});

test('reducer to fixed snapshot preserves explicit boundary kinds without inferring game end from complete phase', async t => {
  const f = await fixture(t, 'boundary-kinds');
  f.append([event(1, 'game_started', 1, { gameUuid: context.gameUuid }),
    event(2, 'round_changed', 2, { round: 2 }, { phase: 'complete' }),
    event(3, 'game_ended', 2, { gameUuid: context.gameUuid, kind: 'game_started' }, { phase: 'complete' })]);
  const snapshot = f.store.getRuleSnapshot(marker(f.store).at(-1).value.snapshotId);
  const boundaries = snapshot.sources[0].rounds.flatMap(round => round.sections.boundaries);
  assert.deepEqual(boundaries.map(row => [row.seq, row.value.kind, row.phase, row.playerId]), [
    [1, 'game_started', 'recruit', 'seat-1'], [2, 'round_changed', 'complete', 'seat-1'],
    [3, 'game_ended', 'complete', 'seat-1'],
  ]);
  assert.equal(boundaries[2].sourceContext.localPlayerId, 'seat-1');
  assert.equal(boundaries[2].proof.eventId, 'rule-capture:3');
  assert.equal(f.store.readRoomEvents({}).some(row => row.key.includes('placement.final')), false);
});

test('old snapshot ids stay fixed after new facts, lawful interval corrections and process restart', async t => {
  const f = await fixture(t, 'fixed-id');
  assert.equal(f.append([selection(1)]).result.ack, 1);
  const first = marker(f.store)[0], fixed = JSON.stringify(f.store.getRuleSnapshot(first.value.snapshotId));
  const manifest = f.store.getRuleSnapshotManifest(first.value.snapshotId);
  const restore = () => decodeRuleSnapshotManifest(manifest.manifest, digest => f.store.getRuleSnapshotChunk(digest).json);
  assert.equal(manifest.snapshotId, first.value.snapshotId);
  assert.equal(manifest.digest, first.value.digest);
  assert.equal(manifest.manifest.storageVersion, 1);
  assert.equal(JSON.stringify(restore()), fixed);
  assert.equal(f.append([selection(2, 'CORRECTED_GIFT')]).result.ack, 2);
  assert.notEqual(marker(f.store).at(-1).value.digest, first.value.digest);
  assert.equal(JSON.stringify(f.store.getRuleSnapshot(first.value.snapshotId)), fixed);
  assert.equal(f.append([event(3, 'session_context', 1, { perspectiveOwner: null, appliesFromSeq: 1, appliesThroughSeq: 2 })]).result.ack, 3);
  const corrected = f.store.getRuleSnapshot(marker(f.store).at(-1).value.snapshotId);
  assert.equal(corrected.sources[0].rounds[0].sections.selections.length, 0);
  f.restart();
  assert.equal(JSON.stringify(f.store.getRuleSnapshot(first.value.snapshotId)), fixed);
  assert.deepEqual(f.store.getRuleSnapshotManifest(first.value.snapshotId), manifest);
  assert.equal(JSON.stringify(restore()), fixed);
  const before = marker(f.store).length;
  assert.equal(f.consumer.accept('rule-capture').duplicate, true);
  assert.equal(f.consumer.contextChanged(context.roomId).duplicate, true);
  assert.equal(marker(f.store).length, before);
  assert.throws(() => f.store.getRuleSnapshot(`rules-${'0'.repeat(64)}`), error => error.code === 'rule_snapshot_not_found');
  assert.throws(() => f.store.getRuleSnapshotManifest(`rules-${'0'.repeat(64)}`), error => error.status === 404 && error.code === 'rule_snapshot_not_found');
  assert.throws(() => f.store.getRuleSnapshotChunk('0'.repeat(64)), error => error.status === 404 && error.code === 'rule_snapshot_chunk_not_found');
});

test('v2-11 journal replay restores pairings over a v2-10 extraction head at the same watermark while the old snapshot remains fixed', async t => {
  const f = await fixture(t, 'extraction-version'), db = f.database();
  const input = event(1, 'player_activity', 1, { playerId: 1, action: 'upgrade_tavern', fromValue: 2, toValue: 3,
    evidence: 'persistent_tier_tag' });
  const pairing = event(2, 'combat_pairing', 1, { playerId: 1, localPlayerId: 1, opponentPlayerId: 2,
    source: 'next_opponent_player_id', boundary: 'next_opponent_observed', pairingScope: 'scheduled_in_recruit',
    players: [{ playerId: 1, health: 30 }, { playerId: 2, health: 30 }] });
  const appended = f.append([input, pairing]); assert.ifError(appended.error); assert.equal(appended.result.ack, 2);
  const newRef = marker(f.store)[0].value, fresh = f.store.getRuleSnapshot(newRef.snapshotId);
  const legacy = structuredClone(fresh); delete legacy.sources[0].rounds[0].sections.pairings;
  delete legacy.sources[0].rounds[0].sectionCoverage.pairings;
  const { digest: _digest, ...body } = legacy; legacy.digest = contentHash(body);
  const legacyRef = { snapshotId: `rules-${legacy.digest}`, digest: legacy.digest };
  const legacyInput = contentHash({ version: RULE_SNAPSHOT_VERSION, extractionRevision: 2,
    identity: ruleSnapshotContextSignature(context), sourceWatermarks: { 'rule-capture': 2 } });
  db.prepare('UPDATE rule_snapshots SET snapshot_id=?,digest=?,input_signature=?,payload_json=? WHERE snapshot_id=?')
    .run(legacyRef.snapshotId, legacyRef.digest, legacyInput, canonicalJson(legacy), newRef.snapshotId);
  db.prepare('UPDATE rule_snapshot_heads SET snapshot_id=?,input_signature=? WHERE room_id=?').run(legacyRef.snapshotId, legacyInput, context.roomId);
  db.prepare('UPDATE room_events SET value_json=? WHERE type=?').run(canonicalJson(legacyRef), 'rule_snapshot');
  const notification = marker(f.store)[0], control = f.store.getControlRecord(notification.sealId).payload;
  control.ruleSnapshotRef = legacyRef;
  db.prepare('UPDATE control_records SET canonical_payload=? WHERE control_id=?').run(canonicalJson(control), notification.sealId);
  f.store.checkpoint('rule-capture');
  db.prepare('UPDATE checkpoints SET reducer_version=?').run('source-v2-10');
  const fixed = JSON.stringify(f.store.getRuleSnapshot(legacyRef.snapshotId));
  f.restart();
  assert.equal(f.store.recovery[0].throughSeq, 0);
  assert.equal(f.store.recovery[0].replayedThrough, 2);
  assert.ok(f.store.recovery[0].issues.some(issue => issue.code === 'checkpoint_rejected'));
  assert.equal(f.consumer.contextChanged(context.roomId).emitted, 1);
  assert.equal(marker(f.store).length, 2);
  const updated = f.store.getLatestRuleSnapshotRef(context.roomId);
  assert.equal(updated.snapshotId, newRef.snapshotId);
  assert.notEqual(updated.inputSignature, legacyInput);
  assert.deepEqual(f.store.getRuleSnapshot(updated.snapshotId), fresh);
  assert.equal(fresh.sources[0].rounds[0].sections.pairings[0].value.pairingScope, 'scheduled_in_recruit');
  assert.equal(JSON.stringify(f.store.getRuleSnapshot(legacyRef.snapshotId)), fixed);
  f.restart();
  assert.equal(f.consumer.contextChanged(context.roomId).duplicate, true);
  assert.equal(marker(f.store).length, 2);
  assert.equal(JSON.stringify(f.store.getRuleSnapshot(legacyRef.snapshotId)), fixed);
});

test('extraction revision four rebuilds a v2-11 checkpoint at the same watermark without rewriting revision-three snapshot ids', async t => {
  const f = await fixture(t, 'outcomes-extraction-version'), db = f.database();
  const settlement = { id: 'core-outcomes', observationRound: 2, players: [
    { playerId: 1, rank: 2, previousRank: 3, eliminationRound: 1 },
    { playerId: 2, rank: 3, previousRank: 2, eliminationRound: 1 }] };
  const values = settlement.players.map((player, index) => event(index + 1, 'player_outcome', 2, {
    playerId: player.playerId, placementStatus: 'final', finalPlacement: player.rank, playState: 'LOST', eliminated: true,
    eliminationRound: 1, evidence: ['stable_outcome_boundary:recruit_settlement'], settlement }));
  assert.equal(f.append(values).result.ack, 2);
  const currentRef = marker(f.store)[0].value, current = f.store.getRuleSnapshot(currentRef.snapshotId);
  const legacy = structuredClone(current);
  for (const source of legacy.sources) for (const round of source.rounds) {
    delete round.sections.outcomes; delete round.sectionCoverage.outcomes;
  }
  const { digest: _digest, ...body } = legacy; legacy.digest = contentHash(body);
  const legacyRef = { snapshotId: `rules-${legacy.digest}`, digest: legacy.digest };
  const legacyInput = contentHash({ version: RULE_SNAPSHOT_VERSION, extractionRevision: 3,
    identity: ruleSnapshotContextSignature(context), sourceWatermarks: { 'rule-capture': 2 } });
  db.prepare('UPDATE rule_snapshots SET snapshot_id=?,digest=?,input_signature=?,payload_json=? WHERE snapshot_id=?')
    .run(legacyRef.snapshotId, legacyRef.digest, legacyInput, canonicalJson(legacy), currentRef.snapshotId);
  db.prepare('UPDATE rule_snapshot_heads SET snapshot_id=?,input_signature=? WHERE room_id=?').run(legacyRef.snapshotId, legacyInput, context.roomId);
  db.prepare('UPDATE room_events SET value_json=? WHERE type=?').run(canonicalJson(legacyRef), 'rule_snapshot');
  const notification = marker(f.store)[0], control = f.store.getControlRecord(notification.sealId).payload;
  control.ruleSnapshotRef = legacyRef;
  db.prepare('UPDATE control_records SET canonical_payload=? WHERE control_id=?').run(canonicalJson(control), notification.sealId);
  f.store.checkpoint('rule-capture'); const fixed = JSON.stringify(f.store.getRuleSnapshot(legacyRef.snapshotId));
  f.restart();
  assert.equal(SOURCE_REDUCER_VERSION, 'source-v2-15');
  assert.equal(f.store.recovery[0].throughSeq, 2);
  assert.equal(f.store.recovery[0].issues.some(issue => issue.code === 'checkpoint_rejected'), false);
  assert.equal(f.consumer.contextChanged(context.roomId).emitted, 1);
  const updated = f.store.getLatestRuleSnapshotRef(context.roomId);
  assert.equal(updated.snapshotId, currentRef.snapshotId); assert.notEqual(updated.inputSignature, legacyInput);
  assert.deepEqual(f.store.getRuleSnapshot(updated.snapshotId), current);
  assert.equal(current.sources[0].rounds[0].sections.outcomes.length, 2);
  assert.equal(JSON.stringify(f.store.getRuleSnapshot(legacyRef.snapshotId)), fixed);
  f.restart(); assert.equal(f.consumer.contextChanged(context.roomId).duplicate, true);
  assert.equal(JSON.stringify(f.store.getRuleSnapshot(legacyRef.snapshotId)), fixed);
});

test('rev5 rebuilds closed combat rounds from a same-watermark v2-11 checkpoint while rev4 seals remain fixed', async t => {
  const f = await fixture(t, 'combat-extraction-version'), db = f.database();
  const setup = event(1, 'board_snapshot', 1, { round: 1, localPlayerId: 1, opponentPlayerId: 2, quality: 'complete',
    trigger: 'combat_setup_complete', friendlyBoard: [], opponentBoard: [], friendlyBoardComplete: true,
    opponentBoardComplete: true, players: [{ playerId: 1, health: 20, armor: 0 }, { playerId: 2, health: 30, armor: 5 }] },
  { phase: 'combat', visibility: 'owner_private', evidence: { eventId: 'rule-capture:1', ownerPlayerId: 1 } });
  const result = event(2, 'combat_result', 1, { round: 1, localPlayerId: 1, opponentPlayerId: 2, outcome: 'win',
    quality: 'observed', healthLost: 10, armorLost: 5, damageApplied: 15, lethal: false, issues: [],
    pairingScope: 'actual_participant_result', source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } },
  { phase: 'combat' });
  assert.equal(f.append([setup, result, event(3, 'round_changed', 2, { round: 2 })]).result.ack, 3);
  const currentRef = marker(f.store)[0].value, current = f.store.getRuleSnapshot(currentRef.snapshotId);
  assert.equal(current.sources[0].rounds[0].closed, true);
  const legacy = structuredClone(current);
  for (const source of legacy.sources) for (const round of source.rounds) {
    delete round.sections.combatResults; delete round.sectionCoverage.combatResults;
    for (const row of round.sections.combatOpenings) delete row.value.players;
  }
  legacy.missing = legacy.missing.filter(issue => issue.section !== 'combatResults');
  const { digest: _digest, ...body } = legacy; legacy.digest = contentHash(body);
  const legacyRef = { snapshotId: `rules-${legacy.digest}`, digest: legacy.digest };
  const legacyInput = contentHash({ version: RULE_SNAPSHOT_VERSION, extractionRevision: 4,
    identity: ruleSnapshotContextSignature(context), sourceWatermarks: { 'rule-capture': 3 } });
  db.prepare('UPDATE rule_snapshots SET snapshot_id=?,digest=?,input_signature=?,payload_json=? WHERE snapshot_id=?')
    .run(legacyRef.snapshotId, legacyRef.digest, legacyInput, canonicalJson(legacy), currentRef.snapshotId);
  db.prepare('UPDATE rule_snapshot_heads SET snapshot_id=?,input_signature=? WHERE room_id=?').run(legacyRef.snapshotId, legacyInput, context.roomId);
  db.prepare('UPDATE room_events SET value_json=? WHERE type=?').run(canonicalJson(legacyRef), 'rule_snapshot');
  const notification = marker(f.store)[0], control = f.store.getControlRecord(notification.sealId).payload;
  control.ruleSnapshotRef = legacyRef;
  db.prepare('UPDATE control_records SET canonical_payload=? WHERE control_id=?').run(canonicalJson(control), notification.sealId);
  f.store.checkpoint('rule-capture'); const fixed = JSON.stringify(f.store.getRuleSnapshot(legacyRef.snapshotId));
  f.restart();
  assert.equal(SOURCE_REDUCER_VERSION, 'source-v2-15'); assert.equal(RULE_SNAPSHOT_EXTRACTION_REVISION, 6);
  assert.equal(f.store.recovery[0].throughSeq, 3);
  assert.equal(f.store.recovery[0].issues.some(issue => issue.code === 'checkpoint_rejected'), false);
  assert.equal(f.consumer.contextChanged(context.roomId).emitted, 1);
  const updated = f.store.getLatestRuleSnapshotRef(context.roomId);
  assert.equal(updated.snapshotId, currentRef.snapshotId); assert.notEqual(updated.inputSignature, legacyInput);
  assert.deepEqual(f.store.getRuleSnapshot(updated.snapshotId), current);
  const round = current.sources[0].rounds[0];
  assert.equal(round.sections.combatResults[0].value.damageApplied, 15);
  assert.deepEqual(round.sections.combatOpenings[0].value.players, [
    { playerId: 'seat-1', health: 20, armor: 0 }, { playerId: 'seat-2', health: 30, armor: 5 }]);
  assert.equal(JSON.stringify(f.store.getRuleSnapshot(legacyRef.snapshotId)), fixed);
  f.restart(); assert.equal(f.consumer.contextChanged(context.roomId).duplicate, true);
  assert.equal(marker(f.store).length, 2);
  assert.equal(JSON.stringify(f.store.getRuleSnapshot(legacyRef.snapshotId)), fixed);
});

test('rev6 replays closed coin-cap facts from a v2-12 checkpoint at the same watermark and preserves old rev5 seals', async t => {
  const f = await fixture(t, 'coin-cap-extraction-version'), db = f.database();
  const fact = event(1, 'coin_cap_snapshot', 1, { playerId: 1, coinCap: 99,
    coinCapEvidence: 'battlegrounds_gold_cap:3148', trigger: 'player_terminal:LOST',
    stateQuality: 'observed_tag_state', final: true }, { phase: 'combat', visibility: 'owner_private',
    subjectPlayerId: 1, evidence: { eventId: 'rule-capture:1', ownerPlayerId: 1 } });
  assert.equal(f.append([fact, event(2, 'round_changed', 2, { round: 2 })]).result.ack, 2);
  const currentRef = marker(f.store)[0].value, current = f.store.getRuleSnapshot(currentRef.snapshotId);
  assert.equal(current.sources[0].rounds[0].closed, true);
  assert.equal(current.sources[0].rounds[0].sections.coinCaps[0].value.coinCap, 99);
  const legacy = structuredClone(current);
  for (const source of legacy.sources) for (const round of source.rounds) {
    delete round.sections.coinCaps; delete round.sectionCoverage.coinCaps;
  }
  legacy.missing = legacy.missing.filter(issue => issue.section !== 'coinCaps');
  const { digest: _digest, ...body } = legacy; legacy.digest = contentHash(body);
  const legacyRef = { snapshotId: `rules-${legacy.digest}`, digest: legacy.digest };
  const legacyInput = contentHash({ version: RULE_SNAPSHOT_VERSION, extractionRevision: 5,
    identity: ruleSnapshotContextSignature(context), sourceWatermarks: { 'rule-capture': 2 } });
  db.prepare('UPDATE rule_snapshots SET snapshot_id=?,digest=?,input_signature=?,payload_json=? WHERE snapshot_id=?')
    .run(legacyRef.snapshotId, legacyRef.digest, legacyInput, canonicalJson(legacy), currentRef.snapshotId);
  db.prepare('UPDATE rule_snapshot_heads SET snapshot_id=?,input_signature=? WHERE room_id=?').run(legacyRef.snapshotId, legacyInput, context.roomId);
  db.prepare('UPDATE room_events SET value_json=? WHERE type=?').run(canonicalJson(legacyRef), 'rule_snapshot');
  const notification = marker(f.store)[0], control = f.store.getControlRecord(notification.sealId).payload;
  control.ruleSnapshotRef = legacyRef;
  db.prepare('UPDATE control_records SET canonical_payload=? WHERE control_id=?').run(canonicalJson(control), notification.sealId);
  f.store.checkpoint('rule-capture'); db.prepare('UPDATE checkpoints SET reducer_version=?').run('source-v2-12');
  const fixed = JSON.stringify(f.store.getRuleSnapshot(legacyRef.snapshotId));
  f.restart();
  assert.equal(f.store.recovery[0].throughSeq, 0); assert.equal(f.store.recovery[0].replayedThrough, 2);
  assert(f.store.recovery[0].issues.some(issue => issue.code === 'checkpoint_rejected'));
  assert.equal(f.consumer.contextChanged(context.roomId).emitted, 1);
  const updated = f.store.getLatestRuleSnapshotRef(context.roomId);
  assert.equal(updated.snapshotId, currentRef.snapshotId); assert.notEqual(updated.inputSignature, legacyInput);
  assert.deepEqual(f.store.getRuleSnapshot(updated.snapshotId), current);
  assert.equal(JSON.stringify(f.store.getRuleSnapshot(legacyRef.snapshotId)), fixed);
  f.restart(); assert.equal(f.consumer.contextChanged(context.roomId).duplicate, true);
  assert.equal(marker(f.store).length, 2);
  assert.equal(JSON.stringify(f.store.getRuleSnapshot(legacyRef.snapshotId)), fixed);
  assert.doesNotMatch(JSON.stringify(f.store.readRoomEvents({})), /coinCap|battlegrounds_gold_cap/);
});

test('legacy fixed JSON exposes the same manifest and chunks after restart without read-side writes', async t => {
  const f = await fixture(t, 'legacy-chunks'), db = f.database();
  assert.equal(f.append([selection(1)]).result.ack, 1);
  const ref = marker(f.store)[0].value, full = f.store.getRuleSnapshot(ref.snapshotId);
  const expected = f.store.getRuleSnapshotManifest(ref.snapshotId);
  db.prepare('UPDATE rule_snapshots SET payload_json=? WHERE snapshot_id=?').run(JSON.stringify(full), ref.snapshotId);
  db.exec('DELETE FROM rule_snapshot_chunks');
  assert.deepEqual(f.store.getRuleSnapshotManifest(ref.snapshotId), expected);
  const digest = expected.manifest.sources[0].roundChunks[0], chunk = f.store.getRuleSnapshotChunk(digest);
  f.restart();
  assert.deepEqual(f.store.getRuleSnapshotChunk(digest), chunk, 'cached manifest chunks remain readable across a cold restart');
  assert.deepEqual(f.store.getRuleSnapshotManifest(ref.snapshotId), expected);
  assert.deepEqual(decodeRuleSnapshotManifest(expected.manifest, id => f.store.getRuleSnapshotChunk(id).json), full);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM rule_snapshot_chunks').get().n, 0);
  assert.deepEqual(Object.keys(marker(f.store)[0].value).sort(), ['digest', 'snapshotId']);
  assert.doesNotMatch(JSON.stringify(f.store.readRoomEvents({})), /PRIVATE_|roundChunks|sourceWatermarks/);
});

test('manifest binding and raw chunk hashes reject persisted corruption without rebuilding current facts', async t => {
  const f = await fixture(t, 'chunk-corrupt'), db = f.database();
  assert.equal(f.append([selection(1)]).result.ack, 1);
  const ref = marker(f.store)[0].value, envelope = f.store.getRuleSnapshotManifest(ref.snapshotId);
  const digest = envelope.manifest.sources[0].roundChunks[0], original = f.store.getRuleSnapshotChunk(digest).json;
  db.prepare('UPDATE rule_snapshot_chunks SET payload_json=? WHERE digest=?').run(` ${original}`, digest);
  assert.throws(() => f.store.getRuleSnapshotChunk(digest), error => error.status === 409 && error.code === 'rule_snapshot_chunk_corrupt');
  assert.throws(() => f.store.getRuleSnapshot(ref.snapshotId), error => error.status === 409 && error.code === 'rule_snapshot_corrupt');
  assert.deepEqual(f.store.getRuleSnapshotManifest(ref.snapshotId), envelope, 'manifest reads do not inflate referenced chunks');
  db.prepare('UPDATE rule_snapshot_chunks SET payload_json=? WHERE digest=?').run(original, digest);
  for (const mutate of [value => { value.header.digest = '0'.repeat(64); },
    value => { value.header.roomId = 'another-room'; }, value => { value.sources[0].roundChunks[0] = 'invalid'; }]) {
    const manifest = structuredClone(envelope.manifest); mutate(manifest);
    db.prepare('UPDATE rule_snapshots SET payload_json=? WHERE snapshot_id=?').run(JSON.stringify(manifest), ref.snapshotId);
    assert.throws(() => f.store.getRuleSnapshotManifest(ref.snapshotId), error => error.status === 409 && error.code === 'rule_snapshot_corrupt');
  }
  assert.equal(f.store.getCapture('rule-capture').ack, 1);
  assert.equal(marker(f.store).length, 1);
});

test('roster and same-revision source binding remaps notify without a new frame; pure revisions do not loop', async t => {
  const f = await fixture(t, 'context');
  assert.equal(f.append([selection(1)]).result.ack, 1);
  const first = marker(f.store)[0], firstSnapshot = f.store.getRuleSnapshot(first.value.snapshotId);
  f.store.putRoomContext(context.roomId, { ...context, revision: 2, status: 'website-only' });
  assert.equal(f.consumer.contextChanged(context.roomId).duplicate, true);
  assert.equal(marker(f.store).length, 1);
  const renamed = { ...context, revision: 3, players: context.players.map(player => ({ ...player,
    fullBattleTag: player.playerId === 'seat-2' ? 'Renamed#1234' : player.fullBattleTag })) };
  f.store.putRoomContext(context.roomId, renamed);
  assert.equal(f.consumer.contextChanged(context.roomId).emitted, 1);
  let snapshot = f.store.getRuleSnapshot(marker(f.store).at(-1).value.snapshotId);
  assert.equal(snapshot.contextRevision, 3);
  assert.notEqual(snapshot.rosterDigest, firstSnapshot.rosterDigest);
  assert.deepEqual(snapshot.sourceWatermarks, firstSnapshot.sourceWatermarks);
  f.store.putResolvedRoomContext(context.roomId, { ...renamed, bindings: { extra: { 9: 'seat-2' } } },
    { captureId: 'extra', accountId: 'account-2' });
  assert.equal(f.consumer.contextChanged(context.roomId).emitted, 0, 'irrelevant new binding keeps the same already fixed evidence');
  snapshot = f.store.getRuleSnapshot(marker(f.store).at(-1).value.snapshotId);
  assert.equal(snapshot.contextRevision, 3);
  assert.equal(snapshot.rosterDigest, ruleSnapshotRosterDigest(renamed.players));
  assert.equal(JSON.stringify(f.store.getRuleSnapshot(first.value.snapshotId)), JSON.stringify(firstSnapshot));
  assert.equal(f.consumer.contextChanged(context.roomId).duplicate, true);
});

test('snapshot SQL failure rolls back frame ACK, source memory, heartbeat, control, snapshot and notification', async t => {
  const f = await fixture(t, 'rollback'), db = f.database();
  db.exec(`CREATE TRIGGER reject_rule_snapshot BEFORE INSERT ON rule_snapshots BEGIN SELECT RAISE(ABORT,'forced_rule_snapshot_failure'); END`);
  const failed = f.append([selection(1)]);
  assert.match(failed.error.message, /forced_rule_snapshot_failure/);
  assert.equal(f.store.getCapture('rule-capture').ack, 0);
  assert.equal(f.store.getSourceSummary('rule-capture').throughSeq, 0);
  assert.deepEqual(f.store.getCapture('rule-capture').status, {});
  assert.equal(f.store.readControlRecords(context.roomId).length, 0);
  assert.equal(f.store.readRoomEvents({}).length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM rule_snapshots').get().n, 0);
  db.exec('DROP TRIGGER reject_rule_snapshot');
  assert.equal(f.append([selection(1)]).result.ack, 1);
  assert.equal(marker(f.store).length, 1);
});

test('an outer COMMIT failure restores source cache and removes a previously staged snapshot', async t => {
  const f = await fixture(t, 'outer-rollback'), db = f.database();
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE snapshot_guard_parent(id INTEGER PRIMARY KEY);
    CREATE TABLE snapshot_guard_child(id INTEGER REFERENCES snapshot_guard_parent DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER reject_snapshot_commit AFTER INSERT ON rule_snapshots BEGIN INSERT INTO snapshot_guard_child VALUES(999); END`);
  assert.throws(() => f.append([selection(1)]), /FOREIGN KEY/);
  assert.equal(f.store.getCapture('rule-capture').ack, 0);
  assert.equal(f.store.getSourceSummary('rule-capture').throughSeq, 0);
  assert.equal(f.store.readRoomEvents({}).length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM rule_snapshots').get().n, 0);
  db.exec('DROP TRIGGER reject_snapshot_commit');
  assert.equal(f.append([selection(1)]).result.ack, 1);
});

test('content address and stored payload corruption are checked instead of rebuilding newer evidence', async t => {
  const f = await fixture(t, 'corrupt'), db = f.database();
  assert.equal(f.append([selection(1)]).result.ack, 1);
  const ref = marker(f.store)[0].value;
  const value = structuredClone(f.store.getRuleSnapshot(ref.snapshotId)); value.sources[0].rounds[0].sections.selections = [];
  db.prepare('UPDATE rule_snapshots SET payload_json=? WHERE snapshot_id=?').run(JSON.stringify(value), ref.snapshotId);
  assert.throws(() => f.store.getRuleSnapshot(ref.snapshotId), error => error.code === 'rule_snapshot_corrupt');
});

test('real Core public protection players-array shape is admitted only with exactly one primary own player', async t => {
  const f = await fixture(t, 'core-protection');
  const players = [1, 2].map(playerId => ({ playerId, heroEntityId: playerId + 10, health: 30,
    armor: 0, damageCap: 15, damageCapEnabled: true, immune: false, iceBlock: false,
    iceBlockEntityIds: [], evidence: ['persistent_hero_life_observation'], tavernTier: 3 }));
  const values = event(1, 'combat_start_protection', 1, {
    round: 1, trigger: 'combat_setup_complete', quality: 'observed_setup_boundary', players }, { phase: 'combat' });
  assert.equal(f.append([values]).result.ack, 1);
  const snapshot = f.store.getRuleSnapshot(marker(f.store).at(-1).value.snapshotId);
  const proof = snapshot.sources[0].rounds[0].sections.protections[0];
  assert.equal(proof.playerId, 'seat-1');
  assert.deepEqual(proof.value.players.map(player => player.playerId), ['seat-1', 'seat-2']);
  assert.equal(proof.value.players[0].armor, 0);
  assert.equal(proof.value.players[1].iceBlock, false);
  assert.equal(proof.value.players[0].damageCapEnabled, true);
  const noOwner = event(2, 'combat_start_protection', 1, { ...values.payload, players: [players[1]] }, { phase: 'combat' });
  assert.equal(f.append([noOwner]).result.ack, 2);
  const duplicate = event(3, 'combat_start_protection', 1, { ...values.payload, players: [players[0], players[0], players[1]] }, { phase: 'combat' });
  assert.equal(f.append([duplicate]).result.ack, 3);
  const latest = f.store.getRuleSnapshot(marker(f.store).at(-1).value.snapshotId);
  assert.equal(latest.sources[0].rounds[0].sections.protections.length, 1);
  assert.ok(latest.missing.some(item => item.seq === 2 && item.reason === 'private_owner_unknown'));
  assert.ok(latest.missing.some(item => item.seq === 3 && item.reason === 'duplicate_local_protection'));
  assert.equal(f.append([event(4, 'role_changed', 1, { after: 'spectator' }),
    { ...values, seq: 5, evidence: { eventId: 'rule-capture:5' } }]).result.ack, 5);
  assert.equal(f.store.getRuleSnapshot(marker(f.store).at(-1).value.snapshotId).sources[0].rounds[0].sections.protections.length, 1);
});

test('roster digest uses the same NFC stable-id algorithm available to the website', () => {
  const players = [{ id: 'b', name: 'e\u0301#1234', accountId: 'ignored' }, { playerId: 'a' }];
  assert.equal(ruleSnapshotRosterDigest(players), contentHash([{ playerId: 'a', name: null }, { playerId: 'b', name: 'é#1234' }]));
  assert.equal(ruleSnapshotRosterDigest(players.reverse()), ruleSnapshotRosterDigest(players));
  assert.equal(ruleSnapshotContextSignature({ ...context, revision: 999, phase: 'postgame' }), ruleSnapshotContextSignature(context));
});

test('production internal snapshot route requires its internal token and returns the exact persisted id', async t => {
  const parent = workPath('tmp', 'tests', 'rule-snapshot-http'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'route-'));
  const config = { ...loadIngestConfig({ ZOO_INGEST_INTERNAL_TOKEN: 'rule-snapshot-internal-token-test',
    ZOO_INGEST_DATABASE: join(directory, 'ingest.sqlite') }), port: 0 };
  let currentContext = structuredClone(context);
  const app = await startIngest({ config, now: () => 1000,
    resolveCapture: async () => ({ webState: { state: 'in_room', roomId: context.roomId },
      context: currentContext, classification: 'player_primary' }) });
  let database;
  t.after(async () => { database?.close(); await app.close(); await rm(directory, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const post = async (path, body, token) => {
    const response = await fetch(origin + path, { method: 'POST', headers: { 'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    assert.equal(response.ok, true, `${path}: ${response.status}`); return response.json();
  };
  const pair = await post('/ingest/v2/pairings', {});
  await post('/internal/v2/pairings/confirm', { code: pair.code, accountId: 'account-1' }, config.internalToken);
  const session = await post('/ingest/v2/sessions', { deviceToken: pair.deviceToken });
  await post('/ingest/v2/captures', { captureId: 'rule-capture', gameUuid: context.gameUuid, context: sourceContext }, session.sessionToken);
  assert.equal((await post('/ingest/v2/captures/rule-capture/frames', frame([selection(1)]), session.sessionToken)).ack, 1);
  const ref = marker(app.store)[0].value, url = origin + `/internal/v2/rule-snapshots/${ref.snapshotId}`;
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(url, { headers: { authorization: `Bearer ${session.sessionToken}` } })).status, 403);
  const response = await fetch(url, { headers: { authorization: `Bearer ${config.internalToken}` } });
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), app.store.getRuleSnapshot(ref.snapshotId));
  const headers = { authorization: `Bearer ${config.internalToken}` }, manifestUrl = `${url}/manifest`;
  const manifestResponse = await fetch(manifestUrl, { headers });
  assert.equal(manifestResponse.status, 200); assert.equal(manifestResponse.headers.get('cache-control'), 'no-store');
  const envelope = await manifestResponse.json();
  assert.deepEqual(envelope, app.store.getRuleSnapshotManifest(ref.snapshotId));
  assert.doesNotMatch(JSON.stringify(envelope), /PRIVATE_|selected|cardId/);
  const digest = envelope.manifest.sources[0].roundChunks[0], chunkUrl = `${origin}/internal/v2/rule-snapshot-chunks/${digest}`;
  for (const privateUrl of [manifestUrl, chunkUrl]) {
    assert.equal((await fetch(privateUrl)).status, 403);
    assert.equal((await fetch(privateUrl, { headers: { authorization: `Bearer ${session.sessionToken}` } })).status, 403);
    let status, body;
    await app.server.listeners('request')[0]({ url: new URL(privateUrl).pathname, method: 'GET',
      socket: { remoteAddress: '198.51.100.1' }, headers: { ...headers, 'x-forwarded-for': '127.0.0.1' } },
    { writeHead(value) { status = value; }, end(value) { body = JSON.parse(value); } });
    assert.equal(status, 403); assert.equal(body.error, 'internal_forbidden');
  }
  const chunkResponse = await fetch(chunkUrl, { headers });
  assert.equal(chunkResponse.status, 200); assert.equal(chunkResponse.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await chunkResponse.json(), app.store.getRuleSnapshotChunk(digest));
  for (const path of [`/internal/v2/rule-snapshots/rules-${'0'.repeat(64)}/manifest`,
    `/internal/v2/rule-snapshot-chunks/${'0'.repeat(64)}`]) assert.equal((await fetch(origin + path, { headers })).status, 404);
  assert.equal((await fetch(origin + `/internal/v2/rule-snapshots/rules-${'0'.repeat(64)}`,
    { headers: { authorization: `Bearer ${config.internalToken}` } })).status, 404);
  currentContext = { ...currentContext, revision: 2 };
  await post('/ingest/v2/status', { captureId: 'rule-capture' }, session.sessionToken);
  assert.equal(marker(app.store).length, 1, 'website consumption revisions cannot feed another snapshot notification');
  currentContext = { ...currentContext, revision: 3,
    players: currentContext.players.map(player => ({ ...player, fullBattleTag: player.playerId === 'seat-2' ? 'Changed#1234' : player.fullBattleTag })) };
  await post('/ingest/v2/status', { captureId: 'rule-capture' }, session.sessionToken);
  assert.equal(marker(app.store).length, 2, 'an authenticated roster remap needs no extra frame to notify');
  assert.deepEqual(await (await fetch(manifestUrl, { headers })).json(), envelope);
  assert.doesNotMatch(JSON.stringify(app.store.readRoomEvents({})), /PRIVATE_|selected|roundChunks|sourceWatermarks/);
  database = new DatabaseSync(config.databasePath);
  const originalChunk = app.store.getRuleSnapshotChunk(digest).json;
  database.prepare('UPDATE rule_snapshot_chunks SET payload_json=? WHERE digest=?').run(` ${originalChunk}`, digest);
  const corruptChunk = await fetch(chunkUrl, { headers });
  assert.equal(corruptChunk.status, 409); assert.equal((await corruptChunk.json()).error, 'rule_snapshot_chunk_corrupt');
  const brokenManifest = structuredClone(envelope.manifest); brokenManifest.header.digest = '0'.repeat(64);
  database.prepare('UPDATE rule_snapshots SET payload_json=? WHERE snapshot_id=?').run(JSON.stringify(brokenManifest), ref.snapshotId);
  const corruptManifest = await fetch(manifestUrl, { headers });
  assert.equal(corruptManifest.status, 409); assert.equal((await corruptManifest.json()).error, 'rule_snapshot_corrupt');
});
