import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { automaticCoinCapReports } from '#server/engine/rules/automatic-coin-cap.mjs';
import { factRecordRows } from '#server/engine/rules/shared/fact-records.mjs';
import { sourceInputs } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { acceptIngestSnapshot, finalizeSnapshotSourceInputs } from '#server/ingest/integration/ingest-command-records.mjs';
import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { setReportCases } from '#test/server/support/fact-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { coinCapEvidencePatch, projectCoinCapStates } from '#server/ingest/integration/ingest-coin-cap.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { room, at, ids } from '#test/server/engine/room/support/fixture.mjs';

// Pure admission boundary: all observations pass through the real source
// reducer and sealed snapshot. No achievement result or automatic state is mocked.
function input() {
  const value = room();
  value.current.records.observations.scope = { roomId: value.id, roomRound: value.meta.gameNumber, attemptId: null, gameUuid: 'coin-game' };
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
  return createRuleSnapshot({ context: { roomId: value.id, roomRound: value.meta.gameNumber,
    attemptId: null, gameUuid: 'coin-game', revision: value.meta.revision,
    players: value.players.map(player => ({ ...player, accountId: player.id === 'A' ? 'coin-account' : `account:${player.id}` })),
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
    review: { id: 'human', status: 'approved' }, observation: { id: 'human', source: 'judge' } }], { scope: manual.current.records.observations.scope, observationRepository: manualRepository });
  const held = pipeline(manual, snapshot(manual), { at, id: () => { throw new Error('manual record must not be replaced'); } }, manualRepository);
  assert.equal(factRecordRows(manual, 'achievementClaims').length, 1);
  assert.deepEqual(factRecordRows(held.room, 'achievementClaims'), factRecordRows(manual, 'achievementClaims'));
  assert.deepEqual(reports(held.room), reports(manual));
  assert.deepEqual(held.room.current.records.facts.achievementClaims, manual.current.records.facts.achievementClaims);
  assert.equal(held.room.current.records.facts.achievementClaims[0].coinCap, 99);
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
  const legacy = pipeline(input(), first); assert.equal(legacy.room.current.records.observations.admissions[0].coinCapUpdates.length > 0, true);
  assert.equal(reports(legacy.room)[0].coinCap, 25); assert.equal(projectCoinCapStates(legacy.room)[0].state, 'final');
});

test('coin-cap admission: invalid seal, scope, archive or failing injected id → failure leaves original reports and metadata untouched', () => {
  const value = input(), seal = snapshot(value), before = structuredClone(value);
  const corrupt = structuredClone(seal); corrupt.sources[0].throughSeq++;
  assert.throws(() => pipeline(value, corrupt, { at, id: () => 'unused' }), /invalid_ingest_rule_evidence/);
  for (const mutate of [copy => { copy.meta.gameNumber++; }, copy => { copy.current.records.observations.attempt = { id: 'other' }; },
    copy => { copy.current.records.observations.scope.gameUuid = 'other'; }, copy => { copy.meta.phase = 'finished'; },
    copy => { copy.games = [{ number: 1, records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords() }, confirmedAt: at }]; }]) {
    const changed = structuredClone(value); mutate(changed); const original = structuredClone(changed);
    assert.throws(() => pipeline(changed, seal, { at, id: () => 'unused' }), { status: 409 });
    assert.deepEqual(changed, original);
  }
  assert.throws(() => pipeline(value, seal, { at, id: () => { throw new Error('injected failure'); } }), /injected failure/);
  assert.deepEqual(value, before);
});
