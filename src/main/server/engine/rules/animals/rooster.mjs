import { factRecordRows, factInput, factReviewState, eliminationValues } from '#server/engine/rules/shared/fact-records.mjs';
import { declarationUses, declarationReview, declarationIsWithdrawn } from '#server/engine/rules/shared/declaration-records.mjs';
import { observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
/** 雄鸡：夺冠加文分，带甲夺冠再加武分；勇战达标每局奖励一次，首次击杀后的存活者获仁分。
 * 未夺冠时按最终名次扣信分；首次击杀、实际生命伤害、终局护甲均按真实事实核对，不补造完成。
 * 依据：图鉴「五德」、用户 D8；最后确认：2026-11-11（沿用原图鉴与已提交规则，不改计分）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { whole, until, intersect, contains } from '#server/engine/rules/shared/windows.mjs';
import { scoreAtTerminal, factEventTime } from '#server/engine/rules/shared/terminal-effect.mjs';
import { animalObligation, combatReviewObligation } from '#server/engine/rules/shared/postgame-obligations.mjs';

// 图鉴：完整保留执行后公开条目与照片原信息，不改变版本徽标或文字。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 24,
  name: '雄鸡',
  emoji: '🐓',
  title: '五德雄鸡',
  status: '新角色',
  skill: '五德',
  effect: '夺冠带甲，勇战首杀；失冠按名次扣分',
  brief: '夺冠、护甲、勇战、首杀可加分；未夺冠按名次扣分。',
  when: '进入对局自动生效',
  rules: '首戴冠者，文也；夺冠 +2 分。\n足搏距者，武也；夺冠时仍有护甲，再 +1 分。\n'
    + '临敌不惧，勇也；战斗开始时，对手生命值高于你（不含护甲），本次对其造成至少 10 点伤害，+1 分；每局限一次。\n'
    + '得食相呼，仁也；首次淘汰对手的回合结束后，仍存活的所有玩家各 +1 分（含自己）；同回合出局者不计。\n'
    + '报晓不失，信也；第 1 名不扣分；第 2–8 名扣除与名次数值相同的积分。',
  note: '进入对局自动生效，无需申请。「文」「信」按最终名次结算。局中可登记多次「勇」，每局只加一次；夺冠后局后登记「武」的有甲或无甲。「仁」须在局后技能阶段登记首次击杀与回合结束后的存活名单，未触发也需登记；由裁判确认后结算。',
  position: '一心吃鸡，成则五德加身，败则失信受罚。',
  interactions: [
    "复制取得五德时，以复制者为主体；「仁」仍须在局后单独登记确认；所有五德分数均属动物技能分，夺冠、护甲、战斗与存活条件不变。",
    "首局共生仅对窗口内触发计分；首次击杀若在第 9 回合前，不改用后一次击杀触发「仁」。"
  ],
  changedVersion: '1011',
  photo: {
    id: 24,
    src: 'assets/animal-photos/rooster.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Rooster_portrait,_France.jpg',
    author: 'Clément Bardot',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    position: '50% 42%',
  },
};

// 参数：名次、护甲与伤害保留原单位，所有奖励与惩罚均为动物技能分。
const params = {
  // 夺冠名次，单位：名次；用于文、武与信的分支判断。
  winnerRank: 1,
  // 文：夺冠奖励，单位：分。
  wenReward: 2,
  // 武：带甲夺冠的额外奖励，单位：分。
  wuReward: 1,
  // 武：终局护甲必须严格超过的下界，单位：护甲点。
  minArmor: 0,
  // 勇：单次实际伤害最低值，单位：生命点；不累计多场伤害。
  minCourageDamage: 10,
  // 勇：一次达标奖励，单位：分。
  courageReward: 1,
  // 勇：每局最多奖励次数，单位：次。
  courageLimit: 1,
  // 仁：首次击杀后每名存活接收者的奖励，单位：分/人。
  renReward: 1,
  // 信：未夺冠名次的积分系数，单位：分/名次。
  xinRankMultiplier: -1,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
  properties: { winnerRank: { type: 'integer', minimum: 1 }, wenReward: { type: 'number', minimum: 0 },
    wuReward: { type: 'number', minimum: 0 }, minArmor: { type: 'number', minimum: 0 },
    minCourageDamage: { type: 'number', minimum: 0 }, courageReward: { type: 'number', minimum: 0 },
    courageLimit: { type: 'integer', minimum: 1, maximum: 1 }, renReward: { type: 'number', minimum: 0 },
    xinRankMultiplier: { type: 'number', maximum: 0 } } };

// 声明：进入对局自动生效，不提交发动申请；事实登记与局后核对另行声明。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
  crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：分别为五德计算、能力窗口与缺证核对提供依据，不把未知当成未触发。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 文、武、信所需的真实最终名次。
  'placement.final',
  // 失冠计分时点及双方是否已经出局，单位：游戏回合。
  'eliminationRound',
  // 真实或河豚推导终局，限定勇战与局后核对的有效范围。
  'game.terminal',
  // 武：夺冠终局时的剩余护甲，单位：护甲点。
  'armor.terminal',
  // 勇：双方开场生命与该次伤害，单位：生命点。
  'battle.courage',
  // 仁：真实击杀事件与其回合，作为首次击杀核对的原始来源。
  'kill',
  // 仁：有限击杀观察范围完整性，用于缺证与无触发核对。
  'kill.coverage',
  // 仁：首个有效击杀及该回合结束后的存活名单。
  'kill.first',
];

// 交互：每笔五德分按实际接收者处理，复制与共生只改变主体和有效窗口。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
  armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：沿用现有真实命令；声明不执行审批，也不生成不存在的回执。
const killParticipant = selected => selected.playerId;
/** @type {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'concession', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_animal_input', visibility: 'judge',
    schema: { type: 'object', title: '五德 · 核对投降出局', required: ['conceded'], additionalProperties: false,
      properties: { conceded: { type: 'boolean', title: '是否投降出局' } } },
  },
  { id: 'courage', kind: 'battle-record', actors: ['owner', 'judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_skill_battle', factKind: 'battle.courage', metric: 'courage',
    schema: { type: 'object', required: ['opponentId', 'selfHealth', 'opponentHealth', 'damage'], properties: {
      opponentId: { type: 'string' }, selfHealth: { type: 'integer', minimum: 1, maximum: 1000000, title: '本人开场生命' },
      opponentHealth: { type: 'integer', minimum: 1, maximum: 1000000, title: '对手开场生命' },
      damage: { type: 'number', minimum: 0, title: '实际伤害' }, corpse: { type: 'boolean', title: '打尸体（对手已出局）' } } },
    validate(fields, { fail }) {
      if (fields.metric !== 'courage') fail('五德战斗登记须选择勇或武');
      return { ...fields, metric: 'courage' };
    }},
  { id: 'kills', kind: 'battle-record', actors: ['owner', 'judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_combat', factKind: 'kill',
    form: ({ selected }) => ({ type: 'object', properties: { killerId: { type: 'string', enum: [killParticipant(selected)] } } }),
    validate(fields, { selected, fail }) {
      if (fields.killerId !== killParticipant(selected)) fail('五德·仁只能登记主体真正击杀');
      return fields;
    }},
  { id: 'courage-coverage', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'kill.coverage', metric: 'courage' },
  { id: 'kills-coverage', kind: 'review', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'review_combat_coverage', factKind: 'kill', metric: 'kills' },
  { id: 'postgame-submit', kind: 'review', actors: ['owner', 'judge'], phases: ['postgame', 'settlement'],
    command: 'submit_postgame_combat_check', factKind: 'kill', metric: 'kills' },
  { id: 'postgame-resolve', kind: 'review', actors: ['judge'], phases: ['postgame', 'settlement'],
    command: 'resolve_postgame_combat_check', factKind: 'kill', metric: 'kills' },
  { id: 'terminal-armor', kind: 'fact-record', actors: ['judge'], phases: ['postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'armor.terminal', when: { subjectRank: 1 } },
  { id: 'armor-battle', kind: 'battle-record', actors: ['owner', 'judge'], phases: ['postgame', 'settlement'],
    command: 'record_skill_battle', factKind: 'armor.terminal', metric: 'armored_win', obligationSlot: 'armor', when: { subjectRank: 1 },
    schema: { type: 'object', required: ['armor'], properties: {
      armor: { type: 'integer', minimum: 0, maximum: 1000000, title: '终局护甲' } } },
    form: ({ terminal }) => ({ type: 'object', title: '夺冠护甲', properties: terminal?.state === 'known'
      ? { gameRound: { type: 'integer', enum: [terminal.value] } } : {} }),
    validate(fields, { rankings, terminal, fail }) {
      if (terminal?.state === 'known' && fields.gameRound !== terminal.value) fail('夺冠护甲须登记终局回合', 409);
      return { ...fields, metric: 'armored_win', armorContext: JSON.stringify([rankings?.[0] ?? null, rankings?.[1] ?? null,
        terminal?.state === 'known' ? terminal.value : null]) };
    }},
  { id: 'armor-review', kind: 'review', actors: ['judge'], phases: ['postgame', 'settlement'],
    command: 'resolve_skill_battle', factKind: 'armor.terminal', metric: 'armored_win', when: { subjectRank: 1 } },
];

// 计分：逐项实现图鉴五句话；辅助函数只整理事实、窗口和证据，不登记新事实。
const withTerminal = (refs, terminal) => [...refs, ...(terminal.state === 'known' ? terminal.refs : [])];
function coverageNeed(activation, ctx, kind, window, key) {
  const coverage = ctx.facts.coverage(kind, window, key);
  if (coverage.state === 'known' && coverage.value?.closed === true && coverage.value?.complete === true)
    return { coverage, needs: [] };
  return { coverage, needs: [need(activation, coverage.state === 'known'
    ? { ...coverage, state: 'unknown', reason: 'combat_coverage_incomplete' } : coverage,
  { kind, op: 'coverage', window, key })] };
}

function placementEffects(activation, ctx, terminal) {
  const subject = activation.instance.subject, own = ctx.placement.rankOf(subject), effects = [], needs = [];
  if (own.state !== 'known') return { effects, needs: [need(activation, own,
    { kind: 'placement.final', key: { playerId: subject } })] };
  // 「第 2–8 名扣除与名次数值相同的积分」：保留原淘汰或终局时点，第一名不进入信扣分。
  if (own.value !== ctx.params.winnerRank) {
    const death = ctx.timeline.eliminationRound(subject);
    if (death.state === 'conflict') return { effects, needs: [need(activation, death,
      { kind: 'eliminationRound', key: { playerId: subject } })] };
    const timing = death.state === 'known' ? { round: death.value, refs: death.refs, needs: [],
      eventTime: factEventTime('eliminationRound', { playerId: subject }) }
      : scoreAtTerminal(activation, terminal);
    if (!timing.needs.length && (timing.round == null || contains(activation.window, timing.round)))
      effects.push(score(activation, 'xin', subject, own.value * ctx.params.xinRankMultiplier,
        { round: timing.round, eventTime: timing.eventTime, refs: [...own.refs, ...timing.refs],
          label: { key: 'xin', args: { rank: own.value } } }));
    return { effects, needs: timing.needs };
  }
  // 「夺冠 +2 分」：文在能力窗口内的终局记分，不因缺少终局事实提前完成。
  const timing = scoreAtTerminal(activation, terminal);
  needs.push(...timing.needs);
  if (!timing.needs.length) effects.push(score(activation, 'wen', subject, ctx.params.wenReward,
    { round: timing.round, eventTime: timing.eventTime, refs: [...own.refs, ...timing.refs], label: { key: 'wen' } }));
  // 「夺冠时仍有护甲，再 +1 分」：已知护甲严格大于零且时点在窗口内才产生武分。
  const key = { playerId: subject, ...(terminal.state === 'known' ? { gameRound: terminal.value } : {}) };
  const armor = ctx.facts.get('armor.terminal', key);
  if (armor.state !== 'known') needs.push(need(activation, armor, { kind: 'armor.terminal', key }));
  else if (terminal.state === 'known' && armor.value.armor > ctx.params.minArmor
    && contains(activation.window, armor.value.gameRound))
    effects.push(score(activation, 'wu', subject, ctx.params.wuReward,
      { round: armor.value.gameRound, refs: withTerminal([...own.refs, ...armor.refs], terminal),
        label: { key: 'wu', args: { armor: armor.value.armor } } }));
  return { effects, needs };
}

function courageEffects(activation, ctx, window, terminal) {
  const subject = activation.instance.subject, key = { playerId: subject };
  const observed = ctx.facts.list('battle.courage', window, key), needs = [];
  for (const item of observed.items) if (item.state !== 'known')
    needs.push(need(activation, item, { kind: 'battle.courage', op: 'list', window, key }));
  // 「对手生命值高于你（不含护甲），本次造成至少 10 点伤害」：双方已出局后的战斗不参与。
  const qualifying = observed.items.filter(item => item.state === 'known'
    && item.value.opponentHealth > item.value.selfHealth && item.value.damage >= ctx.params.minCourageDamage)
    .filter(item => {
      const deaths = [item.value.playerId, item.value.opponentId].map(playerId => ({ playerId,
        outcome: ctx.timeline.eliminationRound(playerId) }));
      for (const row of deaths) if (row.outcome.state === 'conflict')
        needs.push(need(activation, row.outcome, { kind: 'eliminationRound', key: { playerId: row.playerId } }));
      return !deaths.some(row => row.outcome.state === 'conflict'
        || row.outcome.state === 'known' && row.outcome.value < item.value.gameRound);
    })
    .sort((a, b) => a.value.gameRound - b.value.gameRound || JSON.stringify(a.refs).localeCompare(JSON.stringify(b.refs)));
  // 「每局限一次」：一条达标事实可预览奖励，未决来源仍保留缺证，不假定核对完成。
  if (qualifying.length) return { effects: qualifying.slice(0, ctx.params.courageLimit).map(item =>
    score(activation, 'yong', subject, ctx.params.courageReward,
      { round: item.value.gameRound, refs: withTerminal(item.refs, terminal),
        label: { key: 'yong', args: { gameRound: item.value.gameRound, opponentId: item.value.opponentId } } })), needs };
  if (needs.length) return { effects: [], needs };
  const closed = coverageNeed(activation, ctx, 'battle.courage', window, key);
  return { effects: closed.needs.length ? [] : [note(activation, 'no-courage',
    { refs: [...observed.refs, ...closed.coverage.refs], label: { key: 'noCourage' } })], needs: closed.needs };
}

function renEffects(activation, ctx, terminal) {
  const subject = activation.instance.subject, key = { playerId: subject }, first = ctx.facts.get('kill.first', key);
  if (first.state !== 'known') return { effects: [], needs: [need(activation, first, { kind: 'kill.first', key })] };
  if (first.value.gameRound == null) return { effects: [], needs: [] };
  // 「首次淘汰对手」：生效前首次击杀不改用后一次击杀，不追溯已发生事件。
  if (!contains(activation.window, first.value.gameRound)) return { effects: [note(activation, 'ren-before-entry',
    { refs: first.refs, label: { key: 'renBeforeEntry' } })], needs: [] };
  // 「回合结束后仍存活的所有玩家各 +1 分」：直接采用事实层核实的名单，不另推测存活者。
  return { effects: first.value.alivePlayerIds.map(recipient => score(activation, 'ren', recipient, ctx.params.renReward,
    { round: first.value.gameRound, refs: withTerminal(first.refs, terminal),
      label: { key: 'ren', args: { gameRound: first.value.gameRound, subject } } })), needs: [] };
}

// 八面落尘只读当局归档的实际信分；不把持有身份或改写后的分值当触发证据。
function archivedForm(round, ownerId, picked, helpers) {
  const definition = helpers.definition(picked);
  if (!definition?.selection) return picked;
  const form = round.records?.draft?.abilitySelections?.[ownerId];
  return form?.animalKey === picked && form.status === 'confirmed' && form.options?.includes(form.chosenAnimalKey)
    && !(definition.selection.excludeSelf && form.chosenAnimalKey === picked) ? form.chosenAnimalKey : null;
}
const liveAwardUse = (round, use) => !!use && declarationReview({ current: round }, use)?.status === 'approved'
  && !declarationIsWithdrawn(use) && !declarationReview({ current: round }, use)?.interruption;
function dustSource(round, entry, helpers) {
  const god = entry.actorType === 'god', subject = entry.sourceId;
  const owner = god ? round.godResult?.playerId : subject;
  if (!owner || god && (round.godResult?.boundPlayerId !== subject || entry.ownerId !== owner)
    || !god && entry.ownerId != null && entry.ownerId !== owner) return null;
  const picked = god ? round.records?.draft?.godAnimalKey : round.records?.draft?.picks?.[subject];
  const ability = archivedForm(round, owner, picked, helpers);
  const provider = typeof helpers.definition(ability)?.grants === 'function';
  const owns = use => god ? use.actorType === 'god' && use.ownerId === owner && (use.playerId == null || use.playerId === subject)
    : use.actorType !== 'god' && use.playerId === subject;
  if (provider) {
    const copy = declarationUses({ current: round }).find(use => owns(use) && use.kind === 'copy'
      && declarationReview({ current: round }, use)?.status === 'approved');
    if (!liveAwardUse(round, copy) || copy.animalKey !== picked || copy.payload?.copiedAnimalKey !== 'rooster') return null;
  } else if (ability !== 'rooster') return null;
  const origin = god ? 'symbiosis' : provider ? 'copy' : 'native';
  const instanceId = `${origin}:${owner}:rooster`;
  const use = declarationUses({ current: round }).find(row => row.id === entry.requestId);
  if (entry.requestId !== `instance:${instanceId}` && (!liveAwardUse(round, use) || !owns(use)
    || use.kind === 'copy' || use.animalKey !== picked
    || provider && use.payload?.copiedAnimalKey !== 'rooster')) return null;
  // 真实结算 trace 已经过授予窗口；归档不重演或猜测共生的历史窗口。
  if (!Number.isSafeInteger(entry.effectRound) || entry.effectRound < 1) return null;
  return { owner, instanceId, useId: use?.id ?? null, god };
}
function dustConceded(room, round, source) {
  const { attemptId, gameUuid } = observationScope({ id: room.id, meta: { gameNumber: round.number }, current: round });
  const latest = (round.records?.facts?.abilityInputs ?? []).findLast(row => row.animalKey === 'rooster'
    && row.registrationId === 'concession' && row.instanceId === source.instanceId
    && (row.useId ?? null) === source.useId && row.participant == null && row.actor?.role === 'judge'
    && row.scope?.roomId === room.id && row.scope.roomRound === round.number
    && (row.scope.attemptId ?? null) === attemptId && (row.scope.gameUuid ?? null) === gameUuid
    && typeof row.payload?.conceded === 'boolean');
  return latest?.payload.conceded === true;
}
function dustAwards({ room, round, players, helpers }) {
  const awards = [];
  for (const result of round.results) {
    if (result.rank !== 8) continue;
    for (const entry of helpers.rawTrace(result)) {
      if (!helpers.traceEntryAllowed(entry) || entry.animalKey !== 'rooster'
        || entry.playerId !== result.playerId || entry.sourceId !== result.playerId
        || !/^(?:上帝共生 · )?雄鸡·五德·信：最终第 ?8 ?名(?:，|（|$)/.test(entry.label ?? '')) continue;
      const source = dustSource(round, entry, helpers);
      if (!source || dustConceded(room, round, source)) continue;
      const name = helpers.nameOf(source.god ? round.godResult.judgeName : players.get(source.owner)?.name);
      if (name && !awards.some(row => row.name === name)) awards.push({ name, id: 'eight_sided_dust' });
    }
  }
  return awards;
}

export default defineAnimal({
  key: 'rooster', status: 'released', archetype: 'passiveTrigger', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  suppression: { observations: [
    { kind: 'battle.courage', subjectField: 'playerId' }, { kind: 'kill', subjectField: 'killerId' },
  ] },
  records: {
    reviewInputs(room, use, { source }) { return { killKey: { killerId: source.subjectId } }; },
    requiredTimings(room, use, { input, host }) { return input.instance.origin === 'symbiosis' ? [host] : []; },
    renSurvivorIds(room, event, { effectiveCombatEvents, eliminationRoundFor }) {
      if (event.ingestEvidenceVersion === 2 && (!Array.isArray(event.alivePlayerIds)
          || !Number.isSafeInteger(event.ingestKillCoverageThroughRound)
          || event.ingestKillCoverageThroughRound < Number(event.gameRound))) return [];
      const rankings = room.current?.rankings ?? [];
      const victimRank = rankings.indexOf(event.victimId);
      const sourceRank = rankings.indexOf(event.killerId);
      const sourceSurvivesByRank = sourceRank < 0 || victimRank < 0 || sourceRank < victimRank;
      const candidates = event.alivePlayerIds ?? (room.roster.players ?? [])
        .filter(player => rankings.indexOf(player.id) >= 0 && rankings.indexOf(player.id) < victimRank)
        .map(player => player.id);
      const ids = new Set([...candidates, ...(sourceSurvivesByRank ? [event.killerId] : [])]);
      return [...ids].filter(id => id !== event.victimId &&
        (id !== event.killerId || sourceSurvivesByRank) &&
        (eliminationRoundFor(room, id) == null || eliminationRoundFor(room, id) > Number(event.gameRound)) &&
        !effectiveCombatEvents(room).some(death => death.lethal !== false && death.victimId === id
          && Number(death.gameRound) <= Number(event.gameRound)));
    },
  },
  coverageRequests(activation, ctx) {
    const subject = activation.instance.subject;
    const [first] = ctx.facts.observe('kill.first', whole(), { playerId: subject }).items;
    if (!first?.candidate) return [];
    return [{ slot: 'ren', metric: 'kills', factKind: 'kill', subjectId: subject,
      key: { playerId: subject, metric: 'kills' }, ...first.candidate, refs: first.refs,
      needs: first.state === 'known' ? [] : [need(activation, first, { kind: 'kill.first', key: { playerId: subject } })] }];
  },
  execution: { obligations(activation, ctx) {
    // 「仁须局后核对，未触发也需登记」：由真实观察发现待办，不用核对结果证明核对自身。
    const subject = activation.instance.subject;
    const first = ctx.facts.observe('kill.first', whole(), { playerId: subject }).items[0]
      ?? { state: 'unknown', value: null };
    const terminal = ctx.timeline.finalRound();
    const rank = ctx.placement.rankOf(subject);
    let event = null;
    if (first.state === 'known' && first.value.gameRound != null) {
      const observedKills = ctx.facts.observe('kill', whole(), { id: first.value.id });
      event = observedKills.items.find(row => row.state === 'known')?.value ?? null;
    }
    const triggerEvents = [];
    if (event && contains(activation.window, event.gameRound)) {
      triggerEvents.push({
        id: event.id,
        killerId: event.killerId,
        victimId: event.victimId,
        gameRound: event.gameRound,
        alivePlayerIds: first.value.alivePlayerIds,
      });
    }
    const review = {
      triggerEvents,
      pending: { killerId: subject, beforeRound: event?.gameRound ?? null },
      ineffectiveKey: event && event.gameRound < activation.window.from ? 'renBeforeEntry' : null,
    };
    const work = [combatReviewObligation(activation, ctx, {
      first: { state: first.state, value: first.value },
      review,
      window: first.candidate?.noTrigger && first.candidate.window
        ? intersect(activation.window, first.candidate.window) : activation.window,
      terminal: terminal.value,
      subjectDeath: (death => death.state === 'known' ? death.value : null)(ctx.timeline.eliminationRound(subject)),
    })];
    // 「夺冠后局后登记武的有甲或无甲」：只为窗口内冠军生成护甲核对义务。
    if (rank.state === 'known' && rank.value === ctx.params.winnerRank
      && (terminal.state !== 'known' || contains(activation.window, terminal.value))) {
      const key = { playerId: subject, ...(terminal.state === 'known' ? { gameRound: terminal.value } : {}) };
      const armor = ctx.facts.get('armor.terminal', key), resolved = terminal.state === 'known' && armor.state === 'known';
      work.push(animalObligation(activation, { slot: 'armor', content: { terminal: terminal.value, rank: rank.value },
        resolved, resolution: resolved ? { kind: 'armor.terminal', ...armor } : null }));
    }
    return work;
  } },
  emit(activation, ctx) {
    const terminal = ctx.timeline.finalRound();
    if (terminal.state === 'conflict') return { effects: [], needs: [need(activation, terminal,
      { kind: 'game.terminal', key: { kind: 'rules' } })] };
    const window = terminal.state === 'known' ? intersect(activation.window, until(terminal.value)) : activation.window;
    // 五德按原顺序合并：文/武/信、勇、仁；每笔分数保留其证据与时点，由共同交互管线处理。
    const outcomes = [placementEffects(activation, ctx, terminal), courageEffects(activation, ctx, window, terminal),
      renEffects(activation, ctx, terminal)];
    return { effects: outcomes.flatMap(row => row.effects), needs: outcomes.flatMap(row => row.needs) };
  },
  // 成就：四正德需各有实际正分且信不扣分；归属按当局原生、复制和共生分别核对。
  achievements: {
    definitions: [
      { id: 'true_five_virtues_rooster', title: '真·五德鸡',
        description: '使用雄鸡在同一局触发文、武、勇、仁的实际加分，且信不扣分。', order: 1 },
      { id: 'faux_five_virtues_rooster', title: '伪·五德鸡',
        description: '鹦鹉复制或上帝借用雄鸡，在同一局触发文、武、勇、仁的实际加分，且信不扣分。', order: 2 },
      { id: 'divine_five_virtues_rooster', title: '神·五德鸡',
        description: '真·五德鸡与伪·五德鸡均已达成。', order: 3 },
      { id: 'eight_sided_dust', title: '八面落尘',
        description: '持有雄鸡「五德」并以第 8 名出局，投降出局不算。', order: 22 },
    ],
    roundOrder: 3,
    perRound({ room, round, players, helpers }) {
      const awards = dustAwards({ room, round, players, helpers });
      for (const result of round.results) {
        // 只有真实冠军天然免于信扣分，免疫或反弹不能把败局变成五德齐备。
        if (result.rank !== 1) continue;
        const groups = new Map();
        for (const entry of helpers.rawTrace(result)) {
          if (!helpers.traceEntryAllowed(entry) || entry.animalKey !== 'rooster' || !entry.requestId
            || entry.playerId !== result.playerId || entry.sourceId !== result.playerId) continue;
          const kind = entry.actorType === 'god' ? 'god' : 'player', key = JSON.stringify([kind, entry.requestId]);
          if (!groups.has(key)) groups.set(key, { kind, entries: [] });
          groups.get(key).entries.push(entry);
        }
        for (const { kind, entries } of groups.values()) {
          if (!['文', '武', '勇', '仁'].every(virtue => entries.some(entry =>
            entry.label?.includes(`五德·${virtue}`) && helpers.positive(entry.delta)))) continue;
          if (entries.some(entry => entry.label?.includes('五德·信') && entry.delta < 0)) continue;
          let name, id;
          if (kind === 'god') {
            const borrowed = round.records?.draft?.godAnimalKey;
            const form = round.records?.draft?.abilitySelections?.[round.godResult?.playerId];
            const confirmedForm = helpers.definition(borrowed)?.selection && form?.animalKey === borrowed
              && form.status === 'confirmed' && form.options?.includes(form.chosenAnimalKey) ? form.chosenAnimalKey : null;
            if (round.godResult?.boundPlayerId !== result.playerId
              || (confirmedForm ?? borrowed) !== 'rooster') continue;
            // 保留原归档的裁判名字回退，不套用猴子成就的更严格所有者门禁。
            name = helpers.nameOf(round.godResult.judgeName ?? room.roster?.god?.name ?? room.roster?.creator?.name);
            id = 'faux_five_virtues_rooster';
          } else {
            const picked = round.records?.draft?.picks?.[result.playerId];
            if (picked !== 'rooster' && typeof helpers.definition(picked)?.grants !== 'function') continue;
            name = helpers.nameOf(players.get(result.playerId)?.name);
            id = picked === 'rooster' ? 'true_five_virtues_rooster' : 'faux_five_virtues_rooster';
          }
          if (name) awards.push({ name, id });
        }
      }
      return awards;
    },
  },
  // 文案与演示：保留原有提示函数与文字，不虚构专属教程或演示步骤。
  present: { catalogKey: 'rooster', formKey: null, texts: {
    wen: '五德·文：夺冠', wu: ({ armor }) => `五德·武：夺冠时仍有${armor}点护甲`,
    yong: ({ gameRound, opponentId }) => `五德·勇：第${gameRound}回合对更高生命的${opponentId}造成达标伤害`,
    ren: ({ gameRound, subject }) => `五德·仁：${subject}首次击杀的第${gameRound}回合结束后仍存活`,
    xin: ({ rank }) => `五德·信：最终第${rank}名`, noCourage: '五德·勇：完整证据确认本窗口没有达标战斗',
    renBeforeEntry: '五德·仁：首次击杀发生在能力生效前', outsideWindow: '五德：本次不在能力有效窗口内',
  } },
  demo: {
    plans(ctx) {
      if (ctx.purpose !== 'armor') return null;
      const { room, choose, helpers } = ctx, check = helpers.check;
      if (!['postgame', 'settlement'].includes(room.meta?.phase)
        || room.current.postgamePreparation?.combatReady === false
        || !check?.required || check.status !== 'waiting') return null;
      // 被动授予没有声明行，须用实际主体及共生拥有者区分同一名选手的记录。
      const subject = check.skillRequestId != null ? { skillRequestId: check.skillRequestId }
        : { playerId: check.playerId, ...(check.kind === 'god' ? { actorType: 'god', ownerId: check.participantId } : {}) };
      const previous = [...factRecordRows(room, 'battleClaims')].reverse().find(record => {
        const report = factInput(record);
        return report.skillRequestId === check.skillRequestId
          && (check.skillRequestId != null || report.playerId === check.playerId)
          && report.metric === 'armored_win' && ['pending', 'approved'].includes(factReviewState(record));
      });
      if (previous) return [{ actor: 'judge', payload: { type: 'remove_skill_battle', reportId: factInput(previous).id } }];
      const gameRound = check.gameRound ?? Math.min(100, Math.max(14, Number(room.current.god?.effectStartRound) || 1,
        ...Object.values(eliminationValues(room)).map(Number),
        ...factRecordRows(room, 'combatEvents').map(factInput).map(event => Number(event.gameRound) || 1)));
      return [{ actor: 'owner', payload: { type: 'record_skill_battle', ...subject, metric: 'armored_win',
        gameRound, armor: choose([0, 1, 3, 5]) } }];
    },
    lesson({ purpose, payload, plan }) {
      return purpose === 'actionLabel' && plan != null && payload?.type === 'record_skill_battle' && payload.metric === 'armored_win'
        ? '登记夺冠护甲（有甲或无甲）' : null;
    },
  },
});
