import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { factTimepoint } from '#server/engine/rules/facts/support/timepoints.mjs';

const text = value => typeof value === 'string' && value.trim().length > 0;
const record = value => value !== null && typeof value === 'object'
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const strings = (value, allowEmpty = false) => Array.isArray(value)
  && (allowEmpty || value.length > 0) && Array.from(value).every(text);

// Type names stay open: new facts can describe new values without kernel changes.
function shape(value, ancestors = new Set()) {
  if (text(value)) return true;
  if ((!record(value) && !Array.isArray(value)) || ancestors.has(value)) return false;
  ancestors.add(value);
  const valid = Array.isArray(value)
    ? value.length > 0 && Array.from(value).every(child => shape(child, ancestors))
    : Object.keys(value).length > 0 && Object.entries(value).every(([key, child]) => text(key) && shape(child, ancestors));
  ancestors.delete(value);
  return valid;
}

function source(value, channel) {
  if (!record(value) || (value.sites !== undefined && !strings(value.sites))) return false;
  if (channel === 'manual') return text(value.formKey)
    && (value.authority === undefined || text(value.authority));
  return (value.claimKinds === undefined || strings(value.claimKinds, true))
    && (value.sections === undefined || strings(value.sections, true))
    && (value.claimKinds?.length > 0 || value.sections?.length > 0);
}

/**
 * A definition owns both the source contract and its read-only room adapter.
 * @param {import('../declaration-types.js').FactDefinition} definition
 */
export function defineFact(definition) {
  if (!record(definition) || !text(definition.kind)
    || !['turn', 'turnPlayer', 'player', 'game', 'event'].includes(definition.scope)
    || !record(definition.shape) || !shape(definition.shape)
    || !Object.hasOwn(definition, 'boundary') || !(definition.boundary === null || text(definition.boundary))
    || !Object.hasOwn(definition, 'coverage') || !(definition.coverage === null || text(definition.coverage))
    || !['public', 'judge', 'owner_private'].includes(definition.visibility)
    || definition.merge !== 'humanOverAuto' || typeof definition.read !== 'function' || typeof definition.keys !== 'function'
    || (definition.readCoverage != null && typeof definition.readCoverage !== 'function')
    || (definition.automatic != null && (!definition.manual || typeof definition.automatic.extract !== 'function'
      || definition.automatic.merge != null && typeof definition.automatic.merge !== 'function')))
    throw new TypeError('Invalid fact definition');
  const sources = definition.sources;
  if (!record(sources) || !Object.keys(sources).length
    || Object.entries(sources).some(([channel, value]) => !['manual', 'ingest'].includes(channel) || !source(value, channel)))
    throw new TypeError('Fact requires a configured source');
  const timepoint = factTimepoint(definition.boundary, definition.lifecycle);
  return immutable({ ...definition, lifecycle: timepoint.lifecycle });
}
