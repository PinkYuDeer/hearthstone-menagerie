import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { automaticCoinCapReports } from '#server/engine/rules/automatic-coin-cap.mjs';
import { factRecordRows } from '#server/engine/rules/shared/fact-records.mjs';
import { sourceInputs } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { acceptIngestSnapshot, finalizeSnapshotSourceInputs } from '#server/ingest/integration/ingest-command-records.mjs';
import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { setReportCases } from '#test/server/support/fact-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { coinCapEvidencePatch, projectCoinCapStates } from '#server/ingest/integration/ingest-coin-cap.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { room, at, ids } from '#test/server/engine/room/support/fixture.mjs';
import { buildRoom, setStored, stored } from '#test/server/support/room-builder.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { gameplayAchievementEvents } from '#server/achievements/gameplay-achievements.mjs';

// Pure admission boundary: all observations pass through the real source
// reducer and sealed snapshot. No achievement result or automatic state is mocked.
function input() {
  const value = room();
  stored(value).observations.scope = { roomId: value.id, roomRound: stored(value).game, attemptId: null, gameUuid: 'coin-game' };
  return value;
}
function snapshot(value, { coinCap = 25, localRole = 'player', visibility = 'owner_private', subject = 1, priorCoinCaps = [] } = {}) {
  const sourceId = 'coin-source';
  const source = createSourceReducer({ captureId: sourceId, verify: true, sourceContext: {
    gameUuid: 'coin-game', gameType: 'friendly', localRole, localPlayerId: 1, perspectiveOwner: 1,
    isSpectating: localRole === 'spectator', intervalId: 'coin-interval',
  } });
  source.applyBatch([...priorCoinCaps, coinCap].map((observedCoinCap, index) => ({ seq: index + 1, kind: 'coin_cap_snapshot', gameRound: 8, phase: 'complete', visibility,
    observedAt: at, evidence: { eventId: index === 0 ? 'real-coin-observation' : `real-coin-observation-${index + 1}`, ownerPlayerId: 1 }, payload: {
      playerId: subject, coinCap: observedCoinCap, coinCapEvidence: 'battlegrounds_gold_cap:3148', trigger: 'player_terminal:LOST',
      stateQuality: 'observed_tag_state', final: true,
    } })));
  return createRuleSnapshot({ context: { roomId: value.id, roomRound: stored(value).game,
    attemptId: null, gameUuid: 'coin-game', revision: stored(value).revision,
    players: stored(value).players.map(player => ({ ...player, accountId: player.id === 'A' ? 'coin-account' : `account:${player.id}` })),
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'coin-account', summary: structuredClone(source.getSummary()) }] });
}
function apply(value, patch) {
  const result = structuredClone(value);
  for (const [path, record] of Object.entries(patch)) {
    const keys = path.split('.'), leaf = keys.pop(); let target = result;
    for (const key of keys) target = target[key] ??= {};
    target[leaf] = structuredClone(record);
  }
  return result;
}
function pipeline(value, seal, options = { at, id: () => 'fixture-default-report' }, repository = createObservationRepository()) {
  const observationSources = repository.begin();
  const admitted = acceptIngestSnapshot(value, seal, { at: options.at, id: () => `coin-admission-${seal.digest}`, observationSources });
  const input = resolvedObservationRoom(apply(value, admitted.patch), observationSources);
  const result = coinCapEvidencePatch(input, seal, options);
  const updated = apply(input, result.patch);
  const committed = resolvedObservationRoom(apply(updated, finalizeSnapshotSourceInputs(updated, observationSources)), observationSources);
  observationSources.commit();
  return { ...result, room: committed };
}
const reports = automaticCoinCapReports;

test('coin-cap admission: reliable own private terminal observation → original value/report only; spectator, public and foreign-subject evidence cannot supply private cap', () => {
  const value = input(), seal = snapshot(value), before = structuredClone(value);
  const result = pipeline(value, seal, { at, id: () => 'coin-report' });
  assert.deepEqual(value, before);
  assert.deepEqual(Object.keys(result.patch).sort(), ['current.records.observations.admissions', 'current.records.observations.watermarks']);
  const [report] = reports(result.room);
  assert.equal(report.id, 'coin-report'); assert.equal(report.coinCap, 25); assert.equal(report.playerId, 'A');
  assert.equal(report.authority, 'automatic'); assert.equal(report.createdAt, at); assert.equal(report.status, 'approved');
  assert.equal(report.evidenceDigest.length, 64); assert.deepEqual(report.revisions, []);
  assert.equal(Object.hasOwn(result.patch, 'formalCompanion'), false); assert.equal(sourceInputs(value)?.find(row => row.kind === 'coin-cap'), undefined);
  for (const options of [{ localRole: 'spectator' }, { visibility: 'public' }, { subject: 2 }]) {
    const rejected = pipeline(value, snapshot(value, options), { at, id: () => 'never-a-private-report' });
    assert.deepEqual(reports(rejected.room), []);
  }
});

