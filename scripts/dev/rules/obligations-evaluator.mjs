/** Temporary independent stage-four projection evaluator; never calls legacy rules. */
import { migrateLegacyObligations } from '#scripts/dev/rules/legacy-obligations.mjs';
import { RULE_SET, deriveScores, projectSkillNotices,
  projectPreparation, projectCollaboration, evaluateLifecycleAction } from '#server/engine/rules/index.mjs';
import { digest } from '#scripts/dev/rules/golden-recorder.mjs';
import { guardCallScope } from '#scripts/dev/rules/instrument-engine.mjs';

const failure = (category, status = 409) => ({ name: 'Error', status, category });
const categoryOf = blocker => ({ rankings: 'rankings', timing: 'eliminationTiming', god_binding: 'godBinding',
  god_choice: 'godBinding', acknowledge: 'execution', confirmExecution: 'execution',
  evidence: 'execution', postgameCheck: 'postgame', fact: 'evidence', settlement: 'evidence' })[blocker.code] ?? blocker.category;

// Diagnostic metadata for grouping aggregate DTO changes. It cannot affect
// comparison results and is never exposed through the product projection.
function groupingAudit(derivation, edge = null) {
  const needs = derivation.needs.filter(need => !edge || need.blocks.includes(edge)
    || edge === 'playing->settlement' && need.blocks.includes('postgame->settlement'));
  return { needs: needs.map(need => {
    const root = decodeURIComponent(need.key.split(':')[0]);
    const instance = derivation.instances.find(instance => instance.instanceId === root);
    const use = derivation.scoreInputs.provenance.find(use => use.useId === root);
    return { kind: need.query?.kind ?? null, op: need.query?.op ?? 'read',
      animalKey: instance?.animalKey ?? use?.animalKey ?? null };
  }) };
}

/** Compare the independent rule gate, not legacy command writes. Authentication,
 * revision and recorded external guard observations keep their transport scope. */
function transition(input) {
  if (input.replayInputVersion !== 3 || input.authority !== 'human' || input.engine?.unsupportedMethods?.length)
    return { error: failure('golden_replay_input', null) };
  const actor = input.sessions?.['golden-actor'], room = input.room, payload = input.command;
  if (!actor) return { error: failure('permission', 403) };
  if (!room || room.id !== input.roomId) return { error: failure('error:Error', 404) };
  if (!Number.isSafeInteger(payload.revision) || payload.revision !== room.revision || payload.revision < 0)
    return { error: failure('revision') };
  if (actor.role !== 'judge' || !(room.judges ?? []).some(judge => judge.name === actor.name))
    return { error: failure('permission', 403) };
  const derivation = deriveObligations(room);
  const gate = evaluateLifecycleAction(room, derivation, payload.type, payload,
    { forcePostgame: input.externalGuard?.configured === true });
  const audit = { scope: 'lifecycle-gate', gate,
    grouping: groupingAudit(derivation, `${room.phase}->${gate.to}`) };
  const externalApplies = ['prepare_settlement', 'confirm_settlement', 'settle_match'].includes(payload.type)
    || payload.type === 'add_overtime' && room.phase === 'settlement';
  if (externalApplies && input.externalGuard?.configured) {
    const calls = input.externalGuard.calls;
    if (calls?.length === 1 && !calls[0].captureError
      && digest(calls[0].scope) === digest(guardCallScope([room, payload.type]))) {
      if (calls[0].error) return { error: structuredClone(calls[0].error), audit };
    } else if (gate.ok || calls?.length) return { error: failure('golden_replay_input', null), audit };
  }
  if (!gate.ok) return { error: failure(categoryOf(gate.blockers[0])), audit };
  const phase = gate.to === 'committed' ? ((room.rounds?.length ?? 0) + 1 >= room.plannedRounds ? 'finished' : 'ban')
    : gate.to === 'draft' ? 'ban' : gate.to;
  return { output: { phase }, audit };
}

export function deriveObligations(room) {
  const first = deriveScores(RULE_SET, room);
  const migrated = migrateLegacyObligations(room, first.obligations);
  const input = { ...room, current: { ...room.current, obligations: migrated.obligations,
    obligationsMigration: migrated.migration } };
  return deriveScores(RULE_SET, input);
}

/** Every recorded notice snapshot is also a storage-boundary collaboration
 * case, including snapshots without a collaboration or accepted declaration. */
export function evaluateCollaborations(record) {
  const before = digest(record.input), room = structuredClone(record.input);
  try {
    if (record.kind !== 'skillNotices') throw new TypeError('Collaboration requires a notice snapshot');
    if (record.inputDigest && digest({ kind: record.kind, input: record.input }) !== record.inputDigest)
      return { error: failure('input-digest-mismatch', null) };
    const derived = deriveObligations(room);
    const notices = projectSkillNotices(room, derived, { isJudge: true });
    const output = (room.current?.skills ?? []).map(use => {
      const notice = notices.find(row => row.requestId === use.id);
      return { requestId: use.id, collaboration: projectCollaboration(derived.obligationState, use.id,
        { at: room.updatedAt, prompt: notice?.summary, receiptWindow: notice?.receiptWindow }) };
    });
    if (digest(room) !== before || digest(record.input) !== before) throw new TypeError('Collaboration mutated its input');
    return { output, audit: { scope: 'saved-collaboration-ledgers' } };
  } catch (error) {
    return { error: { name: error.name, status: error.status ?? null,
      category: error.code ?? 'projection', message: error.message } };
  }
}

export function evaluateGolden(record) {
  const before = digest(record.input), room = structuredClone(record.input);
  try {
    if (record.inputDigest && digest({ kind: record.kind, input: record.input }) !== record.inputDigest)
      return { error: failure('input-digest-mismatch', null) };
    if (record.kind === 'transition') {
      const result = transition(room);
      if (digest(room) !== before || digest(record.input) !== before) throw new TypeError('Gate mutated its input');
      return result;
    }
    const derived = deriveObligations(room);
    let output;
    if (record.kind === 'skillNotices') output = projectSkillNotices(room, derived, { isJudge: true });
    else if (record.kind.endsWith('Preparation')) output = projectPreparation(room, derived,
      record.kind === 'pregamePreparation' ? 'pre' : 'post', { isJudge: true });
    else throw new TypeError(`Unsupported obligations projection: ${record.kind}`);
    if (digest(record.input) !== before || digest(room) !== before) throw new TypeError('Projection mutated its input');
    return { output, audit: { grouping: groupingAudit(derived) } };
  } catch (error) {
    return { error: { name: error.name, status: error.status ?? null,
      category: error.code ?? 'projection', message: error.message } };
  }
}
