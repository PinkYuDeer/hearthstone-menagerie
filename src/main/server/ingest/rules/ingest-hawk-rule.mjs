import { createAnimalVerdict } from "#server/ingest/service/animal-verdict.mjs";
import { roleForSkill, godSkillEffectState, runtimeSkillEffect } from "#server/engine/skills.mjs";
import { validateIngestPangolinSnapshotScope } from "./ingest-pangolin-rule.mjs";
import { evaluateHawkArmor, evaluateHawkChoices, hawkHash as hash, hawkOrdered } from "./ingest-hawk-proof.mjs";

// Historical numeric identity terminates at the saved rules-version adapter.
const ANIMALS = { '1013': { 16: 'goshawk' } };
export function isIngestHawkRequest(room, request) {
  try { return (request.kind ?? request.payload?.mode) !== 'copy'
    && ANIMALS[room.current?.rulesVersion]?.[roleForSkill(room, request)] === 'goshawk'; } catch { return false; }
}
export const usesIngestHawkExecution = (room, request) => room.workflowVersion === 2 && isIngestHawkRequest(room, request)
  && (room.formalCompanion?.enabled === true && room.formalCompanion?.version === 2 || room.betaTest?.enabled && room.betaTest.fullCompanionTest);
export const validateIngestHawkSnapshotScope = validateIngestPangolinSnapshotScope;
export const hawkScope = room => ({ roomId: room.id, roomRound: room.roundNumber,
  attemptId: room.current?.companionAttemptId ?? null,
  gameUuid: room.formalCompanion?.roomRound === room.roundNumber ? room.formalCompanion.gameUuid ?? null : null });
export const sameHawkScope = (left, right) => !!left && !!right
  && ['roomId', 'roomRound', 'attemptId', 'gameUuid'].every(key => left[key] === right[key]);

export function hawkSubjects(room, request) {
  const effect = runtimeSkillEffect(room, request), grouped = new Map();
  for (const chain of effect.executionEffects ?? [effect]) if (!chain.ineffective && !chain.immune && !chain.awaitingBinding)
    for (const playerId of chain.targetIds ?? []) {
      const prior = grouped.get(playerId), fromRound = chain.effectiveFromRound ?? chain.effectRound;
      if (!prior || fromRound < prior.fromRound) grouped.set(playerId, { playerId, fromRound });
    }
  return [...grouped.values()].sort((a, b) => a.playerId.localeCompare(b.playerId));
}

export function hawkEffectSignature(room, request) {
  const effect = runtimeSkillEffect(room, request);
  return hash({ payload: request.payload, status: request.status, binding: godSkillEffectState(room, request),
    targets: hawkSubjects(room, request), chains: (effect.executionEffects ?? [effect]).map(chain => ({
      originalTargetId: chain.originalTargetId ?? null, targets: chain.targetIds, effectRound: chain.effectRound,
      immune: chain.immune, ineffective: chain.ineffective, reflections: chain.reflectionRequestIds ?? [] })) });
}

function verdict(request, state, coverage, missing, conflicts, refs, reason) {
  const fromRound = coverage.fromRound ?? 1, throughRound = Math.max(fromRound, coverage.throughRound ?? fromRound);
  const closed = coverage.closed === true, evidenceRefs = hawkOrdered(refs).map(ref => `hawk-proof:${hash(ref)}`);
  return createAnimalVerdict({ animalKey: 'goshawk', rulesVersion: String(request.rulesVersion), declarationId: request.id,
    state, window: { scope: 'effect_window', fromRound, throughRound, closed,
      closedBy: closed ? evidenceRefs.at(-1) : null },
    evidence: { refs: evidenceRefs, complete: closed && !missing.length && !conflicts.length, missing, conflicts }, reason });
}

