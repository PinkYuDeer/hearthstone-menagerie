import { factRecords } from '#server/engine/rules/shared/fact-records.mjs';
import { declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
/** 苍鹰：赛前发动并选定方向，以完整八人初始护甲筛选高于或低于自己的受限者，真实黑暗之赐累计次数供上限核对。
 * 依据：图鉴、主站规则 1107（议题 1014，赛前选择高于或低于）；最后确认：2026-11-21。 */
import { objectFields, integerField, observationNote } from '#server/engine/rules/shared/observation-forms.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { integer } from '#server/engine/rules/facts/support/common.mjs';
import { CONSTRAINT_INTERACTIONS, continuousConstraints, waiting } from '#server/engine/rules/shared/constraint-animal.mjs';

// 图鉴：完整保留原公开条目与照片署名，文字、版本与身份不变。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  "id": 16,
  "name": "苍鹰",
  "title": "天空霸主",
  "status": "已调整",
  "skill": "鹰眼",
  "effect": "鹰眼锁甲，黑赐不能多开",
  "brief": "赛前选定护甲高于或低于你的玩家，整局最多使用 2 次黑暗之赐。",
  "when": "赛前申报",
  "rules": "赛前申报「鹰眼」并选择限制方向（高于或低于你），局中不可更改。全员选完英雄后的第一回合招募开始，以完整八人开局血量护甲为统一基准。"
    + "英雄初始护甲严格高于（或低于）你的玩家，本局至多使用两次黑暗之赐；相同者及另一方向的玩家不受限制。按开局英雄初始护甲判断，局中护甲增减不改变名单。",
  "note": "不指定单独目标。系统自动登记全员开局护甲并通知实际受限者；黑暗之赐按真实选择去重计数，违规自动登记并供裁判复核。",
  "position": "凭甲辨敌，我赌你开不出第三枪。",
  "interactions": [
    "复制取得鹰眼时，以复制者的英雄初始护甲为比较基准并自选方向；共生借用时以共生者为基准并自选方向，反弹不改变限制方向与初始护甲筛选条件。"
  ],
  "changedVersion": "1107",
  "photo": {
    "id": 16,
    "src": "assets/animal-photos/goshawk.webp",
    "source": "https://commons.wikimedia.org/wiki/File:Goshawkmale66.jpg",
    "author": "Detrich, Phil",
    "license": "Public domain",
    "licenseUrl": "https://commons.wikimedia.org/wiki/File:Goshawkmale66.jpg#Licensing",
    "position": "42% 35%"
  }
};

// 参数：保留原数值和边界，每项标明用途与单位。
/** @type {import('../declaration-types.js').AnimalDefinition['params']} */
const params = {};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', additionalProperties: false };

// 声明：赛前选择限制方向，局中不可更改；不填按“高于”（主站 1107 的默认，旧声明没有这一项）。
const DIRECTIONS = { higher: '英雄初始护甲高于我的玩家', lower: '英雄初始护甲低于我的玩家' };
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
    targets: { count: 0, allowSelf: false, directed: false, deferred: true },
    schema: { type: 'object', additionalProperties: false, properties: {
      armorDirection: { type: 'string', enum: Object.keys(DIRECTIONS), optionLabels: DIRECTIONS, title: '限制对象',
        description: '赛前选定，局中不可更改；初始护甲与你相同的玩家不受限制。' } } },
    validate: payload => ({ ...payload, armorDirection: payload.armorDirection ?? 'higher' }) };
const restricted = (direction, armor, own) => direction === 'lower' ? armor < own : armor > own;

// 事实：每项只声明本能力读取的真实观察与执行依据。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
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
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = CONSTRAINT_INTERACTIONS;

