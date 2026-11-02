import test from 'node:test';
import assert from 'node:assert/strict';
import { auditAcceptedRoomSnapshots, compareRoomEvents, createCaptureResumeCheckpoint, createOfflineRoomOracle,
  createOracleRoomContext, verifyCaptureResume } from '../../tools/ingest/c9-oracle.mjs';

const event = (seq, kind, playerId, health) => ({ seq, kind, gameRound: 1, phase: 'recruit',
  observedAt: `2026-10-27T00:00:0${seq}.000Z`, visibility: 'public', subjectPlayerId: playerId,
  payload: kind === 'session_context'
    ? { gameUuid: 'game-1', gameType: 'normal', localRole: 'player', perspectiveOwner: playerId }
    : { players: [{ playerId, health }] }, evidence: { eventId: `fixture:${playerId}:${seq}` } });

function fixture() {
  return { schema: 1, scenarioId: 'standard-8-sources', sources: [1, 2].map(playerId => ({
    sourceId: `sim-${playerId}`, seat: playerId, role: 'player', perspectiveOwner: playerId,
    events: [event(1, 'session_context', playerId), event(2, 'player_snapshot', playerId, 40 - playerId)]
      .map((value, index) => ({ offsetMs: index * 300, event: value })),
  })) };
}

test('offline oracle uses production reducers and reproduces each accepted batch seal', () => {
  const prepared = fixture();
  const result = createOfflineRoomOracle({ prepared, roomId: 'room-1', gameUuid: 'game-1',
    captureIdForSource: (_source, index) => `load-room-0-${index}`,
    accountIdForSource: (_source, index) => `load-0-${index}` });
  assert.deepEqual(result.schedule.map(step => [step.sourceIndex, step.batchIndex]), [[0, 0], [1, 0], [0, 1], [1, 1]]);
  assert.equal(result.seals.length, 4);
  assert.equal(result.seals.at(-1).throughSeq, 2);
  assert.deepEqual(result.events.filter(value => value.key.includes('player.health_observed')).map(value => value.value), [39, 38]);
  assert(result.events.every((value, index) => value.roomRev === index + 1));
  assert.equal(result.context.bindings['load-room-0-0'][1], 'seat-1');
  assert.equal(result.context.bindings['load-room-0-1'][2], 'seat-2');
  assert.deepEqual(result.integrity, { passed: true, acceptedFrames: 4, snapshotNotifications: 4, errors: [] });
  assert.deepEqual(result.snapshots.at(-1).sourceWatermarks, { 'load-room-0-0': 2, 'load-room-0-1': 2 });
  assert.deepEqual(result.snapshots.at(-1).sources.map(source => source.rounds[0].players.at(-1).value.health), [39, 38]);
});

test('independent input oracle rejects missing notifications, wrong scope, watermarks, proof and section coverage', () => {
  const prepared = fixture(), result = createOfflineRoomOracle({ prepared, roomId: 'room-1', gameUuid: 'game-1' });
  const input = { context: result.context, sources: prepared.sources.map((_source, index) => ({
    captureId: `capture-${index + 1}`, accountId: `account-${index + 1}` })),
    batches: prepared.sources.map(source => source.events.map(item => ({ events: [item.event] }))),
    acceptanceOrder: result.schedule, events: result.events, snapshots: result.snapshots };
  assert.equal(auditAcceptedRoomSnapshots(input).passed, true);
  const missing = auditAcceptedRoomSnapshots({ ...input,
    events: result.events.filter(event => event !== result.events.find(row => row.type === 'rule_snapshot')) });
  assert.equal(missing.passed, false); assert.ok(missing.errors.includes('snapshot_notification_coverage'));
  for (const [reason, mutate] of [
    ['snapshot_scope:3', value => { value.roomRound = 999; }],
    ['snapshot_watermarks:3', value => { value.sourceWatermarks['capture-1'] = 999; }],
    ['record_proof:3:capture-1:999', value => { value.sources[0].rounds[0].players[0].seq = 999; }],
    ['section_coverage:3:boundaries', value => { value.sources[0].rounds[0].sectionCoverage.boundaries.accepted = 999; }],
    ['section_completeness:3:1', value => { delete value.sources[0].rounds[0].sections.boundaries; }],
    ['section_completeness:3:1', value => { delete value.sources[0].rounds[0].sections.outcomes; }],
    ['section_completeness:3:1', value => { delete value.sources[0].rounds[0].sections.coinCaps; }],
    ['snapshot_private_fields:3', value => { value.sources[0].rounds[0].raw = 'private'; }],
  ]) {
    const snapshots = structuredClone(result.snapshots); mutate(snapshots.at(-1));
    const invalid = auditAcceptedRoomSnapshots({ ...input, snapshots });
    assert.equal(invalid.passed, false, reason); assert.ok(invalid.errors.includes(reason), JSON.stringify(invalid));
  }
});

