import { validateIngestRuleSnapshot } from '#server/ingest/integration/ingest-rule-evidence.mjs';
import { sameObservationScope, sameObservationAttempt } from '#server/engine/rules/shared/observation-inputs.mjs';
import { contentHash, documentHash } from '#server/ingest/service/store.mjs';
import { isPenaltyInputDocument } from './penalty-inputs.mjs';
import { isRegistrationInputDocument } from './registration-inputs.mjs';
import { assertSourceInputsClosure } from './source-inputs.mjs';
import { ruleSnapshotRosterDigest } from '#server/ingest/service/rule-snapshot.mjs';

/** @import { DraftRoom, DraftRound } from './room-record-types.js' */
/** @import { ObservationRecords, ObservationScope, SealedSnapshotAdmission } from './observation-record-types.js' */
/** @import { ObservationResolver, ObservationDocument, ObservationJson, ObservationSourceRef } from '../../../ingest/integration/observation-repository-types.js' */
/** @import { ObservationInputs, SealedRuleSnapshot, DirectCompanionPayload } from './observation-input-types.js' */
/** @import { SourceInputsDocument, SourceValueRef } from './source-input-types.js' */
const text = value => typeof value === 'string' && value.length > 0;
/** @param {unknown} value @returns {value is Record<string, ObservationJson>} */
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @template T @param {T} value @returns {T} */
const immutable = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(immutable); Object.freeze(value); }
  return value;
};
const keyOf = reference => `${reference.kind}:${reference.documentHash}`;
const sameReference = (left, right) => left?.kind === right?.kind && left?.documentHash === right?.documentHash;
const legacyKind = reference => ['legacy_automatic', 'legacy_unique_formal'].includes(reference.kind);

/** Validate the actual original seal, never a replacement digest or extracted fact pool.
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
/** The recorded admission roster, not a later live roster, authenticates the original seal.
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
/** Historical direct measurements are checked against their own recorded admission, not current S/grants.
 * @param {unknown} value @returns {value is DirectCompanionPayload} */
function directBody(value) {
  if (!object(value) || !object(value.scope) || !object(value.raw) || !object(value.history)
    || !Array.isArray(value.observations) || !Array.isArray(value.history.observations)) return false;
  const history = value.history, originals = history.observations;
  if (!Array.isArray(originals) || !text(history.id) || !text(history.at) || !object(history.raw)
    || history.kind !== 'companion_observation' || history.source !== 'companion' || history.type !== value.raw.type
    || !['rank', 'set_elimination_round', 'record_combat', 'record_skill_battle', 'report_skunk_damage'].includes(String(history.type))
    || contentHash(history.raw) !== contentHash(value.raw) || originals.length !== value.observations.length) return false;
  return value.observations.every((row, index) => {
    if (!object(row) || !object(row.key) || !Array.isArray(row.refs) || !text(row.source)
      || !['placement.final', 'eliminationRound', 'kill', 'damage', 'battle.result'].includes(String(row.kind))) return false;
    const reference = row.refs[0], known = row.state === 'known', measured = known ? row.value : row.partial;
    if (!object(measured) || !known && (row.state !== 'unknown' || row.value !== null || !text(row.reason))
      || row.refs.length !== 1 || !object(reference) || !object(reference.identity)
      || reference.identity.recordId !== history.id || reference.identity.entry !== index || reference.at !== history.at
      || reference.kind !== row.kind || !text(reference.source) || reference.authority !== 'companion'
      || contentHash(reference.key) !== contentHash(row.key)) return false;
    const original = originals[index];
    return object(original) && original.kind === row.kind && original.state === row.state
      && contentHash(original.key) === contentHash(row.key) && contentHash(original.value) === contentHash(measured);
  });
}
/** Check only authenticated carrier cardinality and exact original pointers, not physical extraction.
 * @param {SourceInputsDocument} document @param {ObservationDocument | undefined} original */