test('coin-cap admission: human report keeps ownership; newer own value retains original source history and exact seal replay consumes no id', () => {
  const manualRepository = createObservationRepository();
  const manual = input(); setReportCases(manual, 'achievementClaims', [{
    claim: { id: 'human', playerId: 'A', coinCap: 99, authority: 'human', revisions: [] },
    review: { id: 'human', status: 'approved' }, observation: { id: 'human', source: 'judge' } }], { scope: stored(manual).observations.scope, observationRepository: manualRepository });
  const held = pipeline(manual, snapshot(manual), { at, id: () => { throw new Error('manual record must not be replaced'); } }, manualRepository);
  assert.equal(factRecordRows(manual, 'achievementClaims').length, 1);
  assert.deepEqual(factRecordRows(held.room, 'achievementClaims'), factRecordRows(manual, 'achievementClaims'));
  assert.deepEqual(reports(held.room), reports(manual));
  assert.deepEqual(stored(held.room).facts.achievementClaims, stored(manual).facts.achievementClaims);
  assert.equal(stored(held.room).facts.achievementClaims[0].coinCap, 99);
  const repository = createObservationRepository();
  let value = input(); const first = snapshot(value);
  value = pipeline(value, first, { at, id: () => 'auto-report' }, repository).room;
  const original = structuredClone(reports(value)[0]), newer = snapshot(value, { coinCap: 30, priorCoinCaps: [25] });
  const revised = pipeline(value, newer, { at: '2026-11-08T14:00:00.000Z', id: () => 'not-replaced-id' }, repository);
  const report = reports(revised.room)[0];
  assert.equal(report.id, original.id); assert.equal(report.coinCap, 30); assert.equal(report.revision, 2);
  assert.equal(report.createdAt, at); assert.equal(report.revisions[0].coinCap, 25);
  assert.equal(report.revisions[0].evidenceDigest, original.evidenceDigest); assert.equal(report.revisions[0].replacedAt, '2026-11-08T14:00:00.000Z');
  value = revised.room;
  assert.deepEqual(coinCapEvidencePatch(value, newer, { at, id: () => { throw new Error('replay must not allocate'); } }), { patch: {} });
  // Actual admission supplies source identity/time; default fixture command options feed the record-only writer.
  const legacy = pipeline(input(), first); assert.equal(stored(legacy.room).observations.admissions[0].coinCapUpdates.length > 0, true);
  assert.equal(reports(legacy.room)[0].coinCap, 25); assert.equal(projectCoinCapStates(legacy.room)[0].state, 'final');
});

test('coin-cap admission: invalid seal, scope, archive or failing injected id → failure leaves original reports and metadata untouched', () => {
  const value = input(), seal = snapshot(value), before = structuredClone(value);
  const corrupt = structuredClone(seal); corrupt.sources[0].throughSeq++;
  assert.throws(() => pipeline(value, corrupt, { at, id: () => 'unused' }), /invalid_ingest_rule_evidence/);
  for (const mutate of [copy => { setStored(copy, 'game', stored(copy).game + 1); }, copy => { stored(copy).observations.attempt = { id: 'other' }; },
    copy => { stored(copy).observations.scope.gameUuid = 'other'; }, copy => { setStored(copy, 'phase', 'finished'); },
    copy => { setStored(copy, 'games', [{ number: 1, records: stored(buildRoom()).records, confirmedAt: at }]); }]) {
    const changed = structuredClone(value); mutate(changed); const original = structuredClone(changed);
    assert.throws(() => pipeline(changed, seal, { at, id: () => 'unused' }), { status: 409 });
    assert.deepEqual(changed, original);
  }
  assert.throws(() => pipeline(value, seal, { at, id: () => { throw new Error('injected failure'); } }), /injected failure/);
  assert.deepEqual(value, before);
});

test('archived coin cap: an ended game is read through the engine-resolved observation inputs, never the bare stored record', () => {
  const repository = createObservationRepository(), value = input();
  const live = stored(pipeline(value, snapshot(value), undefined, repository).room);
  const archived = buildRoom({ id: live.id, phase: 'finished', game: live.game, players: live.players,
    games: [{ number: live.game, confirmedAt: at, records: structuredClone(live.records),
      results: [{ playerId: 'A', rank: 1, finalScore: 9 }] }] });
  assert.throws(() => gameplayAchievementEvents(archived), /Invalid canonical coin-cap boundary/);
  const engine = new RoomEngine({ rooms: { [archived.id]: archived }, sessions: {} }, { observationRepository: repository });
  assert.deepEqual(gameplayAchievementEvents(engine.observedRoom(archived)).map(event => event.id), ['golden_miner']);
});
