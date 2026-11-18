/** Player-facing interaction text is a projection of the loaded declarations.
 * This module neither discovers animals nor evaluates an ability to guess policy. */
import { INTERACTION_POLICIES } from '#server/engine/rules/define-animal.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { KERNEL_PARAMS } from '#server/engine/rules/shared/rule-constants.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';

const policyKeys = Object.keys(INTERACTION_POLICIES);
const providerName = definition => `${definition.catalog.name}「${definition.catalog.skill}」`;
const providers = (animals, predicate) => animals.filter(predicate)
  .toSorted((left, right) => left.catalog.id - right.catalog.id || left.key.localeCompare(right.key));
const mechanism = (definitions, fallback) => definitions.length ? definitions.map(providerName).join('、') : fallback;
const notice = definition => definition.notice.replace(/\{([^{}]+)\}/g, (placeholder, key) =>
  Object.hasOwn(definition.params, key) ? String(definition.params[key]) : placeholder);

function constraintTexts(animal, constraints, reflector) {
  const registered = new Map(constraints.map(definition => [definition.rule, definition]));
  const seen = new Set(), entries = [];
  for (const rule of animal.execution?.rules ?? []) {
    const definition = registered.get(rule);
    if (!definition) throw new RangeError(`Unregistered catalog constraint: ${rule}`);
    const inverse = definition.onReflect.inverse;
    const identity = inverse ? [rule, inverse].sort().join('|') : rule;
    if (seen.has(identity)) continue;
    seen.add(identity);
    let text;
    if (inverse) {
      const opposite = registered.get(inverse);
      if (!opposite) throw new RangeError(`Unregistered catalog constraint inverse: ${inverse}`);
      text = `“${notice(definition)}”遇${reflector}奇数层反弹时改为“${notice(opposite)}”，偶数层恢复“${notice(definition)}”`
        + `${opposite.exempt === true ? '；反弹结果是豁免，不要求进行相反操作' : ''}。`;
    } else {
      text = `“${notice(definition)}”遇${reflector}奇数层反弹时改由发动者承担，偶数层恢复原作用人。`;
    }
    entries.push({ id: `reflection.constraint.${rule}`, text });
  }
  return entries;
}

/** Callers supply their complete loaded animal set. An empty set has only
 * mechanism names, never names recovered from the production registry. */
export function generatedInteractionEntries(animal, { animals = [], constraints = CONSTRAINT_DEFINITIONS,
  params = KERNEL_PARAMS } = {}) {
  const immunity = providers(animals, definition => definition.intercept?.slot === 'immunity');
  const reflection = providers(animals, definition => definition.intercept?.slot === 'reflection');
  const armor = providers(animals, definition => definition.intercept?.slot === 'armor');
  const copying = providers(animals, definition => definition.copyProvider === true);
  const shield = mechanism(immunity, '免疫能力'), reflector = mechanism(reflection, '反弹能力');
  const armorName = mechanism(armor, '护甲能力'), copier = mechanism(copying, '复制能力');
  const directed = animal.declare?.targets?.directed === true && animal.declare.targets.deferred !== true;
  const armorRatios = armor.map(definition => `${providerName(definition)}为原加分的 1/${definition.params.bonusDivisor}`).join('、');
  const templates = {
    targeting: {
      bearBlocks: directed ? `不能把受${shield}保护的选手选为技能作用目标。`
        : `本能力不在声明时指定即时技能作用目标；${shield}不阻止记录其目标，实际效果另按免疫策略处理。`,
      notDirected: `本能力不以${shield}为由拒绝记录声明目标；实际作用人的技能效果另按免疫策略处理。`,
    },
    immunity: {
      perRecipient: `按每名实际作用人分别判断${shield}：受保护者不受本项技能效果影响；不改写原始对局事实。`,
      none: '本项技能效果不经免疫拦截。',
    },
    reflection: {
      flipScore: `${reflector}按每笔技能分的实际接收者逐层翻转加减分；奇数层反号，偶数层恢复原符号，零分不触发；不改变目标与原始对局事实。`,
      constraint: `${reflector}按每名实际作用人分别处理场内限制，其他作用人的限制不随之改变；具体反弹结果按本能力声明的约束处理。`,
      none: '本项技能效果不经反弹处理。',
    },
    armor: {
      perRecipient: `按每名实际作用人分别处理${armorName}：技能扣分免除，正技能加分按护甲声明比例折算`
        + `${armorRatios ? `（${armorRatios}）` : ''}；不改变基础名次分与裁判修正。`,
      none: '本项技能效果不经护甲调整。',
    },
    copy: {
      allowed: `${copier}可以复制本能力；获授后仍按本能力的时机、限次、目标限制与登记要求生效。`,
      forbidden: `${copier}不能复制本能力。`,
    },
    symbiosis: {
      window: `本能力可以共生；首局默认从第 ${params.symbiosisFirstRound} 回合起、后续局默认从第 1 回合起，`
        + '实际以共生授予的有效窗口为准，不追溯窗口前事件；本能力自身的时机与限制仍须满足。',
      forbidden: '本能力不能经共生授予；不影响其合法原生或复制来源。',
    },
  };
  const entries = policyKeys.map(policy => {
    const value = animal.interactions[policy], text = templates[policy][value];
    if (!text) throw new RangeError(`Unsupported catalog interaction: ${policy}.${value}`);
    return { id: `${policy}.${value}`, text };
  });
  if (animal.interactions.reflection === 'constraint') {
    const loaded = animals.includes(animal) ? animals : [...animals, animal];
    const registered = createRuleSet(loaded, { constraints }).constraints;
    entries.splice(3, 0, ...constraintTexts(animal, registered, reflector));
  }
  return entries;
}

/** Only these plain policy values and five display flags cross the public
 * boundary; hooks, grant implementations and private parameters never do.
 * `reflector` marks an animal that reflects other skills, so pages can link the reflection table. */
export function publicInteractionDescription(animal, options = {}) {
  const policies = Object.fromEntries(policyKeys.map(key => [key, animal.interactions[key]]));
  return {
    interactions: [...generatedInteractionEntries(animal, options).map(entry => entry.text), ...(animal.catalog.interactions ?? [])],
    interactionPolicies: policies,
    interactionTags: { immunity: policies.immunity !== 'none', reflection: policies.reflection !== 'none',
      copy: policies.copy === 'allowed', armor: policies.armor !== 'none', reflector: animal.intercept?.slot === 'reflection' },
  };
}
