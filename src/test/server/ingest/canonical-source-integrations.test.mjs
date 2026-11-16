import assert from 'node:assert/strict';
import test from 'node:test';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { compileSourceInputs } from '#server/engine/room/records/source-inputs.mjs';
import { decodeLegacySourceSet } from '#scripts/maintenance/room-record-conversion/source-input-decoder.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { currentIngestGameClock } from '#server/ingest/integration/ingest-game-clock.mjs';
import { projectIngestCompanionDisplay, selectedCompanionSnapshot } from '#server/ingest/integration/ingest-companion-projection.mjs';
import { projectRoomLiveStage } from '#server/ingest/integration/ingest-live-stage.mjs';
import { projectRoomMatchmaking } from '#server/ingest/integration/ingest-matchmaking.mjs';
import { coinCapEvidencePatch, projectCoinCapStates } from '#server/ingest/integration/ingest-coin-cap.mjs';
import { sourceActiveCombatEvents, effectiveCombatEvents, combatEliminationTiming } from '#server/ingest/combat/ingest-combat-state.mjs';
import { settlementReviewCurrentValue } from '#server/ingest/settlement/ingest-settlement-display.mjs';
import { gameNameEvidence, validateGameNameChoice, projectRoomGameNames } from '#server/tournament/room-game-names.mjs';
import { INGEST_REVIEW_COMMANDS } from '#server/engine/room/commands/ingest-reviews.mjs';
import { projectIngestStates } from '#server/engine/rules/adapters/ingest-state-projection.mjs';
import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';

const ids = [...'ABCDEFGH'], at = '2026-11-15T12:00:00.000Z';
const scope = { roomId: 'canonical-integration', roomRound: 1, attemptId: null, gameUuid: 'canonical-game' };
const state = { activity: 'active', status: null, withdrawal: 'live', reportedDispute: 'none' };
function room() {
  return { id: scope.roomId, roundNumber: 1, meta: { revision: 1 }, phase: 'playing', rounds: [],
    players: ids.map((id, index) => ({ id, name: id, seat: index + 1,
      accountId: id === 'A' ? 'owner-account' : `account:${id}` })),
    current: { god: {}, records: { draft: createDraftRecords(), declarations: createDeclarationRecords(),
      facts: createFactRecords(), decisions: createDecisionRecords(), receipts: createReceiptRecords(),
      observations: { ...createObservationRecords(), scope: structuredClone(scope) } } } };
}
const refFor = document => ({ kind: document.kind, documentHash: contentHash(document) });
const formalContext = () => ({ version: 2, roomRound: 1, gameUuid: scope.gameUuid, enabled: true });

