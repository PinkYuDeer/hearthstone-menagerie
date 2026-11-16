import test from 'node:test';
import assert from 'node:assert/strict';
import { automaticCoinCapReports, coinCapReportSignatureMaterial } from '#server/engine/rules/automatic-coin-cap.mjs';
import { factRecordRows, factInput, factSource, factProjection, factReportMetadata, factReviewState, factSignatureMaterial } from '#server/engine/rules/shared/fact-records.mjs';
import { coinCapEvidencePatch, projectCoinCapStates } from '#server/ingest/integration/ingest-coin-cap.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { frozenInPlace } from '#server/engine/rules/shared/immutable.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { acceptIngestSnapshot, finalizeSnapshotSourceInputs } from '#server/ingest/integration/ingest-command-records.mjs';
import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';
import { sourceValue } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { room as engineRoom, sessions } from '#test/server/engine/room/support/fixture.mjs';

const scope = { roomId: 'canonical-coin-room', roomRound: 1, attemptId: null, gameUuid: 'canonical-coin-game' };
const firstAt = '2026-11-15T13:00:00.000Z', secondAt = '2026-11-15T14:00:00.000Z';
const players = () => Array.from({ length: 8 }, (_, index) => ({ id: `p${index}`, seat: index + 1,
  name: `Frozen player ${index}`, membership: 'active', accountId: `account-${index}` }));
function room() {
  const observations = createObservationRecords(); observations.scope = scope;
  return { id: scope.roomId, meta: { phase: 'playing', gameNumber: 1,  revision: 0 }, players: players(), games: [],
    current: { records: { facts: createFactRecords(), decisions: createDecisionRecords(), observations } } };
}
function snapshot(values = [25], { final = true, sourceId = 'coin-source', eventPrefix = 'coin-event', independentValue, roomId = scope.roomId, roomPlayers = players() } = {}) {
  const capture = (id, caps) => {
    const reducer = createSourceReducer({ captureId: id, verify: true, sourceContext: {
      gameUuid: scope.gameUuid, gameType: 'friendly', localRole: 'player', localPlayerId: 1,
      perspectiveOwner: 1, isSpectating: false, intervalId: 'coin-interval' } });
    reducer.applyBatch(caps.map((coinCap, index) => ({ seq: index + 1, kind: 'coin_cap_snapshot', gameRound: 8,
      phase: 'complete', visibility: 'owner_private', observedAt: firstAt,
      evidence: { eventId: `${eventPrefix}-${id}-${index + 1}`, ownerPlayerId: 1 }, payload: {
        playerId: 1, coinCap, coinCapEvidence: 'battlegrounds_gold_cap:3148', trigger: 'player_terminal:LOST',
        stateQuality: 'observed_tag_state', final } })));
    return { sourceId: id, accountId: roomPlayers[0].accountId, summary: structuredClone(reducer.getSummary()) };
  };
  const sources = [capture(sourceId, values)];
  if (independentValue !== undefined) sources.push(capture('independent-source', [independentValue]));
  return createRuleSnapshot({ context: { ...scope, roomId, revision: 0, players: roomPlayers, bindings:
    Object.fromEntries(sources.map(source => [source.sourceId,
      Object.fromEntries(roomPlayers.map((player, index) => [index + 1, player.id]))])) }, sources });
}

