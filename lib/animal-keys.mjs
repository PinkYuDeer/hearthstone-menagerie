import { RULES_VERSION } from './rules-version.mjs';

// Stable animal keys for the site's saved numeric role identities. Each rules
// version keeps its own list; new animals are only appended, so historical
// numbers never change meaning. Mirrors dist/js/tournament/animal-identity.js.
const LEGACY_KEYS = Object.freeze([
  'lion', 'elephant', 'mouse', 'deer', 'turtle', 'weasel', 'parrot', 'cat',
  'rabbit', 'fox', 'bear', 'skunk', 'viper', 'monkey', 'pangolin', 'goshawk',
  'white-wolf', 'spider', 'mandarin-duck', 'panda', 'hedgehog', 'peacock',
  'owl', 'rooster', 'flamingo', 'pufferfish', 'dog', 'koi',
]);
const KEYS_1107 = Object.freeze([...LEGACY_KEYS, 'lark', 'rhino', 'koala', 'dung-beetle', 'electric-eel', 'chameleon']);
const KEYS_BY_VERSION = Object.freeze({
  ...Object.fromEntries(['宗师初版手册', '0930', '1007', '1011', '1012', '1013'].map(version => [version, LEGACY_KEYS])),
  1107: KEYS_1107,
});

export function animalKeyForRole(roleId, version = RULES_VERSION) {
  const keys = KEYS_BY_VERSION[version];
  const ordinal = Number(roleId);
  return keys && Number.isInteger(ordinal) ? keys[ordinal - 1] ?? null : null;
}

export function roleIdForAnimal(animalKey, version = RULES_VERSION) {
  const ordinal = KEYS_BY_VERSION[version]?.indexOf(animalKey) ?? -1;
  if (ordinal < 0) throw new Error(`规则版本 ${version} 没有动物 ${animalKey}`);
  return ordinal + 1;
}

export const isAnimal = (roleId, animalKey, version = RULES_VERSION) => animalKeyForRole(roleId, version) === animalKey;
