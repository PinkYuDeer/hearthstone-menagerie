import { declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
/** 穿山甲：进入对局自动生效，第 1、2 回合除能力持有者外不得上场随从，实际执行另行核对。
 * 依据：原图鉴、已提交规则 1013；最后确认：2026-11-05（本次只整理，不改计分）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { archivedGlobalConstraint } from '#server/engine/rules/shared/archived-constraint.mjs';
import { animalHolderIds } from '#server/engine/rules/shared/animal-holders.mjs';
import { rounds, contains } from '#server/engine/rules/kernel/windows.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, emitTargets } from '#server/engine/rules/shared/constraint-animal.mjs';

// 图鉴：完整保留原公开条目与照片署名，文字、版本与身份不变。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  "id": 15,
  "name": "穿山甲",
  "title": "速通地道",
  "status": "",
  "skill": "禁上怪",
  "effect": "前两回合，别人不能上怪",
  "brief": "进入对局自动生效；前两回合除本技能持有者外不能上场随从。",
  "when": "进入对局自动生效",
  "rules": "进入对局自动生效。第 1、2 回合中，除本技能持有者外，全场其他玩家均不得将随从上场；仍可购买随从。",
  "note": "无需申请，不指定单独目标；裁判赛前确认已提醒全场，再核对前两回合实际布阵。",
  "position": "自己钻地，大家变阿凯。",
  "interactions": [
    "复制取得本技能时，原持有者与复制者不受限制。",
    "首局共生无法追溯第 1、2 回合的禁上怪；后续局按原时机生效。"
  ],
  "changedVersion": "1007",
  "photo": {
    "id": 15,
    "src": "assets/animal-photos/pangolin.webp",
    "source": "https://commons.wikimedia.org/wiki/File:Pangolin_monitoring_at_working_with_wildlife.jpg",
    "author": "WildlifeConservationist",
    "license": "CC BY-SA 4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0",
    "position": "32% 55%"
  }
};

// 参数：保留原数值和边界，每项标明用途与单位。
const params = {
  // 禁上怪开始的游戏回合，单位：回合。
  firstRound: 1,
  // 禁上怪结束的游戏回合，单位：回合。
  lastRound: 2,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = integerParamsSchema(params);

// 声明：沿用原发动阶段、次数、目标与校验函数。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
    crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：每项只声明本能力读取的真实观察与执行依据。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 前两回合真实上场行为及无法上场事实，供约束判定。
  "minion.play",
  // 裁判与受众的实际执行确认，不用计分结果伪造回执。
  "execution.confirmed",
];

// 交互：原免疫、反弹、护甲、复制与共生策略不变。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = CONSTRAINT_INTERACTIONS;

// 登记与核对：仅声明真实命令与统一 kind，不保存完成态或页面分支。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'notify', kind: 'execution', actors: ['judge'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'notify_skill' },
  { id: 'acknowledge', kind: 'execution', actors: ['audience'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'acknowledge_skill_collaboration' },
  { id: 'notification-confirm', kind: 'execution', actors: ['owner', 'judge'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'confirm_skill_notification' },
  { id: 'execution-confirm', kind: 'execution', actors: ['audience', 'judge'],
    phases: ['pregame', 'playing', 'postgame', 'settlement'], command: 'complete_skill_collaboration' },
  { id: 'played', kind: 'fact-record', actors: ['judge'],
    phases: ['playing', 'postgame', 'settlement'], command: 'record_rule_fact', factKind: 'minion.play' },
];

// 计分：先确定真实窗口和作用对象，再交共同约束管线处理实际执行。
export default defineAnimal({
  key: 'pangolin',
  status: 'released',
  archetype: 'entryConstraint',
  activation: { kind: 'passive' }, catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  // 原始记录读取：禁上怪只在前两回合执行，历史持有者按各自授予窗口豁免。
  records: {
    preparation() { return false; },
    godEffectState(room, _request, { roleNameFor }) {
      return room.meta?.gameNumber === 1
        ? { ineffectiveReason: `${roleNameFor('pangolin')}的开局时机位于首局前 8 回合，本局不产生效果。` } : {};
    },
    effectRound() { return 1; },
    prepareEffect(room, _request, context) {
      const { deriveGrants, animalHolderIds, effectRound } = context;
      return archivedGlobalConstraint(room, context, {
        exemptPlayerIds: [...animalHolderIds(deriveGrants(room), 'pangolin', effectRound)],
        label: ({ exemptPlayerIds, name, protection }) => `第 1、2 回合除 ${exemptPlayerIds.map(name).join('、')} 外，`
          + `全场其他选手不能将随从放到场上${protection.length ? '；熊受到巨型保护，不受本项限制' : ''}。`,
        flipped: '必须将随从上场（无法上怪除外）',
        exemptFlipped: names => `${names.join('、')} 受臭鼬反弹，第 1、2 回合也不得将随从上场`,
      });
    },
    finishEffect(_room, _request, { effect, candidates, actualId, reversed, name }) {
      if (!candidates.length || effect.ineffective) return effect;
      return { ...effect, summary: `反弹 ${candidates.length} 次${reversed ? '，效果返回发动者' : '，恢复原效果'}：`
        + `第 1、2 回合，${name(actualId)} 可以购买，但不能上场随从。` };
    },
  },
  execution: { rules: ['minion.noPlay', 'minion.mustPlay'], mode: 'notification', audience: 'affected', pregameAcknowledgement: true,
    notice: { targets: 'global', firstRound: params.firstRound } },
  // 按原规则建立能力窗口，不追溯窗口外事件。
  window: (_activation, ctx) => rounds([ctx.params.firstRound, ctx.params.lastRound]),
  // 只输出原有场内约束，实际违规与扣分由共同管线处理。
  emit(activation, ctx) {
    const effects = [], needs = [];
    for (let gameRound = ctx.params.firstRound; gameRound <= ctx.params.lastRound; gameRound++) {
      if (!contains(activation.window, gameRound)) continue;
      const holders = animalHolderIds(ctx.instances, 'pangolin', gameRound);
      effects.push(...emitTargets(activation, 'minion.noPlay', ctx.players.filter(player => !holders.has(player.id))
        .map(player => player.id), gameRound).effects);
      for (const subject of holders) {
        const reflection = ctx.interactions.reflectionLayers(subject, gameRound);
        if (reflection.state === 'known' && reflection.value.length % 2)
          effects.push(...emitTargets(activation, 'minion.mustPlay', [subject], gameRound).effects);
      }
    }
    return { effects, needs };
  },
  // 文案与演示：保留原有展示模板，不虚构额外演示与判定。
  present: { catalogKey: 'pangolin', formKey: null, texts: {} },
  demo: {
    opening: { order: 8 },
    declarations() { return [{}]; },
    plans() { return null; },
    lesson({ purpose, room, source = {}, request, guide, mode, helpers }) {
      if (purpose === 'lesson') {
        const notificationIntro = guide?.kind === 'review' && guide.step === 'intro' && room.meta?.phase === 'pregame';
        return { ...(notificationIntro ? { key: 'review:notification-intro' } : {}),
          judgeOnboarding: mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame'
            && guide?.kind === 'review' && guide.step === 'intro' && guide.number === 8,
          quietPreparation: false };
      }
      if (purpose !== 'guide') return {};
      const holdReviewIntro = mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame'
        && guide?.kind === 'review' && guide.step === 'intro';
      const notificationIntro = mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame'
        && source.number === 8 && !!request;
      let recipientId = null;
      const review = request ? declarationReview(room, request) : null;
      const reference = review?.abilityRef ?? request;
      const collaboration = room.current.ruleProjection?.executionStates?.[request?.id]?.collaboration;
      if (mode === 'player' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame' && !source.receiptTaught
        && guide?.kind === 'review' && (source.number ?? guide.number) === 8 && source.atQueueCursor
        && reference?.playerId === source.playerId && reference.actorType !== 'god' && review?.status === 'approved'
        && collaboration) {
        const affected = new Set(room.current.ruleProjection?.executionStates?.[request.id]?.targetIds ?? []);
        recipientId = helpers.numbered(room.roster.players).find(player => player.id !== reference.playerId
          && collaboration.playerIds.includes(player.id) && affected.has(player.id)
          && !collaboration.acknowledgedPlayerIds?.includes(player.id) && helpers.botToken(player.id))?.id ?? null;
      }
      return { holdReviewIntro, recipientId, notificationIntro };
    },
  },
});