// A one-turn observation revises a physical fact; a longer window is only an audit input.
// Keep starts with an existing fact separate so a correction carries its true version.
function giftWindows({ participant, entries, history, firstRound, lastRound }) {
  const playerId = participant.id;
  const singles = entries.filter(row => row.key.playerId === playerId && row.key.gameRound >= firstRound && row.key.gameRound <= lastRound);
  const starts = Array.from({ length: Math.max(0, lastRound - firstRound + 1) }, (_, i) => firstRound + i)
    .filter(round => !singles.some(row => row.key.gameRound === round));
  const previous = history.findLast(row => row.observation.playerId === playerId && starts.includes(row.observation.fromRound));
  const latest = previous?.observation;
  const values = latest && { fromRound: latest.fromRound, throughRound: latest.throughRound, used: latest.used,
    terminalKind: latest.terminalKind, windowClosed: latest.windowClosed,
    ...(latest.thirdChoiceRound != null && { thirdChoiceRound: latest.thirdChoiceRound }) };
  return [...(starts.length ? [{ fixed: { playerId }, starts, completed: !!latest, values }] : []),
    ...singles.map(({ key }) => ({ id: key.gameRound, key, fixed: { playerId, fromRound: key.gameRound }, starts: [key.gameRound] }))];
}
function giftWindowForm({ basis, firstRound, lastRound }) {
  const start = basis.fixed.fromRound;
  const range = title => integerField(title, start ?? firstRound, lastRound);
  return objectFields('登记黑暗之赐观察窗口', {
    ...(!start && { fromRound: { ...range('起始回合'), ...(basis.starts.length < lastRound - firstRound + 1 && { enum: basis.starts }) } }),
    throughRound: range('结束回合（不早于起始回合）'), used: integerField('窗口内实际使用次数', 0, 10000),
    windowClosed: { type: 'boolean', title: '窗口已关闭' }, terminalKind: { type: 'string', title: '终止原因',
      enum: ['none', 'player_eliminated', 'game_ended'], optionLabels: { none: '无', player_eliminated: '选手出局', game_ended: '本局结束' } },
    thirdChoiceRound: range('第三次使用回合（超过两次时必填，且在窗口内）'),
    note: observationNote,
  }, [...(!start ? ['fromRound'] : []), 'throughRound', 'used', 'windowClosed', 'terminalKind']);
}

// 登记与核对：仅声明真实命令与统一 kind，不保存完成态或页面分支。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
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
    phases: ['playing', 'postgame', 'settlement'], command: 'declare_hawk_armor', factKind: 'armor.initial',
    observe(payload, { fields, request, subject, isOwner, actor, fail }) {
      fields(['requestId', 'payload', 'note']);
      const use = request(), playerId = subject(use), pending = actor.role !== 'judge';
      if (pending && !isOwner(use, playerId, actor)) fail('只能登记自己的鹰眼初始护甲', 403);
      const input = payload.payload;
      if (input === null || typeof input !== 'object' || Array.isArray(input)
        || Object.keys(input).some(key => key !== 'initialArmorByPlayer')) fail('请填写规范全员初始护甲');
      const value = { initialArmorByPlayer: input.initialArmorByPlayer };
      return { fact: { key: {}, value }, pending, detail: value };
    },
    basis: ({ players }) => players.length === 8 ? [{ key: {}, recordValues: value => ({ payload: value }) }] : [],
    form: ({ players }) => objectFields('登记全员初始护甲', { payload: objectFields('开局护甲', {
      initialArmorByPlayer: objectFields('全员初始护甲', Object.fromEntries(players.map(({ id, name }) =>
        [id, integerField(name, 0, 1_000_000)]))) }), note: observationNote }, ['payload']) },
  { id: 'gift-window', kind: 'fact-record', actors: ['judge'],
    phases: ['playing', 'postgame', 'settlement'], command: 'record_hawk_manual_evidence', factKind: 'darkGift.count',
    demoCompanionAction: true,
    observe(payload, { fields, request, player, checkRound, fail }) {
      fields(['requestId', 'playerId', 'digest', 'fromRound', 'throughRound', 'used',
        'windowClosed', 'terminalKind', 'thirdChoiceRound', 'note']);
      request();
      const { playerId, fromRound, throughRound, used, terminalKind, windowClosed, thirdChoiceRound, digest } = payload;
      player(playerId);
      if (digest !== undefined && (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest))
        || !integer(fromRound) || !integer(throughRound) || fromRound > throughRound || !integer(used, 0, 10000)
        || typeof windowClosed !== 'boolean' || !['none', 'player_eliminated', 'game_ended'].includes(terminalKind))
        fail('请填写实际完整窗口及主动使用次数');
      if (used > 2 && !integer(thirdChoiceRound, fromRound, throughRound) || used <= 2 && thirdChoiceRound != null)
        fail('第三次主动选择回合与实际次数不符');
      checkRound(throughRound);
      // A cumulative observation is an audit input. Only a single observed turn supplies its count.
      return { ...(fromRound === throughRound && { fact: { key: { playerId, gameRound: fromRound }, value: { used } } }),
        detail: { playerId, fromRound, throughRound, used, terminalKind, windowClosed,
          thirdChoiceRound: thirdChoiceRound ?? null, ...(digest !== undefined && { evidenceDigest: digest }) } };
    },
    participants: ({ state }) => (state?.targetIds ?? []).map(id => ({ kind: 'player', id })), basis: giftWindows, form: giftWindowForm },
];

