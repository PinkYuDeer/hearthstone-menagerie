/** Deterministic test randomness: a linear congruential generator returning values in [0, 1). */
export const seeded = initial => {
  let seed = initial >>> 0;
  return () => { seed = Math.imul(seed, 1664525) + 1013904223 >>> 0; return seed / 4294967296; };
};