/** Hand-authored canonical originals and typed inputs, never the retired aggregate decoder. */
function boundaryRoom(events = [], seeds = []) {
  const input = room(), originals = new Map(), inputs = [], admitted = [];
  const add = document => {
    const source = { kind: document.kind, documentHash: contentHash(document) };
    originals.set(source.documentHash, document); return source;
  };
  const state = status => ({ activity: 'active', status, withdrawal: 'live', reportedDispute: 'none' });
  for (const seed of seeds) {
    const source = add({ kind: 'legacy_automatic', payload: { scope, field: 'achievementReports', value: [seed.raw] } });
    inputs.push({ kind: 'coin-cap', authority: 'automatic', origin: { source, path: ['payload', 'value', 0] },
      binding: { playerId: seed.raw.playerId }, coordinates: {}, sourceState: state(seed.raw.status),
      reference: { identity: { reportId: seed.raw.id }, key: { id: seed.raw.id }, evidenceRefs: [] }, missing: [],
      metadata: { createdAt: seed.raw.createdAt, updatedAt: seed.raw.updatedAt, submittedBy: seed.raw.submittedBy },
      data: { playerName: seed.raw.playerName, coinCap: seed.raw.coinCap, revision: seed.raw.revision,
        replaySeed: seed.replaySeed, ...(Object.hasOwn(seed.raw, 'evidenceDigest') ? { evidenceDigest: seed.raw.evidenceDigest } : {}) } });
  }
  for (const [index, event] of events.entries()) {
    const source = add({ kind: 'sealed_snapshot', payload: event.snapshot });
    const admission = { id: `real-admission-${index}`, at: event.at, kind: 'sealed_snapshot', document: source,
      digest: event.snapshot.digest, contextRevision: event.snapshot.contextRevision,
      sourceWatermarks: event.snapshot.sourceWatermarks, sourceDigests: {}, players: players(),
      coinCapUpdates: event.updates ?? [{ playerId: 'p0', reportId: 'real-report' }] };
    inputs.push({ kind: 'snapshot', authority: 'automatic', origin: { source, path: ['payload'] },
      sourceState: state('neutral'), binding: {}, coordinates: {}, reference: { identity: {}, key: {}, evidenceRefs: [] },
      missing: [], data: event.snapshot });
    for (const update of admission.coinCapUpdates) inputs.push({ kind: 'coin-cap', authority: 'automatic',
      origin: { source, path: ['payload'] }, binding: { playerId: update.playerId }, coordinates: {},
      sourceState: state('neutral'), reference: { identity: { reportId: update.reportId }, key: { id: update.reportId }, evidenceRefs: [] },
      metadata: { createdAt: event.at, updatedAt: event.at }, missing: [], data: {} });
    admitted.push({ snapshot: event.snapshot, admission });
  }
  input.current.records.observations.admissions = admitted.map(row => row.admission);
  const boundary = { scope, diagnostics: [], sourceInputs: inputs, snapshot: events.at(-1)?.snapshot ?? null,
    selectedSnapshotAdmission: admitted.at(-1)?.admission ?? null, admittedSnapshotAdmissions: admitted,
    resolveSourceValue(pointer) {
      let value = originals.get(pointer.source.documentHash);
      for (const part of pointer.path) {
        if (!value || !Object.hasOwn(value, part)) throw new TypeError('Unclosed coin-cap source');
        value = value[part];
      }
      return value;
    } };
  Object.defineProperty(input, 'observationInputs', { value: boundary, enumerable: false });
  return { input, boundary, originals, inputs, admitted };
}
function expectedDigest(seal) {
  const source = seal.sources[0], round = source.rounds[0], record = round.sections.coinCaps.at(-1);
  return contentHash([{ sourceId: source.sourceId, seq: record.seq, gameRound: round.round,
    proof: record.proof, value: record.value, missing: record.missing }]);
}

const seed = () => ({ id: 'legacy-report', playerId: 'p0', playerName: 'Original legacy name', coinCap: 18,
  revision: 7, status: 'approved', authority: 'ingest_auto', source: 'ingest', createdAt: '2026-11-01T12:00:00Z',
  updatedAt: '2026-11-02T12:00:00Z', submittedBy: { name: 'Original actor', role: 'system', playerId: 'p0' },
  resolvedBy: { name: 'Original reviewer', role: 'system' }, judgeNote: 'Original audit note',
  evidenceDigest: 'f'.repeat(64), revisions: [{ untouched: 'original historical revision' }] });

