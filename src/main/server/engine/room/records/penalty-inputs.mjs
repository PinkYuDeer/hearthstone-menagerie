import { animalKeyOf, isAnimalKey } from '#server/engine/rules/shared/animal-identity.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';
import { parseLegacyObservationDocument } from '#server/engine/rules/shared/observation-inputs.mjs';

const requireInput = (condition, message) => { if (!condition) throw new TypeError(message); };
const own = (value, key) => Object.hasOwn(value, key);
const fields = ['id', 'identity', 'playerId', 'gameRound', 'requirement', 'delta', 'active', 'source',
  'sourceRequestIds', 'createdAt', 'obligationBindings', 'observationDigest', 'evidenceRefs'];
const clone = value => structuredClone(value);

/** Compile only at an original-observation write or a one-time conversion, never at read time.
 * The referenced original remains byte-for-byte intact; this is a separately hashed input. */
export function compilePenaltyInputDocument(reference, document) {
  requireInput(reference?.kind === 'legacy_automatic', 'penalty input: wrong original reference kind');
  requireInput(document?.kind === reference.kind, 'penalty input: wrong original document kind');
  requireInput(contentHash(document) === reference.documentHash, 'penalty input: original hash mismatch');
  requireInput(document.payload?.field === 'formalExecutionPenalties', 'penalty input: wrong original field');
  const scope = document.payload.scope;
  const parsed = parseLegacyObservationDocument(document, scope);
  requireInput(parsed.diagnostics.length === 0, 'penalty input: invalid scoped original');
  const rows = parsed.automatic?.formalExecutionPenalties;
  if (rows !== null && !Array.isArray(rows)) throw new TypeError('penalty input: original value is absent');
  const value = rows === null ? [] : rows.map(raw => {
    const row = {};
    for (const key of fields) if (own(raw, key)) row[key] = clone(raw[key]);
    if (own(raw, 'animalKey')) row.animalKey = animalKeyOf(raw.animalKey);
    if (raw.sourceAnimalKeys !== undefined) row.sourceAnimalKeys = raw.sourceAnimalKeys.map(key => animalKeyOf(key));
    row.authority = raw.authority === 'human' || raw.authority === 'ingest_auto' ? raw.authority : 'ingest_auto';
    return row;
  });
  return { kind: 'penalty_inputs', payload: { version: 1, scope: clone(scope), source: clone(reference),
    field: 'formalExecutionPenalties', value } };
}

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
  return payload.value.every(row => object(row) && (row.authority === 'human' || row.authority === 'ingest_auto')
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
