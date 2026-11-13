/** 锦鲤：局后发动一次，服务器锁定两颗骰子；第一颗定正负，第二颗取半，双六覆盖为 +6。
 * 规则只读锁定记录，不在评分中掷骰，也不允许玩家或裁判改点数。
 * 依据：图鉴「好运来」、清单 2.6，1013/v2；最后确认：2026-11-11（仅整理，不改分）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, need } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';

// 图鉴：保留执行后公开说明、版本徽标和照片信息。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 28, name: '锦鲤', emoji: '🐟', title: '好运来', status: '新角色', skill: '好运来', effect: '生死有命，全靠“运”赢',
  brief: '赛后由服务器掷两颗骰子，第一颗定正负，第二颗决定半点数；双六直接 +6 分。', when: '局后申报',
  rules: '进入赛后阶段后由服务器安全掷两颗 1–6 点骰子，所有玩家同步看到两颗骰子的动画和最终点数。第一颗为 1–2 时减分、3–6 时加分；第二颗点数取一半作为具体分值。两颗骰子均为 6 时触发隐藏彩蛋，直接 +6 分，覆盖普通计算。',
  note: '锦鲤玩家只需在赛后点击发动；骰子由服务器生成并锁定，不能由玩家或裁判提交、代掷或修改。',
  position: '好运来，分数随骰子起落。',
  interactions: [
    "双六彩蛋 +6 也会反转为 −6，给他人反弹者取得反转后 −6 的一半；骰子点数与触发条件不变。",
    "复制取得好运来时，以复制者为主体；共生借用时以共生者为主体，首局在第 9 回合起的局后结算窗口生效。"
  ],
  changedVersion: '1013',
  photo: { id: 28, src: 'assets/animal-photos/koi.webp',
    source: 'https://www.pexels.com/photo/koi-fish-in-pond-19833845/', author: 'Jose Lopez',
    license: 'Pexels License', licenseUrl: 'https://www.pexels.com/license/', position: '50% 50%' },
};

// 参数：锁定骰子的数量、合法点数与原奖惩计算单位。
const params = {
  // 每次发动的骰子数量，单位：颗。
  diceCount: 2,
  // 单颗骰子的合法最小点数，单位：点。
  minimumDie: 1,
  // 单颗骰子的合法最大点数，单位：点。
  maximumDie: 6,
  // 第一颗落在此点数及以下时取负分，单位：点。
  negativeThrough: 2,
  // 第二颗点数的计分除数，单位：点/分。
  divisor: 2,
  // 两颗均为最大点时覆盖普通计算的奖励，单位：分。
  doubleMaximumReward: 6,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false, properties: {
  diceCount: { type: 'integer', minimum: 1 }, minimumDie: { type: 'integer', minimum: 1 }, maximumDie: { type: 'integer', minimum: 1 },
  negativeThrough: { type: 'integer', minimum: 0 }, divisor: { type: 'number', minimum: 1 }, doubleMaximumReward: { type: 'number' },
} };

// 声明：局后一次空表单发动，骰子由服务器生成并按操作锁定。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['post'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
  targets: { count: 0, allowSelf: false, directed: false },
  schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：终局为锁定点数提供计分时点；骰子来自锁，不伪装成裁判事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 真实或推导终局回合，限定共生有效窗口。
  'game.terminal',
];

// 交互：好运来的正负技能分按实际接收者处理，双六仍走同一管线。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
  armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：只声明现有技能发动入口，不允许另造掷骰或改骰命令。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'activation', kind: 'declaration', actors: ['owner'], phases: ['postgame'], command: 'request_skill' },
  { id: 'god-activation', kind: 'declaration', actors: ['judge'], phases: ['postgame'], command: 'request_god_skill' },
];

// 记录读取：按原有三种已保存编码读取锁，不掷骰、不改写点数或补造来源。
const records = {
  locks(room, use, { id, pick }) {
    const current = room.current ?? {}, output = [];
    const kind = use.kind ?? use.payload?.mode ?? 'use';
    if (kind !== 'copy' && use.operationId != null) {
      if (Object.hasOwn(current.locks ?? {}, use.operationId)) output.push({ useId: use.id, instanceId: id.instanceId,
        kind: 'dice', id: use.operationId, dice: structuredClone(current.locks[use.operationId]), rolledAt: use.createdAt,
        source: 'server', authority: 'server' });
    } else if (use.koiRoll) output.push({ useId: use.id, instanceId: id.instanceId, kind: 'dice',
      ...pick(use.koiRoll, ['id', 'dice', 'rolledAt', 'source']), authority: 'server' });
    else if (Array.isArray(use.payload?.dice)) output.push({
      useId: use.id, instanceId: id.instanceId, kind: 'dice', dice: structuredClone(use.payload.dice),
      source: 'persisted', authority: 'recorded' });
    return output;
  },
};

// 计分：核对锁的一致性，再按原正负与双六规则计算，最后核对终局窗口。
export default defineAnimal({
  key: 'koi', status: 'released', archetype: 'postgameAction', catalog,
  params, paramsSchema, declare, uses, interactions, registrations, records,
  random: { dice: params.diceCount, minimum: params.minimumDie, maximum: params.maximumDie },
  emit(activation, ctx) {
    const locks = ctx.locks.filter(lock => lock.kind === 'dice');
    const refs = locks.flatMap(lock => lock.refs ?? [])
      .toSorted((left, right) => JSON.stringify(left.identity).localeCompare(JSON.stringify(right.identity)));
    const invalid = locks.some(lock => !Array.isArray(lock.dice) || lock.dice.length !== ctx.params.diceCount
      || lock.dice.some(die => !Number.isSafeInteger(die) || die < ctx.params.minimumDie || die > ctx.params.maximumDie));
    if (!locks.length || invalid || new Set(locks.map(lock => JSON.stringify(lock.dice))).size !== 1) {
      const outcome = { state: locks.length ? 'conflict' : 'unknown', source: 'locks', refs,
        reason: locks.length ? 'dice_lock_conflict' : 'dice_lock_missing' };
      return { effects: [], needs: [need(activation, outcome,
        { kind: 'lock.dice', key: { useId: activation.use?.useId ?? null } })] };
    }
    const dice = locks[0].dice, [sign, magnitude] = dice;
    const delta = dice.every(die => die === ctx.params.maximumDie) ? ctx.params.doubleMaximumReward
      : (sign <= ctx.params.negativeThrough ? -magnitude : magnitude) / ctx.params.divisor;
    const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
    if (timing.needs.length) return { effects: [], needs: timing.needs };
    return { effects: [score(activation, 'roll', activation.instance.subject, delta,
      { round: timing.round, eventTime: timing.eventTime, refs: [...refs, ...timing.refs],
        label: { key: 'roll', args: { dice, delta } } })], needs: [] };
  },
  // 成就：沿旧归档的双六 payload 与原标签共同证明，不从新锁重算获奖。
  achievements: {
    definitions: [{ id: 'chosen_one_koi', title: '天选之子',
      description: '锦鲤在同一局掷出双六，触发隐藏彩蛋。', order: 16 }],
    forUse({ data, trace, ownerName }) {
      return Array.isArray(data.dice) && data.dice.length === 2 && data.dice.every(die => die === 6)
        && trace.some(entry =>
          /^(?:上帝共生 · )?锦鲤·好运来：两颗骰子均为 6，触发隐藏彩蛋，直接 \+6 分(?:（.*）)?$/.test(entry.label ?? ''))
        && ownerName ? [{ name: ownerName, id: 'chosen_one_koi' }] : [];
    },
  },
  // 文案与演示：沿用锁定点数和窗口提示，不新增掷骰行为。
  present: { catalogKey: 'koi', formKey: 'koi_activation', texts: {
    roll: ({ dice, delta }) => `好运来：已锁定骰子 ${dice.join('、')}，得分 ${delta}`,
    outsideWindow: '好运来：终局不在本次能力有效窗口内',
  } },
  // 演示：原独立教学的候选与顺序，不参与真实计分或采集。
  demo: { declarations() { return [{}]; } },
});
