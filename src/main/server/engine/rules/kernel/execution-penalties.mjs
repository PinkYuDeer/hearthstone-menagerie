/** Penalties bind to the exact instruction that was adjudicated.
 * Source: checklist 4.4 / suppressedByLionTarget semantics, 2026-11-05. */
import { canonical, immutable } from '#server/engine/rules/shared/immutable.mjs';

const encoded = value => JSON.stringify(canonical(value));
const current = row => row && ['open', 'completed'].includes(row.state);
const specification = (record, constraints) => constraints.find(row => row.penalty.requirement === record.requirement
  && row.penalty.delta === record.delta);
const instructionMatches = (record, row, definition) => row?.kind === 'confirmExecution'
  && record.sourceRequestIds?.includes(row.useId) && row.content.instructions?.some(instruction =>
    instruction.playerId === record.playerId && instruction.gameRound === record.gameRound && instruction.rule === definition.rule);
const snapshots = (record, obligations) => record.obligationBindings.map(binding => {
  const row = obligations[binding.key];
  const logical = binding.source ?? (row ? { useId: row.useId, instanceId: row.instanceId,
    originalRecipient: row.content.originalRecipient } : null);
  // A redirect can replace the audience/key while the retired row stays fixed.
  // Track the logical source as well, so later withdrawal or another redirect
  // invalidates a review of that earlier retirement state.
  const currentSources = Object.values(obligations).filter(candidate => candidate.kind === 'confirmExecution'
    && (logical ? candidate.useId === logical.useId && candidate.instanceId === logical.instanceId
      && candidate.content.originalRecipient === logical.originalRecipient : record.sourceRequestIds?.includes(candidate.useId)))
    .map(({ key, digest, generation, state }) => ({ key, digest, generation, state }))
    .sort((a, b) => encoded(a).localeCompare(encoded(b)));
  return { ...binding, currentDigest: row?.digest ?? null, currentGeneration: row?.generation ?? null,
    currentState: row?.state ?? 'absent', currentSources };
}).sort((a, b) => encoded(a).localeCompare(encoded(b)));

/** Called once when recording a violation (or migrating the old record), never
 * on every derivation: changed instructions must not silently rebind a penalty. */
export function bindExecutionPenalty(record, obligations, constraints) {
  const definition = specification(record, constraints);
  if (!definition) throw new TypeError('Unsupported execution penalty');
  const rows = Object.values(obligations).filter(row => current(row) && instructionMatches(record, row, definition));
  if (!rows.length) throw new RangeError('Execution penalty has no current source obligation');
  return immutable({ ...record, obligationBindings: rows.map(row => ({ key: row.key, digest: row.digest, generation: row.generation,
    source: { useId: row.useId, instanceId: row.instanceId, originalRecipient: row.content.originalRecipient } })) });
}

/** Authentication is performed by the command. An explicit judge review may
 * retain an old penalty, but only for the retirement state actually reviewed. */
export function reviewExecutionPenalty(record, obligations, review) {
  if (!Array.isArray(record.obligationBindings) || !record.obligationBindings.length
    || review.actorRole !== 'judge' || typeof review.active !== 'boolean'
    || !review.id || !review.at || typeof review.note !== 'string') throw new TypeError('Invalid execution penalty review');
  const candidate = { ...review, sources: snapshots(record, obligations) };
  const history = record.obligationReviewHistory ?? [];
  const previous = [record.obligationReview, ...history].find(row => row?.id === review.id);
  if (previous) {
    if (encoded(previous) !== encoded(candidate)) throw new TypeError('Penalty review replay conflicts with its original scope');
    return immutable(record);
  }
  return immutable({ ...record, active: review.active, obligationReview: candidate,
    obligationReviewHistory: [...history, ...(record.obligationReview ? [record.obligationReview] : [])] });
}

/** Unbound rows are temporarily readable for stage-four shadow parity. The
 * migration must bind them before authority switches; no binding is inferred. */
export function assessExecutionPenalties(records, obligations, constraints, { allowUnbound = false } = {}) {
  return immutable(records.map(record => {
    const definition = specification(record, constraints);
    const valid = definition && Array.isArray(record.sourceRequestIds) && record.sourceRequestIds.length > 0;
    const bindings = record.obligationBindings;
    let sourceCurrent = false;
    if (Array.isArray(bindings) && bindings.length && valid) {
      sourceCurrent = bindings.some(binding => {
        const row = obligations[binding.key];
        return current(row) && row.digest === binding.digest && row.generation === binding.generation
          && instructionMatches(record, row, definition);
      });
      const review = record.obligationReview;
      sourceCurrent ||= review?.actorRole === 'judge' && review.active === true
        && encoded(review.sources) === encoded(snapshots(record, obligations));
    } else if (bindings == null && allowUnbound) sourceCurrent = true;
    const active = record.active === true && !!valid && sourceCurrent;
    return { ...record, active, suppression: active || record.active !== true ? null
      : !valid ? 'unsupported_penalty' : 'source_obligation_changed' };
  }));
}