test('strict oracle detects different batch cuts even when final source watermarks and health agree', () => {
  const options = { prepared: fixture(), roomId: 'room-1', gameUuid: 'game-1' };
  const singles = createOfflineRoomOracle(options);
  const merged = createOfflineRoomOracle({ ...options, batchOptions: { maximumEvents: 2, windowMs: 1000 } });
  assert.deepEqual(singles.snapshots.at(-1).sourceWatermarks, merged.snapshots.at(-1).sourceWatermarks);
  assert.deepEqual(singles.snapshots.at(-1).sources.map(source => source.rounds[0].players.at(-1).value.health), [39, 38]);
  assert.deepEqual(merged.snapshots.at(-1).sources.map(source => source.rounds[0].players.at(-1).value.health), [39, 38]);
  assert.equal(singles.integrity.passed, true); assert.equal(merged.integrity.passed, true);
  assert.equal(compareRoomEvents(singles.events, merged.events).equal, false);
});

test('independent oracle audits pairing event kinds and origin without accepting battle results as recruit scheduling', () => {
  const prepared = fixture();
  for (const [index, source] of prepared.sources.entries()) source.events.push({ offsetMs: 600, event: {
    ...event(3, 'combat_pairing', index + 1), payload: { localPlayerId: index + 1, opponentPlayerId: 2 - index,
      source: 'next_opponent_player_id', boundary: 'next_opponent_observed', pairingScope: 'scheduled_in_recruit',
      ghost: false, players: [{ playerId: 1, health: 39 }, { playerId: 2, health: 38 }] },
  } });
  const result = createOfflineRoomOracle({ prepared, roomId: 'room-1', gameUuid: 'game-1' });
  assert.equal(result.integrity.passed, true);
  const input = { context: result.context, sources: prepared.sources.map((_source, index) => ({
    captureId: `capture-${index + 1}`, accountId: `account-${index + 1}` })),
  batches: prepared.sources.map(source => source.events.map(item => ({ events: [item.event] }))),
  acceptanceOrder: result.schedule, events: result.events, snapshots: result.snapshots };
  const pairings = result.snapshots.at(-1).sources[0].rounds[0].sections.pairings;
  assert.equal(pairings.length, 1); assert.equal(pairings[0].value.localPlayerId, 'seat-1');
  assert.equal(pairings[0].value.opponentPlayerId, 'seat-2');
  for (const [reason, mutate] of [
    ['pairing_origin:5:capture-1:3', value => { value.kind = 'combat_result'; }],
    ['pairing_provenance:5:capture-1:3:pairingScope', value => { value.pairingScope = 'observed_battle_result'; }],
    ['pairing_provenance:5:capture-1:3:source', value => { value.source = 'last_battle'; }],
    ['pairing_provenance:5:capture-1:3:boundary', value => { value.boundary = 'last_battle_observed'; }],
  ]) {
    const snapshots = structuredClone(result.snapshots);
    mutate(snapshots.at(-1).sources[0].rounds[0].sections.pairings[0].value);
    const invalid = auditAcceptedRoomSnapshots({ ...input, snapshots });
    assert.equal(invalid.passed, false); assert.ok(invalid.errors.includes(reason), JSON.stringify(invalid.errors));
  }
});