test('two actual coin-cap admissions replay the original id, generation, time, frozen roster and digest', () => {
  const first = snapshot(), second = snapshot([25, 30]);
  const { input, boundary } = boundaryRoom([{ snapshot: first, at: firstAt }, { snapshot: second, at: secondAt }]);
  frozenInPlace(boundary);
  assert.equal(projectCoinCapStates(input).find(row => row.playerId === 'p0').coinCap, 30);
  input.players[0].name = 'Later live name'; input.players[0].accountId = 'later-wrong-account';
  const before = JSON.stringify(input), [report] = automaticCoinCapReports(input);
  assert.equal(report.id, 'real-report'); assert.equal(report.playerId, 'p0'); assert.equal(report.playerName, 'Frozen player 0');
  assert.equal(report.coinCap, 30); assert.equal(report.status, 'approved'); assert.equal(report.revision, 2);
  assert.equal(report.createdAt, firstAt); assert.equal(report.updatedAt, secondAt);
  assert.equal(report.evidenceDigest, expectedDigest(second)); assert.equal(report.source, 'automatic');
  assert.equal(report.authority, 'automatic'); assert.equal(report.revisions[0].coinCap, 25);
  assert.equal(report.revisions[0].evidenceDigest, expectedDigest(first)); assert.equal(report.revisions[0].replacedAt, secondAt);
  assert.ok(Object.isFrozen(report)); assert.equal(JSON.stringify(input), before);
  const material = coinCapReportSignatureMaterial(input, 'real-report');
  assert.equal(material.authority, 'ingest_auto'); assert.equal(material.source, 'ingest');
  assert.equal(material.revisions[0].authority, 'ingest_auto'); assert.notStrictEqual(material, report);
  material.revisions[0].coinCap = 999; assert.equal(automaticCoinCapReports(input)[0].revisions[0].coinCap, 25);
});

test('legacy typed seed preserves generation and exact old audit without raw authority eligibility', () => {
  const original = seed(), seal = snapshot([30]);
  const seedOnly = boundaryRoom([], [{ raw: original, replaySeed: true }]);
  assert.equal(automaticCoinCapReports(seedOnly.input)[0].revision, 7);
  assert.equal(automaticCoinCapReports(seedOnly.input)[0].evidenceDigest, original.evidenceDigest);
  assert.deepEqual(coinCapReportSignatureMaterial(seedOnly.input, original.id), original);
  const { input } = boundaryRoom([{ snapshot: seal, at: secondAt, updates: [{ playerId: 'p0', reportId: original.id }] }],
    [{ raw: original, replaySeed: true }]);
  const [report] = automaticCoinCapReports(input), material = coinCapReportSignatureMaterial(input, report.id);
  assert.equal(report.id, original.id); assert.equal(report.revision, 8); assert.equal(report.createdAt, original.createdAt);
  assert.deepEqual(material.revisions.slice(0, 1), original.revisions);
  assert.deepEqual(material.revisions[1], { coinCap: 18, status: 'approved', authority: 'ingest_auto', source: 'ingest',
    evidenceDigest: original.evidenceDigest, submittedBy: original.submittedBy, resolvedBy: original.resolvedBy,
    judgeNote: original.judgeNote, updatedAt: original.updatedAt, replacedAt: secondAt,
    replacedBy: { name: '伴侣自动采集', role: 'system' } });
  const excluded = boundaryRoom([], [{ raw: original, replaySeed: false }]);
  assert.deepEqual(automaticCoinCapReports(excluded.input), [], 'explicit typed seed eligibility, not a raw authority marker');
});

test('achievement carriers retain original neutral source and separate live projection; F and J stay authoritative', () => {
  const seal = snapshot(), { input, inputs } = boundaryRoom([{ snapshot: seal, at: firstAt }]);
  const source = inputs.find(row => row.kind === 'coin-cap');
  const [record] = factRecordRows(input, 'achievementClaims');
  assert.strictEqual(factSource(record), source); assert.strictEqual(factProjection(record), factInput(record));
  assert.deepEqual(source.data, {}); assert.equal(source.sourceState.status, 'neutral');
  assert.equal(factInput(record).coinCap, 25); assert.equal(factReviewState(record), 'approved');
  assert.equal(factReportMetadata(record).createdAt, firstAt);
  assert.deepEqual(coinCapReportSignatureMaterial(input, record), coinCapReportSignatureMaterial(input, 'real-report'));
  input.current.records.decisions.reportReviews.achievementClaims.push({ id: 'real-report', status: 'rejected' });
  assert.equal(factReviewState(factRecordRows(input, 'achievementClaims')[0]), 'rejected');
  const claim = { id: 'real-report', playerId: 'p0', coinCap: 99, revision: 4, submittedBy: { name: 'Human' } };
  input.current.records.facts.achievementClaims.push(claim);
  const [human] = factRecordRows(input, 'achievementClaims');
  assert.strictEqual(factInput(human), claim); assert.strictEqual(factReportMetadata(human), claim);
  assert.equal(factProjection(human).coinCap, 25); assert.equal(automaticCoinCapReports(input)[0].coinCap, 25);
});

