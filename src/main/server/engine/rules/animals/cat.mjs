/** 小猫：提前声明生效回合，全场包括自己在该回合不得升级酒馆，每局两次。
 * 依据：原图鉴、已提交规则 1013；最后确认：2026-11-05（本次只整理，不改计分）。 */
import { upgradeObservation } from '#server/engine/rules/shared/observation-forms.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { archivedGlobalConstraint } from '#server/engine/rules/shared/archived-constraint.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, timedWindow,
  effectiveRound, emitTargets } from '#server/engine/rules/shared/constraint-animal.mjs';

// 图鉴：完整保留原公开条目与照片署名，文字、版本与身份不变。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  "id": 8,
  "name": "小猫",
  "title": "猫中女王",
  "status": "",
  "skill": "禁升",
  "effect": "猫爪一挥，全场禁升本",
  "brief": "下一回合全场不能升级酒馆，包括自己。",
  "when": "战斗中提前1回合发动",
  "rules": "在前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均不得升级酒馆，包含自己。每局限 2 次，每次单独记录生效回合。",
  "note": "申报回合与生效回合相差 1，不指定单独目标；由裁判核对实际操作。",
  "position": "一声猫令，全场停在原地。",
  "interactions": [],
  "changedVersion": "1007",
  "photo": {
    "id": 8,
    "src": "assets/animal-photos/cat.webp",
    "source": "https://commons.wikimedia.org/wiki/File:Gray_cat_with_yellow_eyes.jpg",
    "author": "Nancy Wong",
    "license": "CC BY-SA 4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0",
    "position": "50% 50%"
  }
};

// 参数：保留原数值和边界，每项标明用途与单位。
const params = {
  // 允许声明的最早游戏回合，单位：回合。
  minimumRound: 1,
  // 允许声明的最晚游戏回合，单位：回合。
  maximumRound: 9,
  // 能力生效回合的上界，单位：回合。
  maximumEffectiveRound: 10,
  // 每局可合法发动的次数，单位：次。
  charges: 2,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = integerParamsSchema(params);

// 声明：沿用原发动阶段、次数、目标与校验函数。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['during'], charges: params.charges, acceptance: 'auto',
    targets: { count: 0, allowSelf: false, directed: false }, crossGame: { noRepeatTarget: false },
    schema: { type: 'object', required: ['gameRound'], additionalProperties: false, properties: {
      gameRound: { type: 'integer', minimum: params.minimumRound, maximum: params.maximumRound,
        title: '声明回合', description: '提前声明禁升，生效回合不得超过第10回合。', placeholder: '请输入当前游戏回合（1–9）' },
      effectiveRound: { type: 'integer', minimum: params.minimumRound + 1, maximum: params.maximumEffectiveRound,
        title: '生效回合', description: '默认下一回合；启用预约回合时可选择更晚的回合。', placeholder: '留空使用下一回合' },
    } },
    validate(payload, ctx) {
      const gameRound = payload.gameRound, effectiveRound = payload.effectiveRound ?? gameRound + 1;
      if (!Number.isSafeInteger(gameRound) || gameRound < ctx.params.minimumRound || gameRound > ctx.params.maximumRound
        || !Number.isSafeInteger(effectiveRound) || effectiveRound > ctx.params.maximumEffectiveRound || effectiveRound <= gameRound
        || ctx.room?.meta?.settings?.scheduledSkillRounds !== true && effectiveRound !== gameRound + 1)
        throw new TypeError('Cat requires a later effect by round 10, normally in the next round');
      return { gameRound, effectiveRound };
    } };

// 事实：每项只声明本能力读取的真实观察与执行依据。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 生效回合是否真实升级酒馆，供约束违规判定。
  "tavern.upgrade",
  // 招募资源与升本能力，用于可靠的资金不足例外。
  "tavern.affordability",
  // 裁判与受众的实际执行确认，不用计分结果伪造回执。
  "execution.confirmed",
];

// 交互：原免疫、反弹、护甲、复制与共生策略不变。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = CONSTRAINT_INTERACTIONS;