// This is an explicit, local one-time conversion author. Each original body is
// hashed, decoded by the production conversion tool, and closed by the real
// finite-protocol finalizer. It never attaches automatic/formal/factPool bags.
// Snapshot inputs below come from the actual source reducer and sealed protocol;
// selected metadata identifies that exact seal, never a saved rule outcome.
function converted(value, { automatic = {}, formal = {}, snapshots = [], selected = snapshots.at(-1) } = {}) {
  const documents = [...Object.entries(automatic).map(([field, original]) => ({ kind: 'legacy_automatic',
    payload: { scope, field, value: structuredClone(original) } })),
  ...Object.entries(formal).map(([field, original]) => ({ kind: 'legacy_unique_formal',
    payload: { scope, field, value: structuredClone(original) } }))];
  const originalRefs = documents.map(refFor);
  const resolve = reference => documents.find(document => document.kind === reference.kind
    && contentHash(document) === reference.documentHash) ?? null;
  const legacy = decodeLegacySourceSet({ scope, sources: originalRefs, resolve });
  const inputs = [...legacy.payload.inputs];
  for (const snapshot of snapshots) {
    const original = { kind: 'sealed_snapshot', payload: snapshot }, reference = refFor(original);
    documents.push(original); originalRefs.push(reference);
    inputs.push({ kind: 'snapshot', origin: { source: reference, path: ['payload'] }, authority: 'automatic',
      sourceState: { ...state }, coordinates: {}, binding: {},
      reference: { identity: {}, key: {}, evidenceRefs: [] }, missing: [], data: snapshot });
  }
  const document = compileSourceInputs({ scope, owner: { kind: 'conversion' }, originals: originalRefs,
    legacySources: legacy.payload.legacySources, inputs }, { resolve });
  const selectedSnapshotAdmission = selected ? { document: refFor({ kind: 'sealed_snapshot', payload: selected }),
    digest: selected.digest, contextRevision: selected.contextRevision,
    sourceWatermarks: selected.sourceWatermarks, players: value.players } : null;
  const resolveSourceValue = pointer => {
    let target = resolve(pointer.source);
    if (!target) throw new TypeError('Missing exact original document');
    for (const key of pointer.path) {
      if (target == null || !Object.hasOwn(target, key)) throw new TypeError('Missing exact original path');
      target = target[key];
    }
    return target;
  };
  const boundary = immutable({ scope, sourceInputs: document.payload.inputs,
    selectedSnapshotAdmission, admittedSnapshotAdmissions: [], resolveSourceValue, diagnostics: [] });
  Object.defineProperty(value, 'observationInputs', { value: boundary, writable: true, configurable: true });
  return { value, document, documents, boundary };
}
function seal(value, coinCap = 25) {
  const sourceId = 'canonical-source', reducer = createSourceReducer({ captureId: sourceId, verify: true,
    sourceContext: { gameUuid: scope.gameUuid, gameType: 'friendly', localRole: 'player', localPlayerId: 1,
      perspectiveOwner: 1, isSpectating: false, intervalId: 'canonical-interval' } });
  reducer.applyBatch([{ seq: 1, kind: 'player_snapshot', gameRound: 4, phase: 'recruit', visibility: 'public',
    observedAt: at, evidence: { eventId: 'original-board' }, payload: { boundary: 'round_start', quality: 'observed_partial',
      players: ['C', 'A', 'B', 'D', 'E', 'F', 'G', 'H'].map((id, index) => ({ playerId: ids.indexOf(id) + 1,
        placement: index + 1, health: 30 })) } },
  { seq: 2, kind: 'coin_cap_snapshot', gameRound: 8, phase: 'complete', visibility: 'owner_private',
    observedAt: at, evidence: { eventId: `original-cap-${coinCap}`, ownerPlayerId: 1 }, payload: {
      playerId: 1, coinCap, coinCapEvidence: 'battlegrounds_gold_cap:3148', trigger: 'player_terminal:LOST',
      stateQuality: 'observed_tag_state', final: true } }]);
  return createRuleSnapshot({ context: { ...scope, revision: value.meta.revision, players: value.players,
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'owner-account', summary: structuredClone(reducer.getSummary()) }] });
}
const clockFormal = () => ({ ...formalContext(), gameClock: { gameRound: 9, phase: 'complete', evidenceFactId: 'original-clock' },
  gameClockBinding: { roomRound: 1, gameUuid: scope.gameUuid }, gameClockRevision: 3 });
const reports = [{ playerId: 'A', matchmaking: { stage: 'matching', observedAt: at, attemptId: 'original-match' } }];

test('converted exact clock is read directly; source bodies, missing leaves and scope never become a fallback', () => {
  const f = converted(room(), { formal: clockFormal() }), before = structuredClone(f.documents);
  assert.deepEqual(currentIngestGameClock(f.value), { gameRound: 9, phase: 'complete', evidenceFactId: 'original-clock' });
  for (const name of ['automatic', 'formal', 'factPool', 'snapshot']) assert.equal(Object.hasOwn(f.boundary, name), false);
  assert.deepEqual(f.documents, before);
  assert.equal(currentIngestGameClock(converted(room(), { formal: { ...clockFormal(), gameClockBinding: null } }).value), null);
  assert.equal(currentIngestGameClock(converted(room(), { formal: { ...clockFormal(), gameClockRevision: 0 } }).value), null);
  const foreign = { ...f.boundary, scope: { ...scope, attemptId: 'other-attempt' } };
  f.value.observationInputs = foreign;
  assert.equal(currentIngestGameClock(f.value), null);
});