test('repeated event identities produce one current achievement carrier with the latest original reference', () => {
  const { input, inputs } = boundaryRoom([{ snapshot: snapshot(), at: firstAt }, { snapshot: snapshot([25, 30]), at: secondAt }]);
  const rows = factRecordRows(input, 'achievementClaims');
  assert.equal(rows.length, 1); assert.strictEqual(factSource(rows[0]), inputs.at(-1));
  assert.equal(factInput(rows[0]).revision, 2); assert.equal(factInput(rows[0]).coinCap, 30);
});

test('real event ordering, no-event snapshots and frozen player membership are not guessed or sorted', () => {
  const { input, admitted } = boundaryRoom([{ snapshot: snapshot([30]), at: secondAt }, { snapshot: snapshot([25]), at: firstAt }]);
  assert.equal(automaticCoinCapReports(input)[0].coinCap, 25); assert.equal(automaticCoinCapReports(input)[0].updatedAt, firstAt);
  admitted[1].admission.coinCapUpdates = []; assert.equal(automaticCoinCapReports(input)[0].coinCap, 30);
  admitted[0].admission.coinCapUpdates = [{ playerId: 'foreign', reportId: 'never-admitted-player' }];
  assert.deepEqual(automaticCoinCapReports(input), []);
  const noEvents = boundaryRoom([{ snapshot: snapshot(), at: firstAt, updates: [] }]);
  assert.deepEqual(automaticCoinCapReports(noEvents.input), []);
});

test('non-final and conflicting real observations retain pending results and independent evidence digest', () => {
  const observed = boundaryRoom([{ snapshot: snapshot([25], { final: false }), at: firstAt }]);
  const [pending] = automaticCoinCapReports(observed.input);
  assert.equal(pending.status, 'pending'); assert.equal(pending.coinCap, null); assert.equal(pending.evidenceState, 'observed');
  const seal = snapshot([25], { independentValue: 30 });
  const conflict = boundaryRoom([{ snapshot: seal, at: firstAt }]);
  assert.equal(automaticCoinCapReports(conflict.input)[0].evidenceState, 'conflict');
  assert.equal(automaticCoinCapReports(conflict.input)[0].coinCap, null);
});

test('coin-cap command patch uses actual replay for same-proof idempotence and stable report identity', () => {
  const first = snapshot(), next = snapshot([25, 30]);
  const { input, admitted } = boundaryRoom([{ snapshot: first, at: firstAt }, { snapshot: next, at: secondAt, updates: [] }]);
  const before = JSON.stringify(input);
  const patch = coinCapEvidencePatch(input, next, { at: secondAt, id: () => { throw new Error('Keep actual report id'); } }).patch;
  assert.deepEqual(patch['current.records.observations.admissions'][1].coinCapUpdates, [{ playerId: 'p0', reportId: 'real-report' }]);
  assert.equal(JSON.stringify(input), before);
  admitted[1].admission.coinCapUpdates = patch['current.records.observations.admissions'][1].coinCapUpdates;
  const same = coinCapEvidencePatch(input, next, { at: secondAt, id: () => { throw new Error('Same proof must not allocate'); } }).patch;
  assert.deepEqual(same['current.records.observations.admissions'][1].coinCapUpdates, admitted[1].admission.coinCapUpdates);
  input.current.records.observations.watermarks.coinCap = patch['current.records.observations.watermarks'].coinCap;
  assert.deepEqual(coinCapEvidencePatch(input, next, { at: secondAt, id: () => { throw new Error('Exact replay'); } }), { patch: {} });
});

