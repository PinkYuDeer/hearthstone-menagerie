// Versioned API compatibility adapter. Business cases use stable animal keys;
// the old public room API still accepts legacy IDs until engine migration.
import { ROLE_NAMES } from '#server/engine/skills.mjs';
import { RULES_VERSION } from '#server/engine/rules-version.mjs';

export const animals = Object.freeze({
  lion: '狮子', elephant: '大象', mouse: '鼠鼠', deer: '小鹿', turtle: '乌龟', weasel: '黄鼠狼', parrot: '鹦鹉',
  cat: '小猫', rabbit: '兔子', fox: '狐狸', bear: '熊', skunk: '臭鼬', viper: '蝮蛇', monkey: '猴子', pangolin: '穿山甲',
  goshawk: '苍鹰', wolf: '白狼', spider: '蜘蛛', 'mandarin-duck': '鸳鸯', panda: '熊猫', hedgehog: '刺猬',
  peacock: '孔雀', owl: '猫头鹰', rooster: '雄鸡', flamingo: '火烈鸟', pufferfish: '河豚', dog: '狗', koi: '锦鲤',
});
export const animalKeys = Object.keys(animals);
export function roleId(key) {
  const id = ROLE_NAMES.indexOf(animals[key]);
  if (id < 1) throw new Error(`Unknown ${RULES_VERSION} animalKey: ${key}`);
  return id;
}
export const animalKey = id => animalKeys.find(key => roleId(key) === id);
