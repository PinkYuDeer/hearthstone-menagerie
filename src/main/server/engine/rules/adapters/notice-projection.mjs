/** Judge notice DTOs project accepted effects and unresolved work. They never
 * call legacy targeting, immunity or reflection. Source: checklist 4.6 / D1. */
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
/** Root identities agree with kernel/execution-obligations, including passive grants. */
export const executionRoot = source => source.useId ?? source.legacyRequestId ?? source.instanceId;
export function projectionUses(derivation) {
  const result = new Map(), declarations = derivation.records?.declarations ?? [];
  const add = (identity, declaration = null) => {
    const instance = derivation.instances.find(row => row.instanceId === identity.instanceId);
    if (!instance) return;
    const id = executionRoot(identity);
    if (!id || result.has(id)) return;
    const use = { ...(declaration ?? {}), id, status: declaration?.status ?? 'approved',
      payload: declaration?.payload ?? {}, kind: declaration?.kind ?? 'use' };
    result.set(id, { use, instance, identity, effects: derivation.effects.filter(effect => !effect.notApplicable
      && effect.source.instanceId === instance.instanceId && executionRoot(effect.source) === id) });
  };
  for (const identity of derivation.scoreInputs.provenance) {
    const declaration = declarations.find(row => row.useId === identity.useId);
    // Old passive aliases are never separate uses in the new projection. The
    // actual activation below supplies its kernel root without fabricating skills.
    if (declaration || !derivation.scoreInputs.activationInputs.some(row => row.instanceId === identity.instanceId))
      add(identity, declaration);
  }
  for (const identity of derivation.scoreInputs.activationInputs) add(identity,
    identity.use ?? declarations.find(row => row.useId === executionRoot(identity)));
  for (const instance of derivation.instances.filter(row => row.state === 'pendingBinding'
    && row.definition.activation?.kind === 'passive')) add({ instanceId: instance.instanceId });
  return [...result.values()];
}
export const needsForUse = (derivation, use, instance) => derivation.needs.filter(row =>
  row.query.key?.requestId === use.id || row.query.key?.useId === use.id
  || row.query.key?.instanceId === instance.instanceId || row.key.startsWith(`${encodeURIComponent(use.id)}:`));

const unique = values => [...new Set(values)];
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
    animalKey: layer.source.selectedAnimalKey,
    playerId: layer.source.subjectId,
    originalTargetId: original(effect), targetId: effect.recipient,
    rewardSign: layer.rewardSign,
    nonScoreReward: layer.nonScoreReward, selfReflection: layer.selfReflection };
}

export function godState(instance, effects, terminal) {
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

function instructionText(effects, room, constraints) {
  const groups = new Map();
  for (const effect of effects.filter(row => row.kind === 'constraint' && !row.immune)) {
    const through = effect.window?.throughRound ?? start(effect), key = `${start(effect)}:${through}:${effect.rule}`;
    const group = groups.get(key) ?? { from: start(effect), through, rule: effect.rule, ids: [] };
    group.ids.push(effect.recipient); groups.set(key, group);
  }
  return [...groups.values()].map(group => {
    const definition = constraints.find(row => row.rule === group.rule);
    if (!definition) throw new RangeError(`Notice constraint is not registered: ${group.rule}`);
    const instruction = definition.notice.replace(/\{(\w+)\}/g, (_match, key) => definition.params[key]);
    const names = unique(group.ids).map(id => room.players?.find(player => player.id === id)?.name ?? '选手').join('、');
    const rounds = group.from === group.through ? `第${group.from}回合` : `第${group.from}–${group.through}回合`;
    return `${rounds}，${names}：${instruction}`;
  }).join('；');
}

function constraintNotice(input, derivation, room, { includeClosed = false, clock } = {}) {
  const { use, instance, effects, god } = input, policy = instance.definition.execution.notice;
  const targetWork = needsForUse(derivation, use, instance).filter(row => row.blocks.includes('playing->postgame'));
  const constraints = effects.filter(effect => effect.kind === 'constraint');
  const windowClosed = constraints.length > 0 && constraints.every(effect => effect.windowClosed);
  if (policy.omitWhenClosed && windowClosed && !includeClosed) return null;
  const preview = !constraints.length ? policy.preview?.({ use, instance, facts: derivation.facts,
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
  const instructions = instructionText(constraints, room, derivation.constraints ?? derivation.ruleSet?.constraints ?? []);
  let receiptWindow;
  if (policy.receipt) {
    const lastRound = declaredRound(use), firstRound = lastRound - policy.receipt.leadRounds;
    const gameRound = clock.state === 'known' ? clock.value.gameRound : null;
    const state = room.phase !== 'playing' ? 'closed' : gameRound == null ? 'unknown'
      : gameRound < firstRound ? 'upcoming' : gameRound > lastRound ? 'expired' : 'active';
    receiptWindow = { kind: policy.receipt.kind, firstRound, lastRound, gameRound,
      state, receiptRequired: state === 'active', blocksProgress: false };
  }
  return { requestId: use.id, animalKey: instance.animalKey, sourceId: instance.subject,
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
    summary: awaitingTarget ? `${instance.definition.catalog?.name ?? instance.animalKey}：等待当前生效目标的可靠事实`
      : ineffective ? god.ineffectiveReason || '本次声明不产生场内限制'
      : immune ? '本次限制被巨型保护免疫' : instructions,
    ...(preview && awaitingTarget ? preview : {}) };
}

function blastNotice({ use, instance }, derivation) {
  const blast = derivation.blasts.find(row => row.event.victimId === instance.subject)
    ?? derivation.blastCandidates?.find(row => row.event.victimId === instance.subject);
  if (!blast) return null;
  return { requestId: use.id, sourceId: instance.subject, animalKey: instance.animalKey,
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
  let clock;
  const currentClock = () => clock ??= derivation.facts.get('game.clock');
  for (const { use, instance, effects } of projectionUses(derivation)) {
    if (use.status !== 'approved' || use.withdrawn || use.withdrawnAt || use.withdrawnWithRequestId
      || kindOf(use) === 'copy' || instance.state === 'revoked') continue;
    const god = godState(instance, effects, derivation.terminal);
    const announcements = (derivation.suppression?.announcements ?? []).filter(effect =>
      effect.source.instanceId === instance.instanceId && executionRoot(effect.source) === use.id);
    const forecast = !effects.some(effect => effect.kind === 'constraint') && announcements.length > 0;
    const input = { use, instance, effects: forecast ? announcements : effects, god };
    let notice;
    if (god.awaitingBinding || god.effectStatus === 'ineffective') {
      notice = { requestId: use.id, sourceId: instance.subject, animalKey: instance.animalKey,
        targetIds: declaredTargets(use),
        ...god, ineffective: god.effectStatus === 'ineffective', consumed: true,
        summary: god.ineffectiveReason || '上帝声明已确认，等待绑定共生者' };
    } else if (instance.definition.execution?.notice) notice = constraintNotice(input, derivation, room, { includeClosed: viewer.isJudge && viewer.includeClosed === true,
      ...(instance.definition.execution.notice.receipt ? { clock: currentClock() } : {}) });
    else if (instance.definition.placement) notice = blastNotice(input, derivation);
    if (!notice) continue;
    if (forecast) notice = { ...notice, forecast: true };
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
