import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';

/** Selection-time protection is a property of an active grant, not a fabricated passive S. */
export function immunityGrants(instances, options = {}) {
  return instances.filter(grant => grant.state === 'active'
    && animalDefinitionFor(grant.animalKey, options)?.intercept?.slot === 'immunity');
}

/** Bear protection changes effects, never the underlying battle facts.
 * Source: catalog 巨型 / architecture §6, confirmed 2026-11-03. */
export function applyImmunity(effect, layers) {
  if (!layers.length || effect.kind === 'note') return { effect, derived: [] };
  return { effect: { ...effect, ...(effect.kind === 'score' ? { delta: 0, attemptedDelta: effect.attemptedDelta ?? effect.delta } : {}),
    ...(effect.exactDelta ? { exactDelta: { numerator: '0', denominator: '1' } } : {}),
    immune: true, immunitySources: layers.map(layer => layer.source) }, derived: [] };
}
