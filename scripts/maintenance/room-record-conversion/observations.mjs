import { decodeLegacySourceSet } from './source-input-decoder.mjs';
import assert from 'node:assert/strict';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { compilePenaltyInputDocument } from '#scripts/maintenance/room-record-conversion/penalty-inputs.mjs';
import { compileRegistrationInputDocument } from '#scripts/maintenance/room-record-conversion/registration-inputs.mjs';
import boardAnimal from '#server/engine/rules/animals/lion.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';
import { parseLegacyObservationDocument } from '#scripts/maintenance/room-record-conversion/legacy-observation-document.mjs';
import { sameObservationScope } from '#server/engine/rules/shared/observation-inputs.mjs';

const automaticFields = ['combatEvents', 'combatReports', 'battleReports', 'damageReports', 'achievementReports',
  'ingestSettlementLedger', 'ingestCombatLedger', 'ingestLionLedger', 'ingestHawkLedger', 'ingestCoinCapLedger',
  'ingestOpeningRegistrations', 'earlyGameEndObservations', 'formalExecutionEvidence', 'formalExecutionPenalties',
  'ingestRuleObservations', 'ingestSettlementReviews'];
const formalFields = ['enabled', 'version', 'roomRound', 'gameUuid', 'ingest', 'gameClock', 'gameClockBinding',
  'gameClockRevision', 'gameNames', 'leaderboards', 'actualBattles', 'battles', 'rosterStatus', 'coinCaps', 'gameOver',
  'healthRounds', 'heroRounds', 'roundStartPlaces', 'reviewCount', 'reviews', 'registrations', 'upgradeAssessments',
  'executionPenalties', 'requirements', 'killObservedAt'];
const scopedFields = ['ingestCombatLedger', 'ingestLionLedger', 'ingestHawkLedger', 'ingestSettlementLedger', 'earlyGameEndObservations'];
const projectionFields = ['ingestCombatReviews', 'ingestLionReviews', 'formalLionTargets'];
const oldLeaves = [...automaticFields, ...projectionFields, 'listenerSnapshot', 'ingestFactPool', 'lionSurvivorBoards',
  'companionAttemptId', 'companionAttemptStartedAt'];
const plain = value => value != null && typeof value === 'object' && !Array.isArray(value);
const own = (value, field) => value != null && Object.hasOwn(value, field);
const clone = structuredClone;

function originalScope(room, section, roomRound, formal, label) {
  const scopes = scopedFields.filter(field => section[field] != null).map(field => section[field].scope);
  if (section.ingestCoinCapLedger != null) {
    const tuple = section.ingestCoinCapLedger.scope;
    assert.ok(Array.isArray(tuple) && tuple.length === 4, `${label}: invalid original coin-cap scope`);
    const [roomId, originalRound, attemptId, gameUuid] = tuple;
    scopes.push({ roomId, roomRound: originalRound, attemptId, gameUuid });
  }
  if (section.lionSurvivorBoards != null) {
    assert.ok(plain(section.lionSurvivorBoards), `${label}: invalid original human boards`);
    for (const wrapper of Object.values(section.lionSurvivorBoards)) scopes.push(wrapper?.scope);
  }
  const scope = scopes.length ? clone(scopes[0]) : { roomId: room.id, roomRound,
    attemptId: section.companionAttemptId ?? null, gameUuid: formal?.gameUuid ?? null };
  assert.ok(sameObservationScope(scope, scope) && scopes.every(original => sameObservationScope(original, scope)),
    `${label}: incompatible source scopes`);
  assert.equal(scope.roomId, room.id, `${label}: source room does not match`);
  assert.equal(scope.roomRound, roomRound, `${label}: source round does not match`);
  if (own(section, 'companionAttemptId')) assert.equal(section.companionAttemptId, scope.attemptId, `${label}: attempt does not match`);
  if (own(formal, 'roomRound') && formal.roomRound !== null) assert.equal(formal.roomRound, roomRound, `${label}: formal round does not match`);
  if (own(formal, 'gameUuid') && formal.gameUuid !== null) assert.equal(formal.gameUuid, scope.gameUuid, `${label}: UUID does not match`);
  const { roomId, attemptId, gameUuid } = scope;
  return { roomId, roomRound, attemptId, gameUuid };
}

