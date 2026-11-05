import { randomUUID } from 'node:crypto';
import { hashOpening as hash } from "./ingest-opening-proof.mjs";
import { evaluateIngestOpeningRule, ingestOpeningAnimalKey, isIngestOpeningRequest, validFoxOpeningConclusion } from "./ingest-opening-rules.mjs";
import { godSkillEffectState, runtimeSkillEffect } from "#server/engine/skills.mjs";
import { rememberManualRuleObservation } from "#server/ingest/integration/ingest-manual-rule.mjs";

const clone = value => structuredClone(value);
const now = () => new Date().toISOString();
const identity = (room, requestId, gameRound, requirement) => JSON.stringify([room.roundNumber, requestId, gameRound, requirement]);
const find = (room, requestId, gameRound, requirement) => room.current.ingestOpeningRegistrations?.find(item => item.identity === identity(room, requestId, gameRound, requirement));
const terminal = result => result.verdict.state === 'not_applicable' && ['player_ended_before_opening', 'immune_or_ineffective', 'outside_actual_effect_window'].includes(result.verdict.reason);
const decisive = result => ['satisfied', 'violated'].includes(result.verdict.state) || terminal(result);
const marker = result => ({ digest: result.verdict.evidence.digest, state: result.verdict.state, requirement: result.requirement,
  reason: result.verdict.reason, missing: [...result.verdict.evidence.missing],
  windowClosed: result.coverage.closed, boundaryRef: result.coverage.boundaryRef, boardComplete: result.coverage.boardComplete,
  observedCount: result.coverage.observedCount, pairingProven: result.opponentId !== null,
  selfBoardComplete: result.coverage.boardComplete, opponentBoardComplete: result.coverage.boardComplete,
  selfCount: result.coverage.selfCount, opponentCount: result.coverage.opponentCount });
const conclusion = (room, result) => ({ playerId: result.playerId, sourceId: result.sourceId, opponentId: result.opponentId,
  gameRound: result.gameRound, verdict: result.verdict.state, reason: result.verdict.reason,
  selfCount: result.coverage.selfCount, opponentCount: result.coverage.opponentCount, observedCount: result.coverage.observedCount,
  endedBeforeRound: result.coverage.endedBeforeRound, catalogDependencies: result.catalogDependencies,
  declarationDigest: hash(room.current.skills.find(item => item.id === result.requestId)?.payload ?? null) });

function registration(room, result, requirement = result.requirement) {
  room.current.ingestOpeningRegistrations ??= [];
  let saved = find(room, result.requestId, result.gameRound, requirement);
  if (!saved) {
    saved = { identity: identity(room, result.requestId, result.gameRound, requirement), animalKey: result.animalKey,
      requestId: result.requestId, playerId: result.playerId, gameRound: result.gameRound, requirement, status: 'pending', createdAt: now() };
    room.current.ingestOpeningRegistrations.push(saved);
  }
  return saved;
}

function pauseFoxEvidence(room, requestId, gameRound) {
  for (const item of room.current.formalExecutionEvidence ?? []) if (item.requestId === requestId && item.gameRound === gameRound
    && item.requirement === 'maximum_six_minions' && item.source !== 'judge' && !item.reviewedAt && item.verdict !== 'withdrawn') {
    if (['satisfied', 'violation', 'not_applicable'].includes(item.verdict)) item.previousConclusion = { verdict: item.verdict, details: clone(item.details) };
    item.verdict = 'conflict';
  }
  for (const penalty of room.current.formalExecutionPenalties ?? []) if (penalty.sourceRequestIds?.includes(requestId)
    && penalty.gameRound === gameRound && !penalty.reviewedAt
    && !room.current.formalExecutionEvidence?.some(item => penalty.sourceRequestIds.includes(item.requestId)
      && item.playerId === penalty.playerId && item.gameRound === gameRound && item.requirement === penalty.requirement && item.verdict === 'violation')) {
    penalty.active = false; penalty.suppressedByConflict = true;
  }
}