// 归档读取：保留原初甲目标展开与反弹展示，只有确认归档调用，不改历史记录。
function archivedPayloadInput(_room, _use, { payload, pick }) {
  return pick(payload, ['initialArmorByPlayer']);
}
function archivedEffectRound(room, _request, { fromRound, candidates = [], godStartRound }) {
  return candidates.some(skill => skill.actorType === 'god')
    ? Math.max(fromRound, ...candidates.filter(skill => skill.actorType === 'god').map(skill => godStartRound(room, skill))) : fromRound;
}
function archivedPrepareEffect(room, request, ctx) {
  const { base, state, fromRound, sourceId, players, name, runtimeSkillEffect, gameRoundLimit: GAME_ROUND_LIMIT } = ctx;
  const data = factRecords(room)?.abilityArmorInputs.find(row => row.useId === request.id);
  const waitingForArmor = declarationReview(room, request)?.payload?.armorBased === true;
  const armorInput = data?.initialArmorByPlayer;
  if (waitingForArmor && armorInput === undefined) {
    return { ...base, ...state, originalTargetId: null, targetIds: [], awaitingArmor: true, effectRound: fromRound,
      effectiveFromRound: fromRound, ineffective: !!state.awaitingBinding || state.effectStatus === 'ineffective',
      summary: state.ineffectiveReason || '苍鹰已确认发动，进入游戏后第一时间配合裁判填写全部 8 名选手的英雄初始护甲；填写前没有作用目标或限制。' };
  }
  if (armorInput != null) {
    const armor = armorInput;
    const ownArmor = sourceId == null ? null : armor[sourceId];
    const originalTargetIds = ownArmor == null ? [] : [...players.keys()].filter(id => Number(armor[id]) > Number(ownArmor));
    const stateIneffective = !!state.awaitingBinding || state.effectStatus === 'ineffective';
    const executionEffects = originalTargetIds.map(targetId => {
      return runtimeSkillEffect(room, request, { targetId, summary: `${name(targetId)} 本局最多使用两次黑暗之赐。` });
    });
    const activeEffects = executionEffects.filter(effect => !effect.ineffective);
    const immune = !stateIneffective && executionEffects.length > 0 && executionEffects.every(effect => effect.immune);
    const ineffective = stateIneffective || executionEffects.length > 0 && activeEffects.length === 0;
    const aggregateRound = Math.min(
      ...(activeEffects.length ? activeEffects : executionEffects).map(effect => effect.effectRound), GAME_ROUND_LIMIT);
    const effectiveFromRound = executionEffects.length ? aggregateRound : fromRound;
    const targetIds = ineffective ? [] : [...new Set(activeEffects.flatMap(effect => effect.targetIds))];
    const restrictionReversals = activeEffects.filter(effect => effect.reflectionLayers.length).map(effect => ({
      originalTargetId: effect.originalTargetId, targetId: effect.targetIds[0], effectRound: effect.effectRound,
      reversed: effect.reflectionCount % 2 === 1, reflectionRequestIds: effect.reflectionRequestIds,
      reflectionLayers: effect.reflectionLayers.map(layer => ({ ...layer,
        originalTargetId: effect.originalTargetId, targetId: effect.targetIds[0] })) }));
    const reflectionLayers = restrictionReversals.flatMap(effect => effect.reflectionLayers);
    const summary = ineffective ? state.ineffectiveReason || base.summary
      : !originalTargetIds.length ? '没有英雄初始护甲高于技能主体的玩家，本局无人受到苍鹰限制。'
      : `技能主体英雄初始护甲 ${ownArmor}，严格高于该值的玩家本局最多使用两次黑暗之赐：${executionEffects.map(effect => effect.summary).join('；')}`;
    return { ...base, ...state, originalTargetIds, targetIds, executionEffects, effectRound: effectiveFromRound, effectiveFromRound,
      restrictionReversals, reflectionRequestIds: reflectionLayers.map(layer => layer.requestId), reflectionLayers,
      reflectionCount: reflectionLayers.length, reflected: reflectionLayers.length > 0, reversalChanged: restrictionReversals.length > 0,
      immune, ineffective, summary };
  }

  return null;
}
function archivedFinishEffect(_room, _request, { effect, candidates, name, actualId, reversed, effectRound, fromRound }) {
  if (!candidates.length || effect.ineffective) return effect;
  const instruction = `${name(actualId)} 本局最多使用两次黑暗之赐。`;
  return { ...effect,
    summary: `反弹 ${candidates.length} 次${reversed ? '，效果返回发动者' : '，恢复原效果'}：${instruction}${
      effectRound > fromRound ? `第 ${effectRound} 回合前仍按原声明执行。` : ''}` };
}

