import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
/** 兔子：提前声明生效回合，全场包括自己在该回合必须升级酒馆，可靠资金不足例外另核对。
 * 依据：原图鉴、已提交规则 1013；最后确认：2026-11-05（本次只整理，不改计分）。 */
import { upgradeObservation } from '#server/engine/rules/shared/observation-forms.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { archivedGlobalConstraint } from '#server/engine/rules/shared/archived-constraint.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, timedWindow,
  effectiveRound, emitTargets } from '#server/engine/rules/shared/constraint-animal.mjs';

// 图鉴：完整保留原公开条目与照片署名，文字、版本与身份不变。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  "id": 9,
  "name": "兔子",
  "title": "萌动人心",
  "status": "",
  "skill": "必升",
  "effect": "兔耳一竖，全场升本",
  "brief": "下一回合全场必须升级酒馆，包括自己。",
  "when": "战斗中提前1回合发动",
  "rules": "在前一回合的战斗阶段申报，下一回合招募阶段开始时，全场玩家均必须升级酒馆，包含自己。每局限 2 次，每次单独记录生效回合。",
  "note": "默认下一回合，允许选择更后且不晚于第 10 回合。招募开始（有饰品则选完后）固定升级费、可用币（含临时）、场上与手牌随从、铸币法术收益；资金不足默认无法升本，快照交裁判复核。开战核对实际升本，反弹者核对是否保持原本数。",
  "position": "兔耳一竖，全场一起升级酒馆。",
  "interactions": [],
  "changedVersion": "1007",
  "photo": {
    "id": 9,
    "src": "assets/animal-photos/rabbit.webp",
    "source": "https://commons.wikimedia.org/wiki/File:White_rabbit_(genus_of_Oryctolagus)_at_Kambalakonda.JPG",
    "author": "Adityamadhav83",
    "license": "CC BY-SA 3.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/3.0",
    "position": "50% 35%"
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
        title: '声明回合', description: '提前声明必升，生效回合不得超过第10回合。', placeholder: '请输入当前游戏回合（1–9）' },
      effectiveRound: { type: 'integer', minimum: params.minimumRound + 1, maximum: params.maximumEffectiveRound,
        title: '生效回合', description: '默认下一回合；启用预约回合时可选择更晚的回合。', placeholder: '留空使用下一回合' },
    } },
    validate(payload, ctx) {
      const gameRound = payload.gameRound, effectiveRound = payload.effectiveRound ?? gameRound + 1;
      if (!Number.isSafeInteger(gameRound) || gameRound < ctx.params.minimumRound || gameRound > ctx.params.maximumRound
        || !Number.isSafeInteger(effectiveRound) || effectiveRound > ctx.params.maximumEffectiveRound || effectiveRound <= gameRound
        || ctx.room?.meta?.settings?.scheduledSkillRounds !== true && effectiveRound !== gameRound + 1)
        throw new TypeError('Rabbit requires a later effect by round 10, normally in the next round');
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
  key: 'rabbit',
  status: 'released',
  archetype: 'timedCommand', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  // 原始记录读取：保留当时登记的升本能力与反弹执行说明，不重新裁定旧局。
  records: {
    effectRound(_room, _request, { data }) { return Number(data.effectiveRound ?? 2); },
    prepareEffect(room, _request, context) {
      return archivedGlobalConstraint(room, context, {
        label: ({ effectRound, protection }) => `第 ${effectRound} 回合，全场（包含自己）必须升级酒馆${protection.length
          ? '；熊受到巨型保护，不受本项限制' : ''}。`,
        flipped: '不能升级酒馆',
      });
    },
    finishEffect(_room, request, { effect, candidates, effectRound, actualId, reversed, name }) {
      const ineffective = effect.ineffective || request.payload?.canUpgrade === false;
      if (!candidates.length || ineffective) return { ...effect, ineffective };
      return { ...effect, ineffective,
        summary: `反弹 ${candidates.length} 次${reversed ? '，效果返回发动者' : '，恢复原效果'}：`
          + `第 ${effectRound} 回合，${name(actualId)} 必须升级酒馆，金币条件由裁判按实际作用人确认。` };
    },
  },
  execution: { rules: ['tavern.mustUpgrade', 'tavern.noUpgrade'], mode: 'notification', audience: 'affected',
    applicantAcknowledges: true, acknowledgementBlocksProgress: false,
    notice: { targets: 'global', receipt: { kind: 'rabbit_upgrade', leadRounds: 1 } } },
  // 按原规则建立能力窗口，不追溯窗口外事件。
  window: timedWindow,
  // 按真实事实绑定作用对象，缺证与冲突保留待补。
  resolve: () => ({ state: 'bound', value: null }),
  // 只输出原有场内约束，实际违规与扣分由共同管线处理。
  emit: (activation, ctx) => emitTargets(activation, 'tavern.mustUpgrade',
    ctx.players.map(player => player.id), effectiveRound(activation)),
  // 文案与演示：保留原有展示模板，不虚构额外演示与判定。
  present: { catalogKey: 'rabbit', formKey: 'timed_constraint', texts: {} },
  demo: {
    opening: { order: 2, skipGuidedLater: true },
    declarations({ own, room, start }) {
      const previous = own.filter(request => request.kind === 'use'
        && declarationReview(room, request)?.status !== 'rejected')
        .reduce((latest, request) => Math.max(latest, Number(request.payload?.effectiveRound) || 0), 0);
      const effectiveRound = Math.max(2, start, previous + 1);
      return effectiveRound <= 10 ? [{ effectiveRound, gameRound: effectiveRound - 1 }] : [];
    },
    plans({ purpose, request, helpers }) {
      if (purpose !== 'clock') return null;
      const gameRound = Number(request?.payload?.gameRound);
      return Number.isSafeInteger(gameRound)
        ? [helpers.factPlan('game.clock', {}, { gameRound, phase: 'recruit' }, `clock-${gameRound}-physical`)] : null;
    },
    lesson({ purpose, room, source = {}, request, guide, mode, payload }) {
      if (purpose === 'lesson') {
        if (guide?.kind === 'orientation' && guide.step === 'rabbit-receipts') return { playerOrientation: true };
        return guide?.kind === 'player' && guide.skillUseNumber === 2 ? { key: `rabbit:second:${guide.step}` } : {};
      }
      if (!['guide', 'action'].includes(purpose)) return {};
      const playerId = source.playerId ?? guide?.playerId;
      const uses = declarationUses(room).filter(use => use.actorType !== 'god' && use.playerId === playerId
        && use.animalKey === 'rabbit' && declarationReview(room, use)?.status !== 'rejected');
      const practice = mode === 'player' && room.meta?.gameNumber === 1 && room.meta?.phase === 'playing'
        && (source.number ?? guide?.number) === 2;
      if (purpose === 'action') {
        if (!practice || payload?.type !== 'request_skill') return {};
        const round = Number(payload.payload?.effectiveRound);
        if (!uses.length && round > 9)
          return { error: '本次教程会练习两次发动，第一次请选择第 2–9 回合，留出后续回合' };
        if (uses.length === 1 && round <= Number(uses[0].payload.effectiveRound))
          return { error: `第二次生效回合须晚于第一次的第 ${uses[0].payload.effectiveRound} 回合` };
        return {};
      }
      const index = guide?.requestId ? uses.findIndex(use => use.id === guide.requestId) : uses.length;
      return { uses,
        ...(practice && index === 1 ? { useNumber: 2, previousEffectiveRound: uses[0].payload.effectiveRound } : {}),
        receiptOrientation: practice && guide?.kind === 'review' && request
          && declarationReview(room, request)?.status === 'approved' && declarationReview(room, request)?.collaboration
          ? { step: 'rabbit-receipts', taughtKey: 'rabbit-receipts' } : null,
        scheduleReceipts: guide?.skillUseNumber === 2 && request && declarationReview(room, request)?.status === 'approved',
      };
    },
  },
});
