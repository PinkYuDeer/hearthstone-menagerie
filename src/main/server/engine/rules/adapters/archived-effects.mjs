/** Frozen effect semantics only. Task 5 removes these queries after archive results are self-contained.
 * No live derivation, legacy shape decoding, or historical-source inference belongs here. */
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { resolveDeclarationIdentity, resolveAbilityReferenceIdentity } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';
import { animalHolderIds } from '#server/engine/rules/shared/animal-holders.mjs';
import { KERNEL_PARAMS } from '#server/engine/rules/shared/rule-constants.mjs';
import { immunityGrants } from '#server/engine/rules/interactions/immunity.mjs';
import { reflectionLayerLedger } from '#server/engine/rules/interactions/reflection.mjs';
import { effectiveEvents } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { factInput } from '#server/engine/rules/shared/fact-records.mjs';
import { combatScope } from '#server/ingest/combat/ingest-combat-state.mjs';
import { lionEvidenceDigest, lionScope, sameLionScope } from '#server/engine/rules/adapters/lion-evidence.mjs';

function assertArchivedRound(room, reader) {
  if (!room?.current?.confirmedAt) throw new TypeError(`${reader} reads confirmed archive rounds only`);
}
function identityFor(room, request, options) {
  const uses = declarationUses(room).filter(use => use.id === request.id);
  const resolved = uses.length === 1 ? resolveDeclarationIdentity(room, uses[0], options)
    : resolveAbilityReferenceIdentity(room, declarationReview(room, request), options);
  if (uses.length > 1 || resolved.diagnostics.length || !resolved.identity?.animalKey || resolved.identity.relationState)
    throw new TypeError('Archive effects require an exact historical S or J identity');
  return resolved.identity;
}
function godStartRound(room, request) {
  const value = room.current?.god?.effectStartRound ?? (room.meta?.gameNumber === 1 ? KERNEL_PARAMS.symbiosisFirstRound : 1);
  if (!Number.isSafeInteger(value) || value < 1 || value > 100)
    throw new TypeError('Archive God effectStartRound must be an integer from 1 to 100');
  return request.actorType === 'god' || request.abilityRef?.actorType === 'god' ? value : 1;
}
function grantsFor(room, options) {
  godStartRound(room, {});
  return deriveGrants(room, options);
}
function eliminationRoundFor(room, playerId) {
  const outcome = createRoomFacts(room, { uses: ['eliminationRound'] }).get('eliminationRound', { playerId });
  return outcome.state === 'known' ? outcome.value : undefined;
}
function armorSkill(room, request, options) {
  if (request.kind === 'copy') return false;
  const definition = animalDefinitionFor(identityFor(room, request, options).animalKey, options);
  return definition.records?.isArmorSkill?.(room, request)
    ?? definition.registrations?.some(row => row.command === 'report_skunk_damage') ?? false;
}
function protectionWindows(room, options) {
  const finalRound = eliminationRoundFor(room, room.current?.rankings?.[1]);
  return immunityGrants(grantsFor(room, options), options).filter(grant =>
    grant.origin !== 'symbiosis' || finalRound == null || finalRound >= grant.grantWindow.from).map(grant => ({
    playerId: grant.subject, fromRound: grant.grantWindow.from, throughRound: grant.grantWindow.until,
    actorType: grant.origin === 'symbiosis' ? 'god' : 'player',
    ...(grant.origin === 'symbiosis' ? { ownerId: grant.owner } : {}),
  }));
}
function reflectionLayers(room, requests, targetId, options) {
  const layers = requests.map(request => {
    const identity = identityFor(room, request, options);
    return { request, origin: identity.origin, subjectId: identity.subjectId,
      params: animalDefinitionFor(identity.animalKey, options).params };
  }).sort((left, right) => (declarationReview(room, left.request)?.approvedOrder ?? 0)
    - (declarationReview(room, right.request)?.approvedOrder ?? 0) || String(left.request.id).localeCompare(String(right.request.id)));
  return reflectionLayerLedger(layers, targetId).map(({ request, rewardSign, nonScoreReward, selfReflection }) => ({
    requestId: request.id, sourceId: request.playerId, animalKey: request.animalKey,
    ...(request.actorType === 'god' ? { actorType: 'god', ownerId: request.ownerId } : { actorType: 'player' }),
    rewardSign, nonScoreReward, selfReflection,
  }));
}
function reflectionSkills(room, options) {
  return declarationUses(room).filter(request => declarationReview(room, request)?.status === 'approved'
    && request.kind !== 'copy' && animalDefinitionFor(identityFor(room, request, options).animalKey, options).intercept?.slot === 'reflection'
    && !armorSkill(room, request, options) && !godSkillEffectState(room, request, options).awaitingBinding
    && godSkillEffectState(room, request, options).effectStatus !== 'ineffective');
}
function recordContext(options) {
  return { effectiveCombatEvents: room => effectiveEvents(room).map(factInput), combatScope,
    roleForSkill: (room, request) => identityFor(room, request, options).animalKey, godStartRound,
    bearImmunityWindows: room => protectionWindows(room, options), deriveGrants: room => grantsFor(room, options),
    isArmorSkill: (room, request) => armorSkill(room, request, options),
    reflectionLayerLedger: (requests, targetId, room) => reflectionLayers(room, requests, targetId, options),
    eliminationRoundFor, assertArchivedRound, loadAnimal: key => animalDefinitionFor(key, options),
    sameLionScope, lionEvidenceDigest, lionScope };
}