// 计分：先确定真实窗口和作用对象，再交共同约束管线处理实际执行。
export default defineAnimal({
  key: 'goshawk',
  status: 'released',
  archetype: 'declaredDeferredTarget', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  records: { payloadInput: archivedPayloadInput, effectRound: archivedEffectRound,
    prepareEffect: archivedPrepareEffect, finishEffect: archivedFinishEffect,
    pendingState(need) { return need.query.kind === 'goshawk.armor' ? 'armor' : null; } },
  execution: { rules: ['darkGift.maxUses'], mode: 'two_step', audience: 'affected', pregameAcknowledgement: true,
    notice: { targets: 'aggregate', omitWithoutTargets: true } },
  // 按真实事实绑定作用对象，缺证与冲突保留待补。
  resolve(activation, ctx) {
    const key = { requestId: activation.use.id }, observed = ctx.facts.get('armor.initial', key);
    if (observed.state !== 'known') return waiting(activation, 'goshawk.armor', key, observed);
    const armor = observed.value;
    if (ctx.players.some(player => !Number.isSafeInteger(armor[player.id]) || armor[player.id] < 0))
      return waiting(activation, 'goshawk.armor', key);
    const direction = activation.use.payload?.armorDirection ?? 'higher', own = armor[activation.instance.subject];
    return { state: 'bound', value: {
      targets: ctx.players.filter(player => restricted(direction, armor[player.id], own)).map(player => player.id),
      refs: observed.refs,
    } };
  },
  // 只输出原有场内约束，实际违规与扣分由共同管线处理。
  emit: (activation, ctx, resolved) => continuousConstraints(activation, ctx, 'darkGift.maxUses', resolved.targets, resolved.refs),
  // 文案与演示：保留原有展示模板，不虚构额外演示与判定。
  present: { catalogKey: 'goshawk', formKey: 'goshawk_armor', texts: {} },
  // 演示：原独立教学的候选与顺序，不参与真实计分或采集。
  demo: { opening: { skipPlayerLater: true }, declarations() { return [{}]; } },
});
