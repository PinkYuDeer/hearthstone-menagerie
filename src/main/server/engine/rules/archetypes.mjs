/** Lifecycle presets, not interaction policies.
 * Source: architecture §§5.3,15.4 / checklist 2.4, 1013/v2, 2026-11-03. */
import { immutable } from '#server/engine/rules/shared/immutable.mjs';

const preset = (implemented, required, optional = [], declare = null) => ({
  implemented, requiredFacets: required, allowedFacets: [...required, ...optional],
  declaration: declare ? { stages: declare, charges: 1 } : null,
});

export const ANIMAL_ARCHETYPES = immutable({
  auraInterceptor: preset(true, ['intercept'], ['window']),
  passiveTrigger: preset(true, ['emit'], ['window', 'coverageRequests', 'execution']),
  passivePlacement: preset(true, ['placement'], ['window', 'emit']),
  declaredScore: preset(true, ['declare', 'emit'], ['window', 'coverageRequests', 'execution'], ['pre']),
  declaredDeferredTarget: preset(true, ['declare', 'resolve', 'emit'], ['window', 'execution'], ['pre']),
  timedCommand: preset(true, ['declare', 'resolve', 'emit', 'execution'], ['window'], ['during']),
  entryConstraint: preset(true, ['emit', 'execution'], ['window']),
  postgameAction: preset(true, ['declare', 'emit'], ['window', 'random'], ['post']),
  meta: preset(false, ['declare', 'grants'], ['window'], ['pre']),
  declaredInterceptor: preset(true, ['declare', 'intercept'], ['window', 'emit'], ['pre']),
  finalizer: preset(true, ['declare', 'emit', 'finalize'], ['window'], ['pre']),
});

export const ARCHETYPE_KEYS = Object.freeze(Object.keys(ANIMAL_ARCHETYPES));
export const IMPLEMENTED_ARCHETYPES = Object.freeze(ARCHETYPE_KEYS
  .filter(key => ANIMAL_ARCHETYPES[key].implemented));

export function getArchetype(key) {
  if (!Object.hasOwn(ANIMAL_ARCHETYPES, key)) throw Object.assign(
    new RangeError(`Unknown animal archetype: ${String(key)}`), { code: 'animal_archetype' });
  return ANIMAL_ARCHETYPES[key];
}
