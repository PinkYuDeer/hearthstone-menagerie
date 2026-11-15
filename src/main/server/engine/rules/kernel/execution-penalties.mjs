/** Penalties bind to the exact instruction that was adjudicated.
 * Source: checklist 4.4 / suppressedByLionTarget semantics, 2026-11-05. */
import { createHash } from 'node:crypto';
import { canonical, immutable } from '#server/engine/rules/shared/immutable.mjs';
/** @typedef {import('../../room/records/decision-record-types.js').ExecutionPenaltyReview} ExecutionPenaltyReview */
/** @typedef {{allowUnbound?:boolean,reviews?:ExecutionPenaltyReview[]}} PenaltyAssessmentOptions */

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
 * retain an old penalty, but only for the retirement state actually reviewed.
 * @param {import('../../room/records/decision-record-types.js').ExecutionPenaltyReview|null} [decision] */
export function reviewExecutionPenalty(record, obligations, review, decision = null) {
  if (!Array.isArray(record.obligationBindings) || !record.obligationBindings.length
    || review.actorRole !== 'judge' || typeof review.active !== 'boolean'
    || !review.id || !review.at || typeof review.note !== 'string') throw new TypeError('Invalid execution penalty review');
  const candidate = { ...review, sources: snapshots(record, obligations) };
  const history = decision?.obligationReviewHistory ?? [];
  const previous = [decision?.obligationReview, ...history].find(row => row?.id === review.id);
  if (previous) {
    if (encoded(previous) !== encoded(candidate)) throw new TypeError('Penalty review replay conflicts with its original scope');
    return immutable(decision);
  }
  return immutable({ ...decision, id: record.id, active: review.active, obligationReview: candidate,
    obligationReviewHistory: [...history, ...(decision?.obligationReview ? [decision.obligationReview] : [])] });
}

/** The existing penalty stage consumes observations already computed for the
 * exact execution instructions. No second fact evaluation or rule pass occurs.
 * @param {ExecutionPenaltyReview[]} [reviews] */
export function deriveExecutionPenalties(groups, obligations, constraints, records = [], scope = {}, reviews = []) {
  const candidates = new Map();
  for (const group of groups) {
    const source = obligations[group.executionKey];
    if (!current(source) || !group.instructions?.length || group.observations?.length !== group.instructions.length) continue;
    for (let index = 0; index < group.instructions.length; index++) {
      if (group.observations[index].state !== 'violated') continue;
      const instruction = group.instructions[index], definition = constraints.find(row => row.rule === instruction.rule);
      if (!definition) continue;
      const identity = encoded([scope.roomRound ?? null, instruction.playerId, instruction.gameRound, definition.penalty.requirement]);
      if (!candidates.has(identity)) candidates.set(identity, { identity,
        id: `derived-penalty:${createHash('sha256').update(identity).digest('hex')}`,
        playerId: instruction.playerId, gameRound: instruction.gameRound, requirement: definition.penalty.requirement,
        delta: definition.penalty.delta, active: true, source: 'rules', authority: 'automatic', scope,
        sourceRequestIds: [], obligationBindings: [], evidenceRefs: [] });
      const row = candidates.get(identity);
      if (!row.sourceRequestIds.includes(source.useId)) row.sourceRequestIds.push(source.useId);
      if (!row.obligationBindings.some(binding => binding.key === source.key)) row.obligationBindings.push({ key: source.key,
        digest: source.digest, generation: source.generation, source: { useId: source.useId, instanceId: source.instanceId,
          originalRecipient: source.content.originalRecipient } });
      row.evidenceRefs.push(...(group.observations[index].refs ?? []));
    }
  }
  // Hash-only historical witness domain; operational labels and original proofs remain unchanged.
  const observation = value => Array.isArray(value) ? value.map(observation)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value)
      .filter(([key]) => !['snapshotDigest', 'snapshotId'].includes(key)).map(([key, child]) =>
        [key, ['source', 'authority'].includes(key) && child === 'automatic' ? 'ingest_auto' : observation(child)])) : value;
  for (const candidate of candidates.values()) {
    candidate.obligationBindings.sort((left, right) => encoded(left).localeCompare(encoded(right)));
    candidate.sourceRequestIds.sort();
    candidate.observationDigest = createHash('sha256').update(encoded(candidate.evidenceRefs.map(observation))).digest('hex');
    candidate.id = `derived-penalty:${createHash('sha256').update(encoded({ scope, identity: candidate.identity,
      bindings: candidate.obligationBindings, observationDigest: candidate.observationDigest })).digest('hex')}`;
  }
  const assessed = assessExecutionPenalties(records, obligations, constraints, { allowUnbound: true, reviews }).map(row => {
    if (row.source !== 'rules') return row;
    const candidate = candidates.get(row.identity);
    const unchanged = candidate?.observationDigest === row.observationDigest;
    return { ...row, active: row.active && unchanged,
      suppression: unchanged ? row.suppression : 'physical_observation_changed' };
  });
  const automatic = [...candidates.values()].filter(candidate => {
    const same = assessed.filter(row => row.playerId === candidate.playerId && row.gameRound === candidate.gameRound
      && row.requirement === candidate.requirement && row.delta === candidate.delta);
    const currentDecision = same.some(row => row.active || (row.source !== 'rules' || row.observationDigest === candidate.observationDigest)
      && row.obligationBindings?.length
      && row.obligationBindings.every(binding => {
        const currentRow = obligations[binding.key];
        return current(currentRow) && currentRow.digest === binding.digest && currentRow.generation === binding.generation;
      }));
    return !currentDecision;
  });
  return immutable([...assessed, ...assessExecutionPenalties(automatic, obligations, constraints, { reviews })]);
}

/** Unbound rows are temporarily readable for stage-four shadow parity. The
 * migration must bind them before authority switches; no binding is inferred.
 * @param {PenaltyAssessmentOptions} [options] */
export function assessExecutionPenalties(records, obligations, constraints, options = {}) {
  const { allowUnbound = false, reviews = [] } = options;
  return immutable(records.map(record => {
    const decision = reviews.find(row => row.id === record.id);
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
      const review = decision?.obligationReview;
      sourceCurrent ||= review?.actorRole === 'judge' && review.active === true
        && encoded(review.sources) === encoded(snapshots(record, obligations));
    } else if (bindings == null && allowUnbound) sourceCurrent = true;
    const recordedActive = decision?.active ?? record.active;
    const active = recordedActive === true && !!valid && sourceCurrent;
    return { ...record, active, suppression: active || recordedActive !== true ? null
      : !valid ? 'unsupported_penalty' : 'source_obligation_changed' };
  }));
}