function originalBoardAudit(room, section, sourceKey, wrapper, scope, label) {
  assert.deepEqual(Object.keys(wrapper).sort(), ['authority', 'board', 'boardDigest', 'note', 'recordedAt', 'recordedBy', 'scope'], label);
  assert.equal(wrapper.authority, 'human', label);
  assert.equal(wrapper.recordedBy?.role, 'judge', label);
  assert.equal(typeof wrapper.recordedAt, 'string', label);
  assert.equal(typeof wrapper.note, 'string', label);
  assert.deepEqual(wrapper.scope, scope, label);
  const { board } = wrapper;
  assert.deepEqual(Object.keys(board).sort(), ['boundary', 'gameRound', 'phase', 'players'], label);
  assert.equal(board.gameRound, Number(sourceKey), label);
  assert.ok(Number.isInteger(board.gameRound), label);
  assert.equal(board.phase, 'recruit', label);
  assert.equal(board.boundary, 'round_start', label);
  const ids = (section.players ?? section.results?.map(row => ({ id: row.playerId })) ?? (Object.hasOwn(room, 'players') ? room.players : room.roster.players)).map(row => row.id);
  assert.equal(board.players.length, 8, label);
  assert.deepEqual(new Set(board.players.map(row => row.playerId)), new Set(ids), label);
  assert.deepEqual(board.players.map(row => row.place).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8], label);
  for (const player of board.players) {
    assert.deepEqual(Object.keys(player).sort(), ['health', 'place', 'playerId'], label);
    assert.ok(Number.isFinite(player.health), label);
  }
  assert.equal(contentHash({ scope: wrapper.scope, board }), wrapper.boardDigest, label);
  const matches = (section.records.decisions?.declarationReviews ?? []).flatMap((review, reviewIndex) =>
    (review.judgeUpdates ?? []).map((record, eventIndex) => ({ review, reviewIndex, record, eventIndex })))
    .filter(({ record }) => record.kind === 'lion_target_evidence' && record.gameRound === board.gameRound
      && record.status === 'active' && record.authority === 'human' && record.createdAt === wrapper.recordedAt
      && contentHash(record.recordedBy) === contentHash(wrapper.recordedBy));
  assert.equal(matches.length, 1, `${label}: unique original human/active decision required`);
  const { review, reviewIndex, record, eventIndex } = matches[0];
  assert.ok(section.records.declarations?.uses?.some(use => use.id === review.id && use.animalKey === boardAnimal.key), label);
  const binding = section.formalLionTargets?.[sourceKey]?.byRequestId?.[review.id];
  assert.ok(binding, `${label}: missing original board binding`);
  assert.deepEqual(binding.board, board, label);
  assert.deepEqual(binding.scope, scope, label);
  assert.equal(binding.boardDigest, wrapper.boardDigest, label);
  assert.equal(binding.evidenceDigest, record.evidenceDigest, label);
  return { kind: 'legacy-human-board', sourcePath: `lionSurvivorBoards[${JSON.stringify(sourceKey)}]`,
    originalHumanBoard: clone(wrapper), originalJAudit: {
      sourcePath: `records.decisions.declarationReviews[${reviewIndex}].judgeUpdates[${eventIndex}]`,
      declarationId: review.id, record: clone(record) },
    identity: { namespace: 'migration:human-board', storageKeyCreatedByMigration: true,
      originalFactId: { present: false }, originalVersion: { present: false }, initialLedgerVersion: 1 } };
}

