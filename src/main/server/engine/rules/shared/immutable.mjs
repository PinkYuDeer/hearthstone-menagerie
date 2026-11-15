/** Copy definitions before freezing: callers retain ownership of their inputs. */
const frozen = new WeakSet();
const defineOwn = (object, key, value) => Object.defineProperty(object, key, {
  value, enumerable: true, writable: true, configurable: true,
});
export function immutable(value) {
  if (Array.isArray(value)) {
    if (frozen.has(value)) return value;
    const result = Object.freeze(value.map(immutable));
    frozen.add(result);
    return result;
  }
  if (value && typeof value === 'object') {
    if (frozen.has(value)) return value;
    const copy = {};
    for (const key of Object.keys(value)) defineOwn(copy, key, immutable(value[key]));
    const result = Object.freeze(copy);
    frozen.add(result);
    return result;
  }
  return value;
}

/** A value produced by immutable() is deeply frozen and can never change. */
export const isImmutable = value => !!value && typeof value === 'object' && frozen.has(value);

/** Deep-freeze a freshly built value in place. Reader results are owned by this
 * boundary and never mutated afterwards, so copying them again is wasted work. */
export function frozenInPlace(value) {
  if (!value || typeof value !== 'object') return value;
  if (isImmutable(value) || Object.isFrozen(value) && frozen.has(value)) return value;
  if (Array.isArray(value)) for (const child of value) frozenInPlace(child);
  else for (const key of Object.keys(value)) frozenInPlace(value[key]);
  if (!Object.isFrozen(value)) Object.freeze(value);
  frozen.add(value);
  return value;
}

const canonicalTextCache = new WeakMap();
/** Canonical JSON text with sorted keys, without building the intermediate tree.
 * Mirrors canonical() exactly, including the function-source placeholder. */
export function canonicalText(value) {
  if (typeof value === 'function')
    return '{"functionSource":' + JSON.stringify(Function.prototype.toString.call(value)) + '}';
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'string' || type === 'boolean' || type === 'number') return JSON.stringify(value);
  if (type === 'undefined' || type === 'symbol') return undefined;
  if (type === 'bigint') throw new TypeError('Do not know how to serialize a BigInt');
  if (frozen.has(value)) {
    const cached = canonicalTextCache.get(value);
    if (cached !== undefined) return cached;
  }
  let text;
  if (Array.isArray(value)) {
    let output = '[';
    for (let index = 0; index < value.length; index++) {
      const child = canonicalText(value[index]);
      output += (index ? ',' : '') + (child === undefined ? 'null' : child);
    }
    text = output + ']';
  } else {
    let output = '{', first = true;
    for (const key of Object.keys(value).sort()) {
      const child = canonicalText(value[key]);
      if (child === undefined) continue;
      output += (first ? '' : ',') + JSON.stringify(key) + ':' + child;
      first = false;
    }
    text = output + '}';
  }
  if (frozen.has(value)) canonicalTextCache.set(value, text);
  return text;
}

/** Canonical view without caching: the returned tree is mutable by contract, so
 * a shared cached tree could be mutated by a caller (e.g. coverage rows). */
export function canonical(value) {
  if (typeof value === 'function') return { functionSource: Function.prototype.toString.call(value) };
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    const result = {};
    for (const key of keys) if (value[key] !== undefined) defineOwn(result, key, canonical(value[key]));
    return result;
  }
  return value;
}
