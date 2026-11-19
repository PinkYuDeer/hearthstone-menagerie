/** Original resolution evidence only. These handles retain canonical references,
 * never a resolved target, rule verdict or translated S/J/O input model. */
import { resolutionReferences } from './record-refs.mjs';

const handles = new WeakMap();
function retain(input, origin) {
  const definition = input.activation?.instance.definition ?? input.definition;
  if (typeof definition?.records?.proofMetadata !== 'function') throw new TypeError('Resolution proof requires its selected definition');
  const handle = Object.freeze({});
  handles.set(handle, { definition, input, origin });
  return handle;
}

/** The original registration (or declaration fallback), without interpreting its audit leaves. */
export function recordResolutionProof(input) {
  return retain(input, 'record');
}
/** Attribution for an already selected explicit target; selection remains with the animal. */
export function confirmedTargetProof(input) {
  return retain(input, 'confirmed');
}
/** recordField distinguishes an original J row from a typed original J proof pointer. */
export function judgeResolutionProof(input) {
  if (!['id', 'recordId'].includes(input.recordField ?? 'recordId')) throw new TypeError('Invalid judge proof identity field');
  return retain(input, 'judge');
}
/** An already selected physical observation. This does not qualify the board or select a player. */
export function boardResolutionProof(input) {
  return retain(input, 'board');
}

function evidence(handle, domain = {}) {
  const saved = handles.get(handle);
  if (!saved) throw new TypeError('Invalid resolution proof handle');
  const { definition, input, origin } = saved, { activation } = input;
  const identity = activation ? { ...input.identity,
    legacyRequestId: activation.use?.id ?? activation.source?.legacyRequestId ?? null } : input.identity;
  return { ...definition.records.proofMetadata({ ...input, identity, domain }, origin), identity };
}

export function resolutionRefs(handle) {
  if (handle == null) return [];
  const { reference, authority, provenance } = evidence(handle);
  return [...resolutionReferences({ reference, authority, provenance }), ...(provenance?.refs ?? [])];
}
export function isJudgeDecisionProof(handle) {
  return handle != null && evidence(handle).provenance?.recordType === 'judgeUpdate';
}

/** Reconstitute only the original external witness envelope (Q/signatures or an explicit records API).
 * Animal-owned metadata selects its domain fields in the original order; missing own leaves stay missing. */
export function serializeResolution(handle, domain, { includeEvidence = true, withRefs = false } = {}) {
  const { kind, identity, authority, provenance, fields } = evidence(handle, domain);
  return { ...identity, kind, ...fields, ...(includeEvidence ? { authority, provenance } : {}),
    ...(withRefs ? { refs: includeEvidence ? resolutionRefs(handle) : [] } : {}) };
}
/** Preserve the animal-owned RAM resolved-value contract used by private conflict projection. */
export function serializeTargetBinding(handle, domain) {
  return evidence(handle, domain).binding;
}
