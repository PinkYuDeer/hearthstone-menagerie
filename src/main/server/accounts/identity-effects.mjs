/** Room name effects follow the skin an account has equipped in its profile, never a hard-coded account name.
 * "星空之神" shows the starry effect; the default skin shows a plain name. */
export const SKIN_EFFECTS = Object.freeze({ 'starry-god': 'starry' });
const lifetime = 60_000;

/** A short per-name cache: a page render asks for every seat. A saved change clears it, so the next render shows it.
 * @template T @param {(name: string) => T | null} lookup @param {() => number} [now] */
function cachedByName(lookup, now = Date.now) {
  const cache = new Map();
  const valueOf = name => {
    if (typeof name !== 'string' || !name) return null;
    const hit = cache.get(name), at = now();
    if (hit && at - hit.at < lifetime) return hit.value;
    const value = lookup(name) ?? null;
    if (cache.size > 512) cache.clear();
    cache.set(name, { at, value });
    return value;
  };
  return Object.assign(valueOf, { clear: () => cache.clear() });
}

/** @param {(name: string) => string} equippedSkin @param {() => number} [now] */
export function createIdentityEffects(equippedSkin, now = Date.now) {
  return cachedByName(name => SKIN_EFFECTS[equippedSkin(name)] ?? null, now);
}

/** The referee seat shows each judge's earned 上帝 service tier; a new tier clears the cache.
 * @param {(name: string) => string | null} levelOf @param {() => number} [now] */
export function createJudgeLevels(levelOf, now = Date.now) {
  return cachedByName(levelOf, now);
}
