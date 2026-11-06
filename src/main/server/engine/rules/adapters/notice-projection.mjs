/** Judge notice DTOs project accepted effects and unresolved work. They never
 * call legacy targeting, immunity or reflection. Source: checklist 4.6 / D1. */
import { legacyIdFor, ANIMAL_NAMES } from '#server/engine/rules/ruleset.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { createRoomFacts } from '#server/engine/rules/adapters/room-timeline.mjs';

const unique = values => [...new Set(values)];
const root = effect => effect.source.useId ?? effect.source.legacyRequestId;
const original = effect => effect.originalRecipient ?? effect.recipient;
const start = effect => effect.window?.fromRound ?? effect.round;
const kindOf = use => use.kind ?? use.payload?.mode ?? 'use';
const declaredRound = use => use.payload?.effectiveRound ?? (use.payload?.gameRound == null ? null : use.payload.gameRound + 1);
const declaredTargets = use => use.payload?.targetIds ?? use.payload?.predictions?.map(row => row.playerId)
  ?? (use.payload?.targetId == null ? [] : [use.payload.targetId]);

function reflectionLayer(layer, effect) {
  return { requestId: layer.source.useId ?? layer.source.legacyRequestId,
    instanceId: layer.source.instanceId, actorType: layer.source.origin === 'symbiosis' ? 'god' : 'player',
    ...(layer.source.origin === 'symbiosis' ? { ownerId: layer.source.ownerId } : {}), sourceId: layer.source.subjectId,
    roleId: legacyIdFor(layer.source.origin === 'copy' || layer.source.grantUseId ? 'parrot' : layer.source.animalKey),
    playerId: layer.source.subjectId,
    originalTargetId: original(effect), targetId: effect.recipient,
    rewardSign: layer.rewardSign,
    nonScoreReward: layer.nonScoreReward, selfReflection: layer.selfReflection };
}

function godState(instance, effects, terminal) {
  if (instance.origin !== 'symbiosis') return {};
  const awaitingBinding = instance.state === 'pendingBinding';
  const inactiveKeys = ['outsideWindow', ...(instance.definition.present.inactiveNoticeKeys ?? [])];
  const outside = effects.length > 0 && effects.every(effect => effect.kind === 'note' && inactiveKeys.includes(effect.label?.key));
  const ineffective = outside || terminal.state === 'known' && terminal.value < instance.grantWindow.from;
  return { actorType: 'god', ownerId: instance.owner, awaitingBinding,
    effectStartRound: instance.grantWindow.from,
    effectStatus: ineffective ? 'ineffective' : awaitingBinding ? 'awaiting_binding' : 'active',
    ineffectiveReason: ineffective ? '本次声明不在共生能力有效窗口内' : '' };
}

function instructionText(effects, room) {
  const groups = new Map();
  for (const effect of effects.filter(row => row.kind === 'constraint' && !row.immune)) {
    const through = effect.window?.throughRound ?? start(effect), key = `${start(effect)}:${through}:${effect.rule}`;
    const group = groups.get(key) ?? { from: start(effect), through, rule: effect.rule, ids: [] };
    group.ids.push(effect.recipient); groups.set(key, group);
  }
  return [...groups.values()].map(group => {
    const definition = CONSTRAINT_DEFINITIONS.find(row => row.rule === group.rule);
    const instruction = definition?.notice.replace(/\{(\w+)\}/g, (_match, key) => definition.params[key]) ?? '请裁判核对实际限制';
    const names = unique(group.ids).map(id => room.players?.find(player => player.id === id)?.name ?? '选手').join('、');
    const rounds = group.from === group.through ? `第${group.from}回合` : `第${group.from}–${group.through}回合`;
    return `${rounds}，${names}：${instruction}`;
  }).join('；');
}