test('combat oracle independently rejects changed actual, invented zero or ghost, wrong origin and nonprimary authority', () => {
  const prepared = fixture();
  for (const [index, source] of prepared.sources.entries()) source.events.push({ offsetMs: 600, event: {
    ...event(3, 'combat_result', index + 1), phase: 'combat', payload: { round: 1,
      localPlayerId: index + 1, opponentPlayerId: 2 - index, outcome: index === 0 ? 'win' : 'loss',
      quality: 'observed', healthLost: 5, armorLost: 10, damageApplied: 15, lethal: false, issues: [],
      pairingScope: 'actual_participant_result', source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' } },
  } });
  const result = createOfflineRoomOracle({ prepared, roomId: 'room-1', gameUuid: 'game-1' });
  assert.equal(result.integrity.passed, true);
  const input = { context: result.context, sources: prepared.sources.map((_source, index) => ({
    captureId: `capture-${index + 1}`, accountId: `account-${index + 1}` })),
  batches: prepared.sources.map(source => source.events.map(item => ({ events: [item.event] }))),
  acceptanceOrder: result.schedule, events: result.events, snapshots: result.snapshots };
  assert.equal(result.snapshots.at(-1).sources[0].rounds[0].sections.combatResults.length, 1);
  for (const [reason, mutate] of [
    ['combat_origin:5:capture-1:3', row => { row.value.kind = 'combat_pairing'; }],
    ['combat_provenance:5:capture-1:3:damageApplied', row => { row.value.damageApplied = 999; }],
    ['combat_provenance:5:capture-1:3:healthLost', row => { delete row.value.healthLost; }],
    ['combat_provenance:5:capture-1:3:source.evidence', row => { row.value.source.evidence = 'attack_value'; }],
    ['combat_fabrication:5:capture-1:3:ghost', row => { row.value.ghost = false; }],
    ['combat_authority:5:capture-1:3', row => { row.sourceContext.localRole = 'spectator'; }],
  ]) {
    const snapshots = structuredClone(result.snapshots);
    mutate(snapshots.at(-1).sources[0].rounds[0].sections.combatResults[0]);
    const invalid = auditAcceptedRoomSnapshots({ ...input, snapshots });
    assert.equal(invalid.passed, false); assert.ok(invalid.errors.includes(reason), JSON.stringify(invalid.errors));
  }
});

test('rev6 oracle independently checks private coin-cap authority, exact terminal values and minimal fields including explicit unknown', () => {
  const prepared = fixture();
  for (const [index, source] of prepared.sources.entries()) source.events.push({ offsetMs: 600, event: {
    ...event(3, 'coin_cap_snapshot', index + 1), phase: 'combat', visibility: 'owner_private',
    payload: { playerId: index + 1, coinCap: index === 0 ? 99 : null,
      coinCapEvidence: index === 0 ? 'battlegrounds_gold_cap:3148' : null,
      trigger: 'player_terminal:LOST', stateQuality: 'observed_tag_state', final: true,
      currentCoins: 3, raw: 'PRIVATE_RAW' }, evidence: { eventId: `fixture:${index + 1}:3`, ownerPlayerId: index + 1 },
  } });
  const result = createOfflineRoomOracle({ prepared, roomId: 'room-1', gameUuid: 'game-1' });
  assert.equal(result.integrity.passed, true, JSON.stringify(result.integrity));
  const input = { context: result.context, sources: prepared.sources.map((_source, index) => ({
    captureId: `capture-${index + 1}`, accountId: `account-${index + 1}`, sourceContext: { localPlayerId: index + 1 } })),
  batches: prepared.sources.map(source => source.events.map(item => ({ events: [item.event] }))),
  acceptanceOrder: result.schedule, events: result.events, snapshots: result.snapshots };
  assert.equal(auditAcceptedRoomSnapshots(input).passed, true);
  const rounds = result.snapshots.at(-1).sources.map(source => source.rounds[0]);
  assert.equal(rounds.every(round => Object.keys(round.sections).length === 13), true);
  assert.deepEqual(rounds.map(round => round.sections.coinCaps[0].value.coinCap), [99, null]);
  assert.doesNotMatch(JSON.stringify(result.snapshots), /PRIVATE_RAW|currentCoins/);
  for (const [reason, mutate] of [
    ['coin_cap_origin:5:capture-1:3', row => { row.value.kind = 'economy_snapshot'; }],
    ['coin_cap_provenance:5:capture-1:3:coinCap', row => { row.value.coinCap = 18; }],
    ['coin_cap_provenance:5:capture-1:3:coinCapEvidence', row => { row.value.coinCapEvidence = 'MAXRESOURCES'; }],
    ['coin_cap_provenance:5:capture-1:3:final', row => { row.value.final = false; }],
    ['coin_cap_provenance:5:capture-1:3:trigger', row => { row.value.trigger = 'round_start'; }],
    ['coin_cap_authority:5:capture-1:3', row => { row.sourceContext.localRole = 'spectator'; }],
    ['coin_cap_authority:5:capture-1:3', row => { row.value.playerId = 'seat-2'; }],
    ['coin_cap_minimal_fields:5:capture-1:3', row => { row.value.currentCoins = 3; }],
  ]) {
    const snapshots = structuredClone(result.snapshots); mutate(snapshots.at(-1).sources[0].rounds[0].sections.coinCaps[0]);
    const invalid = auditAcceptedRoomSnapshots({ ...input, snapshots });
    assert.equal(invalid.passed, false); assert(invalid.errors.includes(reason), JSON.stringify(invalid.errors));
  }
  const snapshots = structuredClone(result.snapshots);
  snapshots.at(-1).sources[1].rounds[0].sections.coinCaps[0].value.coinCap = 0;
  assert(auditAcceptedRoomSnapshots({ ...input, snapshots }).errors.includes('coin_cap_provenance:5:capture-2:3:coinCap'));
  for (const change of [event => { event.visibility = 'public'; }, event => { event.evidence.ownerPlayerId = 2; }]) {
    const batches = structuredClone(input.batches); change(batches[0][2].events[0]);
    assert(auditAcceptedRoomSnapshots({ ...input, batches }).errors.includes('coin_cap_authority:5:capture-1:3'));
  }
});

test('oracle accepts the measured commit order but rejects duplicates, omissions, and source reordering', () => {
  const prepared = fixture(), options = { prepared, roomId: 'room-1', gameUuid: 'game-1',
    batchOptions: { maximumEvents: 1 } };
  const acceptanceOrder = [{ sourceIndex: 1, batchIndex: 0 }, { sourceIndex: 0, batchIndex: 0 },
    { sourceIndex: 1, batchIndex: 1 }, { sourceIndex: 0, batchIndex: 1 }];
  assert.deepEqual(createOfflineRoomOracle({ ...options, acceptanceOrder }).schedule, acceptanceOrder);
  assert.throws(() => createOfflineRoomOracle({ ...options, acceptanceOrder: acceptanceOrder.slice(1) }),
    /must remain sequential|covers/);
  assert.throws(() => createOfflineRoomOracle({ ...options,
    acceptanceOrder: [acceptanceOrder[0], acceptanceOrder[0], ...acceptanceOrder.slice(1)] }), /duplicate/);
  assert.throws(() => createOfflineRoomOracle({ ...options, acceptanceOrder: [
    { sourceIndex: 0, batchIndex: 1 }, { sourceIndex: 0, batchIndex: 0 },
    { sourceIndex: 1, batchIndex: 0 }, { sourceIndex: 1, batchIndex: 1 },
  ] }), /must remain sequential/);
});

test('room event comparison is strict except for the database cursor', () => {
  const expected = createOfflineRoomOracle({ prepared: fixture(), roomId: 'room-1', gameUuid: 'game-1' }).events;
  const online = expected.map((value, index) => ({ cursor: 100 + index, ...structuredClone(value) }));
  assert.equal(compareRoomEvents(expected, online).equal, true);
  online[0].value = 999;
  const mismatch = compareRoomEvents(expected, online);
  assert.equal(mismatch.equal, false); assert.equal(mismatch.mismatches.length, 1); assert.equal(mismatch.mismatches[0].index, 0);
  assert.notEqual(mismatch.expectedDigest, mismatch.actualDigest);
});

test('restart checkpoint requires the same capture and resumes exactly at durable ack plus one', () => {
  const checkpoint = createCaptureResumeCheckpoint({ captureId: 'capture-a', durableAck: 63, totalEvents: 100 });
  assert.deepEqual(checkpoint, { captureId: 'capture-a', durableAck: 63, nextSeq: 64, totalEvents: 100,
    remainingEvents: 37, transport: { epoch: null, chunk: 0, reset: true } });
  assert.deepEqual(verifyCaptureResume({ checkpoint, captureId: 'capture-a', firstSeq: 64, finalAck: 100 }), {
    captureId: 'capture-a', resumedFromAck: 63, firstSeq: 64, finalAck: 100,
    acknowledgedAfterRestart: 37, complete: true });
  assert.throws(() => verifyCaptureResume({ checkpoint, captureId: 'capture-b', firstSeq: 64, finalAck: 100 }), /same capture/);
  assert.throws(() => verifyCaptureResume({ checkpoint, captureId: 'capture-a', firstSeq: 65, finalAck: 100 }), /ack\+1/);
  assert.throws(() => createCaptureResumeCheckpoint({ captureId: 'capture-a', durableAck: 101, totalEvents: 100 }), /at least durableAck/);
});

test('oracle room context rejects duplicate fixture seats', () => {
  const sources = fixture().sources.map(value => ({ ...value, seat: 1 }));
  assert.throws(() => createOracleRoomContext({ roomId: 'room-1', gameUuid: 'game-1', sources }), /unique/);
});
