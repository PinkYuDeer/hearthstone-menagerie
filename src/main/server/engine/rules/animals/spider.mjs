import { factRecordRows, factInput, factReviewState } from '#server/engine/rules/shared/fact-records.mjs';
/** 蜘蛛：赛前投毒一名玩家；自己真正击杀目标加一分，其他人真正击杀目标则该击杀者减二分。
 * 依据：图鉴「投毒」与已确认真实击杀、空窗口规则；最后确认：2026-11-11（结构整理，分数不变）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { intersect, until, isEmpty } from '#server/engine/rules/kernel/windows.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { combatReviewObligation } from '#server/engine/rules/shared/postgame-obligations.mjs';

// 图鉴：完整保留原公开字段及照片署名、许可与取景位置。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  "id": 18,
  "name": "蜘蛛",
  "title": "地下狠角色",
  "status": "",
  "skill": "投毒",
  "effect": "下毒目标，谁杀谁掉分",
  "brief": "给一人下毒，亲自击杀得分，其他人击杀扣分。",
  "when": "赛前申报",
  "rules": "赛前指定一名玩家投毒。其他选手真正击杀该目标时，击杀者 −2 分；自己亲自击杀该目标则额外 +1 分，不扣 2 分。普通战斗伤害不触发。",
  "note": "局后技能阶段登记目标被谁击杀；未触发也需登记，裁判确认后进入结算。",
  "position": "炉石女巫 + 猎人。",
  "interactions": [
    "复制取得投毒时，以复制者为主体，仍需单独登记确认；投毒目标受免疫保护时不产生投毒计分，实际积分接收者的技能分另按其免疫处理。",
    "反弹只反转实际积分接收者的 −2 分或 +1 分，不改写投毒目标或真实击杀事实。"
  ],
  "changedVersion": "1007",
  "photo": {
    "id": 18,
    "src": "assets/animal-photos/spider.webp",
    "source": "https://commons.wikimedia.org/wiki/File:Phidippus_regius_-_51304253710.jpg",
    "author": "spidereyes2020",
    "license": "CC0",
    "licenseUrl": "http://creativecommons.org/publicdomain/zero/1.0/deed.en",
    "position": "50% 50%"
  }
};

// 参数：每项沿用图鉴原值，人数与积分分别注明单位。
const params = {
  // 每次声明的投毒目标数量，单位：人。
  targetCount: 1,
  // 主体亲自真正击杀目标的奖励，单位：分。
  selfKillReward: 1,
  // 其他击杀者真正击杀目标的惩罚，单位：分。
  otherKillerPenalty: -2,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { targetCount: { type: 'integer', minimum: 1 }, selfKillReward: { type: 'number', minimum: 0 },
      otherKillerPenalty: { type: 'number', maximum: 0 } } };

// 声明：赛前指定一名本房间玩家，可以选自己；复制来源另行声明。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: params.targetCount, allowSelf: true, directed: true, field: 'targetId' },
    schema: { type: 'object', required: ['targetId'], additionalProperties: false,
      properties: { targetId: { type: 'string', minLength: 1, title: '投毒目标',
        description: '选择一名本房间选手作为投毒目标，可以选择自己。', placeholder: '请选择投毒的选手' } } } };

// 事实：目标真实死亡、击杀归属与有限窗口分别取证，缺证继续等待。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 真实击杀与有限范围证明，用于核对目标是否真正死亡。
  'kill',
  // 目标死亡的唯一实际击杀归属，决定积分接收者。
  'kill.cause',
  // 真实终局回合，限定投毒及局后核对窗口。
  'game.terminal',
  // 目标真实淘汰回合，关闭窗口并识别能力生效前已出局。
  'eliminationRound',
];

// 交互：目标保护与实际积分接收者的免疫、反弹分别保留，复制和共生只改变主体与窗口。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：只声明已有真实命令入口，不生成审批或补造完成回执。
const killParticipant = selected => selected.use.payload.targetId;
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declare', kind: 'declaration', actors: ['owner'], phases: ['pregame'],
    command: 'request_skill', schema: declare.schema },
  { id: 'god-declare', kind: 'declaration', actors: ['judge'], phases: ['pregame'],
    command: 'request_god_skill', schema: declare.schema },
  { id: 'combat', kind: 'battle-record', actors: ['owner', 'judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_combat', factKind: 'kill',
    form: ({ selected }) => ({ type: 'object', properties: { victimId: { type: 'string', enum: [killParticipant(selected)] } } }),
    validate(fields, { selected, fail }) {
      if (fields.victimId !== killParticipant(selected)) fail('投毒只能登记投毒目标被击杀');
      return fields;
    }},
  { id: 'combat-review', kind: 'review', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'resolve_combat_report', factKind: 'kill' },
  { id: 'terminal', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'game.terminal' },
  { id: 'elimination', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'eliminationRound' },
  { id: 'kill-coverage', kind: 'review', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'review_combat_coverage', factKind: 'kill', metric: 'kills' },
  { id: 'postgame-submit', kind: 'review', actors: ['owner', 'judge'], phases: ['postgame', 'settlement'],
    command: 'submit_postgame_combat_check', factKind: 'kill', metric: 'kills' },
  { id: 'postgame-resolve', kind: 'review', actors: ['judge'], phases: ['postgame', 'settlement'],
    command: 'resolve_postgame_combat_check', factKind: 'kill', metric: 'kills' },
];

// 计分：先收集目标真实死亡范围，再按唯一击杀归属发分，最后核对无触发证据。
function collect(activation, ctx) {
  const targetId = activation.use.payload.targetId, terminal = ctx.timeline.finalRound(), death = ctx.timeline.eliminationRound(targetId);
  if (typeof targetId !== 'string' || !ctx.players.some(player => player.id === targetId))
    throw new TypeError('Spider requires one room target');
  // 「目标真正被击杀」：窗口以目标死亡或终局关闭，不随施法者死亡结束。
  const endpoints = [terminal, death].filter(row => row.state === 'known');
  const window = endpoints.length ? intersect(activation.window, until(Math.min(...endpoints.map(row => row.value)))) : activation.window;
  const key = { victimId: targetId }, observed = ctx.facts.observe('kill.cause', window, key);
  const needs = observed.items.filter(row => row.state !== 'known').map(row => need(activation, row,
    { kind: 'kill.cause', op: 'list', window, key }));
  if (terminal.state === 'conflict') needs.push(need(activation, terminal, { kind: 'game.terminal', key: { kind: 'rules' } }));
  const deathNeeds = death.state === 'conflict' ? [need(activation, death, { kind: 'eliminationRound', key: { playerId: targetId } })] : [];
  return { targetId, terminal, death, window, observed, needs, deathNeeds, endpointKnown: endpoints.length > 0,
    event: observed.items.find(row => row.state === 'known')?.value };
}
function coverageRequest(activation, state) {
  const needs = [...state.needs, ...state.deathNeeds];
  return { slot: 'kills', factKind: 'kill', metric: 'kills', subjectId: state.targetId,
    key: { playerId: state.targetId, metric: 'kills' }, window: state.window, noTrigger: !state.event,
    ready: state.endpointKnown && !needs.length && !isEmpty(state.window),
    refs: [...state.observed.refs, ...[state.terminal, state.death].filter(row => row.state === 'known').flatMap(row => row.refs)], needs };
}

export default defineAnimal({
  key: 'spider', status: 'released', archetype: 'declaredScore', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  records: {
    reviewInputs(room, use, { content } = {}) {
      return { killKey: { victimId: use?.payload.targetId }, targetId: content?.targetId };
    },
  },
  coverageRequests(activation, ctx) {
    const state = collect(activation, ctx);
    return isEmpty(state.window) ? [] : [coverageRequest(activation, state)];
  },
  execution: { obligations(activation, ctx) {
    const state = collect(activation, ctx);
    // An already eliminated target has no kills inside this ability's lifetime.
    if (state.death.state === 'known' && state.death.value < activation.window.from) return [];
    return [combatReviewObligation(activation, ctx, { targetId: state.targetId, window: state.window,
      terminal: state.terminal.value, death: state.death.value,
      review: { triggerEvents: state.observed.items.filter(row => row.state === 'known').map(row => row.value),
        pending: { victimId: state.targetId } },
      observations: state.observed.items.map(row => ({ state: row.state, value: row.value })) })];
  } },
  emit(activation, ctx) {
    const state = collect(activation, ctx), { targetId, terminal, death, window, event } = state;
    if (state.needs.length) return { effects: [], needs: state.needs };
    if (event) {
      const protection = ctx.interactions.targetProtection(targetId, event.gameRound);
      if (protection.state !== 'known') return { effects: [], needs: [need(activation, protection,
        { kind: 'target.protection', key: { playerId: targetId, gameRound: event.gameRound } })] };
      // 「亲自击杀 +1，否则击杀者 −2」：先检查目标保护，再按实际击杀者发分。
      const ownKill = event.killerId === activation.instance.subject;
      const options = { discriminator: event.id, round: event.gameRound,
        refs: [...state.observed.refs, ...protection.refs, ...(terminal.state === 'known' ? terminal.refs : [])],
        label: { key: protection.value ? 'protected' : ownKill ? 'ownKill' : 'otherKill',
          args: { gameRound: event.gameRound, targetId } } };
      return { effects: [protection.value ? note(activation, 'protected', options) : score(activation, 'poison', event.killerId,
        ownKill ? ctx.params.selfKillReward : ctx.params.otherKillerPenalty, options)], needs: [] };
    }
    if (state.deathNeeds.length) return { effects: [], needs: state.deathNeeds };
    if (death.state === 'known' && death.value < activation.window.from) return { effects: [note(activation,
      'dead-before-grant', { refs: death.refs, label: { key: 'deadBeforeGrant' } })], needs: [] };
    // 「未触发也需核对」：只接受目标有限窗口的完整证据，不用缺证猜零分。
    const key = coverageRequest(activation, state).key, coverage = ctx.facts.coverage('kill', window, key);
    if (coverage.state !== 'known') {
      const needs = [need(activation, coverage, { kind: 'kill', op: 'coverage', window, key })];
      if (terminal.state !== 'known') needs.push(need(activation, terminal, { kind: 'game.terminal', key: { kind: 'rules' } }));
      return { effects: [], needs };
    }
    return { effects: [note(activation, 'no-kills', { refs: [...coverage.refs, ...(terminal.state === 'known' ? terminal.refs : [])],
      label: { key: 'noKills' } })], needs: [] };
  },
  // 文案与演示：保留原有提示模板，不虚构专属教程或演示步骤。
  present: { catalogKey: 'spider', formKey: 'spider_declaration', texts: {
    ownKill: ({ gameRound, targetId }) => `投毒：第${gameRound}回合亲手真正击杀${targetId}`,
    otherKill: ({ gameRound, targetId }) => `投毒：第${gameRound}回合真正击杀${targetId}`,
    protected: ({ gameRound, targetId }) => `投毒：第${gameRound}回合目标${targetId}受到保护，击杀事实仍保留`,
    noKills: '投毒：完整证据确认没有目标相关的真正击杀', deadBeforeGrant: '投毒：目标在能力生效前已真正淘汰',
  } },
  demo: {
    declarations({ others }) { return others.map(targetId => ({ targetId })); },
    plans(ctx) {
      if (ctx.purpose !== 'report') return null;
      const { room, request, start, others, choose, helpers } = ctx;
      if (helpers.endedRound != null || helpers.unresolvedSkills
        || room.current.records?.draft?.godAnimalKey && !room.current.god?.boundPlayerId
        || factRecordRows(room, 'combatClaims').map(factInput).some(report => report.skillRequestId === request.id)
        || helpers.marked(`combat:${request.id}`)) return null;
      // 可以见证已有的同一死亡，但不得为同一目标另造击杀归属。
      const lethal = [...factRecordRows(room, 'combatEvents').map(factInput).filter(event => event.lethal !== false),
        ...factRecordRows(room, 'combatClaims').filter(record => factReviewState(record) === 'pending')
          .map(factInput).filter(report => report.lethal !== false)];
      const victimId = request.payload.targetId;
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
