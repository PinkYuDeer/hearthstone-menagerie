import { isDeepStrictEqual } from 'node:util';
import { documentHash, isVerifiedDocument } from '#server/ingest/service/store.mjs';
import { assertSourceInputsDocument, isSourceInputsJson, sameSourceInputScope } from './source-input-validation.mjs';
/** @import { SourceInputsDraft, SourceInputsDocument, SourceValueRef } from './source-input-types.js' */
/** @import { ObservationSourceRef, ObservationDocument } from '../../../ingest/integration/observation-repository-types.js' */
/** @typedef {{resolve: (reference: ObservationSourceRef) => ObservationDocument | null, allowUnboundGame?: boolean}} SourceInputsOptions */
const own = (value, key) => Object.hasOwn(value, key);
/** @param {unknown} value @returns {value is Record<string, unknown>} */
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @param {unknown} condition @param {string} reason @returns {asserts condition} */
function requireInput(condition, reason) { if (!condition) throw new TypeError(`invalid_source_inputs:${reason}`); }
const referenceKey = reference => `${reference.kind}:${reference.documentHash}`;

/** Follow only own original properties. Neither defaults nor inherited proof coordinates are evidence.
 * @param {unknown} document @param {(string | number)[]} path @returns {unknown} */
function originalValue(document, path) {
  let value = document;
  for (const key of path) {
    requireInput((object(value) || Array.isArray(value)) && own(value, key), 'missing_origin_path');
    value = value[key];
  }
  return value;
}
/** @param {ObservationDocument} document @returns {unknown} */
function originalScope(document) {
  const payload = document.payload;
  requireInput(object(payload), 'invalid_original_payload');
  return document.kind === 'sealed_snapshot'
    ? { roomId: payload.roomId, roomRound: payload.roomRound, attemptId: payload.attemptId, gameUuid: payload.gameUuid }
    : payload.scope;
}
/** Validate references and proof closure only. This read boundary never decodes a legacy field, evaluates
 * an animal, chooses a watermark, qualifies an inner scope, or derives a final F identity/key.
 * The caller, not this function, authenticates a real admission id and selected-seal permission.
 * @param {unknown} document @param {SourceInputsOptions} options
 * @returns {asserts document is SourceInputsDocument} */
export function assertSourceInputsClosure(document, { resolve, allowUnboundGame = false }) {
  assertSourceInputsDocument(document);
  requireInput(typeof resolve === 'function' && typeof allowUnboundGame === 'boolean', 'invalid_resolver');
  const { payload } = document, originals = new Map();
  for (const reference of payload.originals) {
    const key = referenceKey(reference);
    requireInput(!originals.has(key), 'duplicate_original');
    const original = resolve(reference);
    requireInput(original !== null && (isVerifiedDocument(original) || isSourceInputsJson(original)), 'missing_original');
    requireInput(original.kind === reference.kind && documentHash(original) === reference.documentHash, 'original_hash_mismatch');
    requireInput(sameSourceInputScope(originalScope(original), payload.scope, allowUnboundGame), 'original_scope_mismatch');
    originals.set(key, original);
  }
  if (payload.owner.kind === 'conversion') {
    requireInput(Array.isArray(payload.legacySources), 'missing_legacy_sources');
    const seen = new Set();
    for (const reference of payload.legacySources) {
      const key = referenceKey(reference);
      requireInput(!seen.has(key), 'duplicate_legacy_source'); seen.add(key);
      const original = resolve(reference);
      requireInput(original !== null && (isVerifiedDocument(original) || isSourceInputsJson(original)), 'missing_legacy_source');
      requireInput(original.kind === reference.kind && documentHash(original) === reference.documentHash, 'legacy_source_hash_mismatch');
    }
  }
  if (payload.owner.kind === 'admission') {
    requireInput(originals.has(referenceKey(payload.owner.document)), 'missing_owner_document');
  }
  /** @param {SourceValueRef} pointer */
  const resolvePointer = pointer => {
    const original = originals.get(referenceKey(pointer.source));
    requireInput(original !== undefined, 'missing_pointer_original');
    return originalValue(original, pointer.path);
  };
  /** All finite pointer positions, including settlement proof and per-outcome evidence, are validated.
   * @param {unknown} value */
  const visit = value => {
    if (Array.isArray(value)) { for (const child of value) visit(child); return; }
    if (!object(value)) return;
    if (Object.keys(value).length === 2 && own(value, 'source') && own(value, 'path')
      && object(value.source) && Array.isArray(value.path)) {
      // The structural guard already checked every permitted pointer position.
      const source = value.source, path = value.path;
      requireInput(object(source) && typeof source.kind === 'string' && typeof source.documentHash === 'string'
        && Array.isArray(path) && path.every(key => typeof key === 'string' || typeof key === 'number'), 'invalid_pointer');
      const original = originals.get(`${source.kind}:${source.documentHash}`);
      requireInput(original !== undefined, 'missing_pointer_original');
      originalValue(original, path);
      return;
    }
    for (const child of Object.values(value)) visit(child);
  };
  for (const input of payload.inputs) {
    resolvePointer(input.origin);
    visit(input.reference);
    visit(input.data);
    if (input.kind === 'snapshot') {
      requireInput(isDeepStrictEqual(resolvePointer(input.origin), input.data), 'snapshot_body_changed');
    }
    if (input.kind === 'physical-measurement') {
      requireInput(payload.owner.kind === 'admission' && input.origin.source.kind === 'direct_companion'
        && isDeepStrictEqual(input.origin.source, payload.owner.document)
        && input.origin.path[0] === 'payload' && input.origin.path[1] === 'raw', 'physical_origin_not_direct_raw');
    }
  }
}

/** @template Value @param {Value} value @returns {Value} */
function freeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
/** Shared finalizer for already typed production drafts and one-time decoded drafts. Unknown input is
 * checked before cloning, so accessors, sparse arrays, legacy bags and cached rule outputs cannot enter.
 * Originals and all their signature material remain in their original content-addressed documents.
 * @param {unknown} draft @param {SourceInputsOptions} options @returns {SourceInputsDocument} */
export function finalizeSourceInputs(draft, options) {
  requireInput(isSourceInputsJson(draft) && object(draft), 'invalid_draft');
  requireInput(['inputs,originals,owner,scope', 'inputs,legacySources,originals,owner,scope'].includes(Object.keys(draft).sort().join(',')), 'invalid_draft_fields');
  const document = { kind: 'source_inputs', payload: { version: 1, ...draft } };
  assertSourceInputsClosure(document, options);
  return freeze(structuredClone(document));
}
/** Production entry point: callers supply current validated measurements and real dependency closure.
 * No old authority/status/appliedPlan decoding or automatic fact extraction is performed here.
 * @param {SourceInputsDraft} draft @param {SourceInputsOptions} options @returns {SourceInputsDocument} */
export function compileSourceInputs(draft, options) { return finalizeSourceInputs(draft, options); }