// 登记与核对：仅声明真实命令与统一 kind，不保存完成态或页面分支。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declare', kind: 'declaration', actors: ['owner'],
    phases: ['playing'], command: 'request_skill' },
  { id: 'declare-god', kind: 'declaration', actors: ['judge'],
    phases: ['playing'], command: 'request_god_skill' },
  { id: 'revise', kind: 'declaration', actors: ['owner', 'judge'],
    phases: ['pregame', 'playing', 'postgame'], command: 'revise_skill' },
  { id: 'notify', kind: 'execution', actors: ['judge'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'notify_skill' },
  { id: 'acknowledge', kind: 'execution', actors: ['audience'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'acknowledge_skill_collaboration' },
  { id: 'notification-confirm', kind: 'execution', actors: ['owner', 'judge'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'confirm_skill_notification' },
  { id: 'execution-confirm', kind: 'execution', actors: ['audience', 'judge'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'complete_skill_collaboration' },
  { id: 'upgrade', kind: 'fact-record', actors: ['judge'],
    phases: ['playing', 'postgame', 'settlement'], command: 'record_rule_fact', factKind: 'tavern.upgrade' },
  { id: 'affordability', kind: 'fact-record', actors: ['judge'],
    phases: ['playing', 'postgame', 'settlement'], command: 'record_formal_upgrade_affordability',
    factKind: 'tavern.affordability', ...upgradeObservation },
  { id: 'affordability-review', kind: 'review', actors: ['judge'],
    phases: ['playing', 'postgame', 'settlement'], command: 'review_formal_upgrade_affordability', factKind: 'tavern.affordability' },
];

// 计分：先确定真实窗口和作用对象，再交共同约束管线处理实际执行。
export default defineAnimal({
  key: 'cat',
  status: 'released',
  archetype: 'timedCommand', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  // 原始记录读取：历史执行仍按原场内免疫、逐目标反弹与当时窗口解释。
  records: {
    effectRound(_room, _request, { data }) { return Number(data.effectiveRound ?? 2); },
    prepareEffect(room, _request, context) {
      return archivedGlobalConstraint(room, context, {
        label: ({ effectRound, protection }) => `第 ${effectRound} 回合，全场（包含自己）禁止升级酒馆${protection.length
          ? '；熊受到巨型保护，不受本项限制' : ''}。`,
        flipped: '必须升级酒馆',
      });
    },
    finishEffect(_room, _request, { effect, candidates, effectRound, actualId, reversed, name }) {
      if (!candidates.length || effect.ineffective) return effect;
      return { ...effect, summary: `反弹 ${candidates.length} 次${reversed ? '，效果返回发动者' : '，恢复原效果'}：`
        + `第 ${effectRound} 回合，${name(actualId)} 仅在首个面板花费金币，禁用黑暗之赐和刷新。` };
    },
  },
  execution: { rules: ['tavern.noUpgrade', 'tavern.mustUpgrade'], mode: 'notification', audience: 'affected',
    notice: { targets: 'global' } },
  // 按原规则建立能力窗口，不追溯窗口外事件。
  window: timedWindow,
  // 按真实事实绑定作用对象，缺证与冲突保留待补。
  resolve: () => ({ state: 'bound', value: null }),
  // 只输出原有场内约束，实际违规与扣分由共同管线处理。
  emit: (activation, ctx) => emitTargets(activation, 'tavern.noUpgrade', ctx.players.map(player => player.id), effectiveRound(activation)),
  // 文案与演示：保留原有展示模板，不虚构额外演示与判定。
  present: { catalogKey: 'cat', formKey: 'timed_constraint', texts: {} },
  demo: {
    opening: { skipGuidedLater: true },
    declarations({ start, times }) {
      return [{ effectiveRound: Math.min(10, Math.max(2, start) + times),
        gameRound: Math.min(9, Math.max(2, start) + times - 1) }];
    },
    plans() { return null; },
    lesson({ purpose }) {
      return ['guide', 'lesson'].includes(purpose) ? { showAutomaticSkill: true } : {};
    },
  },
});
