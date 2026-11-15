import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';

/** @import { ObservationJson } from '../../../ingest/integration/observation-repository-types.js' */
/** @import { RegistrationInputDocument } from './observation-input-types.js' */
const own = (value, key) => Object.hasOwn(value, key);
/** @param {unknown} value @returns {value is Record<string, ObservationJson>} */
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @param {unknown} value @param {string[]} required @param {string[]} [optional]
 * @returns {value is Record<string, ObservationJson>} */
const exact = (value, required, optional = []) => object(value) && required.every(key => own(value, key))
  && Object.keys(value).every(key => [...required, ...optional].includes(key));
/** Structural validation only: do not compile or reinterpret the linked ledger at read time.
 * @param {unknown} document
 * @param {{animals?: readonly import('../../rules/declaration-types.js').AnimalDefinition[],
 * ruleSet?: {animals: readonly import('../../rules/declaration-types.js').AnimalDefinition[]}}} [options]
 * @returns {document is RegistrationInputDocument} */
export function isRegistrationInputDocument(document, options = {}) {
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
      || typeof row.kind !== 'string' || typeof row.registrationKey !== 'string' || keys.has(row.registrationKey)) return false;
    keys.add(row.registrationKey);
    let definition;
    try { definition = animalDefinitionFor(row.kind, { animals: options.ruleSet?.animals ?? options.animals }); }
    catch (error) { if (error instanceof RangeError) return false; throw error; }
    return definition?.records?.registrationInput?.(row) === true;
  });
}