function modernInputsMatch(document, original) {
  const { owner, inputs } = document.payload;
  if (owner.kind !== 'admission' || !original) return false;
  const pointer = (value, path) => sameReference(value?.source, owner.document)
    && contentHash(value.path) === contentHash(path);
  if (original.kind === 'sealed_snapshot') {
    const snapshots = inputs.filter(row => row.kind === 'snapshot');
    return snapshots.length === 1 && pointer(snapshots[0].origin, ['payload']);
  }
  if (original.kind !== 'direct_companion' || !directBody(original.payload)) return false;
  const rows = inputs.filter(row => row.kind === 'physical-measurement'), body = original.payload;
  if (rows.length !== body.observations.length) return false;
  return rows.every((row, index) => {
    const source = body.observations[index], path = body.raw.type === 'report_skunk_damage'
      ? ['payload', 'raw', 'entries', index] : ['payload', 'raw'];
    return row.data.factKind === source.kind && pointer(row.origin, path)
      && row.reference.evidenceRefs.length === source.refs.length
      && row.reference.evidenceRefs.every((proof, proofIndex) =>
        pointer(proof, ['payload', 'observations', index, 'refs', proofIndex]));
  });
}

/** @param {DraftRoom} room @param {ObservationRecords | undefined} records @param {number} roomRound @returns {ObservationScope} */
function selectedScope(room, records, roomRound) {
  return { roomId: room.id, roomRound, attemptId: records?.attempt?.id ?? records?.scope?.attemptId ?? null,
    gameUuid: records?.scope?.gameUuid ?? null };
}
/** Exact own-path resolution is restricted to the originals of validated canonical documents.
 * @param {Map<string, ObservationDocument>} originals @param {SourceValueRef} pointer @returns {unknown} */
function sourceValue(originals, pointer) {
  if (!pointer || Object.keys(pointer).sort().join(',') !== 'path,source' || !pointer.source
    || Object.keys(pointer.source).sort().join(',') !== 'documentHash,kind' || !Array.isArray(pointer.path))
    throw new TypeError('Invalid source value reference');
  let value = originals.get(keyOf(pointer.source));
  if (!value) throw new TypeError('Source value original is not in the validated closure');
  for (const key of pointer.path) {
    if (!(typeof key === 'string' || Number.isSafeInteger(key) && key >= 0)
      || !(object(value) || Array.isArray(value)) || !Object.hasOwn(value, key))
      throw new TypeError('Source value original path is missing');
    value = value[key];
  }
  return value;
}

/** Resolve exact O dependencies and typed documents only. No legacy business parser or row compiler runs here.
 * @param {DraftRoom} room @param {DraftRoom['current'] | DraftRound} section @param {number} roomRound
 * @param {ObservationResolver} repository
 * @param {{getVerifiedCardCatalog?: (...args: unknown[]) => unknown,
 * animals?: readonly import('../../rules/declaration-types.js').AnimalDefinition[],
 * ruleSet?: {animals: readonly import('../../rules/declaration-types.js').AnimalDefinition[]}}} [options]
 * @returns {ObservationInputs} */
