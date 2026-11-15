import { animalKeyOf } from '#server/engine/rules/shared/animal-identity.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';
import { parseLegacyObservationDocument } from '#scripts/maintenance/room-record-conversion/legacy-observation-document.mjs';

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
    row.authority = raw.authority === 'human' ? 'human' : 'automatic';
    if (row.source === 'ingest_auto') row.source = 'automatic';
    return row;
  });
  return { kind: 'penalty_inputs', payload: { version: 1, scope: clone(scope), source: clone(reference),
    field: 'formalExecutionPenalties', value } };
}

