import { active } from '#server/engine/rules/facts/support/common.mjs';
import { factRecordRows, factInput, factReviewState } from '#server/engine/rules/shared/fact-records.mjs';
/** 狗：战斗开始时可被击杀而真实存活，每回合最多获得一次苟活分。
 * 资格、回合与覆盖须有实际观察，幽灵或冰箱不能用最终名次替代核实。
 * 依据：图鉴「苟活加分」、现行 v2 事实规则；最后确认：2026-11-11（仅整理，不改分）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { intersect, until, isEmpty } from '#server/engine/rules/shared/windows.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';

// 图鉴：原执行后公开文字与照片信息逐字段搬入。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 27, name: '狗', emoji: '🐕', title: '绝境求生', status: '新角色', skill: '苟活加分', effect: '濒死存活，额外 +1',
  brief: '处于可被击杀状态却存活过一场战斗，+1 分。', when: '进入对局自动生效',
  rules: '进入对局自动生效。在一场战斗开始时已处于可被击杀状态，却在战斗结束后存活，结算时 +1 分；每回合最多计一次。',
  note: '局中登记可被击杀状态与战斗结果，由裁判核对；仅真实存活的战斗计入。', position: '能活一回合，就是一分。',
  interactions: [
    "复制或共生取得苟活加分时，实际主体仍是存活者本人，每场战斗只计一次。",
    "可被击杀状态、战斗回合与存活事实须由裁判登记，不以最终名次推定。"
  ],
  changedVersion: '1013',
  photo: { id: 27, src: 'assets/animal-photos/dog.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Dog_portrait.jpg', author: 'Owlf',
    license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', position: '50% 45%',
    detailPosition: '50% 10%' },
};

// 参数：每个达标回合的动物技能分，去重范围仍为同一游戏回合。
const params = {
  // 每回合真实可被击杀而存活的奖励，单位：分/回合。
  reward: 1,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
  properties: { reward: { type: 'number', minimum: 0 } } };

// 声明：进入对局自动生效，不接收主动技能申请。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
  crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：完整生还观察限定资格，终局和死亡共同限定能力核对窗口。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 战斗开始可被击杀、实际存活、无冰箱与幽灵身份等资格。
  'survival.killable',
  // 真实或推导终局，限制后续不再计入的回合。
  'game.terminal',
  // 技能主体实际出局回合，限制生还得分窗口。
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
      survived: { type: 'boolean', title: '实际存活' }, hasIceBlock: { type: 'boolean', title: '寒冰屏障' },
      ghost: { type: 'boolean', title: '幽灵标记' } } },
    validate(fields) { return { ...fields, metric: 'survival' }; }},
  { id: 'survival-fact', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'survival.killable' },
  { id: 'survival-coverage', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'kill.coverage', metric: 'survival' },
];

// 计分：先确定终点，再筛选实际资格，同回合合并证据后只给一次奖励。
const refsOf = refs => [...new Map(refs.map(ref => [canonicalText(ref), ref])).entries()]
  .sort(([a], [b]) => a.localeCompare(b)).map(([, ref]) => ref);
export default defineAnimal({
  key: 'dog', status: 'released', archetype: 'passiveTrigger', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  suppression: { observations: [{ kind: 'survival.killable', subjectField: 'playerId' }] },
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
      // Preserve the existing v2 rule: ghost battles remain auditable facts,
      // but do not qualify for 苟活加分.
      if (value.ghost === true) continue;
      let triggered;
      if (value.hasIceBlock === true || value.survived === false || value.killable === false) triggered = false;
      else if (value.killable === true && value.survived === true && value.hasIceBlock === false) triggered = true;
      else {
        needs.push(need(activation, { ...item, state: 'unknown', value: null, reason: 'survival_observation_incomplete' },
          { kind: 'survival.killable', op: 'list', window, key }));
        continue;
      }
      if (!triggered) continue;
      const gameRound = item.value.gameRound, previous = grouped.get(gameRound);
      grouped.set(gameRound, { ...item, refs: refsOf([...(previous?.refs ?? []), ...item.refs]) });
    }
    const effects = [...grouped.entries()].map(([gameRound, item]) => score(activation, 'survival', subject, ctx.params.reward,
      { discriminator: { playerId: subject, gameRound }, round: gameRound,
        refs: refsOf([...item.refs, ...endpointRefs]), label: { key: 'survived', args: { gameRound, reward: ctx.params.reward } } }));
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
          opponentId: choose(others), gameRound, killable: true, survived: true, hasIceBlock: false } }];
      }
      if (ctx.purpose === 'passive-report') {
        if (factRecordRows(room, 'battleClaims').map(factInput).some(report => report.playerId === source.playerId
          && report.metric === 'survival')) return null;
        const earliest = [...helpers.deathRounds()].sort((a, b) => a - b)[0];
        const gameRound = Math.max(6, earliest == null ? 6 : earliest - 1);
        if (helpers.endedRound != null && gameRound > helpers.endedRound) return null;
        return [{ actor: 'owner', payload: { type: 'record_skill_battle', playerId: source.playerId,
          opponentId: choose(room.roster.players.filter(player => player.id !== source.playerId).map(player => player.id)),
          gameRound, killable: true, survived: true, hasIceBlock: false } }];
      }
      return null;
    },
  },
});
