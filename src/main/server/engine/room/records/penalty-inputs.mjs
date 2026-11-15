import { isAnimalKey } from '#server/engine/rules/shared/animal-identity.mjs';

const own = (value, key) => Object.hasOwn(value, key);
const fields = ['id', 'identity', 'playerId', 'gameRound', 'requirement', 'delta', 'active', 'source',
  'sourceRequestIds', 'createdAt', 'obligationBindings', 'observationDigest', 'evidenceRefs'];

/** Validate canonical input without recompiling or interpreting the referenced original.
 * @param {unknown} document
 * @returns {document is import('./observation-input-types.js').PenaltyInputDocument} */
export function isPenaltyInputDocument(document) {
  /** @param {unknown} value @returns {value is Record<string, import('../../../ingest/integration/observation-repository-types.js').ObservationJson>} */
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!object(document) || document.kind !== 'penalty_inputs' || !object(document.payload)) return false;
  const payload = document.payload, source = payload.source;
  if (Object.keys(payload).sort().join(',') !== 'field,scope,source,value,version' || payload.version !== 1
    || payload.field !== 'formalExecutionPenalties' || !object(payload.scope) || typeof payload.scope.roomId !== 'string'
    || !Number.isSafeInteger(payload.scope.roomRound) || typeof payload.scope.roomRound !== 'number' || payload.scope.roomRound < 0
    || !(payload.scope.attemptId === null || typeof payload.scope.attemptId === 'string')
    || !(payload.scope.gameUuid === null || typeof payload.scope.gameUuid === 'string')
    || !object(source) || Object.keys(source).sort().join(',') !== 'documentHash,kind'
    || source.kind !== 'legacy_automatic' || typeof source.documentHash !== 'string' || !/^[a-f0-9]{64}$/.test(source.documentHash)
    || !Array.isArray(payload.value)) return false;
  const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
  return payload.value.every(row => object(row) && (row.authority === 'human' || row.authority === 'automatic')
    && Object.keys(row).every(key => [...fields, 'authority', 'animalKey', 'sourceAnimalKeys'].includes(key))
    && ['id', 'identity', 'playerId', 'requirement', 'source', 'createdAt', 'observationDigest']
      .every(key => !own(row, key) || typeof row[key] === 'string')
    && ['gameRound', 'delta'].every(key => !own(row, key) || typeof row[key] === 'number' && Number.isFinite(row[key]))
    && (!own(row, 'active') || typeof row.active === 'boolean')
    && (!own(row, 'sourceRequestIds') || strings(row.sourceRequestIds))
    && ['obligationBindings', 'evidenceRefs'].every(key => !own(row, key) || Array.isArray(row[key]))
    && (!own(row, 'animalKey') || isAnimalKey(row.animalKey))
    && (!own(row, 'sourceAnimalKeys') || Array.isArray(row.sourceAnimalKeys) && row.sourceAnimalKeys.every(isAnimalKey)));
}
