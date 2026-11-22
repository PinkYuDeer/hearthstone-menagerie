import { factRecordRows, factInput } from '#server/engine/rules/shared/fact-records.mjs';
/** 猫头鹰：赛前指定昼夜分界，白昼落败与黑夜获胜分别给双方计分。
 * 黄昏、平局和不触发的胜负保留事实但不计分；打尸体的战斗不触发梦呓。
 * 依据：原图鉴与已提交 1013/v2 规则；最后确认：2026-11-11（只整理，不改计分）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';
import { score, need } from '#server/engine/rules/kernel/effects.mjs';
import { intersect, until, rounds, isEmpty } from '#server/engine/rules/shared/windows.mjs';

// 图鉴：执行原公开资料后的完整字段与照片逐项保留。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 23,
  name: "猫头鹰",
  emoji: "🦉",
  title: "昼伏夜出",
  status: "",
  skill: "梦呓",
  effect: "白昼战败各 −0.5 分，黑夜战胜各 +0.5 分",
  brief: "赛前指定黄昏回合，此前白昼、此后黑夜。",
  when: "赛前申报",
  rules: '赛前声明一个至少为 6 的游戏回合数为昼夜分界。分界回合之前为白昼：其他玩家战胜你时，双方各 −0.5 分。分界回合之后为黑夜：你战胜其他玩家时，双方各 +0.5 分。分界回合为黄昏，不触发梦呓；平局'
    + '、白昼你获胜及黑夜你落败均不触发。按实际战斗胜负逐次结算，无需击杀。',
  note: "赛前声明提交后自动确认；局中登记对手、回合与胜负，由裁判核对。",
  position: "白昼蛰伏，黑夜以胜利分享收益。",
  interactions: [
    "梦呓双方的技能分独立处理，昼夜、胜负与黄昏判定不变。",
    "首局共生仅第 9 回合起的战斗生效。"
  ],
  changedVersion: "1007",
  photo: {
    id: 23,
    src: "assets/animal-photos/owl.webp",
    source: "https://commons.wikimedia.org/wiki/File:Eurasian_eagle-owl_(44088).jpg",
    author: "Rhododendrites",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    position: "50% 40%"
  }
};

// 参数：沿用原阈值和分值，每项注明含义与单位。
const params = {
  // 允许声明的最早黄昏回合，单位：游戏回合。
  minBoundaryRound: 6,
  // 白昼落败时双方各自的惩罚，单位：分。
  dayPenalty: -0.5,
  // 黑夜获胜时双方各自的奖励，单位：分。
  nightReward: 0.5,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { minBoundaryRound: { type: 'integer', minimum: 1 }, dayPenalty: { type: 'number', maximum: 0 },
      nightReward: { type: 'number', minimum: 0 } } };

// 声明：赛前一次声明黄昏回合，黄昏本身不触发；不指定目标。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 0, allowSelf: true, directed: false },
    schema: { type: 'object', required: ['gameRound'], additionalProperties: false,
      properties: { gameRound: { type: 'integer', minimum: params.minBoundaryRound, maximum: GAME_ROUND_MAX,
        title: '黄昏回合', description: '选择第6回合或更晚的黄昏回合；之前为白昼，之后为黑夜，黄昏本身不计分。',
        placeholder: '请输入黄昏回合（6–100）' } } }, validate(payload, ctx) { declaration(payload, ctx); } };

// 事实：只声明原有依赖，缺证不补造完成。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 真实对手、回合与胜负；排除尸体，逐场判断白昼和黑夜。
  'battle.result',
  // 真实或推导终局，关闭有效战斗观察窗口。
  'game.terminal',
];

// 交互：保留原免疫、反弹、护甲、复制和共生策略。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：仅声明现有真实命令，不执行审批或保存完成状态。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declaration', kind: 'declaration', actors: ['owner'], phases: ['pregame'],
    command: 'request_skill' },
  { id: 'god-declaration', kind: 'declaration', actors: ['judge'], phases: ['pregame'],
    command: 'request_god_skill' },
  { id: 'battle', kind: 'battle-record', actors: ['owner', 'judge'], phases: ['playing', 'postgame'],
    command: 'record_skill_battle', factKind: 'battle.result' , schema: { type: 'object', required: ['opponentId', 'outcome'], properties: {
      opponentId: { type: 'string' }, outcome: { type: 'string', enum: ['win', 'loss', 'tie'], title: '战斗结果须为win、loss或tie' },
      corpse: { type: 'boolean', title: '打尸体（对手已出局）' } } },
    validate(fields) { return fields; }},
  { id: 'battle-review', kind: 'review', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'resolve_skill_battle', factKind: 'battle.result' },
  { id: 'battle-fact', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'battle.result' },
];

// 计分：先核对真实事实及有效窗口，再按原顺序产生每笔技能分。
// 黄昏只能是允许范围内的一个整数回合，不接受旧形状或推测值。
function declaration(payload, ctx) {
  if (!Number.isSafeInteger(payload?.gameRound) || payload.gameRound < ctx.params.minBoundaryRound || payload.gameRound > GAME_ROUND_MAX)
    throw new TypeError('Invalid owl declaration');
  return payload.gameRound;
}

export default defineAnimal({
  key: 'owl', status: 'released', archetype: 'declaredScore', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  emit(activation, ctx) {
    // 有效战斗窗口取授予与终局的交集，并剔除黄昏回合。
    const boundary = declaration(activation.use?.payload, ctx), terminal = ctx.timeline.finalRound();
    const terminalNeed = () => need(activation, terminal, { kind: 'game.terminal', key: { kind: 'rules' } });
    const active = terminal.state === 'known' ? intersect(activation.window, until(terminal.value)) : activation.window;
    const window = intersect(active,
      rounds(Array.from({ length: GAME_ROUND_MAX }, (_, index) => index + 1).filter(round => round !== boundary)));
    if (isEmpty(window)) return { effects: [], needs: [] };
    const key = { requestId: activation.use.id, playerId: activation.instance.subject };
    // 按本次声明和技能主体读取真实战报；观察不完整时保留补证需求。
    const reports = ctx.facts.list('battle.result', window, key);
    if (reports.state !== 'known') return { effects: [], needs: [need(activation, reports,
      { kind: 'battle.result', key, op: 'list', window }), ...(terminal.state === 'known' ? [] : [terminalNeed()])] };
    const effects = [];
    for (const item of reports.items ?? []) {
      const battle = item.value, subject = activation.instance.subject;
      if (typeof battle.id !== 'string' || !battle.id || battle.playerId !== subject || battle.opponentId === subject
        || !ctx.players.some(player => player.id === battle.opponentId)
        || !Number.isSafeInteger(battle.gameRound) || !['win', 'loss', 'tie'].includes(battle.outcome))
        throw new TypeError('Invalid owl battle fact');
      // 打尸体的战斗仍保留观察事实，但不触发梦呓计分。
      if (battle.corpse === true) continue;
      // 白昼失利扣分、黑夜胜利加分；同一战斗分别向双方发出原技能分。
      const day = battle.gameRound < boundary;
      const delta = day && battle.outcome === 'loss' ? ctx.params.dayPenalty
        : !day && battle.outcome === 'win' ? ctx.params.nightReward : 0;
      for (const recipient of [subject, battle.opponentId]) effects.push(score(activation, 'battle', recipient, delta,
        { discriminator: { id: battle.id, recipient }, round: battle.gameRound,
          refs: [...item.refs, ...terminal.refs], label: { key: 'battle', args: { ...battle, day } } }));
    }
    // 全部为零时不留下梦呓计分条目，也不因无关终点阻塞。
    if (!effects.some(effect => effect.delta !== 0)) return { effects: [], needs: [] };
    if (terminal.state !== 'known') return { effects: [], needs: [terminalNeed()] };
    return { effects, needs: [] };
  },
  // 文案与演示：保留原提示函数与文字，不虚构专属演示步骤。
  present: { catalogKey: 'owl', formKey: 'owl_declaration', texts: {
    battle: ({ gameRound, day, outcome }) => `梦呓：第${gameRound}回合${day ? '白昼' : '黑夜'}，战斗结果${outcome}`,
    outsideWindow: '梦呓：战斗不在能力有效窗口内',
  } },
  demo: {
    declarations({ start }) { return [{ gameRound: Math.max(6, start + 1) }]; },
    plans(ctx) {
      if (ctx.purpose !== 'report') return null;
      const { room, request, start, others, choose, helpers } = ctx;
      const rounds = [Math.max(start, Number(request.payload.gameRound) - 1),
        Math.max(start, Number(request.payload.gameRound) + 1)]
        .filter(round => round !== Number(request.payload.gameRound));
      for (const gameRound of rounds) {
        if (helpers.endedRound != null && gameRound > helpers.endedRound) continue;
        if (factRecordRows(room, 'battleClaims').map(factInput).some(report => report.skillRequestId === request.id
          && report.gameRound === gameRound)) continue;
        return [{ actor: 'owner', payload: { type: 'record_skill_battle', skillRequestId: request.id,
          opponentId: choose(others), gameRound, outcome: gameRound < Number(request.payload.gameRound) ? 'loss' : 'win' } }];
      }
      return null;
    },
  },
});
