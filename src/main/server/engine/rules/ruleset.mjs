/** The only 1013 numeric animal mapping. Source: catalog/architecture §5, 2026-11-03. */
import { immutable } from '#server/engine/rules/shared/immutable.mjs';

const entries = [
  ['lion', '狮子'], ['elephant', '大象'], ['mouse', '鼠鼠'], ['deer', '小鹿'],
  ['turtle', '乌龟'], ['weasel', '黄鼠狼'], ['parrot', '鹦鹉'], ['cat', '小猫'],
  ['rabbit', '兔子'], ['fox', '狐狸'], ['bear', '熊'], ['skunk', '臭鼬'],
  ['viper', '蝮蛇'], ['monkey', '猴子'], ['pangolin', '穿山甲'], ['goshawk', '苍鹰'],
  ['wolf', '白狼'], ['spider', '蜘蛛'], ['mandarin-duck', '鸳鸯'], ['panda', '熊猫'],
  ['hedgehog', '刺猬'], ['peacock', '孔雀'], ['owl', '猫头鹰'], ['rooster', '雄鸡'],
  ['flamingo', '火烈鸟'], ['pufferfish', '河豚'], ['dog', '狗'], ['koi', '锦鲤'],
];
export const ANIMAL_KEYS = Object.freeze(entries.map(([key]) => key));
export const ANIMAL_ROLE_COUNT = ANIMAL_KEYS.length;
export const GOD_ROLE_ID = ANIMAL_ROLE_COUNT + 1;
export const ANIMAL_NAMES = immutable(Object.fromEntries(entries));
export const LEGACY_ANIMAL_IDS = immutable(Object.fromEntries(entries.map(([key], index) => [key, index + 1])));
export const GRANT_PRIORITY = immutable({ native: 0, copy: 1, symbiosis: 2 });
export const RULES_VERSION = '1013';
export const WORKFLOW_VERSION = 2;
export const KERNEL_PARAMS = immutable({ symbiosisFirstRound: 9 });

function versionSupported(version) {
  if (version !== RULES_VERSION) throw new RangeError(`Unsupported animal rules version: ${version}`);
}
export function animalKeyFor(value, version = RULES_VERSION) {
  versionSupported(version);
  const id = typeof value === 'object' && value !== null ? value.roleId : value;
  const number = typeof id === 'string' && /^\d+$/.test(id) ? Number(id) : id;
  if (!Number.isInteger(number) || number < 1 || number > ANIMAL_KEYS.length) throw new RangeError('Unknown animal identity');
  return ANIMAL_KEYS[number - 1];
}
export function legacyIdFor(key, version = RULES_VERSION) {
  versionSupported(version);
  if (!Object.hasOwn(LEGACY_ANIMAL_IDS, key)) throw new RangeError(`Unknown animalKey: ${key}`);
  return LEGACY_ANIMAL_IDS[key];
}

/** One current definition catalog; persisted room decoding remains in the adapters. */
export function createRuleSet({ facts = [], constraints = [],
  animals = ANIMAL_KEYS.map(key => ({ key, name: ANIMAL_NAMES[key], status: 'released' })),
  params = KERNEL_PARAMS } = {}) {
  return immutable({ animals, facts, constraints, params });
}
