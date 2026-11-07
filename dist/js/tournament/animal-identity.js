import { ui as viewState } from './runtime.js';

// Immutable wire identities for the legacy releases. New releases must add a
// separate mapping instead of changing a historical animal's numeric meaning.
// The beta branch's legacy-js-adapter-0.1 must preserve this authoritative order.
const legacyKeys = Object.freeze([
  'lion', 'elephant', 'mouse', 'deer', 'turtle', 'weasel', 'parrot', 'cat',
  'rabbit', 'fox', 'bear', 'skunk', 'viper', 'monkey', 'pangolin', 'goshawk',
  'white-wolf', 'spider', 'mandarin-duck', 'panda', 'hedgehog', 'peacock',
  'owl', 'rooster', 'flamingo', 'pufferfish', 'dog', 'koi',
]);
// 1107 appends adopted animals after the legacy order; existing numbers keep their meaning.
const keys1107 = Object.freeze([...legacyKeys, 'lark', 'rhino', 'koala', 'dung-beetle', 'electric-eel', 'chameleon']);
const legacyVersions = Object.freeze({
  ...Object.fromEntries(['宗师初版手册', '0930', '1007', '1011', '1012', '1013'].map(version => [version, legacyKeys])),
  1107: keys1107,
});

export const ANIMAL = Object.freeze(Object.fromEntries(keys1107.map(key => [key, key])));

function keysForVersion(version) {
  const key = String(version);
  return Object.hasOwn(legacyVersions, key) ? legacyVersions[key] : null;
}

export function animalRulesVersion(reference = viewState.room?.current || viewState.room) {
  return String(reference?.rulesVersion || reference?.ruleVersion ||
    viewState.room?.rulesVersion || globalThis.ZOO_VERSION || '1107');
}

export function animalKeyForRole(value, version = animalRulesVersion()) {
  const keys = keysForVersion(version);
  const ordinal = Number(value);
  return keys && Number.isInteger(ordinal) ? keys[ordinal - 1] || null : null;
}

export function legacyRoleIdForAnimal(animalKey, version = animalRulesVersion()) {
  // Zero is the existing "no animal selected" wire sentinel.
  if (animalKey === null) return 0;
  const ordinal = keysForVersion(version)?.indexOf(animalKey);
  return ordinal === undefined || ordinal < 0 ? null : ordinal + 1;
}
