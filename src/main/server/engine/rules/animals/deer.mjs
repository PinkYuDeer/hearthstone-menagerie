/** 小鹿：赛前绑定一人，自己不是第八名时采用目标初始名次积分；目标本人的积分不变。
 * 依据：图鉴「联动」、清单 2.6；最后确认：2026-11-11（结构整理，沿用现行规则与原分数）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';

// 图鉴：完整保留原公开字段及照片署名、许可与取景位置。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  "id": 4,
  "name": "小鹿",
  "title": "鹿灵守护",
  "status": "",
  "skill": "联动",
  "effect": "绑定一人，借用其名次分",
  "brief": "赛前绑定一名玩家，结算时采用其名次积分。",
  "when": "赛前申报",
  "rules": "赛前绑定一名玩家。结算时，你不是第 8 名则采用目标的初始名次积分，目标积分不变；你为第 8 名时联动无效，保留自身初始名次积分。",
  "note": "只采用目标的初始名次积分，其他技能分与裁判修正各自计算。",
  "position": "依附强者，顺风拿分。",
  "interactions": [
    "复制或共生取得联动时，按实际技能主体的最终名次判断第 8 名条件；联动只产生自身技能差值，绑定目标的积分不变。"
  ],
  "changedVersion": "1007",
  "photo": {
    "id": 4,
    "src": "assets/animal-photos/deer.webp",
    "source": "https://commons.wikimedia.org/wiki/File:White-tailed_deer_(Odocoileus_virginianus_nelsoni)_fawn_Orange_Walk.jpg",
    "author": "Charles J. Sharp",
    "license": "CC BY-SA 4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0",
    "position": "60% 50%"
  }
};

// 参数：每项注明用途及原单位，不改变原值。
const params = {
  // 自身停用名次，单位：名次；该名次保留自身初始名次积分。
  disabledRank: 8,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: ['disabledRank'], additionalProperties: false,
    properties: { disabledRank: { type: 'integer', minimum: 1 } } };

// 声明：赛前绑定一名其他选手，每局一次；保留首局共生预先绑定自身的合法零分语义。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['pre'], charges: 1, acceptance: 'auto',
    targets: { count: 1, allowSelf: false, directed: true, field: 'targetId' }, crossGame: { noRepeatTarget: false },
    schema: { type: 'object', required: ['targetId'], additionalProperties: false,
      properties: { targetId: { type: 'string', minLength: 1, title: '联动目标',
        description: '选择另一名本房间选手，采用其初始名次积分。', placeholder: '请选择联动的选手' } } } };

// 事实：只消费以下已声明来源，缺证与冲突继续等待原事实核对。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 自己与目标的真实最终名次，决定基础分差额与自身停用条件。
  'placement.final',
  // 终局回合，供晚授予的有效窗口和技能分时点使用。
  'game.terminal',
];

// 交互：保留原免疫、反弹、护甲、复制与共生策略，不更改实际名次或物理事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：仅声明已有命令入口，不自动批准或制造真实回执。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declare', kind: 'declaration', actors: ['owner'], phases: ['pregame'],
    command: 'request_skill', schema: declare.schema },
  { id: 'god-declare', kind: 'declaration', actors: ['judge'], phases: ['pregame'],
    command: 'request_god_skill', schema: declare.schema },
  { id: 'placement', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'placement.final' },
  { id: 'terminal', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'game.terminal' },
];

// 计分：按图鉴原句逐步产生效果，函数内容只补中文说明而不改变表达式。
export default defineAnimal({
  key: 'deer', status: 'released', archetype: 'declaredScore', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  emit(activation, ctx) {
    const subject = activation.instance.subject, targetId = activation.use?.payload.targetId;
    const declaredBeforeBinding = activation.instance.origin === 'symbiosis' && activation.use?.declaredBeforeBinding === true;
    if (!ctx.players.some(player => player.id === targetId) || targetId === subject && !declaredBeforeBinding)
      throw new TypeError('Invalid deer target');
    // 「你不是第 8 名」：先核实主体名次，停用时不等待无关目标事实。
    const own = ctx.placement.rankOf(subject);
    if (own.state !== 'known') return { effects: [], needs: [need(activation, own,
      { kind: 'placement.final', key: { playerId: subject } })] };
    if (own.value === ctx.params.disabledRank) return { effects: [note(activation, 'link',
      { label: { key: 'disabled' }, refs: own.refs })], needs: [] };
    // 「采用目标的初始名次积分」：缺少目标名次时等待真实事实。
    const target = ctx.placement.rankOf(targetId);
    if (target.state !== 'known') return { effects: [], needs: [need(activation, target,
      { kind: 'placement.final', key: { playerId: targetId } })] };
    const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
    if (timing.needs.length) return { effects: [], needs: timing.needs };
    // 「目标积分不变」：仅给主体发出基础分差额，不向目标发出积分。
    return { effects: [score(activation, 'link', subject, ctx.placement.base(target.value) - ctx.placement.base(own.value),
      { round: timing.round, eventTime: timing.eventTime, refs: [...own.refs, ...target.refs, ...timing.refs],
        label: { key: 'linked', args: { targetId } } })], needs: [] };
  },
  // 成就：只读已确认结算的原始分与联动明细，不重算保存的积分。
  achievements: {
    definitions: [{ id: 'deer_spirit_guardian', title: '鹿灵守护',
      description: '小鹿原名次积分为 2 或 3 分，成功采用目标的 7 或 9 分名次积分。', order: 10 }],
    forUse({ round, results, declaration, instance, result, data, ownerName, helpers }) {
      const target = results.get(data.targetId);
      const trace = Array.isArray(result.trace) && result.trace.length ? result.trace : round.skillTrace ?? [];
      const adopted = trace.some(entry => entry.requestId === declaration.id && entry.animalKey === 'deer' &&
        entry.playerId === instance.subject && entry.sourceId === instance.subject &&
        (entry.actorType === 'god') === (instance.origin === 'symbiosis') && helpers.positive(entry.delta) && !entry.immune &&
        result.baseScore + entry.delta === target?.baseScore &&
        /^(?:上帝共生 · )?小鹿·联动：采用 /.test(entry.label ?? ''));
      if ([2, 3].includes(result.baseScore) && [7, 9].includes(target?.baseScore) && result.rank !== 8 && adopted) {
        return [{ name: ownerName, id: 'deer_spirit_guardian' }];
      }
      return [];
    },
  },
  // 文案与演示：保留既有提示模板，不新增专属演示或虚构说明。
  present: { catalogKey: 'deer', formKey: 'deer_declaration', texts: {
    linked: ({ targetId }) => `联动：采用 ${targetId} 的初始名次积分`,
    disabled: '联动：技能主体最终位于停用名次，保留自身初始名次积分',
    outsideWindow: '联动：终局不在本次能力有效窗口内',
  } },
  // 演示：原独立教学的候选与顺序，不参与真实计分或采集。
  demo: {
    opening: { order: 1, refresh: true },
    declarations({ others }) { return others.map(targetId => ({ targetId })); },
  },
});