function constraintNotice(input, derivation, room, { includeClosed = false } = {}) {
  const { use, instance, effects, god } = input, policy = instance.definition.execution.notice;
  const targetWork = derivation.needs.filter(row => row.query.key?.requestId === use.id
    && row.blocks.includes('playing->postgame'));
  const constraints = effects.filter(effect => effect.kind === 'constraint');
  const windowClosed = constraints.length > 0 && constraints.every(effect => effect.windowClosed);
  if (policy.omitWhenClosed && windowClosed && !includeClosed) return null;
  const preview = !constraints.length ? policy.preview?.({ use, instance, facts: createRoomFacts(room),
    nameFor: id => room.players?.find(player => player.id === id)?.name ?? '选手' }) : null;
  if (policy.omitWithoutTargets && !constraints.length) return null;
  // A late grant cannot erase the valid prefix of a continuous instruction.
  const segments = constraints, active = segments.filter(effect => !effect.immune);
  const global = policy.targets === 'global', aggregate = policy.targets === 'aggregate';
  const awaitingTarget = !constraints.length && targetWork.length > 0;
  const effectRound = policy.firstRound ?? (segments.length ? Math.min(...segments.map(start))
    : declaredRound(use) ?? instance.grantWindow.from);
  const originalTargetId = use.payload?.targetId ?? (global || aggregate ? null : original(segments[0] ?? {})) ?? null;
  const immune = constraints.length > 0 && active.length === 0;
  const ineffective = god.effectStatus === 'ineffective' || (!constraints.length && !awaitingTarget)
    || !global && immune;
  const targetIds = global || aggregate ? unique(active.map(effect => effect.recipient))
    : unique(segments.map(effect => effect.recipient));
  const reflectionLayers = [...new Map(segments.flatMap(effect => (effect.reflectionLayers ?? []).map(layer => [
    JSON.stringify([original(effect), layer.source, layer.rewardSign]), reflectionLayer(layer, effect) ]))).values()];
  const restrictionReversals = global || aggregate ? segments.filter(effect => effect.reflectionLayers?.length && !effect.immune).map(effect => ({
    originalTargetId: original(effect), targetId: effect.recipient, effectRound: start(effect),
    reversed: effect.reflectionLayers.length % 2 === 1,
    reflectionRequestIds: effect.reflectionLayers.map(layer => layer.source.useId ?? layer.source.legacyRequestId),
    reflectionLayers: effect.reflectionLayers.map(layer => reflectionLayer(layer, effect)) })) : [];
  const instructions = instructionText(constraints, room);
  let receiptWindow;
  if (policy.receipt) {
    const lastRound = declaredRound(use), firstRound = lastRound - policy.receipt.leadRounds;
    const clock = createRoomFacts(room).get('game.clock');
    const gameRound = clock.state === 'known' ? clock.value.gameRound : null;
    const state = room.phase !== 'playing' ? 'closed' : gameRound == null ? 'unknown'
      : gameRound < firstRound ? 'upcoming' : gameRound > lastRound ? 'expired' : 'active';
    receiptWindow = { kind: policy.receipt.kind, firstRound, lastRound, gameRound,
      state, receiptRequired: state === 'active', blocksProgress: false };
  }
  return { requestId: use.id, roleId: legacyIdFor(instance.animalKey), sourceId: instance.subject,
    originalTargetId, targetIds, ...god, effectRound, effectiveFromRound: effectRound,
    reflectionRequestIds: reflectionLayers.map(layer => layer.requestId), reflectionLayers,
    restrictionReversals, reflectionCount: reflectionLayers.length, reflected: reflectionLayers.length > 0,
    effectSegments: segments.map(effect => ({ originalTargetId: original(effect), targetId: effect.recipient,
      fromRound: start(effect), throughRound: effect.window?.throughRound ?? start(effect),
      rule: effect.rule, immune: !!effect.immune })),
    reversalChanged: restrictionReversals.length > 0, immune, ineffective, consumed: true,
    ...(awaitingTarget ? { awaitingTarget: true } : {}),
    ...(receiptWindow ? { receiptWindow } : {}),
    ...(aggregate ? { originalTargetIds: unique(segments.map(original)), executionEffects: segments.map(effect => ({
      originalTargetId: original(effect), targetIds: [effect.recipient], immune: !!effect.immune,
      ineffective: !!effect.immune, effectRound: start(effect), effectiveFromRound: start(effect),
      reflectionRequestIds: (effect.reflectionLayers ?? []).map(layer => layer.source.useId ?? layer.source.legacyRequestId),
      reflectionLayers: (effect.reflectionLayers ?? []).map(layer => reflectionLayer(layer, effect)) })) } : {}),
    ...(policy.omitWhenClosed && !awaitingTarget ? { activeTargetIds: windowClosed ? [] : [...targetIds], windowClosed, bindingSuspended: false } : {}),
    summary: awaitingTarget ? `${ANIMAL_NAMES[instance.animalKey]}：等待当前生效目标的可靠事实`
      : ineffective ? god.ineffectiveReason || '本次声明不产生场内限制'
      : immune ? '本次限制被巨型保护免疫' : instructions,
    ...(preview && awaitingTarget ? preview : {}) };
}