test('game name evidence keeps original whitespace, partial/null absence, strict ownership and viewer clipping', () => {
  const names = { A: { gameName: '  Original Game ID  ', evidenceFactId: 'original-name-proof' },
    B: { gameName: 'name-only' }, C: {}, D: { gameName: '   ', evidenceFactId: 'proof' },
    E: { gameName: 'valid', evidenceFactId: '' } };
  const f = converted(room(), { formal: { ...formalContext(), gameNames: names } });
  assert.deepEqual(gameNameEvidence(f.value, 'A'), names.A);
  for (const id of ['B', 'C', 'D', 'E', 'constructor']) assert.equal(gameNameEvidence(f.value, id), null);
  assert.equal(gameNameEvidence(converted(room(), { formal: { ...formalContext(), gameNames: null } }).value, 'A'), null);
  const fail = (message, status) => { throw Object.assign(new Error(message), { status }); };
  assert.deepEqual(validateGameNameChoice(f.value, f.value.players[0], { mode: 'game', ...names.A }, fail), { mode: 'game', ...names.A });
  assert.throws(() => validateGameNameChoice(f.value, f.value.players[0], { playerId: 'B', mode: 'game', ...names.A }, fail), { status: 403 });
  assert.throws(() => validateGameNameChoice(f.value, f.value.players[0], { mode: 'game', gameName: 'changed', evidenceFactId: 'original-name-proof' }, fail), { status: 409 });
  assert.deepEqual(projectRoomGameNames(names, { playerId: 'A' }).A, names.A);
  assert.deepEqual(projectRoomGameNames(names, { playerId: 'B' }).A, { gameName: names.A.gameName });
});

test('live stage and matchmaking close only from the selected typed context and real evidence, not a prior room scope', () => {
  const waiting = converted(room());
  assert.deepEqual(projectRoomMatchmaking(waiting.value, reports), { stage: 'matching', roomId: scope.roomId, roundNumber: 1 });
  assert.equal(projectRoomLiveStage(waiting.value, { matchmaking: reports }, null, Date.parse(at)).value.stage, 'matching');
  const hero = converted(room(), { formal: formalContext() });
  assert.equal(projectRoomMatchmaking(hero.value, reports), null);
  assert.equal(projectRoomLiveStage(hero.value, {}, null, Date.parse(at)).value.stage, 'hero_selection');
  hero.value.observationInputs = { ...hero.boundary, scope: { ...scope, roomRound: 2 } };
  assert.notEqual(projectRoomMatchmaking(hero.value, reports), null);
});

test('multiple real seals select only the exact authenticated reference; zero, foreign and duplicate matches never select a head', () => {
  const value = room(), older = seal(value, 25), current = seal(value, 31);
  const f = converted(value, { formal: formalContext(), snapshots: [older, current], selected: current });
  assert.equal(selectedCompanionSnapshot(value).digest, current.digest);
  assert.equal(projectCoinCapStates(value).find(row => row.playerId === 'A').coinCap, 31);
  const display = projectIngestCompanionDisplay(value);
  assert.equal(display.rosterStatus.gameRound, 8);
  const stage = projectRoomLiveStage(value, {}, null, Date.parse(at));
  assert.equal(stage.value.stage, 'in_game'); assert.equal(stage.value.gameRound, 8); assert.equal(stage.value.since, at);
  for (const document of [null, { kind: 'sealed_snapshot', documentHash: 'f'.repeat(64) }]) {
    value.observationInputs = { ...f.boundary, selectedSnapshotAdmission: document ? { ...f.boundary.selectedSnapshotAdmission, document } : null };
    assert.equal(selectedCompanionSnapshot(value), null); assert.deepEqual(projectCoinCapStates(value), []);
  }
  value.observationInputs = { ...f.boundary, sourceInputs: [...f.boundary.sourceInputs,
    f.boundary.sourceInputs.find(input => input.kind === 'snapshot' && input.data.digest === current.digest)] };
  assert.equal(selectedCompanionSnapshot(value), null);
});