function reviewPlan(room, result, saved, requirement, canKeep) {
  const digest = requirement === 'fox_actual_opponent' ? result.binding?.digest ?? result.verdict.evidence.digest : result.verdict.evidence.digest;
  room.current.ingestRuleReviews ??= [];
  const list = room.current.ingestRuleReviews;
  const same = item => item.requestId === result.requestId && item.gameRound === result.gameRound && item.requirement === requirement;
  let review = list.find(item => same(item) && item.digest === digest);
  if (!review) {
    for (const item of list) if (same(item) && item.status === 'pending') item.status = 'superseded';
    review = { id: randomUUID(), requestId: result.requestId, playerId: saved.playerId, gameRound: result.gameRound,
      requirement, reason: `opening_evidence_${result.verdict.state}`, digest, status: 'pending', canKeep };
    list.push(review);
  } else if (!review.decision) Object.assign(review, { status: 'pending', canKeep });
  review.canUseCurrent = requirement === 'peacock_opening_counts' && (['satisfied', 'violated'].includes(result.verdict.state)
    && result.coverage.boardComplete || result.verdict.state === 'not_applicable' && result.verdict.reason === 'player_ended_before_opening');
  if (review.canUseCurrent) review.currentCounts = { selfCount: result.coverage.selfCount, opponentCount: result.coverage.opponentCount,
    opponentId: result.opponentId, notApplicable: result.verdict.state === 'not_applicable' };
  else delete review.currentCounts;
  saved.status = 'suspended'; saved.reviewDigest = digest;
  if (requirement === 'peacock_opening_counts') {
    const report = room.current.battleReports?.find(item => item.id === saved.reportId);
    if (report?.status === 'approved') { report.status = 'suspended'; report.suspendedAt = now(); }
  } else pauseFoxEvidence(room, result.requestId, result.gameRound);
  const request = room.current.skills.find(item => item.id === result.requestId);
  if (request) {
    request.executionConfirmed = false; request.executionStatus = 'conflict';
    if (requirement === 'fox_actual_opponent') {
      request.ingestFoxSuspended = true;
      if (request.collaboration && !request.collaboration.suspendedAt) request.collaboration.suspendedAt = now();
    }
  }
  return { requestId: result.requestId, playerId: saved.playerId, gameRound: result.gameRound, requirement,
    digest, reason: review.reason, reviewId: review.id, canKeep, applied: true };
}

function resolveAutomaticReviews(room, result, requirement) {
  for (const item of room.current.ingestRuleReviews ?? []) if (item.status === 'pending' && item.requestId === result.requestId
    && item.gameRound === result.gameRound && item.requirement === requirement && !item.decision) item.status = 'resolved';
}