export function evaluateIngestHawk({ room, snapshot, requestId = null }) {
  const evaluations = [], armor = evaluateHawkArmor(room, snapshot);
  for (const original of room.current.skills ?? []) {
    if (requestId && original.id !== requestId || original.status !== 'approved'
      && !(original.status === 'pending' && original.ingestHawkActivationAccepted === true) || !isIngestHawkRequest(room, original)) continue;
    const request = { ...original, rulesVersion: room.current.rulesVersion };
    const binding = godSkillEffectState(room, request);
    if (binding.awaitingBinding || binding.effectStatus === 'ineffective') {
      const refs = [{ scope: hawkScope(room), binding }], inactive = binding.effectStatus === 'ineffective';
      evaluations.push({ key: `request:${request.id}`, requestId: request.id, playerId: null, kind: 'request',
        verdict: verdict(request, inactive ? 'not_applicable' : 'pending_evidence', { fromRound: binding.effectStartRound ?? 1, closed: inactive },
          inactive ? [] : ['scope:god_binding'], [], refs, inactive ? 'hawk_outside_effect_window' : 'hawk_binding_pending'),
        evidenceDigest: hash({ binding, scope: hawkScope(room) }) }); continue;
    }
    const armorSaved = room.current.ingestHawkLedger?.registrations?.[`armor:${request.id}`];
    const manual = armorSaved?.authority === 'human' && armorSaved.status === 'active';
    evaluations.push({ key: `armor:${request.id}`, requestId: request.id, playerId: request.playerId, kind: 'armor', armor,
      state: manual ? 'satisfied' : armor.state, evidenceDigest: hash({ scope: hawkScope(room), requestId: request.id,
        armor: manual ? request.payload.initialArmorByPlayer : armor.initialArmorByPlayer, state: manual ? 'satisfied' : armor.state }) });
    const effect = runtimeSkillEffect(room, request), fromRound = binding.effectStartRound ?? 1;
    if (effect.awaitingArmor || request.ingestHawkSuspended) {
      const refs = armor.refs.length ? armor.refs : [{ scope: hawkScope(room) }];
      const conflict = armor.state === 'conflict' && refs.length >= 2;
      evaluations.push({ key: `request:${request.id}`, requestId: request.id, playerId: null, kind: 'request',
        verdict: verdict(request, conflict ? 'conflict' : 'pending_evidence', { fromRound, closed: false },
          conflict ? [] : ['armor:unresolved'], conflict ? armor.conflicts : [], refs, 'hawk_armor_unresolved'),
        evidenceDigest: hash({ armor: armor.semanticDigest, scope: hawkScope(room), suspended: request.ingestHawkSuspended === true }) }); continue;
    }
    const subjects = hawkSubjects(room, request), effectSignature = hawkEffectSignature(room, request);
    if (!subjects.length) {
      const refs = [{ effectSignature, scope: hawkScope(room) }];
      evaluations.push({ key: `request:${request.id}`, requestId: request.id, playerId: null, kind: 'request', effectSignature,
        verdict: verdict(request, 'not_applicable', { fromRound, closed: true }, [], [], refs, 'hawk_no_actual_subject'),
        evidenceDigest: hash({ effectSignature, scope: hawkScope(room) }) }); continue;
    }
    for (const subject of subjects) {
      const coverage = evaluateHawkChoices(room, snapshot, subject.playerId, subject.fromRound);
      const conflict = coverage.conflicts.length && coverage.refs.length >= 2;
      const state = conflict ? 'conflict' : coverage.used > 2 ? 'violated'
        : coverage.closed ? coverage.notApplicable ? 'not_applicable' : 'satisfied' : 'pending_evidence';
      const refs = coverage.refs.length ? coverage.refs : [{ scope: hawkScope(room), subject }];
      const missing = state === 'pending_evidence' ? coverage.missing.length ? coverage.missing : ['scope:incomplete'] : [];
      const result = { key: `execution:${request.id}:${subject.playerId}`, requestId: request.id, playerId: subject.playerId,
        kind: 'execution', effectSignature, coverage,
        verdict: verdict(request, state, { ...coverage, fromRound: subject.fromRound }, missing,
          conflict ? coverage.conflicts : [], refs, `hawk_${state}`) };
      result.evidenceDigest = hash({ scope: hawkScope(room), requestId: request.id, effectSignature,
        used: coverage.used, choices: coverage.choices.map(item => item.choiceKey).sort(), state,
        fromRound: subject.fromRound, throughRound: coverage.throughRound, closed: coverage.closed });
      evaluations.push(result);
    }
  }
  return { armor, evaluations };
}

export function validHawkConclusion(verdictValue, details) {
  return ['satisfied', 'violation', 'not_applicable'].includes(verdictValue)
    && /^[a-f0-9]{64}$/.test(details?.evidenceDigest ?? '') && Number.isSafeInteger(details.used) && details.used >= 0
    && Number.isSafeInteger(details.effectFromRound) && details.effectFromRound >= 1 && details.effectFromRound <= 100
    && Number.isSafeInteger(details.observedThroughRound) && details.observedThroughRound >= 1 && details.observedThroughRound <= 100
    && typeof details.windowClosed === 'boolean'
    && (verdictValue === 'violation' ? details.used > 2 : details.windowClosed && details.used <= 2)
    && (verdictValue !== 'not_applicable' || details.notApplicable === true);
}