function migrateBoards(room, section, scope, { label, convertedBoards, discarded }) {
  if (!own(section, 'lionSurvivorBoards')) return;
  assert.ok(plain(section.lionSurvivorBoards) && plain(section.records.facts), `${label}: malformed human board evidence`);
  for (const [sourceKey, wrapper] of Object.entries(section.lionSurvivorBoards)) {
    const provenance = originalBoardAudit(room, section, sourceKey, wrapper, scope, label);
    const key = { gameRound: wrapper.board.gameRound }, value = { players: clone(wrapper.board.players) };
    const coordinate = contentHash({ scope, key }), first = convertedBoards.get(coordinate);
    assert.ok(!first || first === wrapper.boardDigest, `${label}: conflicting original human boards at the same coordinate`);
    convertedBoards.set(coordinate, wrapper.boardDigest);
    const entries = section.records.facts.entries ?? [];
    const matches = entries.filter(entry => entry.kind === 'board.recruitStart'
      && sameObservationScope(entry.scope, scope) && entry.key.gameRound === key.gameRound);
    assert.ok(matches.length <= 1, `${label}: duplicate recruit fact coordinate`);
    if (matches.length) {
      const [stored] = matches;
      assert.equal(stored.status, 'accepted', label);
      assert.equal(stored.authority, 'human', label);
      assert.deepEqual(stored.value, value, `${label}: existing recruit board differs from original`);
      discarded.push({ label, path: ['lionSurvivorBoards', sourceKey], value: provenance,
        reason: '同一事实已存在；保留原录入依据，不新增事实版本' });
    } else {
      const id = 'migration:human-board:' + wrapper.boardDigest;
      assert.ok(!entries.some(entry => entry.id === id), label);
      section.records.facts.entries = [...entries, { id, kind: 'board.recruitStart', scope: clone(scope), key, value,
        authority: 'human', status: 'accepted', createdAt: wrapper.recordedAt, version: 1, history: [], migrationProvenance: provenance }];
    }
  }
}

/** Externalize exact historical source leaves; never create a seal, measurement, admission or receipt. */
export function convertObservationsSection(section, { room, roomRound, formalOwner = section, label, sourceView,
  discarded = [], convertedBoards = new Map() } = {}) {
  assert.ok(plain(section.records), `${label}: missing records before observations`);
  if (own(section.records, 'observations')) {
    assert.ok(!oldLeaves.some(field => own(section, field)) && !own(formalOwner, 'formalCompanion'), `${label}: mixed observation shapes`);
    return convertInputDocuments(section.records.observations, sourceView, label, room, section, roomRound);
  }
  assert.ok(!own(section, 'ingestFactPool') && !own(section, 'listenerSnapshot'), `${label}: no original sealed body; refusing to infer evidence`);
  const formal = formalOwner.formalCompanion;
  assert.ok(formal == null || plain(formal) && Object.keys(formal).every(field => formalFields.includes(field)), `${label}: unexpected formal evidence`);
  const scope = originalScope(room, section, roomRound, formal, label), observations = { scope, sources: [] };
  const store = (kind, field, value) => {
    const document = { kind, payload: { scope, field, value } };
    const parsed = parseLegacyObservationDocument(document, scope);
    assert.deepEqual(parsed.diagnostics, [], `${label}: inconsistent original observation ${field}`);
    assert.deepEqual((parsed.automatic ?? parsed.formal)[field], value, label);
    const reference = sourceView.stage(document);
    assert.deepEqual(sourceView.resolve(reference), document, label);
    observations.sources.push(reference);
  };
  for (const field of automaticFields) if (own(section, field)) store('legacy_automatic', field, section[field]);
  for (const field of formalFields) if (own(formal, field)) store('legacy_unique_formal', field, formal[field]);
  for (const [from, to] of [['companionAttemptId', 'id'], ['companionAttemptStartedAt', 'startedAt']]) if (own(section, from)) {
    assert.ok(section[from] === null || typeof section[from] === 'string', `${label}: invalid ${from}`);
    (observations.attempt ??= {})[to] = section[from];
  }
  for (const field of ['gameClockBinding', 'gameClockRevision']) if (own(formal, field))
    (observations.watermarks ??= {})[field] = clone(formal[field]);
  migrateBoards(room, section, scope, { label, discarded, convertedBoards });
  for (const field of projectionFields) if (own(section, field)) discarded.push({ label, path: [field], value: clone(section[field]),
    reason: '旧投影无生产写入依据，不晋升为观察或事实' });
  if (formal === null) discarded.push({ label, path: ['formalCompanion'], value: null, reason: '显式空容器，无来源叶' });
  for (const leaf of oldLeaves) delete section[leaf];
  delete formalOwner.formalCompanion;
  convertInputDocuments(observations, sourceView, label, room, section, roomRound);
  section.records.observations = observations;
  return true;
}

