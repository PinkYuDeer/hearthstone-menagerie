import { factRecordRows, factInput } from '#server/engine/rules/shared/fact-records.mjs';
/** 孔雀：赛前指定三个不同回合与一至两个种族，逐回合按双方随从数量计分。
 * 只计算能力有效窗口内且不晚于终局的声明回合，事实原件不随终局更正删除。
 * 依据：原图鉴与已提交 1013/v2 规则；最后确认：2026-11-11（只整理，不改计分）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { GAME_ROUND_MIN, GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';

// 图鉴：执行原公开资料后的完整字段与照片逐项保留。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 22,
  name: "孔雀",
  emoji: "🦚",
  title: "无限魅力",
  status: "",
  skill: "开屏",
  effect: "三回合选种族，双方达标得分",
  brief: "指定 3 个回合、1–2 个种族，双方各有至少 2 只算达标。",
  when: "赛前申报",
  rules: '赛前声明任意三个不同的游戏回合数及一至两个不同的随从种族；中立独立算作一种种族。每个声明回合的战斗阶段，核对你与实际对手的场上随从：双方所选种族的随从均合计至少 2 个时，双方各 +1 分；双种族随从'
    + '只计一次。否则，未满足条件的一方 −1 分，满足条件的一方为 0 分。三个回合分别判定，不累计数量。',
  note: "赛前声明提交后自动确认；局中登记实际对手及双方数量，由裁判核对战斗记录。",
  position: "开屏邀战，以共同阵容争取双赢。",
  interactions: [
    "开屏双方的技能分独立处理，回合、种族与数量条件不变。",
    "首局共生仅第 9 回合起的声明回合生效。"
  ],
  changedVersion: "1007",
  photo: {
    id: 22,
    src: "assets/animal-photos/peacock.webp",
    source: "https://commons.wikimedia.org/wiki/File:Peacock.displaying.better.800pix.jpg",
    author: "Adrian Pingstone",
    license: "Public domain",
    licenseUrl: "https://commons.wikimedia.org/wiki/File:Peacock.displaying.better.800pix.jpg#fileinfotpl_perm",
    position: "50% 48%"
  }
};

// 参数：沿用原阈值和分值，每项注明含义与单位。
const params = {
  // 必须声明的不同回合数，单位：回合。
  roundCount: 3,
  // 最少选择的不同种族数，单位：种。
  minTribes: 1,
  // 最多选择的不同种族数，单位：种。
  maxTribes: 2,
  // 每方达到奖励条件的随从数量下界，单位：个。
  minCount: 2,
  // 战斗事实允许的随从计数上界，单位：个。
  maxCount: 100,
  // 双方同时达标时每方的奖励，单位：分。
  reward: 1,
  // 未达标一方的惩罚，单位：分。
  penalty: -1,
  // 可选择的随从种族；中立按独立种族处理。
  tribes: ['野兽', '恶魔', '龙', '元素', '机械', '鱼人', '畸变怪', '海盗', '野猪人', '亡灵', '中立'],
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { roundCount: { type: 'integer', minimum: 1 }, minTribes: { type: 'integer', minimum: 1 },
      maxTribes: { type: 'integer', minimum: 1 }, minCount: { type: 'integer', minimum: 1 }, maxCount: { type: 'integer', minimum: 1 },
      reward: { type: 'number', minimum: 0 }, penalty: { type: 'number', maximum: 0 },
      tribes: { type: 'array', items: { type: 'string' } } } };

// 声明：赛前一次提交三个不同回合与一至两个种族，不指定作用目标。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 0, allowSelf: true, directed: false },
    schema: { type: 'object', required: ['gameRounds', 'tribes'], additionalProperties: false, properties: {
      gameRounds: { type: 'array', minItems: params.roundCount, maxItems: params.roundCount, uniqueItems: true,
        title: '开屏回合', description: '选择三个互不相同的游戏回合。', placeholder: '请选择三个开屏回合',
        items: { type: 'integer', minimum: GAME_ROUND_MIN, maximum: GAME_ROUND_MAX,
          title: '游戏回合', description: '一个开屏生效的游戏回合。', placeholder: '请输入游戏回合（1–100）' } },
      tribes: { type: 'array', minItems: params.minTribes, maxItems: params.maxTribes, uniqueItems: true,
        title: '开屏种族', description: '选择一至两个不同的随从种族。', placeholder: '请选择一至两个种族',
        items: { type: 'string', enum: params.tribes, title: '随从种族',
          description: '计入开屏数量的随从种族。', placeholder: '请选择种族' } },
    } }, validate(payload, ctx) { declaration(payload, ctx); } };

// 事实：只声明原有依赖，缺证不补造完成。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 每个声明回合实际对手与双方所选种族随从数量。
  'tribe.count',
  // 真实或推导终局，排除终局之后的声明回合。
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
    command: 'record_skill_battle', factKind: 'tribe.count',
    schema: { type: 'object', required: ['opponentId', 'tribes', 'selfCount', 'opponentCount'], properties: {
      opponentId: { type: 'string' }, tribes: { type: 'array', minItems: 1, maxItems: 20, uniqueItems: true,
        title: '请为本次实际测量填写明确种族集合', items: { type: 'string', enum: params.tribes } },
      selfCount: { type: 'integer', minimum: 0, maximum: params.maxCount, title: '本人种族数量' },
      opponentCount: { type: 'integer', minimum: 0, maximum: params.maxCount, title: '对手种族数量' },
      corpse: { type: 'boolean', title: '打尸体（对手已出局）' } } },
    validate(fields) { return { ...fields, tribes: [...fields.tribes].sort() }; }},
  { id: 'battle-review', kind: 'review', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'resolve_skill_battle', factKind: 'tribe.count' },
  { id: 'battle-fact', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'tribe.count' },
];

// 计分：先核对真实事实及有效窗口，再按原顺序产生每笔技能分。
// 校验三个不同回合与一至两个种族；只整理顺序，不改变原声明限制。
function declaration(payload, ctx) {
  const rounds = payload?.gameRounds, tribes = payload?.tribes;
  if (!Array.isArray(rounds) || rounds.length !== ctx.params.roundCount || new Set(rounds).size !== rounds.length
    || rounds.some(round => !Number.isSafeInteger(round) || round < GAME_ROUND_MIN || round > GAME_ROUND_MAX)
    || !Array.isArray(tribes) || tribes.length < ctx.params.minTribes || tribes.length > ctx.params.maxTribes
    || new Set(tribes).size !== tribes.length || tribes.some(tribe => !ctx.params.tribes.includes(tribe)))
    throw new TypeError('Invalid peacock declaration');
  return rounds.toSorted((left, right) => left - right);
}

export default defineAnimal({
  key: 'peacock', status: 'released', archetype: 'declaredScore', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  records: {
    preparation(room, use, { start }) { return (use?.payload?.gameRounds ?? []).some(round => round >= start); },
    godEffectState(room, request, { effectStartRound }) {
      return room.meta?.gameNumber === 1 && (request.payload?.gameRounds ?? []).every(value => Number(value) < effectStartRound)
        ? { ineffectiveReason: `开屏声明的 3 个回合均早于第 ${effectStartRound} 回合，本局不产生效果。` } : {};
    },
  },
  emit(activation, ctx) {
    // 先取有效授予窗口内的声明回合，再排除终局之后的回合。
    const rounds = declaration(activation.use?.payload, ctx)
      .filter(round => round >= activation.window.from && round <= activation.window.until);
    // 声明回合全在授予之前时，即便终局未知也不触发计分。
    if (!rounds.length) return { effects: [note(activation, 'inactive', { label: { key: 'inactive' } })], needs: [] };
    const terminal = ctx.timeline.finalRound();
    if (terminal.state !== 'known') return { effects: [], needs: [need(activation, terminal,
      { kind: 'game.terminal', key: { kind: 'rules' } })] };
    // D6：终局后只排除计分，原始战报仍完整保留。
    const eligible = rounds.filter(round => round <= terminal.value), effects = [], needs = [];
    for (const gameRound of eligible) {
      const key = { playerId: activation.instance.subject, gameRound, tribes: activation.use.payload.tribes.toSorted() };
      // 每个回合单独读取双方数量；缺证时不把该回合算作零分。
      const fact = ctx.facts.get('tribe.count', key);
      if (fact.state !== 'known') {
        needs.push(need(activation, fact, { kind: 'tribe.count', key }));
        continue;
      }
      const battle = fact.value, subject = activation.instance.subject;
      if (typeof battle.id !== 'string' || !battle.id || battle.playerId !== subject
        || battle.gameRound !== gameRound || battle.opponentId === subject
        || !ctx.players.some(player => player.id === battle.opponentId)
        || !Number.isSafeInteger(battle.selfCount) || battle.selfCount < 0 || battle.selfCount > ctx.params.maxCount
        || !Number.isSafeInteger(battle.opponentCount) || battle.opponentCount < 0 || battle.opponentCount > ctx.params.maxCount)
        throw new TypeError('Invalid peacock battle fact');
      // 双方同时达标各加分；否则只给未达标方扣分，达标方为零。
      const selfMet = battle.selfCount >= ctx.params.minCount, opponentMet = battle.opponentCount >= ctx.params.minCount;
      for (const [recipient, met] of [[subject, selfMet], [battle.opponentId, opponentMet]])
        effects.push(score(activation, 'battle', recipient, selfMet && opponentMet ? ctx.params.reward : met ? 0 : ctx.params.penalty,
          { discriminator: { id: battle.id, recipient }, round: gameRound,
            refs: [...fact.refs, ...terminal.refs], label: { key: 'battle', args: battle } }));
    }
    if (needs.length) return { effects: [], needs };
    return { effects: effects.length ? effects
      : [note(activation, 'inactive', { label: { key: 'inactive' }, refs: terminal.refs })], needs: [] };
  },
  // 文案与演示：保留原提示函数与文字，不虚构专属演示步骤。
  present: { catalogKey: 'peacock', formKey: 'peacock_declaration', inactiveNoticeKeys: ['inactive'], texts: {
    battle: ({ gameRound, selfCount, opponentCount }) => `开屏：第${gameRound}回合，双方所选种族随从合计${selfCount}、${opponentCount}个`,
    inactive: '开屏：声明回合均不在本局计分窗口内', outsideWindow: '开屏：战斗不在能力有效窗口内',
  } },
  demo: {
    declarations({ start, choose }) {
      const first = Math.max(3, start);
      return [{ gameRounds: [first, first + 2, first + 4], tribes: [choose(params.tribes)] }];
    },
    plans(ctx) {
      if (ctx.purpose !== 'report') return null;
      const { room, request, start, others, choose, helpers } = ctx;
      const rounds = (request.payload.gameRounds ?? []).filter(round => round >= start);
      for (const gameRound of rounds) {
        if (helpers.endedRound != null && gameRound > helpers.endedRound) continue;
        if (factRecordRows(room, 'battleClaims').map(factInput).some(report => report.skillRequestId === request.id
          && report.gameRound === gameRound)) continue;
        return [{ actor: 'owner', payload: { type: 'record_skill_battle', skillRequestId: request.id,
          opponentId: choose(others), gameRound, tribes: [...(request.payload.tribes ?? [choose(params.tribes)])],
          selfCount: choose([1, 2, 3]), opponentCount: choose([1, 2, 3]) } }];
      }
      return null;
    },
  },
});