test('human ownership prevents new automatic event writes while automatic evidence remains separate', () => {
  const first = snapshot(), next = snapshot([25, 30]);
  const { input } = boundaryRoom([{ snapshot: first, at: firstAt }, { snapshot: next, at: secondAt, updates: [] }]);
  const claim = { id: 'human-owned', playerId: 'p0', coinCap: 99, revision: 1 };
  input.current.records.facts.achievementClaims.push(claim);
  const result = coinCapEvidencePatch(input, next, { at: secondAt, id: () => { throw new Error('Human owns report'); } });
  assert.deepEqual(result.patch['current.records.observations.admissions'][1].coinCapUpdates, []);
  assert.strictEqual(input.current.records.facts.achievementClaims[0], claim);
  assert.equal(automaticCoinCapReports(input)[0].coinCap, 25);
});

test('missing observations have no automatic reports, but invalid canonical boundaries and unclosed seeds fail', () => {
  const absent = room(); absent.current.records.facts.achievementClaims.push({ playerId: 'p0', coinCap: 999 });
  assert.deepEqual(automaticCoinCapReports(absent), []);
  const { input, boundary } = boundaryRoom();
  assert.deepEqual(automaticCoinCapReports(input), []);
  boundary.sourceInputs = null; assert.throws(() => automaticCoinCapReports(input), /Invalid canonical coin-cap boundary/);
  boundary.sourceInputs = []; boundary.admittedSnapshotAdmissions = null;
  assert.throws(() => automaticCoinCapReports(input), /Invalid canonical coin-cap boundary/);
  const broken = boundaryRoom([], [{ raw: seed(), replaySeed: true }]); broken.originals.clear();
  assert.throws(() => automaticCoinCapReports(broken.input), /Unclosed coin-cap source/);
});

test('F triggerEvidence signature patch has the single finite exact-normalized restoration path', () => {
  const input = room(), evidence = { manual: true, trigger: { alivePlayerIds: ['p0'] }, marker: null };
  input.current.records.facts.combatEvents = [{ id: 'human-event', triggerEvidence: evidence }];
  input.current.records.facts.signatureOriginals = [{ path: ['combatEvents', 0, 'triggerEvidence'],
    original: { present: false }, normalized: { present: true, value: structuredClone(evidence) } }];
  assert.equal(Object.hasOwn(factSignatureMaterial(input).combatEvents[0], 'triggerEvidence'), false);
  evidence.marker = false;
  assert.deepEqual(factSignatureMaterial(input).combatEvents[0].triggerEvidence, evidence);
});

test('actual RoomEngine empty lobby renders public DTO, but a known source or watermark never becomes empty evidence', () => {
  let id = 0;
  const engine = new RoomEngine({}, { id: () => `empty-coin-${++id}`, joinCodeRandomInt: () => 0 });
  const judge = engine.createSession({ role: 'judge', name: 'EmptyCoinJudge#1' });
  const created = engine.createRoom(judge.token, { title: 'Canonical empty coin lobby' });
  assert.equal(created.phase, 'lobby');
  assert.deepEqual(automaticCoinCapReports(engine.getPrivateRoom(created.id)), []);
  const output = engine.getRoom(created.id, judge.token);
  assert.deepEqual(output.current.achievementReports, []);
  assert.equal(JSON.stringify(output).includes('observationInputs'), false);
  const repository = createObservationRepository();
  const corrupt = room(); corrupt.current.records.observations.scope = null;
  corrupt.current.records.observations.sources.push({ kind: 'legacy_automatic', documentHash: 'a'.repeat(64) });
  Object.defineProperty(corrupt, 'observationInputs', { value: resolveObservationInputs(corrupt, corrupt.current, 1, repository) });
  assert.throws(() => automaticCoinCapReports(corrupt), /Invalid canonical coin-cap boundary/);
  const watermarked = room(); watermarked.current.records.observations.scope = null;
  watermarked.current.records.observations.watermarks.digest = 'b'.repeat(64);
  watermarked.current.records.observations.attempt = { id: 'new-attempt-with-stale-watermark', startedAt: secondAt };
  Object.defineProperty(watermarked, 'observationInputs', { value: resolveObservationInputs(watermarked, watermarked.current, 1, repository) });
  assert.throws(() => automaticCoinCapReports(watermarked), /Invalid canonical coin-cap boundary/);
  const missingBoundary = room(); missingBoundary.current.records.observations.sources.push({ kind: 'legacy_automatic', documentHash: 'c'.repeat(64) });
  assert.throws(() => automaticCoinCapReports(missingBoundary), /Invalid canonical coin-cap boundary/);
});

