/** Room name effects follow an account's public identity achievement, never a hard-coded account name.
 * The sponsor identity grants "星空之神" (the starry effect); a hidden achievement grants nothing. */
export const IDENTITY_EFFECTS = Object.freeze({ sponsor: 'starry' });
const lifetime = 60_000;

/** @param {{ achievements?: { id: string }[] } | null | undefined} profile A public profile, already privacy-filtered. */
export function identityEffectFor(profile) {
  const earned = (profile?.achievements ?? []).find(item => Object.hasOwn(IDENTITY_EFFECTS, item.id));
  return earned ? IDENTITY_EFFECTS[earned.id] : null;
}

/** A short cache: a page render asks for every seat, and a changed achievement shows within a minute.
 * @param {(name: string) => ({ achievements?: { id: string }[] } | null)} publicProfile @param {() => number} [now] */
export function createIdentityEffects(publicProfile, now = Date.now) {
  const cache = new Map();
  return name => {
    if (typeof name !== 'string' || !name) return null;
    const hit = cache.get(name), at = now();
    if (hit && at - hit.at < lifetime) return hit.effect;
    const effect = identityEffectFor(publicProfile(name));
    if (cache.size > 512) cache.clear();
    cache.set(name, { at, effect });
    return effect;
  };
}