function processBinding(ctx, result, outputs) {
  if (result.animalKey !== 'fox' || !result.applicable || terminal(result)) return false;
  let room = ctx.room(), request = room.current.skills.find(item => item.id === result.requestId);
  if (request.ingestFoxManualTarget === true) return false;
  const saved = registration(room, result, 'fox_actual_opponent'), candidate = result.binding;
  saved.currentIngestEvidence = { digest: candidate?.digest ?? result.verdict.evidence.digest, state: candidate?.conflict ? 'conflict'
    : candidate?.proven ? 'satisfied' : 'pending_evidence', requirement: saved.requirement, gameRound: result.gameRound,
    reason: candidate?.proven ? 'verified_recruit_pairing' : result.verdict.reason, missing: candidate?.proven ? [] : [...result.verdict.evidence.missing] };
  saved.latestCandidate = candidate ? clone(candidate) : null;
  if (saved.manualOverride && saved.status !== 'withdrawn') return false;
  if (!saved.targetId && candidate?.conflict) {
    outputs.reviewPlans.push(reviewPlan(room, result, saved, saved.requirement, false)); return false;
  }
  if (saved.status === 'withdrawn') {
    if (!candidate?.proven || candidate.targetId === saved.targetId || saved.withdrawnTargetIds?.includes(candidate.targetId)) return false;
    ctx.action({ type: 'bind_formal_fox_opponent', requestId: result.requestId, targetId: candidate.targetId, gameRound: result.gameRound,
      source: 'companion', evidenceFactIds: candidate.evidenceFactIds, rebindDigest: saved.reviewedDigest });
    room = ctx.room(); request = room.current.skills.find(item => item.id === result.requestId);
    const current = find(room, result.requestId, result.gameRound, saved.requirement);
    Object.assign(current, { status: 'recorded', targetId: candidate.targetId, evidenceDigest: candidate.digest, manualOverride: false });
    delete request.ingestFoxSuspended;
    return true;
  }
  if (request.payload?.targetId && saved.targetId == null) {
    // Old manual bindings are never relabelled as automatic facts.
    saved.targetId = request.payload.targetId;
    if (!(request.judgeUpdates ?? []).some(item => item.kind === 'formal_fox_opponent_binding' && item.source === 'companion')) {
      request.ingestFoxManualTarget = true; saved.manualOverride = true; return false;
    }
  }
  if (saved.targetId && (!candidate?.proven || candidate.targetId !== saved.targetId || candidate.conflict)) {
    outputs.reviewPlans.push(reviewPlan(room, result, saved, saved.requirement, false)); return false;
  }
  if (saved.targetId && candidate?.proven && candidate.targetId === saved.targetId && saved.status === 'suspended') {
    saved.status = 'recorded'; delete request.ingestFoxSuspended;
    if (request.collaboration) delete request.collaboration.suspendedAt;
    resolveAutomaticReviews(room, result, saved.requirement);
  }
  if (candidate?.proven && !request.payload?.targetId) {
    const action = result.actions.find(item => item.type === 'bind_formal_fox_opponent');
    if (action) {
      ctx.action(action); outputs.actions.push(action); room = ctx.room();
      Object.assign(find(room, result.requestId, result.gameRound, saved.requirement), { status: 'recorded',
        targetId: candidate.targetId, evidenceDigest: candidate.digest });
      delete room.current.skills.find(item => item.id === result.requestId).ingestFoxSuspended;
      resolveAutomaticReviews(room, result, saved.requirement);
      return true;
    }
  }
  return false;
}

