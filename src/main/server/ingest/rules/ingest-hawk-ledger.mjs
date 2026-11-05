import { randomUUID } from 'node:crypto';
import { evaluateIngestHawk, hawkScope, sameHawkScope, isIngestHawkRequest, usesIngestHawkExecution,
  hawkSubjects, hawkEffectSignature, validHawkConclusion } from "./ingest-hawk-rule.mjs";
import { hawkHash as hash } from "./ingest-hawk-proof.mjs";
import { runtimeSkillEffect } from "#server/engine/skills.mjs";
import { applyHawkExecution } from "./ingest-hawk-domain.mjs";
import { prepareHawkManualEvidence, hawkManualEvidenceCurrent } from "./ingest-hawk-manual.mjs";

const clone = value => structuredClone(value);
const now = () => new Date().toISOString();
const decisive = result => ['satisfied', 'violated', 'not_applicable'].includes(result?.verdict?.state);
const get = ctx => ctx.room().current.ingestHawkLedger;
function ledger(room) {
  if (!sameHawkScope(room.current.ingestHawkLedger?.scope, hawkScope(room)))
    room.current.ingestHawkLedger = { scope: hawkScope(room), registrations: {}, evaluations: [], snapshot: null };
  return room.current.ingestHawkLedger;
}
function registration(ctx, result) {
  const data = ledger(ctx.room());
  return data.registrations[result.key] ??= { key: result.key, requestId: result.requestId,
    playerId: result.playerId, kind: result.kind, status: 'pending', authority: 'ingest_auto' };
}
function command(result, operation, human = null) {
  const base = { type: result.kind === 'armor' ? 'apply_ingest_hawk_armor' : 'apply_ingest_hawk_execution',
    requestId: result.requestId, operation, evidenceDigest: result.evidenceDigest };
  if (result.kind === 'armor') base.initialArmorByPlayer = result.armor?.initialArmorByPlayer;
  else {
    const coverage = result.coverage;
    Object.assign(base, { playerId: result.playerId, effectSignature: result.effectSignature });
    if (decisive(result)) Object.assign(base, { gameRound: coverage.firstThirdChoiceRound ?? coverage.fromRound,
      verdict: result.verdict.state === 'violated' ? 'violation' : result.verdict.state,
      details: { used: coverage.used, windowClosed: coverage.closed, evidenceDigest: result.evidenceDigest,
        effectFromRound: coverage.fromRound, observedThroughRound: coverage.throughRound,
        ...(coverage.notApplicable ? { notApplicable: true } : {}) } });
  }
  if (human) Object.assign(base, { human: true, reviewedBy: { name: human.actor.name, role: human.actor.role }, note: human.note });
  return base;
}
function run(ctx, result, operation, human = null) {
  ctx.action(command(result, operation, human));
  return get(ctx).registrations[result.key];
}
function suspendHumanScope(ctx, result) {
  ctx.action({ ...command(result, 'suspend'), invalidatedScope: true });
  const saved = get(ctx).registrations[result.key]; saved.status = 'suspended'; return saved;
}
function review(ctx, result, saved, canKeep) {
  const room = ctx.room(); room.current.ingestRuleReviews ??= [];
  let item = room.current.ingestRuleReviews.find(row => row.kind === 'hawk' && row.key === saved.key && row.status === 'pending');
  if (item?.digest !== result.evidenceDigest) {
    if (item) item.status = 'superseded';
    item = { id: randomUUID(), kind: 'hawk', key: saved.key, requestId: result.requestId, playerId: saved.playerId,
      requirement: saved.kind === 'armor' ? 'hawk_initial_armor' : 'maximum_two_dark_gifts', status: 'pending',
      digest: result.evidenceDigest, reason: `hawk_${result.state ?? result.verdict?.state ?? 'scope_changed'}` };
    room.current.ingestRuleReviews.push(item);
  }
  Object.assign(item, { canKeep, canUseCurrent: saved.kind === 'armor' ? result.state === 'satisfied' : decisive(result) });
  saved.status = 'suspended'; saved.currentDigest = result.evidenceDigest; saved.current = clone(result);
  return item;
}
function resolveReviews(room, key) {
  for (const item of room.current.ingestRuleReviews ?? []) if (item.kind === 'hawk' && item.key === key && item.status === 'pending')
    Object.assign(item, { status: 'resolved', decision: 'automatic_recovery', reviewedAt: now() });
}
function canKeep(ctx, saved) {
  const room = ctx.room(), request = room.current.skills.find(item => item.id === saved.requestId);
  if (!request || request.status !== 'approved' || !saved.applied) return false;
  if (saved.kind === 'armor') return isIngestHawkRequest(room, request);
  return !request.ingestHawkSuspended && !runtimeSkillEffect(room, request).awaitingArmor
    && (saved.authority !== 'human' || hawkManualEvidenceCurrent(room, request, saved))
    && hawkEffectSignature(room, request) === saved.applied.effectSignature
    && hawkSubjects(room, request).some(item => item.playerId === saved.playerId && item.fromRound === saved.applied.coverage.fromRound);
}
function accept(ctx, result, human = null) {
  let saved = run(ctx, result, 'register', human);
  Object.assign(saved, { status: 'active', applied: clone(result), appliedDigest: result.evidenceDigest,
    currentDigest: result.evidenceDigest, authority: human ? 'human' : 'ingest_auto' });
  if (human) {
    saved.manualRevision = (saved.manualRevision ?? 0) + 1;
    if (result.coverage?.authority !== 'human') delete saved.manualEvidence;
  }
  resolveReviews(ctx.room(), saved.key); return saved;
}
function processArmor(ctx, result) {
  let saved = registration(ctx, result), room = ctx.room(), request = room.current.skills.find(item => item.id === result.requestId);
  saved.currentDigest = result.evidenceDigest; saved.current = clone(result);
  if (!saved.applied && request.status === 'approved' && request.payload?.initialArmorByPlayer && request.ingestHawkArmorAuthority !== 'ingest_auto') {
    const manual = { ...clone(result), state: 'satisfied', armor: { ...clone(result.armor), initialArmorByPlayer: clone(request.payload.initialArmorByPlayer) } };
    Object.assign(saved, { authority: 'human', status: 'active', applied: manual }); request.ingestHawkArmorAuthority = 'human';
  }
  if (saved.authority === 'human') return;
  const value = result.armor.initialArmorByPlayer, previous = saved.applied?.armor?.initialArmorByPlayer;
  if (saved.status === 'active' && hash(value) === hash(previous)) return;
  if (saved.applied) {
    if (saved.status !== 'suspended') saved = run(ctx, result, 'suspend');
    review(ctx, result, saved, canKeep(ctx, saved)); return;
  }
  if (result.state === 'satisfied') accept(ctx, result);
}
function processExecution(ctx, result) {
  let saved = registration(ctx, result);
  saved.currentDigest = result.evidenceDigest; saved.current = clone(result);
  if (saved.authority === 'human') {
    const request = ctx.room().current.skills.find(item => item.id === result.requestId);
    if (saved.status === 'active' && !hawkManualEvidenceCurrent(ctx.room(), request, saved)) saved = suspendHumanScope(ctx, result);
    if (saved.status === 'suspended') review(ctx, result, saved, false);
    return;
  }
  const old = saved.applied;
  if (saved.status === 'active' && old?.evidenceDigest === result.evidenceDigest) return;
  const monotonicViolation = saved.status === 'active' && old?.verdict.state === 'violated' && result.verdict.state === 'violated'
    && old.effectSignature === result.effectSignature
    && old.coverage.choices.every(choice => result.coverage.choices.some(item => item.choiceKey === choice.choiceKey));
  if (!old || monotonicViolation) { if (decisive(result)) accept(ctx, result); return; }
  if (saved.status !== 'suspended') saved = run(ctx, result, 'suspend');
  review(ctx, result, saved, canKeep(ctx, saved));
}