function blastNotice({ use, instance }, derivation) {
  const blast = derivation.blasts.find(row => row.event.victimId === instance.subject)
    ?? derivation.blastCandidates?.find(row => row.event.victimId === instance.subject);
  if (!blast) return null;
  return { requestId: use.id, sourceId: instance.subject, roleId: legacyIdFor(instance.animalKey),
    targetIds: blast.alivePlayerIds, survivingPlayerIds: blast.protectedPlayerIds,
    reversed: blast.reversed, effectiveFromRound: blast.event.gameRound,
    awaitingRankings: blast.awaitingRankings === true,
    ...(blast.rankingsConflict ? { rankingsConflict: true } : {}),
    summary: instance.definition.present.texts.notice({ ...blast, protectedCount: blast.protectedPlayerIds.length }) };
}

/** No private notice is public by default. Owning the bound player does not
 * grant access to God's declarations or reflection identities. */
export function projectSkillNotices(room, derivation, viewer = {}) {
  const result = [];
  for (const identity of derivation.scoreInputs.provenance) {
    const use = room.current?.skills?.find(row => row.id === identity.useId);
    if (!use || use.status !== 'approved' || use.withdrawn || use.withdrawnAt || use.withdrawnWithRequestId || kindOf(use) === 'copy') continue;
    const instance = derivation.instances.find(row => row.instanceId === identity.instanceId && row.state !== 'revoked');
    if (!instance) continue;
    const effects = derivation.effects.filter(effect => effect.source.instanceId === instance.instanceId && root(effect) === use.id);
    const god = godState(instance, effects, derivation.terminal);
    const input = { use, instance, effects, god };
    let notice;
    if (god.awaitingBinding || god.effectStatus === 'ineffective') {
      notice = { requestId: use.id, sourceId: instance.subject, roleId: legacyIdFor(instance.animalKey),
        targetIds: declaredTargets(use),
        ...god, ineffective: god.effectStatus === 'ineffective', consumed: true,
        summary: god.ineffectiveReason || '上帝声明已确认，等待绑定共生者' };
    } else if (instance.definition.execution?.notice) notice = constraintNotice(input, derivation, room, { includeClosed: viewer.isJudge && viewer.includeClosed === true });
    else if (instance.definition.placement) notice = blastNotice(input, derivation);
    if (!notice) continue;
    if (!viewer.isJudge && !viewer.revealed) {
      const own = instance.owner === (viewer.godId ?? viewer.playerId);
      const blastRecipient = !!instance.definition.placement && notice.targetIds.includes(viewer.playerId);
      if (!own && !blastRecipient) continue;
      const { reflectionRequestIds: _ids, reflectionLayers: _layers, restrictionReversals: _reversals,
        executionEffects: _effects, effectSegments: _segments, ...safe } = notice;
      notice = safe;
    }
    result.push(notice);
  }
  return immutable(result);
}
