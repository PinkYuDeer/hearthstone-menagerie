import { active } from '#server/engine/rules/facts/support/common.mjs';
import { factRecordRows, factInput, factReviewState } from '#server/engine/rules/shared/fact-records.mjs';
/** 狗：战斗开始时可被击杀、生命加护甲不超过门槛而真实存活，每回合最多获得一次苟活分；招募阶段每失去一次门槛扣分。
 * 资格、回合与覆盖须有实际观察，尸体或冰箱不能用最终名次替代核实。
 * 依据：图鉴「苟活加分」、主站规则 1107（议题 35be5f2f 与 5e05824f 的回合伤害上限）；最后确认：2026-11-21。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { intersect, until, isEmpty } from '#server/engine/rules/shared/windows.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';

// 图鉴：原执行后公开文字与照片信息逐字段搬入。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 27, name: '狗', emoji: '🐕', title: '绝境求生', status: '已调整', skill: '苟活加分', effect: '残血存活 +1，失门槛 −1',
  brief: '生命+护甲不超过 15 且可被击杀时存活过一场战斗 +1；招募阶段失去门槛每次 −1。', when: '进入对局自动生效',
  rules: '进入对局自动生效。在一场战斗开始时处于可被击杀状态，且生命与护甲之和不超过 15，同时不超过当回合酒馆伤害上限'
    + '（第 1–3 回合 5、第 4–7 回合 10、第 8 回合起 15，进入前四后取消），战斗结束后存活，结算时 +1 分；每回合最多计一次。'
    + '招募阶段内，狗因一次叠甲或寒冰屏障（免死饰品或法术使其不可被击杀）从满足加分条件变为不满足，每次 −1 分；按动作计，同一回合可多次。',
  note: '局中登记战斗开始时的生命+护甲与战斗结果，以及招募阶段失去门槛的每次动作，由裁判核对；仅真实存活的战斗计入加分。',
  position: '能活一回合，就是一分；别把自己养得太肥。',
  interactions: [
    "复制或共生取得苟活加分时，实际主体仍是存活者本人，每场战斗只计一次；门槛扣分同样记在实际主体。",
    "不能叠甲时，狗仍可能因寒冰屏障失去门槛并扣分。",
    "可被击杀状态、生命+护甲、战斗回合与存活事实须由裁判登记，不以最终名次推定。"
  ],
  changedVersion: '1107',
  photo: { id: 27, src: 'assets/animal-photos/dog.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Dog_portrait.jpg', author: 'Owlf',
    license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', position: '50% 45%' },
};

// 参数：每个达标回合的动物技能分，去重范围仍为同一游戏回合；门槛与酒馆伤害上限按主站 1107。
const params = {
  // 每回合真实可被击杀而存活的奖励，单位：分/回合。
  reward: 1,
  // 招募阶段每失去一次门槛的扣分，单位：分/次。
  penalty: 1,
  // 开战时生命与护甲之和的上限，单位：点。
  healthArmorLimit: 15,
  // 酒馆伤害上限：自 fromRound 回合起为 cap 点。
  damageCaps: [{ fromRound: 1, cap: 5 }, { fromRound: 4, cap: 10 }, { fromRound: 8, cap: 15 }],
  // 存活人数不超过此数（进入前四）后伤害上限取消，单位：人。
  capLiftedAlive: 4,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
  properties: { reward: { type: 'number', minimum: 0 }, penalty: { type: 'number', minimum: 0 },
    healthArmorLimit: { type: 'integer', minimum: 1 }, capLiftedAlive: { type: 'integer', minimum: 1 },
    damageCaps: { type: 'array', minItems: 1, items: { type: 'object', required: ['fromRound', 'cap'], additionalProperties: false,
      properties: { fromRound: { type: 'integer', minimum: 1 }, cap: { type: 'integer', minimum: 1 } } } } } };

// 声明：进入对局自动生效，不接收主动技能申请。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
  crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：完整生还观察限定资格，终局和死亡共同限定能力核对窗口。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 战斗开始可被击杀、生命加护甲、实际存活、无冰箱与尸体身份等资格。
  'survival.killable',
  // 招募阶段一次叠甲或寒冰屏障使门槛丢失，每次一条。
  'survival.thresholdLoss',
  // 真实或推导终局，限制后续不再计入的回合。
  'game.terminal',
  // 技能主体实际出局回合限制生还得分窗口；全员出局回合判断是否已进入前四。
  'eliminationRound',
];

// 交互：每回合奖励是普通动物技能分，复制和共生各自核对实际主体。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
  armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：真实战报与通用裁判事实共同供资格核对，不新增审批行为。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'survival-battle', kind: 'battle-record', actors: ['owner', 'judge'], phases: ['playing', 'postgame'],
    command: 'record_skill_battle', factKind: 'survival.killable', metric: 'survival',
    schema: { type: 'object', required: ['opponentId', 'killable', 'survived'], properties: {
      opponentId: { type: 'string' }, killable: { type: 'boolean', title: '可被击杀' },
      healthArmor: { type: 'integer', minimum: 1, maximum: 1000, title: '战斗开始时生命与护甲之和（进入前四后必填）' },
      survived: { type: 'boolean', title: '实际存活' }, hasIceBlock: { type: 'boolean', title: '寒冰屏障' },
      corpse: { type: 'boolean', title: '打尸体（对手已出局）' } } },
    validate(fields) { return { ...fields, metric: 'survival' }; }},
  { id: 'survival-fact', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'survival.killable' },
  { id: 'survival-coverage', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'kill.coverage', metric: 'survival' },
  { id: 'threshold-loss', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'survival.thresholdLoss' },
];

// 门槛：生命加护甲不超过上限与当回合伤害上限；已确认至少 4 人在本回合之前出局（进入前四）时伤害上限取消，只数已知的出局。
function threshold(ctx, gameRound) {
  const out = ctx.players.map(player => ctx.timeline.eliminationRound(player.id))
    .filter(row => row.state === 'known' && row.value < gameRound);
  if (ctx.players.length - out.length <= ctx.params.capLiftedAlive)
    return { limit: ctx.params.healthArmorLimit, lifted: true, refs: out.flatMap(row => row.refs) };
  const cap = ctx.params.damageCaps.findLast(row => row.fromRound <= gameRound)?.cap ?? ctx.params.healthArmorLimit;
  return { limit: Math.min(ctx.params.healthArmorLimit, cap), lifted: false, refs: [] };
}

// 计分：先确定终点，再筛选实际资格，同回合合并证据后只给一次奖励。
const refsOf = refs => [...new Map(refs.map(ref => [canonicalText(ref), ref])).entries()]
  .sort(([a], [b]) => a.localeCompare(b)).map(([, ref]) => ref);
export default defineAnimal({
  key: 'dog', status: 'released', archetype: 'passiveTrigger', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  suppression: { observations: [{ kind: 'survival.killable', subjectField: 'playerId' },
    { kind: 'survival.thresholdLoss', subjectField: 'playerId' }] },
  emit(activation, ctx) {
    const subject = activation.instance.subject, terminal = ctx.timeline.finalRound(), death = ctx.timeline.eliminationRound(subject);
    const endpoints = [[terminal, 'game.terminal', { kind: 'rules' }], [death, 'eliminationRound', { playerId: subject }]];
    const ends = endpoints.filter(([row]) => row.state === 'known').map(([row]) => row.value);
    const window = ends.length ? intersect(activation.window, until(Math.min(...ends))) : activation.window;
    const endpointRefs = refsOf(endpoints.filter(([row]) => row.state === 'known').flatMap(([row]) => row.refs));
    if (isEmpty(window)) return { effects: [note(activation, 'inactive', { refs: endpointRefs,
      label: { key: 'outsideWindow' } })], needs: [] };
    const needs = endpoints.filter(([row]) => row.state === 'conflict' || !ends.length)
      .map(([row, kind, key]) => need(activation, row, { kind, key }));
    if (endpoints.some(([row]) => row.state === 'conflict')) return { effects: [], needs };
    const key = { playerId: subject }, observed = ctx.facts.observe('survival.killable', window, key), grouped = new Map();
    for (const item of observed.items) {
      if (item.state !== 'known') { needs.push(need(activation, item,
        { kind: 'survival.killable', op: 'list', window, key }));
        continue;
      }
      const value = item.value;
      // Preserve the existing rule: corpse battles remain auditable facts,
      // but do not qualify for 苟活加分.
      if (value.corpse === true) continue;
      let triggered;
      if (value.hasIceBlock === true || value.survived === false || value.killable === false) triggered = false;
      else if (value.killable === true && value.survived === true && value.hasIceBlock === false) triggered = true;
      else {
        needs.push(need(activation, { ...item, state: 'unknown', value: null, reason: 'survival_observation_incomplete' },
          { kind: 'survival.killable', op: 'list', window, key }));
        continue;
      }
      if (!triggered) continue;
      // “可被击杀”已计入当回合伤害上限；进入前四后上限取消，生命加护甲须另外核实不超过 15。
      const gameRound = item.value.gameRound, gate = threshold(ctx, gameRound), healthArmor = value.healthArmor ?? null;
      if (healthArmor == null && gate.lifted) {
        needs.push(need(activation, { ...item, state: 'unknown', value: null, reason: 'survival_health_armor_missing' },
          { kind: 'survival.killable', op: 'list', window, key }));
        continue;
      }
      if (healthArmor != null && healthArmor > gate.limit) continue;
      const previous = grouped.get(gameRound);
      grouped.set(gameRound, { ...item, refs: refsOf([...(previous?.refs ?? []), ...item.refs, ...gate.refs]) });
    }
    const effects = [...grouped.entries()].map(([gameRound, item]) => score(activation, 'survival', subject, ctx.params.reward,
      { discriminator: { playerId: subject, gameRound }, round: gameRound,
        refs: refsOf([...item.refs, ...endpointRefs]), label: { key: 'survived', args: { gameRound, reward: ctx.params.reward } } }));
    // 招募阶段失去门槛：按登记的每次动作扣分，同回合可多次；伴侣观察不到，没有登记即没有发生。
    const losses = ctx.facts.observe('survival.thresholdLoss', window, key);
    for (const item of losses.items) {
      if (item.state !== 'known') { needs.push(need(activation, item,
        { kind: 'survival.thresholdLoss', op: 'list', window, key }));
        continue;
      }
      const { gameRound, occurrence, cause } = item.value;
      effects.push(score(activation, 'thresholdLoss', subject, -ctx.params.penalty,
        { discriminator: { playerId: subject, gameRound, occurrence }, round: gameRound, refs: refsOf([...item.refs, ...endpointRefs]),
          label: { key: 'thresholdLost', args: { gameRound, cause, penalty: ctx.params.penalty } } }));
    }
    const coverage = ctx.facts.coverage('survival.killable', window, key);
    if (coverage.state !== 'known') needs.push(need(activation, coverage,
      { kind: 'survival.killable', op: 'coverage', window, key }));
    if (!effects.length && !needs.length) effects.push(note(activation, 'no-trigger', {
      refs: refsOf([...observed.refs, ...endpointRefs, ...coverage.refs]), label: { key: 'noTrigger' } }));
    return { effects, needs };
  },
  // 成就：原批准生还记录与正分 trace 逐回合连接，无冰箱且连续两回合才成立。
  achievements: {
    definitions: [{ id: 'comeback_dog', title: '逆转乾坤',
      description: '狗连续至少两个回合获得苟活加分，并最终夺冠。', order: 21 }],
    forUse({ round, declaration, instance, review, result, trace, fromRound, finalRound, ownerName, helpers }) {
      if (result.rank !== 1) return [];
      const { combatEvents, positive } = helpers;
      const requestId = declaration?.id ?? review?.id ?? instance.instanceId;
      const reports = factRecordRows({ current: round }, 'battleClaims').filter(active)
        .filter(record => factReviewState(record) === 'approved').map(factInput)
        .filter(report => report.skillRequestId === requestId);
      const events = combatEvents.filter(event => event.victimId === instance.subject);
      const iceBlockRounds = new Set([...reports, ...events].filter(fact => fact.hasIceBlock === true)
        .map(fact => Number(fact.gameRound)));
      const approvedSurvival = (report, entry) => report.playerId === instance.subject && report.gameRound === entry.effectRound
        && report.killable === true && report.survived === true;
      const survivedRounds = new Set(trace.filter(entry => positive(entry.delta) && !entry.immune
        && Number.isInteger(entry.effectRound) && entry.effectRound >= fromRound && entry.effectRound <= finalRound
        && !iceBlockRounds.has(entry.effectRound) && /^(?:上帝共生 · )?狗·苟活加分：第 /.test(entry.label ?? '')
        && (entry.battleReportId ? reports.some(report => report.id === entry.battleReportId && approvedSurvival(report, entry))
          : reports.some(report => approvedSurvival(report, entry)) || events.some(event => event.gameRound === entry.effectRound
            && event.lethal === false && (event.killable === true || event.survivedKillable === true || event.couldBeKilled === true))))
        .map(entry => entry.effectRound));
      return [...survivedRounds].some(gameRound => survivedRounds.has(gameRound + 1)) && ownerName
        ? [{ name: ownerName, id: 'comeback_dog' }] : [];
    },
  },
  // 文案与演示：原有生还、无触发和窗口外提示，不虚构专属教程。
  present: { catalogKey: 'dog', formKey: null, texts: {
    survived: ({ gameRound, reward }) => `苟活加分：第${gameRound}回合开战时可被击杀且实际存活，+${reward}`,
    thresholdLost: ({ gameRound, cause, penalty }) =>
      `苟活门槛：第${gameRound}回合招募阶段因${cause === 'ice_block' ? '寒冰屏障' : '叠甲'}从满足加分条件变为不满足，−${penalty}`,
    noTrigger: '苟活加分：完整证据确认没有符合条件的存活回合', outsideWindow: '苟活加分：不在能力生效窗口内',
  } },
  demo: {
    opening: { planPriority: -1 },
    plans(ctx) {
      const { room, source, request, start, others, choose, helpers } = ctx;
      if (ctx.purpose === 'report') {
        if (factRecordRows(room, 'battleClaims').map(factInput).some(report => report.skillRequestId === request.id)) return null;
        const gameRound = Math.max(6, start);
        if (helpers.endedRound != null && gameRound > helpers.endedRound) return null;
        return [{ actor: 'owner', payload: { type: 'record_skill_battle', skillRequestId: request.id,
          opponentId: choose(others), gameRound, killable: true, survived: true, hasIceBlock: false, healthArmor: 5 } }];
      }
      if (ctx.purpose === 'passive-report') {
        if (factRecordRows(room, 'battleClaims').map(factInput).some(report => report.playerId === source.playerId
          && report.metric === 'survival')) return null;
        const earliest = [...helpers.deathRounds()].sort((a, b) => a - b)[0];
        const gameRound = Math.max(6, earliest == null ? 6 : earliest - 1);
        if (helpers.endedRound != null && gameRound > helpers.endedRound) return null;
        return [{ actor: 'owner', payload: { type: 'record_skill_battle', playerId: source.playerId,
          opponentId: choose(room.roster.players.filter(player => player.id !== source.playerId).map(player => player.id)),
          gameRound, killable: true, survived: true, hasIceBlock: false, healthArmor: 5 } }];
      }
      return null;
    },
  },
});
