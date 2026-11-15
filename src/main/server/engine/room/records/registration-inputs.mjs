import { animalKeyForModule } from '#server/engine/rules/animal-keys.mjs';

const pandaKey = animalKeyForModule(import.meta.resolve('#server/engine/rules/animals/panda.mjs'));
const viperKey = animalKeyForModule(import.meta.resolve('#server/engine/rules/animals/viper.mjs'));
import { contentHash } from '#server/ingest/service/store.mjs';
import { parseLegacyObservationDocument } from '#server/engine/rules/shared/observation-inputs.mjs';

/** @import { ObservationJson, ObservationSourceRef, ObservationDocument } from '../../../ingest/integration/observation-repository-types.js' */
/** @import { RegistrationInputDocument } from './observation-input-types.js' */
const own = (value, key) => Object.hasOwn(value, key);
/** @param {unknown} value @returns {value is Record<string, ObservationJson>} */
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = structuredClone;
const pick = (value, keys) => Object.fromEntries(keys.filter(key => own(value, key)).map(key => [key, clone(value[key])]));
/** @param {unknown} condition @param {string} reason @returns {asserts condition} */
function requireInput(condition, reason) { if (!condition) throw new TypeError(`registration input: ${reason}`); }
const pandaProof = ['status', 'automatic', 'initialized', 'reviewedDigest'];
const viperProof = ['status', 'manual', 'automatic', 'withdrawn', 'appliedValue', 'declarationDigest', 'appliedDigest', 'reviewedDigest'];
const appliedFields = ['requestId', 'hitIndex', 'gameRound', 'targetRank', 'targetId'];
/** @param {unknown} value @param {string[]} required @param {string[]} [optional]
 * @returns {value is Record<string, ObservationJson>} */
const exact = (value, required, optional = []) => object(value) && required.every(key => own(value, key))
  && Object.keys(value).every(key => [...required, ...optional].includes(key));
/** @param {unknown} value @returns {boolean} */
const json = value => value === null || typeof value === 'string' || typeof value === 'boolean'
  || typeof value === 'number' && Number.isFinite(value)
  || Array.isArray(value) && value.every(json) || object(value) && Object.values(value).every(json);

/** One-time projection of original ledger inputs, never animal resolution or a cached final target.
 * Raw keys identify the use; saved request ids, current declarations and grants are not consulted.
 * @param {ObservationSourceRef} reference @param {ObservationDocument} document
 * @returns {RegistrationInputDocument} */
