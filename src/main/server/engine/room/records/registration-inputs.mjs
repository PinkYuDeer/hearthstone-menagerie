import { animalKeyForModule } from '#server/engine/rules/animal-keys.mjs';

const pandaKey = animalKeyForModule(import.meta.resolve('#server/engine/rules/animals/panda.mjs'));
const viperKey = animalKeyForModule(import.meta.resolve('#server/engine/rules/animals/viper.mjs'));

/** @import { ObservationJson } from '../../../ingest/integration/observation-repository-types.js' */
/** @import { RegistrationInputDocument } from './observation-input-types.js' */
const own = (value, key) => Object.hasOwn(value, key);
/** @param {unknown} value @returns {value is Record<string, ObservationJson>} */
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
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
