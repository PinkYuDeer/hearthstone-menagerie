import { factRecordRows, factInput, factReviewState } from '#server/engine/rules/shared/fact-records.mjs';
/** 白狼：赛前选三名目标，真正击杀目标加二分，被目标真正击杀减二分；普通胜利或伤害不计。
 * 依据：图鉴「狩猎」、清单 2.6、用户 D3/D4/D5；最后确认：2026-11-11（结构整理，沿用现行规则与原分数）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { GAME_ROUND_MIN, GAME_ROUND_MAX } from '#server/engine/rules/contracts.mjs';
import { intersect, until } from '#server/engine/rules/shared/windows.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';

// 图鉴：完整保留原公开字段及照片署名、许可与取景位置。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  "id": 17,
  "name": "白狼",
  "title": "丛林独行侠",
  "status": "",
  "skill": "狩猎",
  "effect": "猎杀目标得分，被猎杀扣分",
  "brief": "赛前指定 3 名目标，击杀目标 +2 分、被其击杀 −2 分。",
  "when": "赛前申报",
  "rules": "赛前指定三名不同的其他玩家。每次真正击杀其中任一目标，自己 +2 分；被其中任一目标真正击杀，自己 −2 分。按真实击杀逐次结算，普通战斗胜利或伤害不计分。",
  "note": "击杀事件与发生回合由裁判登记确认。",
  "position": "瞄准启动，猎杀时刻。",
  "interactions": [
    "复制取得狩猎后仍须声明三个目标；首局共生预选目标后来成为共生者本人时，只忽略这一自身目标，其余目标仍生效。"
  ],
  "changedVersion": "1007",
  "photo": {
    "id": 17,
    "src": "assets/animal-photos/wolf.webp",
    "source": "https://commons.wikimedia.org/wiki/File:Canis_lupus_arctos_qtl1.jpg",
    "author": "Quartl",
    "license": "CC BY-SA 3.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/3.0",
    "position": "22% 42%"
  }
};

// 参数：每项注明用途及原单位，不改变原值。
const params = {
  // 赛前选择的不同目标数量，单位：人。
  targetCount: 3,
  // 每次真正击杀目标的奖励，单位：分/次。
  killReward: 2,
  // 每次被目标真正击杀的惩罚，单位：分/次。
  deathPenalty: -2,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { targetCount: { type: 'integer', minimum: 1 }, killReward: { type: 'number', minimum: 0 },
      deathPenalty: { type: 'number', maximum: 0 } } };

// 声明：赛前登记三名不同的其他玩家，每局一次；预先指定的共生者自身目标仅忽略该项。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['pre'], charges: 1, acceptance: 'selfRegistered', crossGame: { noRepeatTarget: false },
    targets: { count: params.targetCount, allowSelf: false, directed: true, field: 'targetIds', onBoundSelf: 'omitSelf' },
    schema: { type: 'object', required: ['targetIds'], additionalProperties: false,
      properties: { targetIds: { type: 'array', minItems: params.targetCount, maxItems: params.targetCount, uniqueItems: true,
        title: '狩猎目标', description: '登记三名互不相同的本房间其他选手。', placeholder: '请选择三名狩猎目标',
        items: { type: 'string', minLength: 1, title: '目标选手',
          description: '一名本房间其他选手的标识。', placeholder: '请选择目标选手' } } } } };

// 事实：只消费以下已声明来源，缺证与冲突继续等待原事实核对。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 真实击杀事件及其回合和身份，分别判断击杀目标与被目标击杀。
  'kill',
  // 真实终局回合，截去终局之后的事件并限定无触发核对范围。
  'game.terminal',
];

// 交互：保留原免疫、反弹、护甲、复制与共生策略，不更改实际名次或物理事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：仅声明已有命令入口，不自动批准或制造真实回执。
const huntTargets = selected => selected.use?.payload?.targetIds ?? [];
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declare', kind: 'declaration', actors: ['owner'], phases: ['pregame'],
    command: 'request_skill', schema: declare.schema },
  { id: 'god-declare', kind: 'declaration', actors: ['judge'], phases: ['pregame'],
    command: 'request_god_skill', schema: declare.schema },
  { id: 'terminal', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'game.terminal' },
  { id: 'combat', kind: 'battle-record', actors: ['owner', 'judge'], phases: ['playing', 'postgame'],
    command: 'record_combat', factKind: 'kill',
    form({ selected }) {
      const participant = { type: 'string', enum: [selected.playerId, ...huntTargets(selected)] };
      return { type: 'object', description: '登记本人击杀狩猎目标，或狩猎目标击杀本人。',
        properties: { killerId: participant, victimId: participant } };
    },
    validate(fields, { selected, fail }) {
      const { playerId } = selected, targets = huntTargets(selected);
      if (!(fields.killerId === playerId && targets.includes(fields.victimId)
          || fields.victimId === playerId && targets.includes(fields.killerId))) fail('狩猎只能登记本人和狩猎目标之间的真实击杀');
      return fields;
    }},
  { id: 'combat-review', kind: 'review', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'resolve_combat_report', factKind: 'kill' },
  { id: 'kill-coverage', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'kill.coverage', metric: 'kills' },
];

// 计分：按图鉴原句逐步产生效果，函数内容只补中文说明而不改变表达式。
function targetsFor(activation, ctx) {
  const targets = activation.use?.payload?.targetIds, subject = activation.instance.subject;
  if (!Array.isArray(targets) || targets.length !== ctx.params.targetCount || new Set(targets).size !== targets.length
    || targets.some(id => !ctx.players.some(player => player.id === id))) throw new TypeError('Wolf requires three distinct room targets');
  const boundSelf = targets.includes(subject);
  if (boundSelf && (activation.instance.origin !== 'symbiosis' || activation.use?.beforeBinding !== true))
    throw new TypeError('Invalid wolf self target');
  return { targets: new Set(targets.filter(id => id !== subject)), boundSelf };
}
const validEvent = (event, ctx) => event && Number.isSafeInteger(event.gameRound)
  && event.gameRound >= GAME_ROUND_MIN && event.gameRound <= GAME_ROUND_MAX && event.killerId !== event.victimId
  && [event.killerId, event.victimId].every(id => ctx.players.some(player => player.id === id));
const eventIdentity = event => typeof event.id === 'string' && event.id || typeof event.id === 'number' && Number.isFinite(event.id);

export default defineAnimal({
  key: 'wolf', status: 'released', archetype: 'declaredScore', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  emit(activation, ctx) {
    const { targets, boundSelf } = targetsFor(activation, ctx), subject = activation.instance.subject;
    const terminal = ctx.timeline.finalRound();
    if (terminal.state === 'conflict') return { effects: [], needs: [need(activation, terminal,
      { kind: 'game.terminal', key: { kind: 'rules' } })] };
    const window = terminal.state === 'known' ? intersect(activation.window, until(terminal.value)) : activation.window;
    // Kills are shared physical facts. A different registrar/request still
    // describes the same event and must not disappear from this declaration.
    // 「按真实击杀逐次结算」：共享物理事实不因登记者或申请不同而消失。
    const observed = ctx.facts.list('kill', window);
    if (observed.state === 'conflict' || observed.state === 'unknown' && observed.items.length)
      return { effects: [], needs: [need(activation, observed, { kind: 'kill', op: 'list', window })] };
    const effects = boundSelf ? [note(activation, 'bound-self', { label: { key: 'boundSelf' } })] : [];
    for (const item of observed.items) {
      const event = item.value;
      if (!validEvent(event, ctx)) throw new TypeError('Invalid wolf kill fact');
      if (event.lethal !== true) continue;
      // 「击杀目标 +2，被目标击杀 −2」：每个真实致死事件分别决定正负分。
      const killed = event.killerId === subject && targets.has(event.victimId);
      const died = event.victimId === subject && targets.has(event.killerId);
      if (!killed && !died) continue;
      if (!eventIdentity(event)) return { effects: [], needs: [need(activation,
        { ...observed, state: 'conflict', refs: item.refs, reason: 'kill_identity_missing' },
        { kind: 'kill', key: { killerId: event.killerId, victimId: event.victimId, gameRound: event.gameRound }, window })] };
      effects.push(score(activation, 'hunt', subject, killed ? ctx.params.killReward : ctx.params.deathPenalty,
        { discriminator: event.id, round: event.gameRound,
          refs: [...item.refs, ...(terminal.state === 'known' ? terminal.refs : [])],
          label: { key: killed ? 'kill' : 'death', args: { gameRound: event.gameRound,
            targetId: killed ? event.victimId : event.killerId } } }));
    }
    if (effects.some(effect => effect.kind === 'score')) return { effects, needs: [] };
    // 「没有有效击杀」仍须完整有限窗口证据，不把缺失事件当作零分。
    const key = { playerId: subject, metric: 'kills' };
    const coverage = ctx.facts.coverage('kill', window, key);
    if (coverage.state !== 'known' || coverage.value?.closed !== true || coverage.value?.complete !== true) {
      const outcome = coverage.state === 'known' ? { ...coverage, state: 'unknown', reason: 'kill_coverage_incomplete' } : coverage;
      const needs = [need(activation, outcome, { kind: 'kill', op: 'coverage', key, window })];
      if (terminal.state !== 'known') needs.push(need(activation, terminal, { kind: 'game.terminal', key: { kind: 'rules' } }));
      return { effects: [], needs };
    }
    effects.push(note(activation, 'no-kills', { refs: [...coverage.refs, ...(terminal.state === 'known' ? terminal.refs : [])],
      label: { key: 'noKills' } }));
    return { effects, needs: [] };
  },
  // 成就：沿归档的有效真击杀与原有限窗口，三名指定目标必须分别存在。
  achievements: {
    definitions: [{ id: 'jungle_king_wolf', title: '丛林之王',
      description: '白狼在同一局真正击杀全部 3 个指定目标。', order: 12 }],
    forUse({ snapshot, results, instance, data, state, ownerName, helpers }) {
      const targets = data.targetIds ?? [];
      if (targets.length !== 3 || new Set(targets).size !== 3 || targets.includes(instance.subject)) return [];
      const fromRound = state.effectStartRound ?? 1;
      const finalRound = helpers.readers.finishedGameRoundFor(snapshot) ?? 100;
      const kills = new Set(helpers.combatEvents.filter(event => event.lethal !== false &&
        event.killerId === instance.subject && event.gameRound >= fromRound && event.gameRound <= finalRound)
        .map(event => event.victimId));
      return targets.every(id => results.has(id) && kills.has(id)) ? [{ name: ownerName, id: 'jungle_king_wolf' }] : [];
    },
  },
  // 文案与演示：保留既有提示模板，不新增专属演示或虚构说明。
  present: { catalogKey: 'wolf', formKey: 'wolf_declaration', texts: {
    kill: ({ gameRound, targetId }) => `狩猎：第${gameRound}回合真正击杀${targetId}`,
    death: ({ gameRound, targetId }) => `狩猎：第${gameRound}回合被${targetId}真正击杀`,
    boundSelf: '狩猎：预先指定的目标后来成为共生者，仅忽略该目标',
    noKills: '狩猎：完整证据中没有已选目标相关的真正击杀',
    outsideWindow: '狩猎：真击杀不在本次能力有效窗口内',
  } },
  demo: {
    opening: { order: 7 },
    declarations({ others }) {
      // 逐一尝试三人组合，保留原候选顺序以避开受保护的目标。
      const triples = [];
      for (let a = 0; a < others.length; a++) {
        for (let b = a + 1; b < others.length; b++) {
          for (let c = b + 1; c < others.length; c++) triples.push({ targetIds: [others[a], others[b], others[c]] });
        }
      }
      return triples;
    },
    plans(ctx) {
      if (ctx.purpose !== 'report') return null;
      const { room, request, start, others, choose, helpers } = ctx;
      if (helpers.endedRound != null || helpers.unresolvedSkills
        || room.current.records?.draft?.godAnimalKey && !room.current.god?.boundPlayerId
        || factRecordRows(room, 'combatClaims').map(factInput).some(report => report.skillRequestId === request.id)
        || helpers.marked(`combat:${request.id}`)) return null;
      // 待确认的致死报告已占用同一死亡；只狩猎尚未被占用的声明目标。
      const lethal = [...factRecordRows(room, 'combatEvents').map(factInput).filter(event => event.lethal !== false),
        ...factRecordRows(room, 'combatClaims').filter(record => factReviewState(record) === 'pending')
          .map(factInput).filter(report => report.lethal !== false)];
      const victimId = choose((request.payload.targetIds ?? []).filter(id => id !== request.playerId
        && !lethal.some(event => event.victimId === id)));
      if (!victimId) return null;
      const existing = lethal.find(event => event.victimId === victimId);
      const killerId = existing?.killerId ?? (victimId === request.playerId ? choose(others) : request.playerId);
      const gameRound = existing?.gameRound ?? Math.max(10, start, helpers.latestBoardRound());
      if (gameRound < start || helpers.deathRoundOf(killerId) != null
        && helpers.deathRoundOf(killerId) < gameRound) return null;
      const alivePlayerIds = existing?.alivePlayerIds ?? room.roster.players.filter(player => player.id !== victimId
        && !lethal.some(event => event.victimId === player.id && event.gameRound <= gameRound)
        && (helpers.deathRoundOf(player.id) == null || helpers.deathRoundOf(player.id) > gameRound))
        .map(player => player.id);
      return [{ actor: 'owner', marker: `combat:${request.id}`, payload: { type: 'record_combat', skillRequestId: request.id,
        killerId, victimId, gameRound, damage: existing?.damage ?? 15, lethal: true,
        ...(!helpers.isPlacementDeath(victimId, gameRound) ? { alivePlayerIds } : {}) } }];
    },
  },
});
