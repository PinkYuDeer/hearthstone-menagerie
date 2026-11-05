/** Fixed source order; score shares and non-score backlash are separate ledgers.
 * Source: catalog 反弹 / user D2 / architecture §6, confirmed 2026-11-03. */
import { score } from '#server/engine/rules/kernel/effects.mjs';
import { GRANT_PRIORITY } from '#server/engine/rules/ruleset.mjs';

export function reflectionLayerLedger(layers, targetId) {
  const ordered = layers.toSorted((left, right) => GRANT_PRIORITY[left.origin] - GRANT_PRIORITY[right.origin]);
  return ordered.map((layer, index) => {
    if (!Number.isFinite(layer.params?.nonScoreReward) || layer.params.nonScoreReward < 0)
      throw new TypeError('Reflection layers require an explicit non-score reward');
    const rewardSign = (ordered.length - index - 1) % 2 ? -1 : 1;
    const selfReflection = layer.subjectId === targetId;
    return { ...layer, selfReflection, rewardSign, nonScoreReward: selfReflection ? 0 : rewardSign * layer.params.nonScoreReward };
  });
}

export function reflectionScoreLedger(delta, layers) {
  let current = delta;
  return layers.map(layer => {
    if (!Number.isFinite(layer.params?.scoreShareDivisor) || layer.params.scoreShareDivisor < 1)
      throw new TypeError('Reflection layers require an explicit score-share divisor');
    const previousDelta = current;
    current = -current;
    return { ...layer, previousDelta, delta: current, reward: layer.selfReflection ? 0 : current / layer.params.scoreShareDivisor };
  });
}

export function reflectionReward(effect, layer, delta, index, final = false) {
  return score(layer.activation, final ? 'final-reflection' : 'reflection', layer.subjectId, delta, {
    discriminator: { parentKey: effect.key, recipient: effect.recipient }, round: effect.round,
    ...(effect.eventTime ? { eventTime: { ...effect.eventTime,
      sourceInstanceId: effect.eventTime.sourceInstanceId ?? effect.source.instanceId } } : {}), tags: ['derived'],
    refs: [...(effect.refs ?? []), ...layer.refs], label: { key: final ? 'finalReward' : 'reward', args: { delta, recipient: effect.recipient } },
    reflectionReward: true, reflectedRequestId: effect.source.useId ?? effect.source.legacyRequestId,
    reflectedPlayerId: effect.recipient, reflectionLayerIndex: index,
    ...(final ? { finalAveragingReward: true } : {}), parentEffectKey: effect.key,
  });
}

export function applyReflection(effect, layers) {
  if (!layers.length || effect.kind !== 'score' || effect.delta === 0) return { effect, derived: [] };
  const ledger = reflectionScoreLedger(effect.delta, layers);
  return { effect: { ...effect, delta: ledger.at(-1).delta, originalDelta: effect.delta, reflected: true,
    reflectedByRequestIds: layers.map(layer => layer.useId ?? layer.instanceId),
    reflectionLayers: ledger.map(({ source, previousDelta, delta, reward }) => ({ source, previousDelta, delta, reward })) },
  derived: ledger.flatMap((layer, index) => layer.selfReflection ? [] : [reflectionReward(effect, layer, layer.reward, index)]) };
}