function processConclusion(ctx, result, outputs) {
  const room = ctx.room(), request = room.current.skills.find(item => item.id === result.requestId);
  const saved = registration(room, result), currentConclusion = conclusion(room, result);
  saved.playerId = saved.conclusion?.playerId ?? result.playerId;
  saved.currentIngestEvidence = marker(result);
  saved.currentDeclarationDigest = currentConclusion.declarationDigest;
  saved.currentEvidenceDigest = result.verdict.evidence.digest;
  if (decisive(result)) saved.currentConclusion = currentConclusion; else delete saved.currentConclusion;
  saved.snapshot = { snapshotId: `rules-${ctx.snapshot.digest}`, digest: ctx.snapshot.digest };
  if (result.animalKey === 'fox') for (const item of room.current.formalExecutionEvidence ?? [])
    if (item.requestId === result.requestId && item.gameRound === result.gameRound) item.currentIngestEvidence = marker(result);
  if (saved.manualOverride) return;
  const manualReport = result.animalKey === 'peacock' && room.current.battleReports?.find(item => item.skillRequestId === result.requestId
    && item.gameRound === result.gameRound && item.id !== saved.reportId && ['approved', 'pending', 'withdrawn'].includes(item.status));
  if (manualReport) { Object.assign(saved, { manualOverride: true, reportId: manualReport.id, status: manualReport.status === 'approved' ? 'recorded' : 'pending' }); return; }
  const old = saved.conclusion;
  // Binding God changes its source identity, but cannot turn an opening that
  // remains outside the actual effect window into a changed scored fact.
  // Only unexecuted automatic conclusions may follow that identity update.
  if (old?.verdict === 'not_applicable' && old.reason === 'outside_actual_effect_window'
    && result.verdict.state === 'not_applicable' && result.verdict.reason === old.reason
    && old.declarationDigest === currentConclusion.declarationDigest && !saved.reportId
    && !room.current.formalExecutionEvidence?.some(item => item.requestId === result.requestId
      && item.gameRound === result.gameRound)
    && !room.current.ingestRuleReviews?.some(item => item.requestId === result.requestId
      && item.gameRound === result.gameRound && item.requirement === result.requirement && item.decision)) {
    Object.assign(saved, { status: 'not_applicable', playerId: result.playerId,
      evidenceDigest: result.verdict.evidence.digest, conclusion: currentConclusion,
      catalogDependencies: clone(result.catalogDependencies) });
    resolveAutomaticReviews(room, result, result.requirement);
    return;
  }
  const sameScope = old && old.playerId === currentConclusion.playerId && old.opponentId === currentConclusion.opponentId
    && old.declarationDigest === currentConclusion.declarationDigest;
  const bindingBlocked = result.animalKey === 'fox' && request?.ingestFoxSuspended;
  const changed = old && (hash(old) !== hash(currentConclusion) || !decisive(result));
  if (old && (changed || bindingBlocked)) {
    if (saved.status !== 'suspended' || saved.reviewDigest !== result.verdict.evidence.digest)
      outputs.reviewPlans.push(reviewPlan(room, result, saved, result.requirement, Boolean(sameScope && !bindingBlocked)));
    return;
  }
  if (!old && result.verdict.state === 'conflict' && !bindingBlocked) {
    outputs.reviewPlans.push(reviewPlan(room, result, saved, result.requirement, false)); return;
  }
  if (!decisive(result) || bindingBlocked || saved.status === 'withdrawn') return;
  const recovering = saved.status === 'suspended' && (!old || !changed);
  if (old && !recovering) return;
  const notApplicable = result.verdict.state === 'not_applicable';
  if (result.animalKey === 'fox' && !notApplicable) {
    const action = { type: 'record_formal_execution_evidence', requestId: result.requestId, playerId: result.playerId,
      gameRound: result.gameRound, requirement: result.requirement, verdict: result.verdict.state === 'violated' ? 'violation' : 'satisfied',
      details: { windowClosed: true, boardComplete: true, observedCount: result.coverage.observedCount,
        boundary: 'combat_setup_complete', boundaryRef: result.coverage.boundaryRef, evidenceDigest: result.verdict.evidence.digest } };
    ctx.action(action); outputs.actions.push(action);
    for (const record of ctx.room().current.formalExecutionEvidence ?? []) if (record.requestId === result.requestId
      && record.playerId === result.playerId && record.gameRound === result.gameRound) record.currentIngestEvidence = marker(result);
  } else if (result.animalKey === 'peacock' && !notApplicable) {
    if (recovering && saved.reportId) {
      const report = ctx.room().current.battleReports?.find(item => item.id === saved.reportId);
      if (report?.status === 'suspended') { report.status = 'approved'; delete report.suspendedAt; }
    } else {
    const action = { type: 'record_skill_battle', skillRequestId: result.requestId, gameRound: result.gameRound,
      opponentId: result.opponentId, selfCount: result.coverage.selfCount, opponentCount: result.coverage.opponentCount };
    const before = new Set(ctx.room().current.battleReports?.map(item => item.id));
    ctx.action(action); outputs.actions.push(action);
    const report = ctx.room().current.battleReports.find(item => !before.has(item.id));
    find(ctx.room(), result.requestId, result.gameRound, result.requirement).reportId = report.id;
    }
  }
  Object.assign(find(ctx.room(), result.requestId, result.gameRound, result.requirement), { status: notApplicable ? 'not_applicable' : 'recorded',
    evidenceDigest: result.verdict.evidence.digest, conclusion: currentConclusion, catalogDependencies: clone(result.catalogDependencies) });
  resolveAutomaticReviews(ctx.room(), result, result.requirement);
}

