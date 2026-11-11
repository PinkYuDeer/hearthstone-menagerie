/** 苍鹰：赛前发动，以完整八人初始护甲筛选受限者，真实黑暗之赐累计次数供上限核对。
 * 依据：原图鉴、已提交规则 1013；最后确认：2026-11-05（本次只整理，不改计分）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { CONSTRAINT_INTERACTIONS, continuousConstraints, waiting } from '#server/engine/rules/shared/constraint-animal.mjs';

// 图鉴：完整保留原公开条目与照片署名，文字、版本与身份不变。
const catalog = {
  "id": 16,
  "name": "苍鹰",
  "title": "天空霸主",
  "status": "已调整",
  "skill": "鹰眼",
  "effect": "鹰眼锁甲，黑赐不能多开",
  "brief": "护甲高于你的玩家，整局最多使用 2 次黑暗之赐。",
  "when": "赛前申报",
  "rules": "赛前申报「鹰眼」。全员选完英雄后的第一回合招募开始，以完整八人开局血量护甲为统一基准。初始护甲严格高于你的玩家，本局最多使用两次黑暗之赐；初甲相同或更低者不受限制。局内获得或失去护甲不改变作用人。",
  "note": "系统自动登记全员开局护甲并通知作用人；黑暗之赐按真实选择去重计数，违规自动登记并供裁判复核。",
  "position": "凭甲辨敌，我赌你开不出第三枪。",
  "interactions": [
    "鹦鹉「复制」取得鹰眼时，以复制者的英雄初始护甲为比较基准；上帝「共生」借用鹰眼时，以共生者为基准。",
    "受熊「巨型」保护的选手不受鹰眼限制。",
    "对每名受限者分别处理臭鼬「反弹」：奇数层改为限制发动鹰眼者本人，本局至多使用两次黑暗之赐；偶数层恢复原目标，初始护甲筛选条件不变。"
  ],
  "changedVersion": "1012",
  "photo": {
    "id": 16,
    "src": "assets/animal-photos/16.webp",
    "source": "https://commons.wikimedia.org/wiki/File:Goshawkmale66.jpg",
    "author": "Detrich, Phil",
    "license": "Public domain",
    "licenseUrl": "https://commons.wikimedia.org/wiki/File:Goshawkmale66.jpg#Licensing",
    "position": "42% 35%"
  }
};

// 参数：保留原数值和边界，每项标明用途与单位。
const params = {};
const paramsSchema = { type: 'object', additionalProperties: false };

// 声明：沿用原发动阶段、次数、目标与校验函数。
const declare = { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 0, allowSelf: false, directed: false, deferred: true },
    schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：每项只声明本能力读取的真实观察与执行依据。
const uses = [
  // 完整八人英雄初始护甲，作为鹰眼筛选基准。
  "armor.initial",
  // 真实或推导终局，限制能力有效窗口。
  "game.terminal",
  // 每回合真实主动黑暗之赐使用次数，不将缺证计为零。
  "darkGift.count",
  // 能力窗口内去重累计使用次数，用于鹰眼上限判定。
  "darkGift.total",
  // 裁判与受众的实际执行确认，不用计分结果伪造回执。
  "execution.confirmed",
];

// 交互：原免疫、反弹、护甲、复制与共生策略不变。
const interactions = CONSTRAINT_INTERACTIONS;

// 登记与核对：仅声明真实命令与统一 kind，不保存完成态或页面分支。
const registrations = [
  { id: 'declare', kind: 'declaration', actors: ['owner'],
    phases: ['pregame'], command: 'request_skill' },
  { id: 'declare-god', kind: 'declaration', actors: ['judge'],
    phases: ['pregame'], command: 'request_god_skill' },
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
  { id: 'initial-armor', kind: 'fact-record', actors: ['owner', 'judge'],
    phases: ['playing', 'postgame', 'settlement'], command: 'declare_hawk_armor', factKind: 'armor.initial' },
  { id: 'gift-window', kind: 'fact-record', actors: ['judge'],
    phases: ['playing', 'postgame', 'settlement'], command: 'record_hawk_manual_evidence', factKind: 'darkGift.count' },
];

// 计分：先确定真实窗口和作用对象，再交共同约束管线处理实际执行。
export default defineAnimal({
  key: 'goshawk',
  status: 'released',
  archetype: 'declaredDeferredTarget', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  execution: { rules: ['darkGift.maxUses'], mode: 'two_step', audience: 'affected', pregameAcknowledgement: true,
    notice: { targets: 'aggregate', omitWithoutTargets: true } },
  // 按真实事实绑定作用对象，缺证与冲突保留待补。
  resolve(activation, ctx) {
    const key = { requestId: activation.use.useId }, observed = ctx.facts.get('armor.initial', key);
    if (observed.state !== 'known') return waiting(activation, 'goshawk.armor', key, observed);
    const armor = observed.value;
    if (ctx.players.some(player => !Number.isSafeInteger(armor[player.id]) || armor[player.id] < 0))
      return waiting(activation, 'goshawk.armor', key);
    return { state: 'bound', value: {
      targets: ctx.players.filter(player => armor[player.id] > armor[activation.instance.subject]).map(player => player.id),
      refs: observed.refs,
    } };
  },
  // 只输出原有场内约束，实际违规与扣分由共同管线处理。
  emit: (activation, ctx, resolved) => continuousConstraints(activation, ctx, 'darkGift.maxUses', resolved.targets, resolved.refs),
  // 文案与演示：保留原有展示模板，不虚构额外演示与判定。
  present: { catalogKey: 'goshawk', formKey: 'goshawk_armor', texts: {} },
});
