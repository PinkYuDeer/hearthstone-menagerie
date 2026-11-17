/** 电鳗：真实战斗阶段提前一回合申报麻痹，次数与连续目标各自独立计算。
 * 只声明本能力约束；共同抑制编译器负责真实到期、反弹免疫、声明打断和逐回合过滤。
 * 依据：主站版本7be6c54e的技能实现与图鉴1107；最后确认：2026-11-13。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { defineConstraint } from '#server/engine/rules/constraints/define.mjs';
import { DeclarationError } from '#server/engine/rules/kernel/declarations.mjs';
import { constraint } from '#server/engine/rules/kernel/effects.mjs';
import { integerParamsSchema, timedWindow, effectiveRound } from '#server/engine/rules/shared/constraint-animal.mjs';

// 图鉴：主站原公开对象与照片署名逐字段保留，只替换照片的稳定资源路径。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 33, name: '电鳗', emoji: '⚡', title: '深水放电者', status: '新角色', skill: '麻痹', effect: '滋啦——动不了啦',
  brief: '战斗时给一名对手来下电，封住其下一回合的动物技能，还能打断已申报、尚未生效的场内技能。每局 3 次。',
  when: '战斗中提前1回合发动',
  rules: '战斗中提前 1 回合申报「麻痹」并指定一名其他玩家；每局 3 次、每回合 1 次，不能连续两回合指定同一人。'
    + '目标下一回合动物技能不生效：不能申报小猫、兔子、狐狸、狮子等场内技能，当回合的被动计分（狗、刺猬、雄鸡「勇」等）不计。'
    + '目标已申报、尚未生效的场内技能被打断取消，次数不返还。赛前、局后技能与酒馆英雄技能不受影响。本技能不产生动物技能分。',
  note: '在生效前一回合的战斗阶段申报，由裁判确认并通知目标；被打断的技能由裁判标记取消。',
  position: '滋啦——动不了啦。',
  interactions: [
    "麻痹回合不能申报「禁升」「必升」「魅惑」「裁决」；「苟活加分」「反甲」与「五德」的「勇」在该回合不计。",
    "反弹奇数层使麻痹与对已申报技能的打断改由发动麻痹者本人承担，发生在其下一回合，每次有效反转，发动反弹者 +0.5，偶数层恢复；复制取得麻痹独立计 3 次，首局共生从第 9 回合起可用。"
  ],
  changedVersion: '1107',
  photo: { id: 33, src: 'assets/animal-photos/electric-eel.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Electrophorus_electricus_in_Gdynia_Oceanarium.jpg',
    author: 'Oleksandr (Alex) Zakletsky', license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0', position: '50% 50%' },
};

// 参数：回合边界属于引擎支持的真实游戏范围；每局三次，不开放预约更远回合。
const params = {
  // 最早声明回合，单位：游戏回合。
  minimumRound: 1,
  // 保证下一回合仍在引擎有效范围内，单位：游戏回合。
  maximumRound: 99,
  // 可到达的最后生效回合，单位：游戏回合。
  maximumEffectiveRound: 100,
  // 每个原生、复制或共生主体的每局次数，单位：次。
  charges: 3,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = integerParamsSchema(params);

// 声明：真实已知战斗时钟必需，不能从用户填的回合号推测阶段。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['during'], charges: params.charges, acceptance: 'judge', crossGame: { noRepeatTarget: false },
  targets: { count: 1, allowSelf: false, directed: true, onBoundSelf: 'ineffective' },
  schema: { type: 'object', required: ['gameRound', 'targetId'], additionalProperties: false, properties: {
    gameRound: { type: 'integer', minimum: params.minimumRound, maximum: params.maximumRound,
      title: '当前战斗回合', description: '由真实时钟核对当前战斗回合，只能麻痹下一回合。' },
    effectiveRound: { type: 'integer', minimum: params.minimumRound + 1, maximum: params.maximumEffectiveRound,
      title: '麻痹生效回合', description: '只能是当前战斗的下一回合；留空自动采用下一回合。' },
    targetId: { type: 'string', minLength: 1, title: '麻痹目标', description: '指定一名其他选手，不能连续两回合指定同一人。' },
  } },
  requireOpportunity({ clock, params, ownedUses }) {
    if (clock?.state !== 'known') throw new DeclarationError('请先确认当前真实战斗时钟，再申报麻痹', 409, 'clock_required');
    const current = clock.value.gameRound;
    if (clock.value.phase !== 'combat' || current < params.minimumRound || current > params.maximumRound)
      throw new DeclarationError('麻痹须在当前真实战斗回合申报', 409, 'combat_round_required');
    if (ownedUses.some(use => (use.payload?.effectiveRound ?? use.payload?.gameRound + 1) === current + 1))
      throw new DeclarationError('电鳗每回合只能发动一次麻痹', 409, 'same_round_use');
  },
  validate(payload, ctx) {
    const gameRound = payload.gameRound, next = payload.effectiveRound ?? gameRound + 1;
    if (!Number.isSafeInteger(gameRound) || gameRound < ctx.params.minimumRound || gameRound > ctx.params.maximumRound
      || !Number.isSafeInteger(next) || next > ctx.params.maximumEffectiveRound || next !== gameRound + 1)
      throw new TypeError('麻痹只能在战斗阶段提前一回合申报');
    if (ctx.clock.value.gameRound !== gameRound)
      throw new DeclarationError('麻痹须在当前真实战斗回合申报', 409, 'combat_round_required');
    const own = ctx.ownedUses ?? [];
    if (own.some(use => use.payload?.targetId === payload.targetId
      && Math.abs((use.payload?.effectiveRound ?? use.payload?.gameRound + 1) - next) === 1))
      throw new DeclarationError('电鳗不能连续两回合麻痹同一名玩家', 409, 'consecutive_target');
    return { ...payload, effectiveRound: next };
  },
};

// 事实：时钟决定实际到期；人工执行凭据只证明已真实公布的麻痹限制。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = ['game.clock', 'execution.confirmed'];

// 交互：定向目标受熊保护；奇数反弹重定向主体，绝不将麻痹反成强制发动。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'constraint',
  armor: 'none', copy: 'allowed', symbiosis: 'window' };
/** @satisfies {import('../declaration-types.js').AnimalDefinition['constraints']} */
const constraints = [defineConstraint({ rule: 'ability.suppressed', onReflect: { redirect: 'source' },
  compliance: { fact: 'execution.confirmed', check: value => value.confirmed === true ? 'satisfied' : 'unknown' },
  exceptions: [], params: {}, penalty: { requirement: 'animal_ability_suppressed', delta: -3 }, notice: '麻痹：本回合动物技能不生效' })];

