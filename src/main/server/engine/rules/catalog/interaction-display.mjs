/** Display-only projection. The original generated interactions remain the full
 * rule reference; no template wording or engine-policy mapping is changed here. */
import { generatedInteractionEntries } from '#server/engine/rules/catalog/interaction-texts.mjs';

const labels = {
  targeting: { bearBlocks: '目标受限', notDirected: '不拦截声明目标' },
  immunity: { perRecipient: '逐人免疫', none: '不经免疫' },
  reflection: { flipScore: '分数反弹', constraint: '场内反弹', none: '不经反弹' },
  armor: { perRecipient: '护甲调整', none: '不经护甲' },
  copy: { allowed: '可复制', forbidden: '不可复制' },
  symbiosis: { window: '可共生', forbidden: '不可共生' },
};
const directTarget = animal => animal.declare?.targets?.directed === true && animal.declare.targets.deferred !== true;
const mechanismId = (policy, value) => `interaction-mechanism-${policy}-${value}`;

/** Text with an animal's constraint notice or its non-immediate target condition
 * stays beside that animal. Global provider ratios/windows belong to mechanisms. */
export function interactionDisplayCatalog(animals, options = {}) {
  const descriptions = new Map(), mechanisms = new Map();
  for (const animal of animals) {
    const generated = generatedInteractionEntries(animal, { ...options, animals });
    const policies = Object.entries(labels).flatMap(([policy, values]) => {
      const value = animal.interactions[policy], label = values[value];
      const id = mechanismId(policy, value);
      const entry = generated.find(row => row.id === `${policy}.${value}`);
      // bearBlocks has a declaration-specific variant. Prefer the immediate
      // target explanation for the common rule; retain the other variant locally.
      if (!mechanisms.has(id) || policy === 'targeting' && directTarget(animal)) {
        mechanisms.set(id, { id, policy, value, label, text: entry.text });
      }
      if (value === 'none' || value === 'notDirected' || policy === 'targeting' && !directTarget(animal)) return [];
      return [{ policy, value, label, mechanismId: id }];
    });
    const specific = generated.filter(entry => entry.id.startsWith('reflection.constraint.')
      || entry.id === 'targeting.bearBlocks' && !directTarget(animal)).map(entry => entry.text);
    descriptions.set(animal.catalog.id, { policies, texts: [...specific, ...(animal.catalog.interactions ?? [])] });
  }
  return { descriptions, mechanisms: [...mechanisms.values()] };
}
