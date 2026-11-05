/** Bear protection changes effects, never the underlying battle facts.
 * Source: catalog 巨型 / architecture §6, confirmed 2026-11-03. */
export function applyImmunity(effect, layers) {
  if (!layers.length || effect.kind === 'note') return { effect, derived: [] };
  return { effect: { ...effect, ...(effect.kind === 'score' ? { delta: 0, attemptedDelta: effect.attemptedDelta ?? effect.delta } : {}),
    ...(effect.exactDelta ? { exactDelta: { numerator: '0', denominator: '1' } } : {}),
    immune: true, immunitySources: layers.map(layer => layer.source) }, derived: [] };
}