/** Runs within the engine's outer rollback boundary and uses only its private action callback. */
export function applyOpeningLedger(ctx) {
  const outputs = { evaluations: [], actions: [], reviewPlans: [] }, room = ctx.room();
  const requestIds = [...new Set([...room.current.skills.filter(item => isIngestOpeningRequest(room, item)).map(item => item.id),
    ...(room.current.ingestOpeningRegistrations ?? []).map(item => item.requestId)])];
  const catalogs = new Map(), getVerifiedCardCatalog = build => {
    if (!catalogs.has(build)) { try { catalogs.set(build, ctx.getVerifiedCardCatalog?.(build) ?? null); } catch { catalogs.set(build, null); } }
    return catalogs.get(build);
  };
  for (const requestId of requestIds) {
    const current = ctx.room(), request = current.current.skills.find(item => item.id === requestId), animalKey = ingestOpeningAnimalKey(current, request);
    const rounds = [...new Set([...(animalKey === 'fox' ? [runtimeSkillEffect(current, request).effectRound]
      : animalKey === 'peacock' ? request.payload.gameRounds : []), ...(current.current.ingestOpeningRegistrations ?? [])
      .filter(item => item.requestId === requestId).map(item => item.gameRound)])];
    for (const gameRound of rounds) {
      let result = evaluateIngestOpeningRule({ room: ctx.room(), snapshot: ctx.snapshot, requestId, gameRound, getVerifiedCardCatalog });
      if (processBinding(ctx, result, outputs)) result = evaluateIngestOpeningRule({ room: ctx.room(), snapshot: ctx.snapshot, requestId, gameRound, getVerifiedCardCatalog });
      rememberManualRuleObservation(ctx.room(), result);
      outputs.evaluations.push(result); processConclusion(ctx, result, outputs);
      const latest = ctx.room(), skill = latest.current.skills.find(item => item.id === requestId);
      if (result.animalKey === 'fox' && result.closure && skill?.payload?.targetId && !skill.foxWindow?.closedAt && !skill.ingestFoxSuspended) {
        const action = { type: 'close_formal_fox_window', requestId, gameRound: gameRound + 1,
          boundaryRef: result.closure.eventId, observedEndRound: result.closure.round, endedWithGame: result.closure.ended };
        ctx.action(action); outputs.actions.push(action);
      }
    }
  }
  return outputs;
}

export function usesIngestOpeningExecution(room, request) {
  return room.workflowVersion === 2 && isIngestOpeningRequest(room, request)
    && (room.formalCompanion?.enabled === true && room.formalCompanion.version === 2
      || room.betaTest?.enabled === true && room.betaTest.fullCompanionTest === true);
}

export function openingExecutionSatisfied(room, request) {
  if (!usesIngestOpeningExecution(room, request) || request.status !== 'approved') return false;
  const animalKey = ingestOpeningAnimalKey(room, request), effect = runtimeSkillEffect(room, request), god = godSkillEffectState(room, request);
  if (effect.awaitingBinding || god.awaitingBinding || request.ingestFoxSuspended
    || room.current.ingestRuleReviews?.some(item => item.requestId === request.id && item.status === 'pending')) return false;
  const start = god.effectStartRound ?? 1, rounds = (animalKey === 'fox' ? [effect.effectRound] : request.payload.gameRounds).filter(round => round >= start);
  if (!rounds.length || animalKey === 'fox' && effect.immune) return true;
  return rounds.every(round => {
    const saved = find(room, request.id, round, animalKey === 'fox' ? 'maximum_six_minions' : 'peacock_opening_counts');
    if (!saved || !['recorded', 'not_applicable'].includes(saved.status)) return false;
    if (saved.status === 'not_applicable') return Boolean(saved.conclusion);
    if (animalKey === 'peacock') return room.current.battleReports?.some(item => item.id === saved.reportId && item.status === 'approved');
    return room.current.formalExecutionEvidence?.some(item => item.requestId === request.id && item.gameRound === round
      && effect.targetIds.includes(item.playerId) && validFoxOpeningConclusion(round, item.verdict, item.details));
  });
}

