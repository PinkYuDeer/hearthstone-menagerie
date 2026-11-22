/** Room name effects follow the skin an account has equipped in its profile, never a hard-coded account name.
 * "星空之神" shows the starry effect; the default skin shows a plain name. */
export const SKIN_EFFECTS = Object.freeze({ 'starry-god': 'starry' });
const lifetime = 60_000;

/** A short cache: a page render asks for every seat. A saved skin change clears it, so the next render shows it.
 * @param {(name: string) => string} equippedSkin @param {() => number} [now] */
export function createIdentityEffects(equippedSkin, now = Date.now) {
  const cache = new Map();
  const effectOf = name => {
    if (typeof name !== 'string' || !name) return null;
    const hit = cache.get(name), at = now();
    if (hit && at - hit.at < lifetime) return hit.effect;
    const effect = SKIN_EFFECTS[equippedSkin(name)] ?? null;
    if (cache.size > 512) cache.clear();
    cache.set(name, { at, effect });
    return effect;
  };
  return Object.assign(effectOf, { clear: () => cache.clear() });
}
