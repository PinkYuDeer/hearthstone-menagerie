/** Armor is one boolean aura over the union of its effective windows.
 * Source: catalog 玄甲回响 / architecture §6, confirmed 2026-11-03. */
import { rational, divide } from '#server/engine/rules/shared/rational.mjs';

export function applyArmor(effect, layers) {
  if (!layers.length || effect.kind !== 'score' || effect.delta === 0) return { effect, derived: [] };
  const divisors = new Set(layers.map(layer => layer.params?.bonusDivisor));
  const divisor = layers[0].params?.bonusDivisor;
  if (divisors.size !== 1 || !Number.isFinite(divisor) || divisor < 1) throw new TypeError('Armor auras require one valid bonus divisor');
  return { effect: { ...effect, delta: Math.max(0, effect.delta) / divisor,
    ...(effect.exactDelta ? { exactDelta: effect.delta > 0 ? divide(effect.exactDelta, divisor) : rational(0) } : {}),
    attemptedDelta: effect.attemptedDelta ?? effect.delta, turtleAdjusted: true,
    armorSources: layers.map(layer => layer.source) }, derived: [] };
}