export function preserveOpeningManualReport(room, reportId, withdrawn = true) {
  const report = room.current.battleReports?.find(item => item.id === reportId);
  for (const saved of room.current.ingestOpeningRegistrations ?? []) if (saved.reportId === reportId
    || report && saved.requirement === 'peacock_opening_counts' && saved.requestId === report.skillRequestId && saved.gameRound === report.gameRound) {
    saved.manualOverride = true; saved.status = withdrawn ? 'withdrawn' : 'recorded'; saved.reportId = reportId; saved.reviewedAt = now();
    for (const review of room.current.ingestRuleReviews ?? []) if (review.requestId === saved.requestId
      && review.gameRound === saved.gameRound && review.requirement === saved.requirement && review.status === 'pending')
      Object.assign(review, { status: 'resolved', decision: withdrawn ? 'withdraw' : 'keep', reviewedAt: now() });
  }
}

/** Pause automatic reports before a revised declaration can reach the shared scorer. */
export function suspendOpeningForRevision(room, request, previousPayload) {
  if (JSON.stringify(previousPayload) === JSON.stringify(request.payload)) return;
  if (ingestOpeningAnimalKey(room, request) === 'fox' && request.ingestFoxManualTarget
    && request.payload.targetId && request.payload.targetId !== previousPayload.targetId) {
    const gameRound = runtimeSkillEffect(room, request).effectRound;
    const binding = registration(room, { requestId: request.id, playerId: request.playerId,
      gameRound, animalKey: 'fox' }, 'fox_actual_opponent');
    Object.assign(binding, { status: 'recorded', targetId: request.payload.targetId, manualOverride: true,
      reviewedAt: now(), reviewedDigest: hash({ requestId: request.id, payload: request.payload }), source: 'judge' });
    const execution = find(room, request.id, gameRound, 'maximum_six_minions');
    if (execution) {
      execution.history ??= []; execution.history.push(clone(execution.conclusion ?? null));
      delete execution.conclusion; execution.status = 'pending'; execution.manualOverride = false;
      execution.playerId = runtimeSkillEffect(room, request).targetIds[0] ?? request.payload.targetId;
    }
    for (const record of room.current.formalExecutionEvidence ?? []) if (record.requestId === request.id) {
      record.previousConclusion = { verdict: record.verdict, details: clone(record.details) };
      record.verdict = 'withdrawn';
    }
    for (const penalty of room.current.formalExecutionPenalties ?? []) if (penalty.sourceRequestIds?.includes(request.id)
      && !room.current.formalExecutionEvidence?.some(record => penalty.sourceRequestIds.includes(record.requestId)
        && record.playerId === penalty.playerId && record.gameRound === penalty.gameRound
        && record.requirement === penalty.requirement && record.verdict === 'violation')) penalty.active = false;
    for (const review of room.current.ingestRuleReviews ?? []) if (review.requestId === request.id && review.status === 'pending')
      Object.assign(review, { status: 'resolved', decision: 'human_target_revised', reviewedAt: now() });
  }
  for (const saved of room.current.ingestOpeningRegistrations ?? []) if (saved.requestId === request.id && saved.reportId && !saved.manualOverride) {
    const report = room.current.battleReports?.find(item => item.id === saved.reportId);
    if (report?.status === 'approved') { report.status = 'suspended'; report.suspendedAt = now(); }
  }
}

