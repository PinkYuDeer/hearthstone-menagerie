import { validateIngestRuleSnapshot } from '#server/ingest/integration/ingest-rule-evidence.mjs';
import { mergeObservations } from '#server/ingest/integration/ingest-command-records.mjs';
import { buildIngestFactPool } from '#server/engine/rules/adapters/ingest-facts.mjs';
import { sameObservationScope, sameObservationAttempt, parseLegacyObservationDocument } from '#server/engine/rules/shared/observation-inputs.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';
import { readAdmittedSnapshotClock } from '#server/ingest/integration/ingest-snapshot-clock.mjs';
import { reconstructCoinCapReports } from '#server/ingest/integration/ingest-coin-cap.mjs';
import { isPenaltyInputDocument } from '#server/engine/room/records/penalty-inputs.mjs';
import { isRegistrationInputDocument } from '#server/engine/room/records/registration-inputs.mjs';
import { ruleSnapshotRosterDigest } from '#server/ingest/service/rule-snapshot.mjs';

/** @import { DraftRoom, DraftRound } from './room-record-types.js' */
/** @import { ObservationRecords, ObservationScope, SealedSnapshotAdmission } from './observation-record-types.js' */
/** @import { ObservationResolver, ObservationDocument, ObservationJson } from '../../../ingest/integration/observation-repository-types.js' */
/** @import { ObservationInputs, SealedRuleSnapshot, DirectCompanionPayload, AutomaticObservation,
 * ObservationDiagnostic } from './observation-input-types.js' */

const text = value => typeof value === 'string' && value.length > 0;
/** @param {unknown} value @returns {value is Record<string, ObservationJson>} */
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @template T @param {T} value @returns {T} */
const immutable = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(immutable); Object.freeze(value); }
  return value;
};
const sameReference = (left, right) => left?.kind === right?.kind && left?.documentHash === right?.documentHash;

/** Validate an admitted original body without changing its digest or creating a new seal.
 * @param {unknown} value @returns {value is SealedRuleSnapshot} */
function sealedBody(value) {
  if (!object(value) || !text(value.roomId) || !Number.isSafeInteger(value.roomRound) || !text(value.gameUuid)) return false;
  try {
    validateIngestRuleSnapshot(value, { snapshotId: `rules-${value.digest}`, digest: value.digest,
      roomId: value.roomId, roomRound: value.roomRound, gameUuid: value.gameUuid, contextRevision: value.contextRevision });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('invalid_ingest_rule_evidence:')) return false;
    throw error;
  }
  if (!Array.isArray(value.sources)) return false;
  return value.sources.every(source => object(source) && text(source.accountId) && Array.isArray(source.rounds)
    && source.rounds.every(round => object(round) && Number.isSafeInteger(round.round) && object(round.sections)
      && Array.isArray(round.players) && Object.values(round.sections).every(Array.isArray)
      && [...Object.values(round.sections).flat(), ...round.players].every(record => object(record)
        && Number.isSafeInteger(record.seq) && object(record.sourceContext) && object(record.proof)
        && text(record.proof.eventId) && object(record.value))));
}

/** Check the recorded roster against the seal, without consulting a later live roster.
 * @param {SealedSnapshotAdmission} admission @param {SealedRuleSnapshot} snapshot */
function validSealAdmission(admission, snapshot) {
  const players = admission.players;
  return text(admission.id) && text(admission.at) && admission.digest === snapshot.digest
    && admission.contextRevision === snapshot.contextRevision && Array.isArray(players) && players.length === 8
    && players.every(player => player && text(player.id) && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8
      && (player.name === null || text(player.name)) && (player.accountId === null || text(player.accountId))
      && (player.fullBattleTag === undefined || text(player.fullBattleTag)))
    && new Set(players.map(player => player.seat)).size === 8 && new Set(players.map(player => player.id)).size === 8
    && ruleSnapshotRosterDigest(players) === snapshot.rosterDigest;
}

/** The writer has already validated the measurement against its own roster.
 * On read verify the history/provenance without reinterpreting it against today's room.
 * @param {unknown} value @returns {value is DirectCompanionPayload} */