/** Domain mutations only pass through ctx.action. The room is replaced by
 * every action, so saved references are reacquired after each call. */
export function applyIngestHawkLedger(ctx) {
  const data = ledger(ctx.room());
  if (ctx.snapshot) data.snapshot = clone(ctx.snapshot);
  const snapshot = data.snapshot;
  if (!snapshot) return { evaluations: [], actions: [], reviewPlans: [] };
  const initial = evaluateIngestHawk({ room: ctx.room(), snapshot });
  for (const result of initial.evaluations.filter(item => item.kind === 'armor')) processArmor(ctx, result);
  const evaluated = evaluateIngestHawk({ room: ctx.room(), snapshot });
  for (const result of evaluated.evaluations.filter(item => item.kind === 'execution')) processExecution(ctx, result);
  const activeKeys = new Set(evaluated.evaluations.map(item => item.key));
  for (const key of Object.keys(get(ctx).registrations)) {
    let saved = get(ctx).registrations[key];
    if (saved.kind !== 'execution' || !saved.applied || saved.status === 'withdrawn' || activeKeys.has(key)) continue;
    const result = { ...clone(saved.applied), evidenceDigest: hash({ scope: hawkScope(ctx.room()), key,
      request: ctx.room().current.skills.find(item => item.id === saved.requestId)?.payload ?? null, state: 'scope_changed' }),
    verdict: { state: 'pending_evidence' } };
    if (saved.status !== 'suspended') saved = saved.authority === 'human' ? suspendHumanScope(ctx, result) : run(ctx, result, 'suspend');
    review(ctx, result, saved, false);
  }
  get(ctx).evaluations = clone(evaluateIngestHawk({ room: ctx.room(), snapshot }).evaluations);
  return { evaluations: clone(get(ctx).evaluations), actions: [], reviewPlans: (ctx.room().current.ingestRuleReviews ?? []).filter(item => item.kind === 'hawk' && item.status === 'pending').map(clone) };
}