test('typed combat coordinates and original trigger evidence retain source activity, earliest death and human ownership rules', () => {
  const raw = [{ id: 'early', killerId: 'A', victimId: 'B', gameRound: 3, lethal: true, source: 'companion',
    ingestCombat: { state: 'active', authority: 'ingest_auto' }, ingestPufferfishManualTrigger: false,
    ingestPufferfishTrigger: { alivePlayerIds: ['A', 'B', 'C'] },
    ingestPufferfish: { state: 'active', authority: 'ingest_auto', scopeKey: 'original-scope-key' } },
  { id: 'later', killerId: 'C', victimId: 'B', gameRound: 4, lethal: true, source: 'companion' },
  { id: 'ghost', killerId: 'B', victimId: 'D', gameRound: 5, lethal: true, source: 'companion' },
  { id: 'inactive', killerId: 'D', victimId: 'E', gameRound: 2, lethal: true, source: 'companion',
    ingestCombat: { state: 'suspended', authority: 'ingest_auto' } }];
  const f = converted(room(), { automatic: { combatEvents: raw } }), before = structuredClone(f.documents);
  assert.deepEqual(sourceActiveCombatEvents(f.value).map(row => [row.id, row.gameRound]), [['early', 3], ['later', 4], ['ghost', 5]]);
  const events = effectiveCombatEvents(f.value);
  assert.deepEqual(events.map(row => row.id), ['early']);
  assert.deepEqual(events[0].triggerEvidence, { manual: false, trigger: { alivePlayerIds: ['A', 'B', 'C'] },
    marker: { state: 'active', authority: 'ingest_auto', scopeKey: 'original-scope-key' }, combatMarker: { authority: 'ingest_auto' } });
  assert.equal(Object.hasOwn(events[0], 'ingestCombat'), false); assert.deepEqual(f.documents, before);
  f.value.current.records.facts.eliminationRounds.B = 4;
  assert.deepEqual(effectiveCombatEvents(f.value).map(row => row.id), ['later']);
  assert.deepEqual(combatEliminationTiming(f.value, 'B'), { round: 4, authority: 'human' });
});

test('typed death ownership keeps exact scope and does not make an unmarked manual scalar automatic', () => {
  const ledger = { scope, automaticEliminationRounds: { B: 4 }, ownership: { eliminations: { B: { authority: 'ingest_auto', value: 4 } } } };
  const f = converted(room(), { automatic: { ingestSettlementLedger: ledger } });
  assert.deepEqual(combatEliminationTiming(f.value, 'B'), { round: 4, authority: 'automatic' });
  f.value.current.records.facts.eliminationRounds.B = 4;
  assert.deepEqual(combatEliminationTiming(f.value, 'B'), { round: 4, authority: 'human' });
});

test('coin-cap admission keeps the exact original report identity and hash domain without touching source documents', () => {
  const value = room(), snapshot = seal(value), source = refFor({ kind: 'sealed_snapshot', payload: snapshot });
  value.current.records.observations.admissions.push({ id: 'actual-admission', at, document: source, digest: snapshot.digest,
    contextRevision: snapshot.contextRevision, sourceWatermarks: snapshot.sourceWatermarks, players: value.players, scope });
  const f = converted(value, { formal: formalContext(), snapshots: [snapshot], automatic: {
    achievementReports: [{ id: 'original-cap-report', playerId: 'A', coinCap: 24, status: 'approved', authority: 'ingest_auto',
      evidenceDigest: 'original-older-digest', revisions: [], revision: 2 }] } });
  const before = structuredClone(f.documents), originalAdmissions = structuredClone(value.current.records.observations.admissions);
  const result = coinCapEvidencePatch(value, snapshot, { at, id: () => { throw new Error('Must retain original report identity'); } });
  assert.deepEqual(result.patch['current.records.observations.admissions'][0].coinCapUpdates, [{ playerId: 'A', reportId: 'original-cap-report' }]);
  assert.deepEqual(value.current.records.observations.admissions, originalAdmissions); assert.deepEqual(f.documents, before);
  value.current.records.facts.achievementClaims.push({ id: 'manual-cap', playerId: 'A', coinCap: 99 });
  const retained = coinCapEvidencePatch(value, snapshot, { at, id: () => { throw new Error('Human claim must not be replaced'); } });
  assert.equal(Object.hasOwn(retained.patch['current.records.observations.admissions'][0], 'coinCapUpdates'), false);
});