export function compileRegistrationInputDocument(reference, document) {
  requireInput(reference?.kind === 'legacy_automatic', 'wrong original reference kind');
  requireInput(document?.kind === reference.kind, 'wrong original document kind');
  requireInput(contentHash(document) === reference.documentHash, 'original hash mismatch');
  requireInput(object(document.payload) && document.payload.field === 'ingestSettlementLedger', 'wrong original field');
  const scope = document.payload.scope;
  // The original parser validates complete coordinates without rewriting the source.
  requireInput(exact(scope, ['roomId', 'roomRound', 'attemptId', 'gameUuid']) && typeof scope.roomId === 'string'
    && typeof scope.roomRound === 'number' && Number.isSafeInteger(scope.roomRound) && scope.roomRound >= 0
    && (scope.attemptId === null || typeof scope.attemptId === 'string')
    && (scope.gameUuid === null || typeof scope.gameUuid === 'string'), 'invalid original scope');
  const parsed = parseLegacyObservationDocument(document, { roomId: scope.roomId, roomRound: scope.roomRound,
    attemptId: scope.attemptId, gameUuid: scope.gameUuid });
  requireInput(parsed.diagnostics.length === 0, 'invalid scoped original');
  const ledger = parsed.automatic?.ingestSettlementLedger;
  requireInput(ledger === null || object(ledger), 'original value is absent');
  const registrationEntries = Object.entries(ledger?.registrations ?? {});
  const hasCandidate = registrationEntries.some(([registrationKey, original]) =>
    original && new RegExp(`^(?:${pandaKey}:.+|${viperKey}:.+:0)$`).test(registrationKey));
  if (hasCandidate) {
    const originalScope = ledger?.scope;
    requireInput(exact(originalScope, ['roomId', 'roomRound', 'attemptId', 'gameUuid'])
      && typeof originalScope.roomId === 'string' && typeof originalScope.roomRound === 'number'
      && Number.isSafeInteger(originalScope.roomRound) && originalScope.roomRound >= 0
      && (originalScope.attemptId === null || typeof originalScope.attemptId === 'string')
      && (originalScope.gameUuid === null || typeof originalScope.gameUuid === 'string')
      && ['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => originalScope[key] === scope[key]),
    'invalid original registration scope');
  }
  const value = [];
  for (const [registrationKey, original] of Object.entries(ledger?.registrations ?? {})) {
    // These are registration record classifications, not animal identity normalization.
    const panda = new RegExp(`^${pandaKey}:(.+)$`).exec(registrationKey),
      viper = new RegExp(`^${viperKey}:(.+):0$`).exec(registrationKey), match = panda ?? viper;
    if (!match || !original) continue;
    const saved = object(original) ? original : {};
    const kind = panda ? pandaKey : viperKey, useId = match[1];
    const proof = { recordType: 'settlementRegistration', recordId: saved.key ?? registrationKey,
      ...pick(saved, panda ? pandaProof : viperProof) };
    const base = { kind, useId, registrationKey, withdrawn: saved.withdrawn === true, proof };
    if (panda) {
      const input = saved.automatic && !saved.initialized ? { source: 'unattested-automatic' }
        : saved.initialized ? { source: 'recorded-human', overrides: clone(saved.manualOverrides ?? []),
          simultaneousPlayerIds: clone(saved.manualSimultaneous ?? []) } : { source: 'review-payload' };
      value.push({ ...base, sourceWithdrawal: saved.withdrawn ? 'withdrawn' : 'live', input });
    } else {
      /** @type {Record<string, ObservationJson>} */
      const row = { ...base, hitIndex: 0, source: saved.manual ? 'manual-registration'
        : saved.automatic ? 'automatic-binding' : 'legacy-registration' };
      if (saved.declarationDigest) row.declarationDigest = clone(saved.declarationDigest);
      if (saved.appliedValue) row.applied = pick(saved.appliedValue, appliedFields);
      value.push(row);
    }
  }
  const prepared = { kind: 'registration_inputs', payload: { version: 1, scope: clone(scope), source: clone(reference),
    field: 'ingestSettlementLedger', value } };
  requireInput(isRegistrationInputDocument(prepared), 'invalid compiled candidate');
  return prepared;
}

/** Structural validation only: do not compile or reinterpret the linked ledger at read time.
 * @param {unknown} document @returns {document is RegistrationInputDocument} */
export function isRegistrationInputDocument(document) {
  if (!exact(document, ['kind', 'payload']) || document.kind !== 'registration_inputs') return false;
  const payload = document.payload;
  if (!exact(payload, ['version', 'scope', 'source', 'field', 'value']) || payload.version !== 1
    || payload.field !== 'ingestSettlementLedger' || !exact(payload.scope, ['roomId', 'roomRound', 'attemptId', 'gameUuid'])
    || typeof payload.scope.roomId !== 'string' || typeof payload.scope.roomRound !== 'number'
    || !Number.isSafeInteger(payload.scope.roomRound) || payload.scope.roomRound < 0
    || !(payload.scope.attemptId === null || typeof payload.scope.attemptId === 'string')
    || !(payload.scope.gameUuid === null || typeof payload.scope.gameUuid === 'string')
    || !exact(payload.source, ['kind', 'documentHash']) || payload.source.kind !== 'legacy_automatic'
    || typeof payload.source.documentHash !== 'string' || !/^[a-f0-9]{64}$/.test(payload.source.documentHash)
    || !Array.isArray(payload.value)) return false;
  const keys = new Set();
  return payload.value.every(row => {
    if (!object(row) || typeof row.useId !== 'string' || row.useId.length === 0 || typeof row.withdrawn !== 'boolean'
      || typeof row.kind !== 'string' || ![pandaKey, viperKey].includes(row.kind)
      || row.registrationKey !== `${row.kind}:${row.useId}${row.kind === viperKey ? ':0' : ''}` || keys.has(row.registrationKey)) return false;
    keys.add(row.registrationKey);
    if (!exact(row.proof, ['recordType', 'recordId'], row.kind === pandaKey ? pandaProof : viperProof)
      || row.proof.recordType !== 'settlementRegistration' || !json(row.proof)) return false;
    if (row.kind === pandaKey) {
      if (!exact(row, ['kind', 'useId', 'registrationKey', 'withdrawn', 'sourceWithdrawal', 'input', 'proof'])
        || typeof row.sourceWithdrawal !== 'string' || !['live', 'withdrawn'].includes(row.sourceWithdrawal) || !object(row.input)) return false;
      const input = row.input;
      if (input.source !== 'recorded-human') return typeof input.source === 'string'
        && ['review-payload', 'unattested-automatic'].includes(input.source) && exact(input, ['source']);
      return exact(input, ['source', 'overrides', 'simultaneousPlayerIds'])
        && json(input.overrides) && json(input.simultaneousPlayerIds);
    }
    if (!exact(row, ['kind', 'useId', 'registrationKey', 'withdrawn', 'hitIndex', 'source', 'proof'], ['declarationDigest', 'applied'])
      || row.hitIndex !== 0 || typeof row.source !== 'string' || !['manual-registration', 'automatic-binding', 'legacy-registration'].includes(row.source)
      || own(row, 'declarationDigest') && !json(row.declarationDigest)) return false;
    return !own(row, 'applied') || exact(row.applied, [], appliedFields) && json(row.applied);
  });
}
