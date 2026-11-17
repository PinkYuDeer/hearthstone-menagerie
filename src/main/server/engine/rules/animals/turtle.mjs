import { declarationUses, declarationReviews } from '#server/engine/rules/shared/declaration-records.mjs';
/** 乌龟：玄甲回响使动物技能加分减半、扣分免疫，基础名次分与裁判修正不变。
 * 先按原交互顺序处理技能效果，再由护甲算法调整作用于自己的分数。
 * 依据：图鉴「玄甲回响」、架构 §6；最后确认：2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { applyArmor } from '#server/engine/rules/interactions/armor.mjs';

// 图鉴：完整保留执行后公开条目与照片署名，不改原文字。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 5,
  name: '乌龟',
  title: '玄甲回响',
  status: '',
  skill: '玄甲回响',
  effect: '玄甲护体，额外加分减半',
  brief: '动物技能加分减半，动物技能扣分免疫。',
  when: '进入对局自动生效',
  rules: '进入对局自动生效。作用于你的动物技能额外加分减半，动物技能扣分免疫；基础名次积分与裁判修正不受影响。',
  note: '先计算实际技能分，再将加分减半；扣分不计入结算。',
  position: '玄甲护身，化解惩罚并稳住收益。',
  interactions: [
    "反弹覆盖作用于你的积分时，先反转正负再按护甲结算：原负分反转后，你加一半，该效果的施加者加同额的一半；原正分反转后，你免疫扣分，施加者仍扣一半。",
    "原生与复制取得本技能者从开局起生效；首局共生借用仍从第 9 回合起生效。"
  ],
  changedVersion: '1007',
  photo: {
    id: 5,
    src: 'assets/animal-photos/turtle.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Mauremys_reevesi_(2).jpg',
    author: 'Dinkun Chen',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    position: '75% 50%',
  },
};

// 参数：额外技能加分使用固定除数，扣分免疫由公共护甲算法处理。
const params = {
  // 作用于主体的额外技能加分除数，单位：倍。
  bonusDivisor: 2,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: ['bonusDivisor'], additionalProperties: false,
  properties: { bonusDivisor: { type: 'number', minimum: 1 } } };

// 声明：自动生效，不接受发动申请、次数或目标。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
  crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：护甲只调整已有技能效果，不额外读取事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [];

// 交互：护甲保护本身不再被免疫、反弹或护甲二次处理。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none',
  copy: 'allowed', symbiosis: 'window' };

// 登记与核对：纯被动护甲没有专属登记，不伪造技能申请。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [];

// 归档读取：只归因已保存trace的护甲差额，真实授予与历史声明必须互相印证；不重算保存分数。
function archivedGodEffectState(room, request, { roleNameFor }) {
  return room.meta?.gameNumber === 1 && request.payload?.targetId != null
    ? { ineffectiveReason: `${roleNameFor('turtle')}的开局时机位于首局前 8 回合，本局不产生效果。` } : {};
}
function armorOwner(context, playerId, nativeRole, effectRound, {
  deriveGrants, animalForUse, loadAnimal, isGrantProvider, animalKeyIn, kindOf, active,
  sameOwner, contains, whole, KERNEL_PARAMS,
}) {
  if (!context) return null;
  const uses = declarationUses(context);
  let grants;
  try {
    grants = deriveGrants(context).filter(grant => grant.state === 'active'
      && loadAnimal(grant.animalKey).intercept?.slot === 'armor' && grant.subject === playerId);
  }
  catch { return null; }
  // Native protection owns the difference when both native and borrowed armor
  // exist. Even this path must have the archived native choice's actual grant.
  const native = nativeRole != null && loadAnimal(nativeRole).intercept?.slot === 'armor'
    && grants.find(grant => grant.origin === 'native' && grant.owner === playerId);
  if (!native && grants.length !== 1) return null;
  const grant = native || grants[0], god = grant.origin === 'symbiosis';
  const fullWindow = JSON.stringify(grant.grantWindow) === JSON.stringify(whole());
  if (effectRound != null ? !contains(grant.grantWindow, effectRound) : !fullWindow) return null;
  if (god) {
    const binding = context.current.god;
    if (context.roster?.god?.id !== grant.owner || binding?.boundPlayerId !== playerId
      || !Number.isSafeInteger(binding.boundAtGameRound) || binding.boundAtGameRound < 0
      || (effectRound == null ? binding.boundAtGameRound > 1 : binding.boundAtGameRound > effectRound)
      || context.meta?.gameNumber === 1 && (grant.grantWindow.from < KERNEL_PARAMS.symbiosisFirstRound
        || !Number.isSafeInteger(effectRound) || effectRound < KERNEL_PARAMS.symbiosisFirstRound)) return null;
  }
  if (native) return { sourceId: playerId, god: false };
  if (grant.sourceUseId != null) {
    const copies = uses.filter(use => sameOwner(use, god ? { actorType: 'god', ownerId: grant.owner } : { playerId: grant.owner })
      && kindOf(use) === 'copy' && active(use));
    if (copies.length !== 1 || copies[0].id !== grant.sourceUseId || uses.filter(use => use.id === copies[0].id).length !== 1
      || copies[0].playerId !== playerId) return null;
    const copy = copies[0], targetId = copy.payload?.targetId, choices = context.current.records?.draft?.picks ?? {};
    // Stored copiedAnimalKey is a claim. Its saved target's real choice must agree;
    // neither a missing target nor a self/parrot target can certify protection.
    if (targetId === playerId || !context.roster.players.some(player => player.id === targetId)
      || animalKeyIn(choices[targetId]) !== grant.animalKey
      || animalKeyIn(copy.payload?.copiedAnimalKey) !== grant.animalKey) return null;
    // Current copies are pregame declarations. If an archive explicitly records
    // another stage, no round-qualified approval is available to date that grant.
    if (copy.submittedPhase != null && !['pre', 'pregame'].includes(copy.submittedPhase)) return null;
  }
  const aliases = uses.filter(use => kindOf(use) !== 'copy' && (use.playerId === playerId || god && use.ownerId === grant.owner)
    && (animalKeyIn(use.animalKey) === grant.animalKey
      || animalKeyIn(use.animalKey) != null && isGrantProvider(animalKeyIn(use.animalKey))));
  if (aliases.length > 1 || aliases.some(use => !active(use) || uses.filter(other => other.id === use.id).length !== 1
    || use.playerId !== playerId || (use.actorType === 'god') !== god || god && use.ownerId !== grant.owner
    || (grant.sourceUseId != null ? animalKeyIn(use.animalKey) == null || !isGrantProvider(animalKeyIn(use.animalKey))
      : animalKeyIn(use.animalKey) !== grant.animalKey)
    || grant.sourceUseId != null && use.sourceUseId != null && use.sourceUseId !== grant.sourceUseId)) return null;
  try { if (aliases.some(use => animalForUse(context, use) !== grant.animalKey)) return null; }
  catch { return null; }
  const reviews = (declarationReviews(context)).filter(review => {
    const ref = review.abilityRef;
    return ref && (ref.playerId === playerId || god && ref.ownerId === grant.owner)
      && ((ref.actorType === 'god') === god || animalKeyIn(ref.animalKey) === grant.animalKey
        || animalKeyIn(ref.animalKey) != null && isGrantProvider(animalKeyIn(ref.animalKey)));
  });
  if (aliases.length + reviews.length > 1 || reviews.some(review => {
    const ref = review.abilityRef;
    return review.status !== 'approved' || review.interruption
      || review.judgeUpdates?.some(update => update.kind === 'withdrawal')
      || (declarationReviews(context)).filter(other => other.id === review.id).length !== 1
      || ref.playerId !== playerId || (ref.actorType === 'god') !== god
      || god && ref.ownerId !== grant.owner || !god && ref.ownerId != null && ref.ownerId !== grant.owner
      || animalKeyIn(ref.animalKey) !== grant.selectedAnimalKey
      || (ref.sourceUseId != null && ref.sourceUseId !== grant.sourceUseId);
  })) return null;
  // Q references validate an existing grant; passive protection does not create S rows.
  return { sourceId: playerId, god, ...(god ? { ownerId: grant.owner } : {}) };
}

// 计分：公共护甲算法将正技能分除以原除数，负技能分归零。
export default defineAnimal({
  catalog, key: 'turtle', archetype: 'auraInterceptor', status: 'released', uses,
  params, paramsSchema, declare, interactions, registrations,
  records: { armorOwner, godEffectState: archivedGodEffectState },
  intercept: { slot: 'armor', target: activation => activation.instance.subject, apply: applyArmor },
  // 成就：只检查已确认归档的实际抵消分，保护不叠加且不重算历史结算。
  achievements: {
    definitions: [{ id: 'turtle_breath', title: '龟息大法',
      description: '乌龟在同一局累计实际抵消至少 3 分扣分。', order: 15 }],
    forUse({ instance, data, result, activeUses, fromRound, finalRound, ownerName, helpers }) {
      const { finite, recipientTrace } = helpers;
      // 被免疫的分不是护甲抵消；反弹层数决定护甲处理前的真实负值。
      function turtleSavedScore(entry) {
        if (!entry.turtleAdjusted || entry.immune || entry.delta !== 0 || !finite(entry.attemptedDelta)) return 0;
        let before = entry.attemptedDelta;
        if (entry.reflected) {
          if (!finite(entry.originalDelta) || !Array.isArray(entry.reflectedByRequestIds) || !entry.reflectedByRequestIds.length) return 0;
          before = entry.originalDelta * (entry.reflectedByRequestIds.length % 2 ? -1 : 1);
        }
        return before < 0 ? -before : 0;
      }
      if (data.targetId != null) return [];
      const turtles = activeUses.filter(item => item.animalKey === 'turtle' && item.instance.subject === instance.subject
        && item.declaration?.payload?.targetId == null)
        .sort((a, b) => (a.state.effectStartRound ?? 1) - (b.state.effectStartRound ?? 1)
          || Number(a.instance.origin === 'symbiosis') - Number(b.instance.origin === 'symbiosis'));
      if (turtles[0]?.instance.instanceId !== instance.instanceId) return [];
      const saved = (recipientTrace(result) ?? []).filter(entry =>
        Number.isInteger(entry.effectRound) && entry.effectRound >= fromRound && entry.effectRound <= finalRound)
        .reduce((total, entry) => total + turtleSavedScore(entry), 0);
      return saved >= 3 && ownerName ? [{ name: ownerName, id: 'turtle_breath' }] : [];
    },
  },
  // 文案与演示：保留原提示，无专属演示数据。
  present: { catalogKey: 'turtle', formKey: null, texts: {
    noTrigger: '玄甲回响：本局没有需要调整的技能分', outsideWindow: '玄甲回响未在有效回合生效',
  } },
});