// 登记与核对：裁判确认后预告下一回合的实际作用人；知晓回执不能证明麻痹已实际生效。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declare', kind: 'declaration', actors: ['owner'], phases: ['playing'], command: 'request_skill', schema: declare.schema },
  { id: 'god-declare', kind: 'declaration', actors: ['judge'], phases: ['playing'], command: 'request_god_skill', schema: declare.schema },
  { id: 'revise', kind: 'declaration', actors: ['owner', 'judge'], phases: ['playing'], command: 'revise_skill', schema: declare.schema },
  { id: 'notify', kind: 'execution', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'], command: 'notify_skill' },
  { id: 'acknowledge', kind: 'execution', actors: ['audience'], phases: ['playing', 'postgame', 'settlement'],
    command: 'acknowledge_skill_collaboration' },
  { id: 'notification-confirm', kind: 'execution', actors: ['owner', 'judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'confirm_skill_notification' },
  { id: 'execution-confirm', kind: 'execution', actors: ['audience', 'judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'complete_skill_collaboration' },
];

// 计分：本体不生成技能分，仅发出单回合麻痹候选；共同行为按真实时钟编译一次。
export default defineAnimal({
  key: 'electric-eel', status: 'released', archetype: 'timedCommand', catalog,
  params, paramsSchema, declare, uses, interactions, registrations, constraints,
  suppression: { rule: 'ability.suppressed', announce: 'declaration' },
  execution: { mode: 'notification', audience: 'affected', rules: ['ability.suppressed'], notice: { targets: 'actual' } },
  window: timedWindow,
  resolve: () => ({ state: 'bound', value: null }),
  emit(activation) {
    const gameRound = effectiveRound(activation);
    return { effects: [constraint(activation, 'paralysis', activation.use.payload.targetId, 'ability.suppressed', {
      round: gameRound, window: { fromRound: gameRound, throughRound: gameRound },
      label: { key: 'paralysis', args: { gameRound } },
    })], needs: [] };
  },
  // 文案与演示：不虚构通知、回执或打断完成态。
  present: { catalogKey: 'electric-eel', formKey: 'timed_constraint', texts: {
    paralysis: ({ gameRound }) => `麻痹：第${gameRound}回合动物技能不生效；已申报且尚未生效的场内技能取消、次数不返还`,
  } },
});