export function finishedGameRoundFor(room, options = {}) {
  assertArchivedRound(room, 'finishedGameRoundFor');
  const keys = new Set(declarationUses(room).filter(use => declarationReview(room, use)?.status === 'approved' && use.kind !== 'copy')
    .map(use => identityFor(room, use, options).animalKey));
  for (const instance of grantsFor(room, options)) {
    if (instance.state === 'active' && animalDefinitionFor(instance.animalKey, options)?.declare.stages.length === 0) keys.add(instance.animalKey);
  }
  const reader = [...keys].map(key => animalDefinitionFor(key, options)?.records?.finishedGameRound).find(Boolean);
  return reader ? reader(room, recordContext(options)) : eliminationRoundFor(room, room.current?.rankings?.[1]);
}

export function godSkillEffectState(room, request, options = {}) {
  assertArchivedRound(room, 'godSkillEffectState');
  const identity = identityFor(room, request, options);
  if (identity.actorType !== 'god') return {};
  const effectStartRound = godStartRound(room, request), awaitingBinding = !room.current?.god?.boundPlayerId;
  let ineffectiveReason = '';
  const finalRound = finishedGameRoundFor(room, options);
  if (room.meta?.gameNumber === 1 && finalRound < effectStartRound)
    ineffectiveReason = `本局在首局第 ${finalRound} 回合结束，未到共生技能第 ${effectStartRound} 回合生效时点。`;
  const definition = animalDefinitionFor(identity.animalKey, options);
  const local = definition.records?.godEffectState?.(room, request, { effectStartRound, awaitingBinding, eliminationRoundFor,
    finishedGameRoundFor: source => finishedGameRoundFor(source, options),
    roleNameFor: key => animalDefinitionFor(key, options)?.catalog.name ?? String(key) });
  if (local?.ineffectiveReason) ineffectiveReason = local.ineffectiveReason;
  if (!awaitingBinding && request.beforeBinding && definition.declare.targets?.onBoundSelf === 'ineffective'
    && request.payload?.targetId === room.current.god.boundPlayerId)
    ineffectiveReason = '赛前指定的目标后来成为共生者，技能必须指定另一名选手；声明保持，本局不产生效果。';
  return { awaitingBinding, effectStartRound,
    effectStatus: ineffectiveReason ? 'ineffective' : awaitingBinding ? 'awaiting_binding' : 'active', ineffectiveReason };
}

/** @param {{targetId?: import('../../room/records/receipt-record-types.js').ReceiptIdentity|null,
 * summary?: string, effectRound?: number}|null} [resolvedTarget] */