/** Explicit human evidence uses the same domain identity and penalty path as
 * reliable capture evidence, while preserving its real judge provenance. */
export function recordHawkManualEvidence(ctx, payload, actor, fail) {
  ledger(ctx.room());
  const prepared = prepareHawkManualEvidence(ctx.room(), payload, actor, fail);
  if (prepared.duplicate) return prepared.saved;
  registration(ctx, prepared.result);
  const saved = accept(ctx, prepared.result, { actor, note: payload.note.trim() });
  saved.manualEvidence = { submissionDigest: payload.digest, commandHash: prepared.commandHash,
    fromRound: payload.fromRound, throughRound: payload.throughRound, used: payload.used,
    windowClosed: payload.windowClosed, terminalKind: payload.terminalKind,
    thirdChoiceRound: payload.thirdChoiceRound ?? null, note: payload.note.trim(),
    recordedAt: now(), recordedBy: { name: actor.name, role: actor.role } };
  return saved;
}

export function reviewHawkLedger(ctx, reviewRow, payload, actor, fail) {
  if (reviewRow.kind !== 'hawk') return false;
  const data = get(ctx), saved = data?.registrations?.[reviewRow.key];
  if (!sameHawkScope(data?.scope, hawkScope(ctx.room())) || !saved || saved.currentDigest !== payload.digest) fail('苍鹰证据摘要已过期', 409);
  const fresh = evaluateIngestHawk({ room: ctx.room(), snapshot: data.snapshot }).evaluations.find(item => item.key === saved.key);
  if (fresh && fresh.evidenceDigest !== payload.digest) fail('苍鹰声明或实际作用范围已更新', 409);
  const current = fresh ?? saved.current, human = { actor, note: payload.note.trim() };
  let updated;
  if (payload.decision === 'withdraw') {
    updated = run(ctx, current, 'withdraw', human);
    Object.assign(updated, { authority: 'human', status: 'withdrawn', withdrawn: true });
  } else {
    const selected = payload.decision === 'keep' ? saved.applied : current;
    if (payload.decision === 'keep' ? !canKeep(ctx, saved) : saved.kind === 'armor' ? selected?.state !== 'satisfied' : !decisive(selected)) fail('当前没有可采用的可靠苍鹰结论', 409);
    updated = accept(ctx, selected, human);
  }
  updated.reviewedDigest = payload.digest;
  const row = ctx.room().current.ingestRuleReviews.find(item => item.id === reviewRow.id);
  Object.assign(row, { status: 'resolved', decision: payload.decision, note: human.note, reviewedAt: now(),
    reviewedBy: { name: actor.name, role: actor.role } });
  return true;
}

