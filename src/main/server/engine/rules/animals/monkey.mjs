/** 猴子：赛前为八名选手各填一个不重复的最终名次，每猜中一人的名次自己加一分。
 * 依据：图鉴「火眼金睛」、用户 D3、清单 2.6；最后确认：2026-11-11（结构整理，沿用现行规则与原分数）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, need } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal } from '#server/engine/rules/shared/terminal-effect.mjs';

// 图鉴：完整保留原公开字段及照片署名、许可与取景位置。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  "id": 14,
  "name": "猴子",
  "title": "顽皮押注",
  "status": "已调整",
  "skill": "火眼金睛",
  "effect": "猜中名次，每人 +1 分",
  "brief": "开局为 8 名选手各猜一个不重复的最终名次。",
  "when": "赛前申报竞猜",
  "rules": "开局为 8 名选手分别选择一个最终名次，1–8 名各只能下注一次；结算时每猜中一人的名次，自己 +1 分。",
  "position": "把整场比赛押成一张答案卷。",
  "note": "技能界面展示 8 名玩家与唯一名次选择；由裁判按最终名次核对。",
  "interactions": [
    "竞猜本身不对被竞猜者施加技能，受免疫保护者也可如实竞猜名次；猜中的每条竞猜自己各得 +1 分，分别处理免疫、护甲与反弹，未猜中不产生积分。"
  ],
  "changedVersion": "1013",
  "photo": {
    "id": 14,
    "src": "assets/animal-photos/monkey.webp",
    "source": "https://commons.wikimedia.org/wiki/File:Macaca_sylvanus.Chef.jpg",
    "author": "Vitold Muratov",
    "license": "CC BY-SA 3.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/3.0",
    "position": "50% 28%"
  }
};

// 参数：每项注明用途及原单位，不改变原值。
const params = {
  // 完整竞猜的选手数量，单位：人；名单与名次必须各自唯一。
  predictionCount: 8,
  // 每猜中一人的奖励，单位：分/人。
  hitReward: 1,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: ['predictionCount', 'hitReward'], additionalProperties: false,
    properties: { predictionCount: { type: 'integer', minimum: 1 }, hitReward: { type: 'number', minimum: 0 } } };

// 声明：赛前一次提交八人完整不重复名次表，不以胜者或末位旧字段代替完整竞猜。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 0, allowSelf: true, directed: false },
    schema: { type: 'object', required: ['predictions'], additionalProperties: false,
      properties: { predictions: { type: 'array', minItems: params.predictionCount, maxItems: params.predictionCount, uniqueItems: true,
        title: '八人名次竞猜', description: '为八名本房间选手分别填写名次，选手和名次均不得重复。', placeholder: '请填写完整的八人名次',
        items: { type: 'object', required: ['playerId', 'rank'], additionalProperties: false,
          title: '选手名次', description: '一名选手及其预测名次。', placeholder: '请选择选手并填写名次', properties: {
            playerId: { type: 'string', minLength: 1, title: '选手', description: '本房间中的一名选手。', placeholder: '请选择选手' },
            rank: { type: 'integer', minimum: 1, maximum: params.predictionCount,
              title: '预测名次', description: '该选手的预测最终名次，每个名次只能填写一次。', placeholder: '请输入名次（1–8）' },
          } } } } },
    validate(payload, ctx) { predictionsFor(payload, ctx); } };

// 事实：只消费以下已声明来源，缺证与冲突继续等待原事实核对。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 八名选手的真实最终名次，逐人核对竞猜是否命中。
  'placement.final',
  // 终局回合，用于晚授予能力的窗口与全部竞猜分时点。
  'game.terminal',
];

// 交互：保留原免疫、反弹、护甲、复制与共生策略，不更改实际名次或物理事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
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
function predictionsFor(payload, ctx) {
  const predictions = payload?.predictions, ids = ctx.players.map(player => player.id);
  if (!Array.isArray(predictions) || predictions.length !== ctx.params.predictionCount
    || ids.length !== ctx.params.predictionCount || new Set(predictions.map(row => row.playerId)).size !== predictions.length
    || new Set(predictions.map(row => row.rank)).size !== predictions.length || predictions.some(row => !ids.includes(row.playerId)
      || !Number.isSafeInteger(row.rank) || row.rank < 1 || row.rank > ctx.params.predictionCount))
    throw new TypeError('Monkey requires a complete distinct placement prediction');
  return predictions;
}

export default defineAnimal({
  key: 'monkey', status: 'released', archetype: 'declaredScore', draft: { firstGameDrawable: false }, catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  emit(activation, ctx) {
    const predictions = predictionsFor(activation.use?.payload, ctx);
    // 「为八名选手分别猜最终名次」：逐人读取真实名次，缺一项仍保留缺证。
    const observations = predictions.map(prediction => ({ prediction, outcome: ctx.placement.rankOf(prediction.playerId) }));
    const needs = observations.filter(row => row.outcome.state !== 'known').map(({ prediction, outcome }) => need(activation, outcome,
      { kind: 'placement.final', key: { playerId: prediction.playerId } }));
    const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
    if (needs.length || timing.needs.length) return { effects: [], needs: [...needs, ...timing.needs] };
    // 「每猜中一人自己 +1」：每条竞猜独立保留事件身份，未中为已知零分。
    return { effects: observations.map(({ prediction, outcome }) => {
      const hit = outcome.value === prediction.rank;
      return score(activation, 'prediction', activation.instance.subject, hit ? ctx.params.hitReward : 0,
        { discriminator: prediction.playerId, round: timing.round, eventTime: timing.eventTime, refs: [...outcome.refs, ...timing.refs],
          label: { key: 'prediction', args: { ...prediction, hit } } });
    }), needs: [] };
  },
  // 成就：只读取已确认归档中的原始竞猜轨迹，不根据修改后的积分推断命中。
  achievements: {
    definitions: [
      { id: 'great_sage_monkey', title: '齐天大圣', description: '在同一局的猴子竞猜中，全部猜中选手最终名次。', order: 6 },
      { id: 'stone_monkey', title: '山中石猴', description: '在同一局的猴子竞猜中，所有名次均未猜中。', order: 7 },
    ],
    roundOrder: 1,
    perRound({ round, players, helpers }) {
      const ranks = new Set(round.results.map(result => result.rank));
      if (round.results.length !== 8 || ranks.size !== 8
        || [...ranks].some(rank => !Number.isInteger(rank) || rank < 1 || rank > 8)) return [];
      const guessFor = entry => {
        const ranking = /^(?:上帝共生 · )?猴子·火眼金睛：竞猜 .+ 为第 ([1-8]) 名，(猜中 \+1|未猜中)(?:（.*）)?$/.exec(entry.label ?? '');
        if (ranking) return { kind: 'ranking', key: Number(ranking[1]), hit: ranking[2] === '猜中 +1' };
        const legacy = /^(?:上帝共生 · )?猴子·投注(吃鸡|速八) .+：(猜中|未猜中)(?:（.*）)?$/.exec(entry.label ?? '');
        return legacy ? { kind: 'legacy', key: legacy[1], hit: legacy[2] === '猜中' } : null;
      };
      const groups = new Map();
      for (const result of round.results) for (const entry of helpers.rawTrace(result)) {
        if (!helpers.traceEntryAllowed(entry)) continue;
        if (entry.animalKey !== 'monkey' || !entry.requestId
          || entry.playerId !== result.playerId || entry.sourceId !== result.playerId) continue;
        const guess = guessFor(entry);
        if (!guess) continue;
        const key = JSON.stringify([entry.actorType === 'god' ? 'god' : 'player', entry.ownerId, entry.sourceId, entry.requestId]);
        if (!groups.has(key)) groups.set(key, { entry, guesses: [] });
        groups.get(key).guesses.push(guess);
      }
      const awards = [];
      for (const { entry, guesses } of groups.values()) {
        const ranking = guesses.length === 8 && guesses.every(guess => guess.kind === 'ranking')
          && new Set(guesses.map(guess => guess.key)).size === 8;
        const legacy = guesses.length === 2 && guesses.every(guess => guess.kind === 'legacy')
          && new Set(guesses.map(guess => guess.key)).size === 2;
        if (!ranking && !legacy) continue;
        const id = guesses.every(guess => guess.hit) ? 'great_sage_monkey'
          : guesses.every(guess => !guess.hit) ? 'stone_monkey' : null;
        if (!id) continue;
        let name;
        if (entry.actorType === 'god') {
          const borrowed = round.godResult?.borrowedAnimalKey ?? round.god?.borrowedAnimalKey;
          if (round.godResult?.boundPlayerId !== entry.sourceId
            || entry.ownerId && entry.ownerId !== round.godResult.playerId
            || borrowed !== 'monkey' && typeof helpers.definition(borrowed)?.grants !== 'function') continue;
          name = helpers.nameOf(round.godResult.judgeName);
        } else {
          const picked = round.picks?.[entry.sourceId];
          if (picked !== 'monkey' && typeof helpers.definition(picked)?.grants !== 'function') continue;
          name = helpers.nameOf(players.get(entry.sourceId)?.name);
        }
        if (name) awards.push({ name, id });
      }
      return awards;
    },
  },
  // 文案与演示：保留既有提示模板，不新增专属演示或虚构说明。
  present: { catalogKey: 'monkey', formKey: 'monkey_declaration', texts: {
    prediction: ({ playerId, rank, hit }) => `火眼金睛：竞猜 ${playerId} 为第 ${rank} 名，${hit ? '猜中' : '未猜中'}`,
    outsideWindow: '火眼金睛：终局不在本次能力有效窗口内',
  } },
  // 演示：原独立教学的候选与顺序，不参与真实计分或采集。
  demo: {
    opening: { order: 6 },
    declarations({ room, shuffle }) {
      const ids = shuffle(room.players.map(player => player.id));
      return [{ predictions: ids.map((playerId, index) => ({ playerId, rank: index + 1 })) }];
    },
  },
});
