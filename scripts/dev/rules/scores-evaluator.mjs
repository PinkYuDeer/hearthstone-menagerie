/** Temporary original-room score candidate: public rules API only, no legacy
 * score import, fixture repair or I/O. Source: checklist 2.6/2.7, 1013/v2. */
import { createHash } from 'node:crypto';
import { RULE_SET, RULES_VERSION, WORKFLOW_VERSION, deriveScores, animalForUse } from '#server/engine/rules/index.mjs';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])]));
  return value;
}
// Same JSON envelope checksum as migration golden files; independent of their
// recorder and the old engine, so the candidate has no legacy dependency.
export const scoreInputDigest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const digest = scoreInputDigest;

export function freezeScoreSnapshot(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeScoreSnapshot(child);
    Object.freeze(value);
  }
  return value;
}

function rejected(audit, category, details = [], name = 'CandidateScoreUnavailable') {
  return { error: { name, status: null, category: `candidate:${category}` },
    audit: { ...audit, classification: category, details } };
}

/** D3 detection is limited to explicit version/workflow and proven old payload
 * shapes. Unknown malformed inputs retain their actual module error below. */
function preflight(room) {
  const reasons = [], notes = [];
  if (room?.current?.rulesVersion !== RULES_VERSION) reasons.push({
    code: room?.current?.rulesVersion == null ? 'rules-version-missing' : 'D3-rules-version',
    actual: room?.current?.rulesVersion ?? null, supported: RULES_VERSION });
  if (room?.workflowVersion !== WORKFLOW_VERSION) reasons.push({
    code: room?.workflowVersion == null ? 'workflow-version-missing' : 'D3-workflow-version',
    actual: room?.workflowVersion ?? null, supported: WORKFLOW_VERSION });
  if (reasons.length) return { reasons, notes };
  for (const use of room.current?.skills ?? []) {
    if (use.status !== 'approved' || use.withdrawn) continue;
    let key;
    try { key = animalForUse(room, use); }
    catch (error) {
      notes.push({ code: 'use-identity-unresolved', useId: use.id ?? null,
        error: { name: error.name, message: error.message } });
      continue;
    }
    const payload = use.payload ?? {};
    if (key === 'monkey' && !Object.hasOwn(payload, 'predictions')
      && ['winnerId', 'lastId'].some(field => Object.hasOwn(payload, field)))
      reasons.push({ code: 'D3-monkey-two-predictions', useId: use.id ?? null, animalKey: key });
    if (key === 'wolf' && !Object.hasOwn(payload, 'targetIds') && Object.hasOwn(payload, 'targetId'))
      reasons.push({ code: 'D3-wolf-single-target', useId: use.id ?? null, animalKey: key });
  }
  return { reasons, notes };
}

function projection(derived) {
  return {
    instances: derived.instances.map(({ definition, ...instance }) => ({ ...instance,
      implementation: { animalKey: definition?.key ?? null,
        emitImplemented: typeof definition?.emit === 'function' } })),
    windows: derived.windows,
    effects: derived.effects, needs: derived.needs, diagnostics: derived.diagnostics,
    scoreInputs: derived.scoreInputs, settlement: derived.settlement,
  };
}

/** A blocked/partial settlement is never a successful empty/preview score.
 * audit is additional output: the existing CLI drops it, so use the companion
 * compare-scores.mjs driver whenever the preserved evidence is required. */
export function evaluateGolden(record, { ruleSet = RULE_SET, live = false } = {}) {
  const audit = { schema: 'zoo-rules-score-candidate-v1', kind: record?.kind ?? null,
    inputDigest: record?.inputDigest ?? null, metadata: record?.metadata ?? null,
    live };
  if (!['calcSettlement', 'calculateSkills'].includes(record?.kind))
    return rejected(audit, 'unsupported-kind', [{ kind: record?.kind ?? null }]);
  let input, before, inputDigest;
  try { before = digest(record.input); input = structuredClone(record.input);
    inputDigest = digest({ kind: record.kind, input }); }
  catch (error) { return rejected(audit, 'unreadable-input', [{ name: error.name, message: error.message }]); }
  audit.inputDigest ??= inputDigest;
  if (record.inputDigest != null && record.inputDigest !== inputDigest)
    return rejected(audit, 'input-digest-mismatch');
  const room = record.kind === 'calculateSkills' ? input?.room : input;
  if (record.kind === 'calculateSkills' && input?.replayInputVersion !== 3)
    return rejected(audit, 'unsupported-replay-version', [{ actual: input?.replayInputVersion ?? null }]);
  if (!room || !room.current || !Array.isArray(room.players)) return rejected(audit, 'invalid-room');
  let checks;
  try { checks = preflight(room); }
  catch (error) { return rejected(audit, 'preflight-error', [{ name: error.name, message: error.message }]); }
  audit.preflight = checks;
  if (checks.reasons.length) return rejected(audit,
    checks.reasons.some(row => row.code.startsWith('D3-')) ? 'D3-unsupported' : 'missing-version', checks.reasons);
  // Product archive reads must serve persisted results. Offline archive corpus
  // reconstruction has no matching committed round and remains valid input.
  try {
    if (live && room.rounds?.some(game => game.number === room.roundNumber && game.confirmedAt))
      return rejected(audit, 'archived-read-only');
    const derived = deriveScores(ruleSet, freezeScoreSnapshot(room));
    audit.derivation = projection(derived);
    audit.inputUnchanged = digest(record.input) === before && digest(input) === before;
    if (!audit.inputUnchanged) return rejected(audit, 'input-mutation');
    const { settlement } = derived;
    if (settlement.state !== 'ready') {
      const conflicts = derived.needs.filter(row => row.state === 'conflict');
      const missing = derived.needs.filter(row => row.state !== 'conflict');
      const unmigrated = derived.diagnostics.filter(row => row.kind === 'unmigratedAnimal');
      audit.blockers = { conflicts, missing, unmigrated,
        diagnostics: derived.diagnostics.filter(row => row.kind !== 'unmigratedAnimal') };
      return rejected(audit, `settlement-${settlement.state}`, [{ state: settlement.state }]);
    }
    return { output: { results: settlement.results, trace: settlement.trace },
      audit: { ...audit, classification: 'ready' } };
  } catch (error) {
    audit.inputUnchanged = digest(record.input) === before && digest(input) === before;
    return rejected(audit, audit.inputUnchanged ? 'runtime-error' : 'input-mutation',
      [{ name: error.name, status: error.status ?? null, code: error.code ?? null, message: error.message }],
      'CandidateScoreEvaluationError');
  }
}

export function evaluateRoom(room, options = {}) {
  return evaluateGolden({ format: 'zoo-rules-golden-v1', kind: 'calcSettlement', input: room,
    ...(options.inputDigest == null ? {} : { inputDigest: options.inputDigest }) }, options);
}

export const auditGolden = (record, options) => evaluateGolden(record, options).audit;
