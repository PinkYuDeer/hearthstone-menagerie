(function () {
  'use strict';

  function candidates(values) {
    if (!Array.isArray(values)) return [];
    return [...new Set(values.filter(value => typeof value === 'string' && value.trim() !== ''))];
  }

  function randomIndex(length, random) {
    if (length === 1) return 0;
    const value = random();
    return Number.isFinite(value) && value >= 0 && value < 1 ? Math.floor(value * length) : null;
  }

  function sample(values, count, random) {
    const shuffled = [...values];
    for (let index = 0; index < count; index++) {
      const offset = randomIndex(shuffled.length - index, random);
      if (offset === null) return null;
      const other = index + offset;
      [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
    }
    return shuffled.slice(0, count);
  }

  function pick(values, random = Math.random) {
    const pool = candidates(values);
    if (!pool.length || typeof random !== 'function') return null;
    const index = randomIndex(pool.length, random);
    return index === null ? null : pool[index];
  }

  function distinct(pools, random = Math.random) {
    if (!Array.isArray(pools) || typeof random !== 'function') return null;
    if (!pools.length) return [];
    const available = pools.map(candidates);
    if (available.some(pool => !pool.length)) return null;
    if (new Set(available.flat()).size < available.length) return null;

    const common = new Set(available[0]);
    if (available.every(pool => pool.length === common.size && pool.every(value => common.has(value)))) {
      // Identical pools need a uniform draw without replacement, including wolf targets.
      return sample(available[0], available.length, random);
    }

    const slots = available.map((pool, index) => ({ index, values: sample(pool, pool.length, random) }));
    if (slots.some(slot => slot.values === null)) return null;
    slots.sort((first, second) => first.values.length - second.values.length);
    const result = Array(available.length), used = new Set();
    function match(position) {
      if (position === slots.length) return true;
      const slot = slots[position];
      for (const value of slot.values) {
        if (used.has(value)) continue;
        result[slot.index] = value;
        used.add(value);
        if (match(position + 1)) return true;
        used.delete(value);
      }
      return false;
    }
    return match(0) ? result : null;
  }

  window.ZooPlayerRandom = { pick, distinct };
})();