export function resolveObservationInputs(room, section, roomRound, repository, options = {}) {
  const records = section.records.observations, expected = selectedScope(room, records, roomRound), closed = new Map();
  /** @type {ObservationInputs} */
  const inputs = { scope: records?.scope ?? null, snapshot: null, selectedSnapshotAdmission: null,
    admittedSnapshotAdmissions: [], sourceInputs: [], penalties: [], registrations: [], diagnostics: [],
    resolveSourceValue(pointer) {
      if (inputs.sourceInputs === null) throw new TypeError('Source inputs are invalid');
      return sourceValue(closed, pointer);
    } };
  Object.defineProperty(inputs, 'resolveSourceValue', { value: inputs.resolveSourceValue, enumerable: false });
  if (options.getVerifiedCardCatalog) Object.defineProperty(inputs, 'getVerifiedCardCatalog', {
    value: options.getVerifiedCardCatalog, enumerable: false });
  Object.defineProperty(inputs, 'admittedSnapshotAdmissions', { value: inputs.admittedSnapshotAdmissions, enumerable: false });
  const invalid = reference => {
    inputs.sourceInputs = null;
    inputs.diagnostics.push({ code: 'observation_source_inputs_invalid', ...(reference ? { reference } : {}) });
  };
  if (!records?.scope || !sameObservationScope(records.scope, expected)) {
    inputs.diagnostics.push({ code: records?.scope ? 'observation_scope_mismatch' : 'observation_scope_missing',
      expectedScope: expected, actualScope: records?.scope ?? null });
    if (records?.sources?.length || records?.admissions?.length || records?.watermarks?.snapshot) invalid(null);
    return immutable(inputs);
  }
  const references = [...new Map((records.sources ?? []).map(reference => [keyOf(reference), reference])).values()];
  // Keep the FIRST reference occurrence; duplicate equal refs never alter selection or admission order.
  const legacySources = references.filter(legacyKind), documents = new Map(), canonical = [], sidecars = [];
  const admissions = records.admissions ?? [], validAdmissions = new Map(), snapshotAdmissions = new Map();
  for (const reference of references) {
    let document;
    try { document = repository.resolve(reference); }
    catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('invalid_observation_source:')) throw error;
      document = null;
      inputs.diagnostics.push({ code: 'observation_document_invalid', reference });
    }
    if (!document || document.kind !== reference.kind || documentHash(document) !== reference.documentHash) {
      if (!document) inputs.diagnostics.push({ code: 'observation_document_missing', reference });
      else inputs.diagnostics.push({ code: 'observation_document_invalid', reference });
      invalid(reference);
      if (reference.kind === 'penalty_inputs' || reference.kind === 'legacy_automatic') inputs.penalties = null;
      if (reference.kind === 'registration_inputs' || reference.kind === 'legacy_automatic') inputs.registrations = null;
      continue;
    }
    documents.set(keyOf(reference), document);
    if (document.kind === 'source_inputs') { canonical.push({ reference, document }); continue; }
    if (['penalty_inputs', 'registration_inputs'].includes(document.kind)) { sidecars.push({ reference, document }); continue; }
    if (document.kind === 'sealed_snapshot') {
      if (!sealedBody(document.payload) || !sameObservationScope(document.payload, expected)) { invalid(reference); continue; }
      const snapshot = document.payload;
      const matching = admissions.filter(/** @returns {row is SealedSnapshotAdmission} */ row =>
        sameReference(row.document, reference) && 'digest' in row && validSealAdmission(row, snapshot));
      if (!matching.length) { invalid(reference); continue; }
      for (const admission of matching) {
        validAdmissions.set(`${admission.id}:${keyOf(reference)}`, admission);
        snapshotAdmissions.set(admission, snapshot);
      }
      if (sameReference(reference, records.watermarks?.snapshot)) {
        inputs.snapshot = snapshot;
        inputs.selectedSnapshotAdmission = immutable(structuredClone(matching.at(-1) ?? null));
      }
    } else if (document.kind === 'direct_companion') {
      const admission = admissions.find(row => sameReference(row.document, reference) && row.kind === 'companion_observation');
      const body = document.payload;
      if (!admission || !directBody(body) || !sameObservationScope(body.scope, expected)
        || admission.id !== body.history.id || admission.at !== body.history.at || !('type' in admission)
        || admission.type !== body.history.type || admission.source !== body.history.source) { invalid(reference); continue; }
      validAdmissions.set(`${admission.id}:${keyOf(reference)}`, admission);
    }
  }
  if (records.watermarks?.snapshot && !inputs.snapshot) invalid(records.watermarks.snapshot);
  const allowUnboundGame = inputs.snapshot !== null, conversions = [], admitted = new Map();
  for (const { reference, document } of canonical) {
    try {
      assertSourceInputsClosure(document, { resolve: source => documents.get(keyOf(source)) ?? null, allowUnboundGame });
      const payload = document.payload, owner = payload.owner;
      const eligible = sameObservationScope(payload.scope, expected) || allowUnboundGame && payload.scope.gameUuid === null
        && sameObservationAttempt(payload.scope, expected);
      if (!eligible) throw new TypeError('Canonical source scope does not match the selected section');
      if (owner.kind === 'conversion') {
        if (contentHash(payload.legacySources) !== contentHash(legacySources)) throw new TypeError('Legacy source manifest differs');
        conversions.push(document);
      } else {
        const ownerKey = `${owner.id}:${keyOf(owner.document)}`;
        if (!validAdmissions.has(ownerKey) || admitted.has(ownerKey)
          || !modernInputsMatch(document, documents.get(keyOf(owner.document))))
          throw new TypeError('Canonical source admission is missing or conflicting');
        admitted.set(ownerKey, document);
      }
      for (const original of payload.originals) closed.set(keyOf(original), documents.get(keyOf(original)));
    } catch (error) {
      if (!(error instanceof TypeError) || !error.message.startsWith('invalid_source_inputs:')
        && !/^(Canonical source|Legacy source)/.test(error.message)) throw error;
      invalid(reference);
    }
  }
  if (conversions.length > 1 || legacySources.length && conversions.length !== 1) invalid(conversions[0]?.payload.originals[0]);
  for (const admission of admissions) {
    const ownerKey = `${admission.id}:${keyOf(admission.document)}`;
    if (!validAdmissions.has(ownerKey) || !admitted.has(ownerKey)) invalid(admission.document);
  }
  const conversion = conversions.length === 1 ? conversions[0] : null;
  const selectedOriginals = conversion?.payload.originals ?? [];
  // The conversion attests selected references. Only envelope field/scope is inspected, never original value.
  /** @param {'penalty_inputs'|'registration_inputs'} kind @param {string} field
   * @param {(value:unknown)=>boolean} guard */
  const selectedSidecar = (kind, field, guard) => {
    const original = selectedOriginals.find(source => {
      const body = documents.get(keyOf(source));
      return source.kind === 'legacy_automatic' && object(body?.payload) && body.payload.field === field;
    });
    const matching = [];
    let corrupt = false;
    for (const row of sidecars.filter(row => row.document.kind === kind)) {
      const body = row.document;
      if (!guard(body) || !object(body.payload) || !object(body.payload.source)) { corrupt = true; continue; }
      const raw = documents.get(keyOf(body.payload.source));
      if (!object(raw?.payload) || !sameObservationScope(body.payload.scope, raw.payload.scope)
        || raw.kind !== 'legacy_automatic' || raw.payload.field !== field) corrupt = true;
      else if (sameReference(body.payload.source, original)) matching.push(body);
    }
    const claimed = legacySources.some(source => {
      const body = documents.get(keyOf(source));
      return source.kind === 'legacy_automatic' && object(body?.payload) && body.payload.field === field;
    });
    return { invalid: corrupt || (claimed || original ? !original || matching.length !== 1 : false),
      document: matching.length === 1 ? matching[0] : null, original };
  };
  const penalty = selectedSidecar('penalty_inputs', 'formalExecutionPenalties', isPenaltyInputDocument);
  if (penalty.invalid) {
    inputs.penalties = null; inputs.diagnostics.push({ code: 'observation_penalty_inputs_invalid' });
  } else if (isPenaltyInputDocument(penalty.document)) inputs.penalties = penalty.document.payload.value;
  const registration = selectedSidecar('registration_inputs', 'ingestSettlementLedger', value => isRegistrationInputDocument(value, options));
  if (registration.invalid) {
    inputs.registrations = null; inputs.diagnostics.push({ code: 'observation_registration_inputs_invalid' });
  } else if (isRegistrationInputDocument(registration.document, options)) inputs.registrations = registration.document.payload.value;
  if (inputs.sourceInputs !== null) {
    const ordered = [...(conversion?.payload.inputs ?? [])];
    for (const admission of admissions) {
      const document = admitted.get(`${admission.id}:${keyOf(admission.document)}`);
      if (document) ordered.push(...document.payload.inputs.filter(row => row.kind !== 'snapshot'
        || sameReference(admission.document, records.watermarks?.snapshot)));
    }
    inputs.sourceInputs = ordered;
  }
  for (const admission of admissions) if ('digest' in admission && inputs.sourceInputs !== null
    && snapshotAdmissions.has(admission) && admitted.has(`${admission.id}:${keyOf(admission.document)}`)) {
    inputs.admittedSnapshotAdmissions.push({ snapshot: snapshotAdmissions.get(admission), admission: immutable(structuredClone(admission)) });
  }
  immutable(inputs.admittedSnapshotAdmissions);
  return immutable(inputs);
}
