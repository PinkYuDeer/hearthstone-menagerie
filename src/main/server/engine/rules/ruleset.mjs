/** The current animal keys and names. Source: catalog/architecture §5, 2026-11-03; numeric ids removed in stage 10. */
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
export const ANIMAL_NAMES = immutable(Object.fromEntries(entries));
export const GRANT_PRIORITY = immutable({ native: 0, copy: 1, symbiosis: 2 });
export const RULES_VERSION = '1013';
export const KERNEL_PARAMS = immutable({ symbiosisFirstRound: 9 });

export const isAnimalKey = value => typeof value === 'string' && Object.hasOwn(ANIMAL_NAMES, value);
/** A stored animal choice is its animalKey; anything else is not an animal identity. */
export function animalKeyOf(value) {
  if (!isAnimalKey(value)) throw new RangeError('Unknown animal identity');
  return value;
}

/** One current definition catalog; persisted room decoding remains in the adapters. */
export function createRuleSet({ facts = [], constraints = [],
  animals = ANIMAL_KEYS.map(key => ({ key, name: ANIMAL_NAMES[key], status: 'released' })),
  params = KERNEL_PARAMS } = {}) {
  return immutable({ animals, facts, constraints, params });
}