export function runtimeSkillEffect(room, request, resolvedTarget = null, options = {}) {
  assertArchivedRound(room, 'runtimeSkillEffect');
  const identity = identityFor(room, request, options), roleId = identity.animalKey, data = request.payload ?? {};
  const definition = animalDefinitionFor(roleId, options), records = definition.records ?? {};
  const sourceId = identity.subjectId;
  const archiveInput = records.archiveEffectInput ? records.archiveEffectInput(room, request)
    : { targetId: declarationReview(room, request)?.payload?.targetId };
  const originalTargetId = resolvedTarget?.targetId ?? data.targetId ?? archiveInput?.targetId ?? null;
  const base = { animalKey: roleId, sourceId, originalTargetId, targetIds: originalTargetId == null ? [] : [originalTargetId],
    reflectionRequestIds: [], reflectionLayers: [], restrictionReversals: [], reflectionCount: 0,
    reflected: false, immune: false, ineffective: false, summary: resolvedTarget?.summary ?? archiveInput?.summary ?? '' };
  if (request.kind === 'copy' || !definition.execution || definition.interactions.reflection !== 'constraint') return base;
  const state = godSkillEffectState(room, request, options), fromRound = godStartRound(room, request);
  let effectRound = resolvedTarget?.effectRound ?? records.effectRound?.(room, request, { fromRound, data, candidates: [], godStartRound }) ?? fromRound;
  const players = new Map((room.roster.players ?? []).map(player => [player.id, player]));
  const name = id => players.get(id)?.name || `选手 ${players.get(id)?.number ?? id}`;
  const prepared = resolvedTarget ? null : records.prepareEffect?.(room, request, { ...recordContext(options), base, state, fromRound, sourceId,
    originalTargetId, effectRound, players, name, roleId,
    runtimeSkillEffect: (source, use, target) => runtimeSkillEffect(source, use, target, options),
    reflectionSkills: source => reflectionSkills(source, options), deriveGrants: source => grantsFor(source, options),
    animalHolderIds, gameRoundLimit: 100 });
  if (prepared != null) return prepared;
  let candidates = originalTargetId != null ? reflectionSkills(room, options).filter(use => use.payload.targetId === originalTargetId) : [];
  effectRound = resolvedTarget?.effectRound ?? records.effectRound?.(room, request, { fromRound, data, candidates, godStartRound }) ?? effectRound;
  candidates = candidates.filter(use => effectRound >= godStartRound(room, use));
  const protection = protectionWindows(room, options);
  const protectedAt = id => protection.some(window => window.playerId === id && effectRound >= window.fromRound && effectRound <= window.throughRound);
  const unavailable = state.awaitingBinding || state.effectStatus === 'ineffective' || originalTargetId == null;
  const originalImmune = originalTargetId != null && protectedAt(originalTargetId);
  if (unavailable || originalImmune) candidates = [];
  const reversed = candidates.length % 2 === 1, actualId = reversed ? sourceId : originalTargetId;
  const immune = originalImmune || actualId != null && protectedAt(actualId), ineffective = !!unavailable || immune;
  const layers = reflectionLayers(room, candidates, originalTargetId, options);
  let summary = base.summary;
  if (immune) summary = `${definition.catalog.name}的实际作用人 ${name(actualId)} 受到巨型保护，本项效果免疫。`;
  if (state.awaitingBinding || state.effectStatus === 'ineffective')
    summary = state.ineffectiveReason || `上帝技能等待第 8 回合绑定共生者，首局第 ${state.effectStartRound} 回合起生效。`;
  const effect = { ...base, ...state, targetIds: actualId == null ? [] : [actualId], effectRound, effectiveFromRound: effectRound,
    reflectionRequestIds: layers.map(layer => layer.requestId), reflectionLayers: layers, reflectionCount: layers.length,
    reflected: layers.length > 0, reversalChanged: originalTargetId !== sourceId, immune, ineffective, summary };
  return records.finishEffect?.(room, request,
    { effect, base, state, fromRound, sourceId, originalTargetId, effectRound, actualId, reversed, name, candidates }) ?? effect;
}