test('review validates the actual automatic-only pool, preserves callable boundary while cloning, and rejects stale or foreign candidates', () => {
  const value = room(), snapshot = seal(value), manualBoard = { players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) };
  value.current.records.facts.entries.push({ id: 'original-human-board', kind: 'board.recruitStart', key: { gameRound: 4 },
    value: manualBoard, scope, version: 1, status: 'accepted', authority: 'human', createdAt: at, history: [] });
  const f = converted(value, { formal: formalContext(), snapshots: [snapshot] });
  const pool = automaticFactPool(value);
  assert.ok(pool); assert.equal(pool.snapshotDigest, snapshot.digest);
  const projection = projectIngestStates(value, { game: { scope }, activations: [], resolvedActivations: [] });
  const candidate = projection.ingestReviews.find(row => row.kind === 'board.recruitStart');
  assert.ok(candidate); assert.equal(candidate.currentValue.players.find(row => row.place === 1).playerId, 'C');
  const cmd = INGEST_REVIEW_COMMANDS.find(row => row.type === 'review_ingest_lion');
  const payload = { type: cmd.type, reviewId: candidate.id, evidenceDigest: candidate.digest, decision: 'use_current', note: '' };
  let counter = 0;
  const ctx = { actor: { role: 'judge', id: 'judge', name: 'Judge' }, session: { name: 'Judge' }, at,
    id: () => `review-${++counter}`, projection };
  Object.defineProperty(value, 'observationInputs', { value: f.boundary, writable: true, configurable: true, enumerable: true });
  const persistent = input => Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'observationInputs'));
  const before = structuredClone(persistent(value)), documentsBefore = structuredClone(f.documents);
  assert.throws(() => structuredClone(value), { name: 'DataCloneError' });
  assert.doesNotThrow(() => cmd.validate(value, payload, ctx));
  const result = cmd.write(value, payload, ctx);
  assert.equal(result.patch['current.records.facts.entries'][0].version, 2);
  assert.equal(result.patch['current.records.facts.entries'][0].value.players.find(row => row.place === 1).playerId, 'C');
  assert.deepEqual(persistent(value), before); assert.deepEqual(f.documents, documentsBefore); assert.equal(value.observationInputs, f.boundary);
  assert.throws(() => cmd.validate(value, payload, { ...ctx, projection: { ingestReviews: [{ ...candidate, automaticRefs: [] }] } }), { status: 409 });
  assert.throws(() => cmd.validate(value, payload, { ...ctx, actor: { role: 'player', id: 'A' } }), { status: 403 });
  assert.throws(() => cmd.validate(value, { ...payload, evidenceDigest: 'f'.repeat(64) }, ctx), { status: 409 });
  value.observationInputs = { ...f.boundary, selectedSnapshotAdmission: null };
  assert.throws(() => cmd.validate(value, payload, ctx), { status: 409 });
});

test('settlement current-value projection exposes only finite candidate fields and never substitutes a current declaration', () => {
  const value = room();
  value.current.records.declarations.uses.push({ id: 'viper-original', payload: { gameRound: 10, targetRank: 2, targetId: 'B' } });
  value.current.records.decisions.declarationReviews.push({ id: 'viper-original', viperTargetProof: {
    lastRevision: { updateId: 'original-revision', binding: { gameRound: 10, targetRank: 2, targetId: 'C' } } } });
  assert.deepEqual(settlementReviewCurrentValue(value, { requirement: 'viper_target', requestId: 'viper-original',
    currentValue: { hitIndex: 0, gameRound: 10, targetRank: 2, targetId: 'B', evidence: 'original' } }),
  { requestId: 'viper-original', hitIndex: 0, gameRound: 10, targetRank: 2, targetId: 'B' });
  assert.equal(settlementReviewCurrentValue(value, { requirement: 'viper_target', currentValue: { gameRound: 10, targetRank: 2, targetId: 'B' } }), undefined);
  assert.equal(settlementReviewCurrentValue(value, { requirement: 'unknown', currentValue: 4 }), undefined);
});