function directBody(value) {
  if (!object(value) || !object(value.scope) || !object(value.raw) || !object(value.history)
    || !Array.isArray(value.observations) || !Array.isArray(value.history.observations)) return false;
  const history = value.history;
  if (!Array.isArray(history.observations)) return false;
  const originalObservations = history.observations;
  if (!text(history.id) || !text(history.at) || !object(history.raw)
    || history.kind !== 'companion_observation' || history.source !== 'companion'
    || history.type !== value.raw.type || !['rank', 'set_elimination_round', 'record_combat',
      'record_skill_battle', 'report_skunk_damage'].includes(String(history.type))) return false;
  if (contentHash(history.raw) !== contentHash(value.raw) || originalObservations.length !== value.observations.length) return false;
  return value.observations.every((row, index) => {
    if (!object(row) || !object(row.key) || !Array.isArray(row.refs) || row.source !== 'ingest_auto'
      || !['placement.final', 'eliminationRound', 'kill', 'damage', 'battle.result'].includes(String(row.kind))) return false;
    const ref = row.refs[0], known = row.state === 'known', measured = known ? row.value : row.partial;
    if (!object(measured) || !known && (row.state !== 'unknown' || row.value !== null || !text(row.reason))
      || row.refs.length !== 1 || !object(ref) || !object(ref.identity)
      || ref.identity.recordId !== history.id || ref.identity.entry !== index || ref.at !== history.at
      || ref.kind !== row.kind || ref.source !== 'ingest_auto' || ref.authority !== 'companion'
      || contentHash(ref.key) !== contentHash(row.key)) return false;
    const original = originalObservations[index];
    return object(original) && original.kind === row.kind && original.state === row.state
      && contentHash(original.key) === contentHash(row.key) && contentHash(original.value) === contentHash(measured);
  });
}

/** @param {DraftRoom} room @param {ObservationRecords | undefined} records @param {number} roomRound
 * @returns {ObservationScope} */
function selectedScope(room, records, roomRound) {
  return { roomId: room.id, roomRound, attemptId: records?.attempt?.id ?? records?.scope?.attemptId ?? null,
    gameUuid: records?.scope?.gameUuid ?? null };
}

/** Exact repository resolution belongs to this boundary, never to a fact or animal reader.
 * The caller supplies the selected section; a historical round cannot inherit current evidence.
 * @param {DraftRoom} room @param {DraftRoom['current'] | DraftRound} section @param {number} roomRound
 * @param {ObservationResolver} repository @param {{getVerifiedCardCatalog?: (...args: unknown[]) => unknown}} [options]
 * @returns {ObservationInputs} */