/** Return null for legacy requirements; a domain-only handler for new real ledgers. */
export function retainedOpeningConclusion(room, review) {
  const saved = find(room, review.requestId, review.gameRound, review.requirement), request = room.current.skills.find(item => item.id === review.requestId);
  if (!saved?.conclusion || !request || request.status !== 'approved' || saved.currentDeclarationDigest !== saved.conclusion.declarationDigest) return null;
  const effect = runtimeSkillEffect(room, request);
  if (ingestOpeningAnimalKey(room, request) !== saved.animalKey || effect.sourceId !== saved.conclusion.sourceId) return null;
  if (review.requirement === 'maximum_six_minions') {
    if (!effect.targetIds.includes(saved.conclusion.playerId) || effect.effectRound !== review.gameRound || effect.immune || request.ingestFoxSuspended) return null;
    const record = room.current.formalExecutionEvidence?.find(item => item.requestId === review.requestId && item.gameRound === review.gameRound
      && item.playerId === saved.conclusion.playerId && item.requirement === review.requirement);
    const conclusion = record?.verdict === 'conflict' ? record.previousConclusion : record;
    return validFoxOpeningConclusion(review.gameRound, conclusion?.verdict, conclusion?.details) ? { request, record, conclusion, saved } : null;
  }
  if (review.requirement !== 'peacock_opening_counts' || !request.payload.gameRounds?.includes(review.gameRound)
    || review.gameRound < (godSkillEffectState(room, request).effectStartRound ?? 1)) return null;
  const report = room.current.battleReports?.find(item => item.id === saved.reportId);
  return report && ['suspended', 'approved'].includes(report.status) ? { request, report, saved } : null;
}