test('actual private-room clone preserves closed coin-cap and automatic-pool RAM boundaries without mutating persistence', () => {
  const repository = createObservationRepository();
  let input = engineRoom();
  const apply = patch => {
    const output = structuredClone(input);
    for (const [path, value] of Object.entries(patch)) {
      const keys = path.split('.'), leaf = keys.pop(); let target = output;
      for (const key of keys) target = target[key] ??= {};
      target[leaf] = structuredClone(value);
    }
    input = output;
  };
  for (const [index, values] of [[25], [25, 30]].entries()) {
    const seal = snapshot(values, { roomId: input.id,
      roomPlayers: input.players.map((player, playerIndex) => ({ ...player, accountId: `account-${playerIndex}` })) });
    const transaction = repository.begin(), at = index ? secondAt : firstAt;
    apply(acceptIngestSnapshot(input, seal, { at, id: () => `private-coin-admission-${index}`, observationSources: transaction }).patch);
    Object.defineProperty(input, 'observationInputs', { configurable: true,
      value: resolveObservationInputs(input, input.current, input.meta.gameNumber, transaction) });
    apply(coinCapEvidencePatch(input, seal, { at, id: () => 'private-real-coin-report' }).patch);
    apply(finalizeSnapshotSourceInputs(input, transaction)); transaction.commit();
  }
  const engine = new RoomEngine({ rooms: { [input.id]: input }, sessions: sessions() }, { observationRepository: repository });
  const before = engine.serialize(), privateRoom = engine.getPrivateRoom(input.id), boundary = privateRoom.observationInputs;
  assert.equal(boundary.admittedSnapshotAdmissions.length, 2); assert.equal(typeof boundary.resolveSourceValue, 'function');
  assert.equal(automaticCoinCapReports(privateRoom)[0].coinCap, 30);
  assert.equal(automaticCoinCapReports(privateRoom)[0].revision, 2);
  const pool = automaticFactPool(privateRoom);
  assert.equal(pool.scope.roomId, input.id); assert.equal(pool.snapshotDigest, boundary.snapshot.digest);
  const original = boundary.sourceInputs.filter(value => value.kind === 'snapshot').at(-1);
  const closed = sourceValue(privateRoom, original.origin);
  assert.deepEqual(closed, original.data); assert.strictEqual(sourceValue(privateRoom, original.origin), closed);
  privateRoom.meta.title = 'Local clone title'; privateRoom.players[0].name = 'Local clone player';
  assert.deepEqual(engine.serialize(), before); assert.strictEqual(privateRoom.observationInputs, boundary);
  assert.equal(JSON.stringify(privateRoom).includes('resolveSourceValue'), false);
  assert.equal(JSON.stringify(privateRoom).includes('admittedSnapshotAdmissions'), false);
});

test('actual restart_beta_game starts an empty observation attempt that remains readable privately and publicly', () => {
  const input = engineRoom(), animals = ['mouse', 'deer', 'weasel', 'cat', 'rabbit', 'fox', 'peacock', 'viper'];
  input.current.records.draft.picks = Object.fromEntries(input.players.map((player, index) => [player.id, animals[index]]));
  input.meta.testRoom = { enabled: true, started: true, fullCompanionTest: true, requiredCompanions: 8 };
  let id = 0;
  const engine = new RoomEngine({ rooms: { [input.id]: input }, sessions: sessions() }, {
    betaTestRoomsEnabled: true, now: () => secondAt, id: () => `restart-empty-coin-${++id}` });
  engine.action(input.id, 'judge', { type: 'restart_beta_game', revision: input.meta.revision });
  const after = engine.getPrivateRoom(input.id), records = after.current.records.observations;
  assert.equal(after.meta.phase, 'pregame'); assert.equal(typeof records.attempt.id, 'string');
  assert.equal(records.attempt.startedAt, secondAt); assert.equal(records.scope, null);
  assert.deepEqual(records.sources, []); assert.deepEqual(records.admissions, []); assert.deepEqual(records.watermarks, {});
  assert.deepEqual(automaticCoinCapReports(after), []);
  assert.deepEqual(engine.getRoom(input.id, 'judge').current.achievementReports, []);
});
