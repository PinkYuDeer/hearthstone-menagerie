/** 狮子：第 10 回合起声明一次，下一回合招募开始按仍存活者的真实榜单末位确定裁决对象。
 * 依据：原图鉴、已提交规则 1013；最后确认：2026-11-05（本次只整理，不改计分）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, timedWindow,
  effectiveRound, emitTargets, waiting } from '#server/engine/rules/shared/constraint-animal.mjs';

// 图鉴：完整保留原公开条目与照片署名，文字、版本与身份不变。
const catalog = {
  "id": 1,
  "name": "狮子",
  "title": "兽王威慑",
  "status": "",
  "skill": "裁决",
  "effect": "狮王出手，末位出局",
  "brief": "本回合发动，下回合仍存活者中的真实榜单末位接受裁决。",
  "when": "第10回合起用",
  "rules": "每局第 10 回合起可发动 1 次「裁决」。发动时只登记当前回合；下一回合招募开始时，在仍存活选手中按游戏真实榜单确定末位，作为裁决对象。发动者也可能成为对象，裁判核对后通知并确认实际淘汰。",
  "note": "发动时登记回合即可，无需自行指定目标。以生效回合招募开始时的完整真实榜和存活状态确定对象；熊免疫不改选其他人，反弹后继续核对实际作用人的免疫。",
  "position": "下一回合的榜单末位，面临狮王裁决。",
  "interactions": [
    "裁决对象受到奇数层臭鼬「反弹」保护时，改为淘汰发动裁决者本人，按实际名次登记；偶数层恢复原对象。",
    "受熊「巨型」保护的选手不能成为裁决的作用目标；臭鼬「反弹」改变目标后，也须检查实际作用人的免疫。"
  ],
  "changedVersion": "1007",
  "photo": {
    "id": 1,
    "src": "assets/animal-photos/01.webp",
    "source": "https://commons.wikimedia.org/wiki/File:Lion_(Panthera_leo)_male_6y.jpg",
    "author": "Charles J. Sharp",
    "license": "CC BY-SA 4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0",
    "position": "50% 28%"
  }
};

// 参数：保留原数值和边界，每项标明用途与单位。
const params = {
  // 允许声明的最早游戏回合，单位：回合。
  minimumRound: 10,
  // 允许声明的最晚游戏回合，单位：回合。
  maximumRound: 99,
  // 能力生效回合的上界，单位：回合。
  maximumEffectiveRound: 100,
  // 每局可合法发动的次数，单位：次。
  charges: 1,
};
const paramsSchema = integerParamsSchema(params);

// 声明：沿用原发动阶段、次数、目标与校验函数。
const declare = { stages: ['during'], charges: params.charges, acceptance: 'auto',
    targets: { count: 0, allowSelf: false, directed: false }, crossGame: { noRepeatTarget: false },
    schema: { type: 'object', required: ['gameRound'], additionalProperties: false, properties: {
      gameRound: { type: 'integer', minimum: params.minimumRound, maximum: params.maximumRound,
        title: '声明回合', description: '从第10回合起声明，下一回合生效。', placeholder: '请输入当前游戏回合（10–99）' },
      effectiveRound: { type: 'integer', minimum: params.minimumRound + 1, maximum: params.maximumEffectiveRound,
        title: '生效回合', description: '只能是声明回合的下一回合；不填时自动采用下一回合。', placeholder: '留空使用下一回合' },
    } },
    validate(payload, ctx) {
      const gameRound = payload.gameRound, effectiveRound = payload.effectiveRound ?? gameRound + 1;
      if (!Number.isSafeInteger(gameRound) || gameRound < ctx.params.minimumRound || gameRound > ctx.params.maximumRound
        || !Number.isSafeInteger(effectiveRound) || effectiveRound > ctx.params.maximumEffectiveRound || effectiveRound !== gameRound + 1)
        throw new TypeError('Lion requires a declaration from round 10 and effect in the next round');
      return { gameRound, effectiveRound };
    } };

// 事实：每项只声明本能力读取的真实观察与执行依据。
const uses = [
  // 生效回合招募开始的真实存活榜，用于确定裁决对象。
  "board.recruitStart",
  // 真实或推导终局，限制能力有效窗口。
  "game.terminal",
  // 裁判与受众的实际执行确认，不用计分结果伪造回执。
  "execution.confirmed",
];

// 交互：原免疫、反弹、护甲、复制与共生策略不变。
const interactions = CONSTRAINT_INTERACTIONS;

// 登记与核对：仅声明真实命令与统一 kind，不保存完成态或页面分支。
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
  { id: 'survivor-board', kind: 'fact-record', actors: ['judge'],
    phases: ['playing', 'postgame', 'settlement'], command: 'record_lion_survivor_board', factKind: 'board.recruitStart' },
];

// 计分：先确定真实窗口和作用对象，再交共同约束管线处理实际执行。
export default defineAnimal({
  key: 'lion',
  status: 'released',
  archetype: 'timedCommand',
  draft: { firstGameDrawable: false }, catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  execution: { rules: ['elimination.adjudicate'], mode: 'two_step', audience: 'affected',
    notice: { targets: 'directed', resolutionKind: 'lionTarget' } },
  // 按原规则建立能力窗口，不追溯窗口外事件。
  window: timedWindow,
  // 按真实事实绑定作用对象，缺证与冲突保留待补。
  resolve(activation, ctx) {
    const gameRound = effectiveRound(activation), key = { requestId: activation.use.useId, gameRound };
    const terminal = ctx.timeline.finalRound();
    if (terminal.state === 'known' && terminal.value < gameRound) return { state: 'notApplicable' };
    const observed = ctx.facts.get('board.recruitStart', key);
    if (observed.state !== 'known') return waiting(activation, 'lion.board', key, observed);
    const living = observed.value.players.filter(player => player.health > 0).toSorted((a, b) => a.place - b.place);
    if (!living.length) return waiting(activation, 'lion.board', key,
      { state: 'conflict', source: observed.source, reason: 'living_board_empty' });
    return { state: 'bound', value: { targetId: living.at(-1).playerId, refs: observed.refs } };
  },
  // 只输出原有场内约束，实际违规与扣分由共同管线处理。
  emit: (activation, _ctx, resolved) => emitTargets(activation, 'elimination.adjudicate', [resolved.targetId], effectiveRound(activation), resolved.refs),
  // 文案与演示：保留原有展示模板，不虚构额外演示与判定。
  present: { catalogKey: 'lion', formKey: 'lion_declaration', texts: {} },
});