export function reviewOpeningLedger(room, review, payload, actor, options = {}) {
  if (!['fox_actual_opponent', 'peacock_opening_counts', 'maximum_six_minions'].includes(review.requirement)) return false;
  const saved = find(room, review.requestId, review.gameRound, review.requirement), retained = retainedOpeningConclusion(room, review);
  if (!saved) throw new Error('开场登记已不存在，请刷新');
  if (payload.decision === 'keep' && (!review.canKeep || !retained)) throw new Error('原声明、目标或完整结论已失效，只能撤销旧登记');
  const at = now(), request = room.current.skills.find(item => item.id === review.requestId);
  if (payload.decision === 'use_current') {
    const current = saved.currentConclusion, notApplicable = current?.verdict === 'not_applicable' && current.reason === 'player_ended_before_opening';
    if (review.requirement !== 'peacock_opening_counts' || !review.canUseCurrent || !current
      || saved.currentEvidenceDigest !== review.digest || !request || request.status !== 'approved'
      || !request.payload.gameRounds.includes(review.gameRound) || hash(request.payload) !== saved.currentDeclarationDigest
      || !notApplicable && (![current.selfCount, current.opponentCount].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 7)
        || !current.opponentId || current.opponentId === current.sourceId))
      options.fail?.('当前开场事实已更新或不完整，请刷新后重新核对', 409);
    if (!current || !options.recordBattle) throw new Error('current_opening_conclusion_unavailable');
    const previousReport = room.current.battleReports?.find(item => item.id === saved.reportId);
    if (previousReport) Object.assign(previousReport, { status: 'withdrawn', withdrawnAt: at, judgeNote: payload.note.trim() });
    saved.history ??= []; saved.history.push({ reportId: saved.reportId ?? null, conclusion: clone(saved.conclusion ?? null),
      evidenceDigest: saved.evidenceDigest ?? null, withdrawnAt: at, reason: 'judge_use_current' });
    if (notApplicable) delete saved.reportId;
    else saved.reportId = options.recordBattle({ type: 'record_skill_battle', skillRequestId: request.id, gameRound: review.gameRound,
      opponentId: current.opponentId, selfCount: current.selfCount, opponentCount: current.opponentCount, note: payload.note }).id;
    Object.assign(saved, { status: notApplicable ? 'not_applicable' : 'recorded', manualOverride: true, conclusion: clone(current),
      evidenceDigest: saved.currentEvidenceDigest, catalogDependencies: clone(current.catalogDependencies), reviewedDigest: review.digest,
      reviewedAt: at, reviewedBy: { name: actor.name, role: actor.role } });
    Object.assign(review, { status: 'resolved', decision: 'use_current', note: payload.note.trim(), reviewedAt: at,
      reviewedBy: { name: actor.name, role: actor.role } });
    return true;
  }
  Object.assign(saved, { status: payload.decision === 'keep' ? 'recorded' : 'withdrawn', manualOverride: true,
    reviewedDigest: review.digest, reviewedAt: at, reviewedBy: { name: actor.name, role: actor.role } });
  if (review.requirement === 'fox_actual_opponent') {
    saved.withdrawnTargetIds = [...new Set([...(saved.withdrawnTargetIds ?? []), saved.targetId].filter(Boolean))];
    if (request?.collaboration) {
      request.judgeUpdates ??= []; request.judgeUpdates.push({ id: randomUUID(), kind: 'ingest_fox_binding_withdrawn',
        previousState: { collaboration: clone(request.collaboration), foxWindow: clone(request.foxWindow ?? null) }, createdAt: at });
      request.collaboration.closedAt ??= at;
    }
    const execution = find(room, review.requestId, review.gameRound, 'maximum_six_minions');
    if (execution && !execution.manualOverride) {
      execution.history ??= []; execution.history.push(clone(execution.conclusion ?? null));
      delete execution.conclusion; execution.status = 'pending';
    }
    for (const record of room.current.formalExecutionEvidence ?? []) if (record.requestId === review.requestId
      && record.gameRound === review.gameRound && record.source !== 'judge' && !record.reviewedAt) record.verdict = 'withdrawn';
    for (const item of room.current.ingestRuleReviews ?? []) if (item.requestId === review.requestId && item.gameRound === review.gameRound
      && item.requirement === 'maximum_six_minions' && item.status === 'pending') Object.assign(item, { status: 'resolved', decision: 'binding_withdrawn', reviewedAt: at });
  } else if (review.requirement === 'peacock_opening_counts') {
    const report = room.current.battleReports?.find(item => item.id === saved.reportId);
    if (report) Object.assign(report, { status: payload.decision === 'keep' ? 'approved' : 'withdrawn', resolvedAt: at,
      judgeNote: payload.note.trim(), ...(payload.decision === 'withdraw' ? { withdrawnAt: at } : {}) });
  } else {
    for (const record of room.current.formalExecutionEvidence ?? []) if (record.requestId === review.requestId
      && record.gameRound === review.gameRound && record.requirement === review.requirement) {
      Object.assign(record, { verdict: payload.decision === 'keep' && record === retained?.record ? retained.conclusion.verdict : 'withdrawn',
        source: 'judge', reviewedAt: at, reviewNote: payload.note.trim() });
      if (payload.decision === 'keep' && record === retained.record) record.details = clone(retained.conclusion.details);
    }
    for (const penalty of room.current.formalExecutionPenalties ?? []) if (!penalty.reviewedAt && penalty.sourceRequestIds?.includes(review.requestId)
      && penalty.gameRound === review.gameRound) {
      penalty.active = room.current.formalExecutionEvidence.some(item => penalty.sourceRequestIds.includes(item.requestId)
        && item.playerId === penalty.playerId && item.gameRound === penalty.gameRound && item.requirement === penalty.requirement && item.verdict === 'violation');
      delete penalty.suppressedByConflict;
    }
  }
  Object.assign(review, { status: 'resolved', decision: payload.decision, note: payload.note.trim(), reviewedAt: at, reviewedBy: { name: actor.name, role: actor.role } });
  return true;
}
