/** Copy definitions before freezing: callers retain ownership of their inputs. */
export function immutable(value) {
  if (Array.isArray(value)) return Object.freeze(value.map(immutable));
  if (value && typeof value === 'object') return Object.freeze(Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, immutable(child)])));
  return value;
}

export function canonical(value) {
  if (typeof value === 'function') return { functionSource: Function.prototype.toString.call(value) };
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])]));
  return value;
}
