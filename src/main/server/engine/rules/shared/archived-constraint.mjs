/** 归档全场限制的共同读取算法；文案、豁免对象与反转含义由动物定义提供。 */
export function archivedGlobalConstraint(room, context, {
  exemptPlayerIds = null, label, flipped, exemptFlipped = null,
}) {
  const { base, state, sourceId, originalTargetId, effectRound, players, name,
    reflectionSkills, reflectionLayerLedger, godStartRound, bearImmunityWindows } = context;
  if (originalTargetId != null) return null;
  const protection = bearImmunityWindows(room);
  const protectedAt = id => protection.some(window => window.playerId === id && effectRound >= window.fromRound);
  const exemptions = exemptPlayerIds == null ? [] : [...exemptPlayerIds];
  if (exemptPlayerIds != null && sourceId != null && !exemptions.includes(sourceId)) exemptions.push(sourceId);
  const targetIds = [...players.keys()].filter(id => !exemptions.includes(id) && !protectedAt(id));
  const ineffective = !!state.awaitingBinding || state.effectStatus === 'ineffective';
  const reversalTargets = [...targetIds, ...exemptions.filter(id => !protectedAt(id))];
  const restrictionReversals = ineffective ? [] : reversalTargets.map(targetId => {
    const layers = reflectionLayerLedger(reflectionSkills(room).filter(skill => skill.payload.targetId === targetId
      && effectRound >= godStartRound(room, skill)), targetId, room);
    return layers.length ? { targetId, reversed: layers.length % 2 === 1,
      reflectionRequestIds: layers.map(layer => layer.requestId),
      reflectionLayers: layers.map(layer => ({ ...layer, targetId })) } : null;
  }).filter(Boolean);
  const allRestrictionLayers = restrictionReversals.flatMap(item => item.reflectionLayers);
  const restoredNames = restrictionReversals.filter(item => !item.reversed).map(item => name(item.targetId));
  const reversedHolders = restrictionReversals.filter(item => item.reversed && exemptions.includes(item.targetId))
    .map(item => item.targetId);
  targetIds.push(...reversedHolders);
  const flippedNames = restrictionReversals.filter(item => item.reversed && !exemptions.includes(item.targetId))
    .map(item => name(item.targetId));
  const reversalNote = [flippedNames.length ? `其中 ${flippedNames.join('、')} 受臭鼬反弹，改为${flipped}` : '',
    reversedHolders.length ? exemptFlipped?.(reversedHolders.map(name)) ?? '' : ''].filter(Boolean).join('；');
  const restoredNote = restoredNames.length ? `；${restoredNames.join('、')} 经偶数层反弹后恢复原限制` : '';
  return { ...base, ...state, ...(exemptPlayerIds == null ? {} : { exemptPlayerIds: exemptions }),
    targetIds: ineffective ? [] : targetIds, effectRound, effectiveFromRound: effectRound, restrictionReversals,
    reflectionRequestIds: allRestrictionLayers.map(layer => layer.requestId), reflectionLayers: allRestrictionLayers,
    reflectionCount: allRestrictionLayers.length, reflected: allRestrictionLayers.length > 0,
    reversalChanged: restrictionReversals.length > 0, immune: !ineffective && targetIds.length === 0, ineffective,
    summary: ineffective ? state.ineffectiveReason || base.summary
      : `${label({ protection, exemptPlayerIds: exemptions, name, effectRound })}${reversalNote ? `；${reversalNote}` : ''}${restoredNote}` };
}
