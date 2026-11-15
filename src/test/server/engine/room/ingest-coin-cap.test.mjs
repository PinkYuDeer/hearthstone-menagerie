import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { setReportCases } from '#test/server/support/fact-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { coinCapEvidencePatch, applyCoinCapSnapshot } from '#server/ingest/integration/ingest-coin-cap.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { room, at, ids } from '#test/server/engine/room/support/fixture.mjs';

// Pure admission boundary: all observations pass through the real source
// reducer and sealed snapshot. No achievement result or automatic state is mocked.
function input() {
  const value = room();
  value.formalCompanion = { enabled: true, version: 2, roomRound: 1, gameUuid: 'coin-game' };
  value.current.achievementReports = [];
  return value;
}
function snapshot(value, { coinCap = 25, localRole = 'player', visibility = 'owner_private', subject = 1 } = {}) {
  const sourceId = 'coin-source';
  const source = createSourceReducer({ captureId: sourceId, verify: true, sourceContext: {
    gameUuid: 'coin-game', gameType: 'friendly', localRole, localPlayerId: 1, perspectiveOwner: 1,
    isSpectating: localRole === 'spectator', intervalId: 'coin-interval',
  } });
  source.applyBatch([{ seq: 1, kind: 'coin_cap_snapshot', gameRound: 8, phase: 'complete', visibility,
    observedAt: at, evidence: { eventId: 'real-coin-observation', ownerPlayerId: 1 }, payload: {
      playerId: subject, coinCap, coinCapEvidence: 'battlegrounds_gold_cap:3148', trigger: 'player_terminal:LOST',
      stateQuality: 'observed_tag_state', final: true,
    } }]);
  return createRuleSnapshot({ context: { roomId: value.id, roomRound: value.roundNumber,
    attemptId: null, gameUuid: 'coin-game', revision: value.revision,
    players: value.players.map(player => ({ ...player, accountId: player.id === 'A' ? 'coin-account' : `account:${player.id}` })),
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'coin-account', summary: structuredClone(source.getSummary()) }] });
}
function apply(value, patch) {
  for (const [path, record] of Object.entries(patch)) value.current[path.slice('current.'.length)] = structuredClone(record);
}

test('coin-cap admission: reliable own private terminal observation → original value/report only; spectator, public and foreign-subject evidence cannot supply private cap', () => {
  const value = input(), seal = snapshot(value), before = structuredClone(value);
  const result = coinCapEvidencePatch(value, seal, { at, id: () => 'coin-report' });
  assert.deepEqual(value, before);
  assert.deepEqual(Object.keys(result.patch).sort(), ['current.achievementReports', 'current.ingestCoinCapLedger']);
  const [report] = result.patch['current.achievementReports'];
  assert.equal(report.id, 'coin-report'); assert.equal(report.coinCap, 25); assert.equal(report.playerId, 'A');
  assert.equal(report.authority, 'ingest_auto'); assert.equal(report.createdAt, at); assert.equal(report.status, 'approved');
  assert.equal(report.evidenceDigest.length, 64); assert.deepEqual(report.revisions, []);
  assert.equal(Object.hasOwn(result.patch, 'formalCompanion'), false); assert.equal(value.formalCompanion.coinCaps, undefined);
  for (const options of [{ localRole: 'spectator' }, { visibility: 'public' }, { subject: 2 }]) {
    const rejected = coinCapEvidencePatch(value, snapshot(value, options), { at, id: () => 'never-a-private-report' });
    assert.deepEqual(rejected.patch['current.achievementReports'], []);
  }
});

test('coin-cap admission: human report keeps ownership; newer own value retains original source history and exact seal replay consumes no id', () => {
  const manual = input(); setReportCases(manual, 'achievementClaims', [{
    claim: { id: 'human', playerId: 'A', coinCap: 99, authority: 'human', revisions: [] },
    review: { id: 'human', status: 'approved' }, observation: { id: 'human', source: 'judge' } }]);
  const held = coinCapEvidencePatch(manual, snapshot(manual), { at, id: () => { throw new Error('manual record must not be replaced'); } });
  assert.deepEqual(held.patch['current.achievementReports'], manual.current.achievementReports);
  const value = input(), first = snapshot(value);
  apply(value, coinCapEvidencePatch(value, first, { at, id: () => 'auto-report' }).patch);
  const original = structuredClone(value.current.achievementReports[0]), newer = snapshot(value, { coinCap: 30 });
  const revised = coinCapEvidencePatch(value, newer, { at: '2026-11-08T14:00:00.000Z', id: () => 'not-replaced-id' });
  const report = revised.patch['current.achievementReports'][0];
  assert.equal(report.id, original.id); assert.equal(report.coinCap, 30); assert.equal(report.revision, 2);
  assert.equal(report.createdAt, at); assert.equal(report.revisions[0].coinCap, 25);
  assert.equal(report.revisions[0].evidenceDigest, original.evidenceDigest); assert.equal(report.revisions[0].replacedAt, '2026-11-08T14:00:00.000Z');
  apply(value, revised.patch);
  assert.deepEqual(coinCapEvidencePatch(value, newer, { at, id: () => { throw new Error('replay must not allocate'); } }), { patch: {} });
  // The original two-argument writer retains its public signature and default behavior.
  const legacy = input(); assert.equal(applyCoinCapSnapshot(legacy, first, { now: () => at, id: () => 'legacy-report' }), true);
  assert.equal(legacy.current.achievementReports[0].coinCap, 25); assert.equal(legacy.formalCompanion.coinCaps[0].state, 'final');
});

test('coin-cap admission: invalid seal, scope, archive or failing injected id → failure leaves original reports and metadata untouched', () => {
  const value = input(), seal = snapshot(value), before = structuredClone(value);
  const corrupt = structuredClone(seal); corrupt.sources[0].throughSeq++;
  assert.throws(() => coinCapEvidencePatch(value, corrupt, { at, id: () => 'unused' }), /invalid_ingest_rule_evidence/);
  for (const mutate of [copy => { copy.roundNumber++; }, copy => { copy.current.companionAttemptId = 'other'; },
    copy => { copy.formalCompanion.gameUuid = 'other'; }, copy => { copy.phase = 'finished'; },
    copy => { copy.rounds = [{ number: 1, records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords() }, confirmedAt: at }]; }]) {
    const changed = structuredClone(value); mutate(changed); const original = structuredClone(changed);
    assert.throws(() => coinCapEvidencePatch(changed, seal, { at, id: () => 'unused' }), { status: 409 });
    assert.deepEqual(changed, original);
  }
  assert.throws(() => coinCapEvidencePatch(value, seal, { at, id: () => { throw new Error('injected failure'); } }), /injected failure/);
  assert.deepEqual(value, before);
});