/** A copied original keeps its hash. Each normalized input is a separately hashed, linked document. */
function convertInputDocuments(observations, sourceView, label, room, section, roomRound) {
  // Admission metadata is not part of the sealed original or its content hash.
  let admissionChanged = false;
  for (const admission of observations.admissions ?? []) if (admission.kind === 'ingest_reconcile') {
    admission.kind = 'reconcile';
    admissionChanged = true;
  }
  const penaltyChanged = convertCompiledInputs(observations, sourceView, label, room, section, roomRound,
    'formalExecutionPenalties', 'penalty_inputs', 'penalty', compilePenaltyInputDocument);
  const registrationChanged = convertCompiledInputs(observations, sourceView, label, room, section, roomRound,
    'ingestSettlementLedger', 'registration_inputs', 'registration', compileRegistrationInputDocument);
  const carrier = { ...section, records: { ...section.records, observations } };
  const allowUnboundGame = resolveObservationInputs(room, carrier, roomRound, sourceView).snapshot !== null;
  const sources = observations.sources;
  const existing = [...new Map(sources.filter(reference => reference.kind === 'source_inputs'
    && sourceView.resolve(reference)?.payload?.owner?.kind === 'conversion')
    .map(reference => [reference.kind + ':' + reference.documentHash, reference])).values()];
  assert.ok(existing.length <= 1, label + ': conflicting compiled source inputs');
  // Rooms written by today's engine carry no legacy leaves; there is nothing to compile for them.
  if (!existing.length && !sources.some(reference => reference.kind === 'legacy_automatic' || reference.kind === 'legacy_unique_formal'))
    return admissionChanged || penaltyChanged || registrationChanged;
  const originalScope = existing.length ? sourceView.resolve(existing[0]).payload.scope : null;
  // A real seal may bind an attempt after conversion. Its original compiled
  // document remains immutable; reconversion verifies the same original scope.
  const scope = allowUnboundGame && originalScope?.gameUuid === null && observations.scope.gameUuid !== null
    && ['roomId', 'roomRound', 'attemptId'].every(key => originalScope[key] === observations.scope[key])
    ? originalScope : observations.scope;
  const prepared = decodeLegacySourceSet({ scope, sources,
    resolve: reference => sourceView.resolve(reference), allowUnboundGame });
  const target = sourceView.stage(prepared);
  if (existing.length) assert.deepEqual(existing[0], target, label + ': compiled source input differs');
  else observations.sources = [...sources, target];
  return admissionChanged || penaltyChanged || registrationChanged || existing.length === 0;
}

function convertCompiledInputs(observations, sourceView, label, room, section, roomRound, field, kind, name, compile) {
  const sources = [...(observations.sources ?? [])], seen = new Set();
  const carrier = { ...section, records: { ...section.records, observations } };
  const allowUnboundGame = resolveObservationInputs(room, carrier, roomRound, sourceView).snapshot !== null;
  let winner;
  for (const reference of sources) {
    const key = reference.kind + ':' + reference.documentHash;
    if (seen.has(key)) continue;
    seen.add(key);
    const document = sourceView.resolve(reference);
    assert.ok(document, label + ': missing original observation');
    if (document.kind !== 'legacy_automatic') continue;
    const parsed = parseLegacyObservationDocument(document, observations.scope, { allowUnboundGame });
    if (own(parsed.automatic, field)) winner = { reference, document };
  }
  if (!winner) return false;
  const { reference, document } = winner;
  const prepared = compile(reference, document), target = sourceView.stage(prepared);
  const existing = [...new Map(sources.filter(ref => ref.kind === kind).filter(ref => {
    const body = sourceView.resolve(ref);
    return body?.payload?.source?.kind === reference.kind && body.payload.source.documentHash === reference.documentHash;
  }).map(ref => [ref.kind + ':' + ref.documentHash, ref])).values()];
  assert.ok(existing.length <= 1, label + ': conflicting compiled ' + name + ' inputs');
  if (existing.length) {
    assert.deepEqual(existing[0], target, label + ': compiled ' + name + ' input differs');
    return false;
  }
  assert.deepEqual(sourceView.resolve(target), prepared, label);
  observations.sources = [...sources, target];
  return true;
}
