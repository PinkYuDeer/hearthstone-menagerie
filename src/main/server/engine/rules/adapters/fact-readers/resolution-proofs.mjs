/** Original resolution evidence only. These handles retain canonical references,
 * never a resolved target, rule verdict or translated S/J/O input model. */
import { resolutionReferences } from './record-refs.mjs';

const handles = new WeakMap();
const kinds = new Set(['pandaRuling', 'viperTarget']);
function retain(kind, input, origin) {
  if (!kinds.has(kind)) throw new TypeError('Unsupported resolution proof kind');
  const handle = Object.freeze({});
  handles.set(handle, { kind, input, origin });
  return handle;
}

/** The original registration (or declaration fallback), without interpreting its audit leaves. */
export function recordResolutionProof(input) {
  return retain(input.kind, input, 'record');
}
/** Attribution for an already selected explicit target; selection remains with the animal. */
export function confirmedTargetProof(input) {
  return retain('viperTarget', input, 'confirmed');
}
/** recordField distinguishes an original J row from a typed original J proof pointer. */
export function judgeResolutionProof(input) {
  if (!['id', 'recordId'].includes(input.recordField ?? 'recordId')) throw new TypeError('Invalid judge proof identity field');
  return retain(input.kind, input, 'judge');
}
/** An already selected physical observation. This does not qualify the board or select a player. */
export function boardResolutionProof(input) {
  return retain('viperTarget', input, 'board');
}

function evidence(handle) {
  const saved = handles.get(handle);
  if (!saved) throw new TypeError('Invalid resolution proof handle');
  const { kind, input, origin } = saved, { activation, registration } = input;
  const identity = activation ? { ...input.identity,
    legacyRequestId: activation.use?.id ?? activation.source?.legacyRequestId ?? null } : input.identity;
  let authority, provenance;
  if (origin === 'judge') {
    authority = 'human';
    provenance = { recordType: 'judgeUpdate', recordId: input.record[input.recordField ?? 'recordId'] };
  } else if (origin === 'board') {
    authority = input.observed.source;
    provenance = { recordType: 'physicalBoard', recordId: `board:${input.gameRound}`, refs: input.observed.refs ?? [] };
  } else {
    authority = kind === 'pandaRuling' || (origin === 'confirmed'
      ? registration?.source !== 'automatic-binding' : registration?.source === 'manual-registration' || !registration)
      ? 'human' : 'automatic';
    const use = input.use ?? activation?.use;
    provenance = registration?.proof ?? { recordType: 'skill', recordId: kind === 'pandaRuling'
      ? `panda:${identity.useId}` : `viper:${use.id}:0` };
  }
  return { kind, identity, authority, provenance };
}

export function resolutionRefs(handle) {
  if (handle == null) return [];
  const { kind, identity, authority, provenance } = evidence(handle);
  const row = { ...identity, kind, authority, provenance, ...(kind === 'viperTarget' ? { hitIndex: 0 } : {}) };
  return [...resolutionReferences(row), ...(provenance?.refs ?? [])];
}
export function isJudgeDecisionProof(handle) {
  return handle != null && evidence(handle).provenance?.recordType === 'judgeUpdate';
}

const domainFields = ['state', 'withdrawn', 'reason', 'overrides', 'simultaneousPlayerIds',
  'hitIndex', 'gameRound', 'targetRank', 'targetId', 'pastGameEnd'];
/** Reconstitute only the original external witness envelope (Q/signatures or an explicit records API).
 * Rule-owned fields are supplied, not inferred. Missing own leaves stay missing. */
export function serializeResolution(handle, domain, { includeEvidence = true, withRefs = false } = {}) {
  const { kind, identity, authority, provenance } = evidence(handle);
  const fields = Object.fromEntries(domainFields.filter(key => Object.hasOwn(domain, key)).map(key => [key, domain[key]]));
  return { ...identity, kind, ...fields, ...(includeEvidence ? { authority, provenance } : {}),
    ...(withRefs ? { refs: includeEvidence ? resolutionRefs(handle) : [] } : {}) };
}
/** Preserve the actual RAM resolved-value contract used by private conflict projection. */
export function serializeTargetBinding(handle, { gameRound, targetRank, targetId, refs }) {
  return { gameRound, targetRank, targetId, targetAuthority: evidence(handle).authority, refs };
}