export function resolveObservationInputs(room, section, roomRound, repository, options = {}) {
  const records = section.records.observations, expectedScope = selectedScope(room, records, roomRound);
  /** @type {ObservationInputs} */
  const inputs = { scope: records?.scope ?? null, snapshot: null, directObservations: [], factPool: null,
    automatic: {}, formal: {}, penalties: [], registrations: [], diagnostics: [] };
  if (!records?.scope || !sameObservationScope(records.scope, expectedScope)) {
    inputs.diagnostics.push({ code: records?.scope ? 'observation_scope_mismatch' : 'observation_scope_missing',
      expectedScope, actualScope: records?.scope ?? null });
    return immutable(inputs);
  }
  const admissions = records.admissions ?? [], selectedSnapshot = records.watermarks?.snapshot, admittedSnapshots = [];
  /** @type {SealedSnapshotAdmission | undefined} */
  let selectedAdmission, admittedDirect = false;
  /** @type {{reference: NonNullable<ObservationDiagnostic['reference']>, document: ObservationDocument}[]} */
  const legacy = [];
  /** @type {{reference: NonNullable<ObservationDiagnostic['reference']>, document: ObservationDocument}[]} */
  const penaltyDocuments = [];
  /** @type {typeof penaltyDocuments} */
  const registrationDocuments = [];
  let penaltyOriginal, registrationOriginal, registrationClaim;
  const validPenaltyOriginals = [], validRegistrationOriginals = [];
  const seen = new Set();
  for (const reference of records.sources ?? []) {
    const key = `${reference.kind}:${reference.documentHash}`;
    if (seen.has(key)) continue;
    seen.add(key);
    /** @type {ObservationDocument | null} */
    let document;
    try { document = repository.resolve(reference); }
    catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('invalid_observation_source:')) throw error;
      inputs.diagnostics.push({ code: 'observation_document_invalid', reference });
      if (reference.kind === 'penalty_inputs') inputs.penalties = null;
      if (reference.kind === 'registration_inputs' || reference.kind === 'legacy_automatic') {
        inputs.registrations = null;
        inputs.diagnostics.push({ code: 'observation_registration_inputs_invalid', reference });
      }
      continue;
    }
    if (!document) {
      inputs.diagnostics.push({ code: 'observation_document_missing', reference });
      if (reference.kind === 'penalty_inputs') inputs.penalties = null;
      if (reference.kind === 'registration_inputs' || reference.kind === 'legacy_automatic') {
        inputs.registrations = null;
        inputs.diagnostics.push({ code: 'observation_registration_inputs_invalid', reference });
      }
      continue;
    }
    if (document.kind === 'sealed_snapshot') {
      if (!sealedBody(document.payload) || !sameObservationScope(document.payload, expectedScope)) {
        inputs.diagnostics.push({ code: 'observation_document_invalid', reference }); continue;
      }
      const snapshot = document.payload;
      const matching = admissions.filter(/** @returns {row is SealedSnapshotAdmission} */ row =>
        sameReference(row.document, reference) && 'digest' in row && validSealAdmission(row, snapshot));
      const admission = matching.at(-1);
      if (!admission) { inputs.diagnostics.push({ code: 'observation_document_invalid', reference }); continue; }
      for (const event of matching) admittedSnapshots.push({ snapshot, admission: event });
      if (sameReference(reference, selectedSnapshot)) { inputs.snapshot = snapshot; selectedAdmission = admission; }
    } else if (document.kind === 'direct_companion') {
      const admission = admissions.find(row => sameReference(row.document, reference) && row.kind === 'companion_observation');
      if (!admission || !directBody(document.payload) || !sameObservationScope(document.payload.scope, expectedScope)
        || admission.id !== document.payload.history.id || admission.at !== document.payload.history.at
        || admission.kind !== document.payload.history.kind || !('type' in admission)
        || admission.type !== document.payload.history.type || admission.source !== document.payload.history.source) {
        inputs.diagnostics.push({ code: 'observation_document_invalid', reference }); continue;
      }
      inputs.directObservations.push(...document.payload.observations);
      admittedDirect = true;
    } else if (document.kind === 'penalty_inputs') penaltyDocuments.push({ reference, document });
    else if (document.kind === 'registration_inputs') registrationDocuments.push({ reference, document });
    else legacy.push({ reference, document });
  }
  for (const { document, reference } of legacy) {
    const parsed = parseLegacyObservationDocument(document, expectedScope, { allowUnboundGame: inputs.snapshot !== null });
    inputs.diagnostics.push(...parsed.diagnostics.map(row => ({ ...row, reference })));
    if (Object.hasOwn(parsed.automatic ?? {}, 'formalExecutionPenalties')) {
      penaltyOriginal = { reference, document };
      validPenaltyOriginals.push(penaltyOriginal);
    }
    if (object(document.payload) && document.payload.field === 'ingestSettlementLedger') registrationClaim = reference;
    if (Object.hasOwn(parsed.automatic ?? {}, 'ingestSettlementLedger')) {
      registrationOriginal = { reference, document };
      validRegistrationOriginals.push(registrationOriginal);
    }
    Object.assign(inputs.automatic, parsed.automatic);
    Object.assign(inputs.formal, parsed.formal);
  }
  // Canonical penalties have their own hash and an exact original reference. Never compile on read.
  const matchingPenalties = [];
  for (const { reference, document } of penaltyDocuments) {
    const valid = isPenaltyInputDocument(document);
    const original = valid && validPenaltyOriginals.find(row => sameReference(row.reference, document.payload.source));
    const originalScope = original && object(original.document.payload) ? original.document.payload.scope : null;
    const scope = valid ? document.payload.scope : null;
    const eligibleScope = sameObservationScope(scope, expectedScope) || inputs.snapshot !== null
      && object(scope) && scope.gameUuid === null && sameObservationAttempt(scope, expectedScope);
    if (!valid || !original || !object(original.document.payload)
      || original.document.payload.field !== 'formalExecutionPenalties'
      || !object(originalScope) || !scope || !['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => scope[key] === originalScope[key])
      || !eligibleScope) {
      inputs.diagnostics.push({ code: 'observation_penalty_inputs_invalid', reference });
      inputs.penalties = null;
    } else if (penaltyOriginal && sameReference(document.payload.source, penaltyOriginal.reference))
      matchingPenalties.push(document.payload.value);
  }
  if (penaltyOriginal) {
    if (matchingPenalties.length !== 1 || inputs.penalties === null) {
      inputs.penalties = null;
      inputs.diagnostics.push({ code: 'observation_penalty_inputs_invalid', reference: penaltyOriginal.reference });
    } else inputs.penalties = matchingPenalties[0];
  }
  const matchingRegistrations = [];
  for (const { reference, document } of registrationDocuments) {
    const valid = isRegistrationInputDocument(document);
    const original = valid && validRegistrationOriginals.find(row => sameReference(row.reference, document.payload.source));
    const originalScope = original && object(original.document.payload) ? original.document.payload.scope : null;
    const scope = valid ? document.payload.scope : null;
    const eligibleScope = sameObservationScope(scope, expectedScope) || inputs.snapshot !== null
      && object(scope) && scope.gameUuid === null && sameObservationAttempt(scope, expectedScope);
    if (!valid || !original || !object(originalScope) || !scope
      || !['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => scope[key] === originalScope[key]) || !eligibleScope) {
      inputs.registrations = null;
      inputs.diagnostics.push({ code: 'observation_registration_inputs_invalid', reference });
    } else if (registrationOriginal && sameReference(document.payload.source, registrationOriginal.reference))
      matchingRegistrations.push(document.payload.value);
  }
  if (registrationOriginal || registrationClaim) {
    if (matchingRegistrations.length !== 1 || inputs.registrations === null) {
      inputs.registrations = null;
      inputs.diagnostics.push({ code: 'observation_registration_inputs_invalid', reference: registrationOriginal?.reference ?? registrationClaim });
    } else inputs.registrations = matchingRegistrations[0];
  }
  if (selectedSnapshot && !inputs.snapshot && !inputs.diagnostics.some(row => sameReference(row.reference, selectedSnapshot)))
    inputs.diagnostics.push({ code: 'observation_document_missing', reference: selectedSnapshot });
  // Original legacy values remain immutable outside the room. Scope adoption follows a real sealed admission.
  const ledger = inputs.automatic.ingestSettlementLedger, ledgerScope = ledger?.scope;
  if (inputs.snapshot && ledger && ledgerScope?.gameUuid === null && sameObservationAttempt(ledgerScope, expectedScope))
    inputs.automatic.ingestSettlementLedger = { ...ledger, scope: { ...expectedScope } };
  if (admittedSnapshots.some(row => row.admission.coinCapUpdates?.length)) {
    const ordered = admittedSnapshots.sort((left, right) => admissions.indexOf(left.admission) - admissions.indexOf(right.admission));
    inputs.automatic.achievementReports = reconstructCoinCapReports(inputs.automatic.achievementReports, ordered);
  }
  if (admittedDirect || inputs.snapshot) {
    inputs.formal.enabled = true;
    inputs.formal.version = 2;
    inputs.formal.roomRound = roomRound;
    inputs.formal.gameUuid = expectedScope.gameUuid;
  }
  const carrier = { ...room, roundNumber: roomRound, current: section, observationInputs: inputs };
  if (inputs.snapshot && selectedAdmission) {
    const observedRoom = { ...carrier, players: selectedAdmission.players };
    if (records.watermarks?.gameClockBinding?.snapshotDigest === inputs.snapshot.digest) {
      const { clock } = readAdmittedSnapshotClock(inputs.snapshot, observedRoom);
      inputs.formal.gameClock = clock;
      inputs.formal.gameClockBinding = records.watermarks.gameClockBinding;
      inputs.formal.gameClockRevision = records.watermarks.gameClockRevision;
    }
    const extracted = buildIngestFactPool(observedRoom, inputs.snapshot, options);
    inputs.factPool = { ...extracted, facts: mergeObservations(extracted.facts, inputs.directObservations) };
  } else if (inputs.directObservations.length) {
    inputs.factPool = { scope: expectedScope, snapshotDigest: '', sourceWatermarks: {},
      facts: mergeObservations([], inputs.directObservations) };
  }
  return immutable(inputs);
}