export function hawkExecutionSatisfied(room, request) {
  if (!usesIngestHawkExecution(room, request) || request.status !== 'approved' || request.ingestHawkSuspended) return false;
  const data = room.current.ingestHawkLedger;
  if (!sameHawkScope(data?.scope, hawkScope(room)) || room.current.ingestRuleReviews?.some(item => item.kind === 'hawk' && item.requestId === request.id && item.status === 'pending')) return false;
  const rows = data.evaluations.filter(item => item.requestId === request.id && item.kind !== 'armor');
  if (rows.length === 1 && rows[0].kind === 'request' && rows[0].verdict.state === 'not_applicable') return true;
  const effect = runtimeSkillEffect(room, request);
  if (effect.awaitingArmor || effect.awaitingBinding) return false;
  return hawkSubjects(room, request).length > 0 && hawkSubjects(room, request).every(({ playerId, fromRound }) => {
    const saved = data.registrations[`execution:${request.id}:${playerId}`];
    return saved?.status === 'active' && saved.applied?.coverage.closed && saved.applied.effectSignature === hawkEffectSignature(room, request)
      && (saved.authority !== 'human' || hawkManualEvidenceCurrent(room, request, saved))
      && room.current.formalExecutionEvidence?.some(record =>
      record.requestId === request.id && record.playerId === playerId && record.ingestHawk?.state === 'active'
      && record.details.effectFromRound === fromRound && validHawkConclusion(record.verdict, record.details) && record.details.windowClosed);
  });
}

export function hawkEvidenceBlockers(room) {
  const data = room.current?.ingestHawkLedger;
  if (!sameHawkScope(data?.scope, hawkScope(room))) return [];
  return data.evaluations.filter(item => item.verdict && ['pending_evidence', 'conflict'].includes(item.verdict.state)
    && !(data.registrations[item.key]?.authority === 'human' && data.registrations[item.key]?.status === 'active'
      && data.registrations[item.key]?.applied?.coverage.closed
      && hawkManualEvidenceCurrent(room, room.current.skills.find(request => request.id === item.requestId), data.registrations[item.key]))).map(item => ({
    kind: 'hawk_scope', requestId: item.requestId, playerId: item.playerId, animalKey: 'goshawk',
    state: item.verdict.state, reason: item.verdict.reason, evidenceDigest: item.evidenceDigest }));
}

/** Only approved human actions own facts. A participant's pending submission
 * must neither block nor replace a reliable automatic initial armor table. */
export function preserveHawkManualAction(before, room, payload, actor) {
  if (actor?.role !== 'judge' || !['resolve_skill', 'revise_skill', 'withdraw_skill'].includes(payload.type)) return;
  const request = room.current.skills.find(item => item.id === payload.requestId);
  if (!request || !isIngestHawkRequest(room, request)) return;
  const data = ledger(room);
  if (request.status === 'approved' && request.payload.initialArmorByPlayer) {
    const key = `armor:${request.id}`, saved = data.registrations[key] ??= { key, requestId: request.id, kind: 'armor', playerId: request.playerId };
    const armor = clone(request.payload.initialArmorByPlayer);
    Object.assign(saved, { authority: 'human', status: 'active', applied: { key, requestId: request.id, kind: 'armor',
      state: 'satisfied', evidenceDigest: hash(armor), armor: { initialArmorByPlayer: armor } } });
    request.ingestHawkArmorAuthority = 'human'; delete request.ingestHawkSuspended;
  }
  if (request.status === 'rejected') for (const saved of Object.values(data.registrations)) if (saved.requestId === request.id)
    Object.assign(saved, { authority: 'human', status: 'withdrawn', withdrawn: true });
  void before;
}

/** Manual reflection/declaration changes must suspend automatic penalties in
 * the same domain transaction, before the server's evidence reevaluation. */
export function invalidateHawkEffects(room, fail) {
  const data = room.current?.ingestHawkLedger;
  if (!sameHawkScope(data?.scope, hawkScope(room))) return;
  for (const saved of Object.values(data.registrations)) {
    if (saved.kind !== 'execution' || saved.status !== 'active' || !saved.applied) continue;
    const request = room.current.skills.find(item => item.id === saved.requestId);
    if (request?.status === 'approved' && !request.ingestHawkSuspended && saved.applied.effectSignature === hawkEffectSignature(room, request)
      && (saved.authority !== 'human' || hawkManualEvidenceCurrent(room, request, saved))) continue;
    applyHawkExecution(room, { ...command(saved.applied, 'suspend'), evidenceDigest: hash({ prior: saved.appliedDigest,
      scope: hawkScope(room), request: request?.payload ?? null, changed: true }),
      ...(saved.authority === 'human' ? { invalidatedScope: true } : {}) }, fail);
    saved.status = 'suspended';
  }
}
