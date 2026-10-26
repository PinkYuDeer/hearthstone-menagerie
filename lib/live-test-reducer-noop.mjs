import { isDeepStrictEqual, types } from 'node:util';

// Key order and graph topology are observable during replay. Unsupported graphs
// fall back without reading accessors or descending into unbounded recursion.
const shapeOf = value => {
  const shape = [], visited = new WeakSet(), stack = [{ value, depth: 0 }];
  while (stack.length) {
    const { value: item, depth } = stack.pop();
    if (item === null || typeof item !== 'object') {
      if (typeof item === 'function' || typeof item === 'symbol') return null;
      continue;
    }
    if (depth > 128 || types.isProxy(item) || visited.has(item)) return null;
    const prototype = Object.getPrototypeOf(item);
    if (prototype !== (Array.isArray(item) ? Array.prototype : Object.prototype)) return null;
    visited.add(item);
    const keys = Reflect.ownKeys(item);
    if (keys.some(key => typeof key !== 'string')) return null;
    shape.push(keys);
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i], descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (!Object.hasOwn(descriptor, 'value') || key !== 'length' && !descriptor.enumerable) return null;
      stack.push({ value: descriptor.value, depth: depth + 1 });
    }
  }
  return shape;
};
const data = (object, key) => {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor : null;
};
const plain = value => value && typeof value === 'object' && !types.isProxy(value)
  && Object.getPrototypeOf(value) === Object.prototype;
const array = value => Array.isArray(value) && !types.isProxy(value)
  && Object.getPrototypeOf(value) === Array.prototype && !Object.hasOwn(value, Symbol.iterator);

// One private transition bounds memory and recognizes deserialized inputs.
// Input/output snapshots never escape; mutable callers always receive a clone.
export function createReducerNoopMemo(relevant) {
  let entry;
  const signature = options => ({ captureId: options.captureId, runId: options.runId,
    ownerPlayerId: options.ownerPlayerId, otherPlayerIds: options.otherPlayerIds,
    ownerAccountName: options.ownerAccountName, owlBoundaryRound: options.owlBoundaryRound,
    gameSessionAliases: options.gameSessionAliases });
  const qualifies = (previous, options) => {
    if (!plain(previous) || !plain(options)) return false;
    const seen = data(previous, 'seenFactIds')?.value, facts = data(options, 'facts')?.value;
    if (!array(seen) || !array(facts)) return false;
    const ids = new Set();
    for (let i = 0; i < seen.length; i++) {
      const id = data(seen, String(i))?.value;
      if (typeof id !== 'string') return false;
      ids.add(id);
    }
    for (let i = 0; i < facts.length; i++) {
      const fact = data(facts, String(i))?.value;
      if (!plain(fact)) return false;
      const id = data(fact, 'factId')?.value, kind = data(fact, 'kind');
      if (typeof id !== 'string' || !id || !kind || relevant.has(kind.value) && !ids.has(id)) return false;
    }
    return true;
  };
  return (previous, options, reduce) => {
    if (!qualifies(previous, options)) return reduce(previous, options);
    // Facts are excluded: qualification proves their payload is never read.
    const previousShape = shapeOf(previous);
    const optionDescriptors = Object.getOwnPropertyDescriptors(options);
    if (!previousShape || Object.values(optionDescriptors).some(d => !Object.hasOwn(d, 'value'))) return reduce(previous, options);
    const optionValues = signature(options), optionShape = shapeOf(optionValues);
    if (!optionShape) return reduce(previous, options);
    const shape = [previousShape, optionShape];
    if (entry && isDeepStrictEqual(shape, entry.shape) && isDeepStrictEqual(previous, entry.previous)
        && isDeepStrictEqual(optionValues, entry.options)) return structuredClone(entry.result);
    const before = structuredClone(previous), optionSnapshot = structuredClone(optionValues);
    const result = reduce(previous, options);
    entry = { previous: before, options: optionSnapshot, shape, result: structuredClone(result) };
    return result;
  };
}
