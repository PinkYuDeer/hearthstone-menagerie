/** 狐狸：提前声明魅惑，在生效回合限制真实对手最多上六个随从，窗口闭合不补造事实。
 * 依据：原图鉴、已提交规则 1013；最后确认：2026-11-05（本次只整理，不改计分）。 */
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { objectFields, playerChoice, observationNote } from '#server/engine/rules/shared/observation-forms.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, timedWindow,
  effectiveRound, emitTargets, waiting } from '#server/engine/rules/shared/constraint-animal.mjs';

// 图鉴：完整保留原公开条目与照片署名，文字、版本与身份不变。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  "id": 10,
  "name": "狐狸",
  "title": "至高魅魔",
  "status": "",
  "skill": "魅惑",
  "effect": "魅惑对手，最多上六只",
  "brief": "下一回合实际对手最多上 6 个随从。",
  "when": "战斗中提前1回合发动",
  "rules": "在前一回合战斗阶段申报「魅惑」，默认下一回合，也可提前选择更后的生效回合。生效回合招募开始时系统绑定真实对手并通知实际作用人；开战按完整阵容核对最多 6 个随从，违规则登记扣分。再下一回合招募开始结束本次效果。每局限 3 次。",
  "note": "无需提前选择玩家；自动对位与通知、开战核查、违规扣分和窗口结束分别登记，裁判可复核。",
  "position": "压降对手战力，掌握先手机会。",
  "interactions": [],
  "changedVersion": "1007",
  "photo": {
    "id": 10,
    "src": "assets/animal-photos/fox.webp",
    "source": "https://commons.wikimedia.org/wiki/File:Portrait_of_a_red_fox_in_Rautas_fj%C3%A4llurskog.jpg",
    "author": "ClaudiaTen",
    "license": "CC BY-SA 4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0",
    "position": "65% 45%"
  }
};

// 参数：保留原数值和边界，每项标明用途与单位。
const params = {
  // 允许声明的最早游戏回合，单位：回合。
  minimumRound: 1,
  // 允许声明的最晚游戏回合，单位：回合。
  maximumRound: 99,
  // 能力生效回合的上界，单位：回合。
  maximumEffectiveRound: 100,
  // 每局可合法发动的次数，单位：次。
  charges: 3,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = integerParamsSchema(params);

// 声明：沿用原发动阶段、次数、目标与校验函数。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['during'], charges: params.charges, acceptance: 'auto',
    targets: { count: 0, allowSelf: false, directed: false }, crossGame: { noRepeatTarget: false },
    schema: { type: 'object', required: ['gameRound'], additionalProperties: false, properties: {
      gameRound: { type: 'integer', minimum: params.minimumRound, maximum: params.maximumRound,
        title: '声明回合', description: '至少提前一回合声明魅惑。', placeholder: '请输入当前游戏回合（1–99）' },
      effectiveRound: { type: 'integer', minimum: params.minimumRound + 1, maximum: params.maximumEffectiveRound,
        title: '生效回合', description: '可选择下一回合或更晚的回合，最晚第100回合；不填时采用下一回合。', placeholder: '留空使用下一回合' },
    } },
    validate(payload, ctx) {
      const gameRound = payload.gameRound, effectiveRound = payload.effectiveRound ?? gameRound + 1;
      if (!Number.isSafeInteger(gameRound) || gameRound < ctx.params.minimumRound || gameRound > ctx.params.maximumRound
        || !Number.isSafeInteger(effectiveRound) || effectiveRound > ctx.params.maximumEffectiveRound || effectiveRound <= gameRound)
        throw new TypeError('Fox requires a later effect no later than round 100');
      return { gameRound, effectiveRound };
    } };

// 事实：每项只声明本能力读取的真实观察与执行依据。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 招募阶段预告对手，只用于提示与交叉核对。
  "opponent.next",
  // 生效回合真实战斗对手与尸体状态，用于绑定实际作用人。
  "opponent.actual",
  // 实际游戏回合与阶段，确认魅惑窗口是否结束。
  "game.clock",
  // 真实或推导终局，限制能力有效窗口。
  "game.terminal",
  // 开战时完整阵容随从数量，供上限约束核对。
  "board.minionCount",
  // 裁判与受众的实际执行确认，不用计分结果伪造回执。
  "execution.confirmed",
];

// 交互：原免疫、反弹、护甲、复制与共生策略不变。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = CONSTRAINT_INTERACTIONS;

// 登记与核对：仅声明真实命令与统一 kind，不保存完成态或页面分支。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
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
  { id: 'actual-opponent', kind: 'fact-record', actors: ['judge'],
    phases: ['playing', 'postgame', 'settlement'], command: 'bind_fox_opponent', factKind: 'opponent.actual',
    observe(payload, { fields, request, subject, effectRound, checkRound, player, fail }) {
      fields(['requestId', 'targetId', 'gameRound', 'source', 'evidenceFactIds', 'corpse', 'note']);
      if (payload.source !== undefined && payload.source !== 'manual') fail('人工补录不能冒充伴侣采集来源', 403);
      const use = request(), playerId = subject(use), gameRound = effectRound(use);
      if (payload.gameRound !== gameRound) fail('实际对手必须对应原声明生效回合', 409);
      checkRound(gameRound);
      const opponentId = player(payload.targetId);
      if (opponentId === playerId) fail('请选择另一位真实对手');
      if (payload.corpse !== undefined && typeof payload.corpse !== 'boolean') fail('打尸体标记须为布尔值');
      if (payload.evidenceFactIds !== undefined && (!Array.isArray(payload.evidenceFactIds)
        || payload.evidenceFactIds.some(id => typeof id !== 'string' || !id))) fail('证据编号无效');
      const key = { playerId, gameRound }, value = { opponentId, corpse: payload.corpse ?? false };
      return { fact: { key, value }, detail: { ...key, ...value, evidenceFactIds: payload.evidenceFactIds ?? [] } };
    },
    basis({ effectiveRound: gameRound, subjectId }) {
      return [{ key: { playerId: subjectId, gameRound }, fixed: { gameRound }, gameRound,
        recordValues: value => ({ targetId: value.opponentId, corpse: value.corpse }) }];
    },
    form: ({ players, subjectId }) => objectFields('登记实际对手', {
      targetId: playerChoice('实际对手', players.filter(p => p.id !== subjectId)), corpse: { type: 'boolean', title: '打尸体（对手已出局）' },
      note: observationNote }, ['targetId']) },
];

// 真实配对和窗口解析由 live 与归档共同使用，不读取协作或效果缓存。
function opponentResolution(facts, players, subjectId, gameRound, requestId, terminal) {
  const key = { requestId, playerId: subjectId, gameRound };
  const pending = (kind, observation) => ({ state: 'waiting', kind, key, observation });
  if (terminal.state === 'known' && terminal.value < gameRound) return { state: 'notApplicable' };
  const next = facts.get('opponent.next', key);
  if (next.state === 'conflict') return pending('opponent.next', next);
  const observed = facts.get('opponent.actual', key);
  if (observed.state !== 'known') return pending('fox.opponent', observed);
  const targetId = observed.value.opponentId;
  if (targetId === subjectId || !players.some(player => player.id === targetId)) return pending('fox.opponent', {
    state: 'conflict', source: 'resolution', reason: 'invalid_actual_opponent' });
  if (observed.value?.corpse === true) return { state: 'notApplicable' };
  if (next.state === 'known' && (next.value.opponentId !== targetId
    || next.value.corpse !== (observed.value?.corpse === true))) return pending('opponent.actual', {
      state: 'conflict', source: 'facts', reason: 'scheduled_actual_opponent_disagree', refs: [...next.refs, ...observed.refs] });
  const clock = facts.get('game.clock');
  const observedTerminal = terminal.state === 'known' && terminal.value >= gameRound
    && terminal.refs.some(ref => ref.kind === 'game.terminal' && ['human', 'automatic'].includes(ref.source));
  const closed = observedTerminal || clock.state === 'known'
    && (clock.value.gameRound > gameRound || clock.value.phase === 'complete' && clock.value.gameRound >= gameRound);
  return { state: 'bound', value: { targetId, refs: [...(next.refs ?? []), ...(observed.refs ?? [])], closed } };
}
function archivedOpponent(room, request) {
  if (!room.current?.confirmedAt) throw new TypeError('Fox facts read confirmed archive rounds only');
  const facts = createRoomFacts(room, { uses: ['opponent.next', 'opponent.actual', 'game.clock', 'game.terminal'] });
  const subjectId = request.actorType === 'god' ? room.current?.god?.boundPlayerId ?? null : request.playerId;
  const gameRound = request.payload.effectiveRound ?? request.payload.gameRound + 1;
  return opponentResolution(facts, room.roster.players ?? [], subjectId, gameRound, request.id,
    facts.get('game.terminal', { kind: 'rules' }));
}
// 归档只解释真实声明与 F/O 事实，不登记配对、关闭时间或反弹缓存。
function archivedEffectInput(room, request) {
  const binding = archivedOpponent(room, request);
  return { targetId: binding.state === 'bound' ? binding.value.targetId : null };
}
function archivedEffectRound(_room, _request, { fromRound, data }) {
  return Math.max(Number(data.effectiveRound ?? fromRound), fromRound);
}
function archivedPrepareEffect(room, request, { base, state, originalTargetId, effectRound }) {
  if (originalTargetId != null) return null;
  const inapplicable = archivedOpponent(room, request).state === 'notApplicable';
  return { ...base, ...state, targetIds: [], effectRound, effectiveFromRound: effectRound,
    awaitingTarget: !inapplicable, immune: false, ineffective: inapplicable,
    summary: inapplicable ? '狐狸本次声明在真实对局中不适用。'
      : '狐狸已申报，等待裁判确认下回合实际对手；确认后该对手最多上 6 个随从。' };
}
function archivedFinishEffect(room, request, {
  effect, candidates, name, actualId, reversed, effectRound, fromRound, sourceId, originalTargetId,
}) {
  let summary = effect.summary;
  if (candidates.length && !effect.ineffective) {
    const instruction = `${name(actualId)} 与 ${name(reversed ? originalTargetId : sourceId)} 对位时，场上最多上 6 个随从。`;
    summary = `反弹 ${candidates.length} 次${reversed ? '，效果返回发动者' : '，恢复原效果'}：${instruction}${
      effectRound > fromRound ? `第 ${effectRound} 回合前仍按原声明执行。` : ''}`;
  }
  const binding = archivedOpponent(room, request);
  const closed = binding.state === 'bound' && binding.value.closed;
  const suspended = binding.state !== 'bound';
  if (closed) summary = `第 ${effectRound} 回合狐狸限制的真实窗口已结束；开战判定与违规处理记录保留。`;
  return { ...effect, activeTargetIds: closed || suspended ? [] : [...effect.targetIds],
    windowClosed: closed, bindingSuspended: suspended, summary };
}

// 计分：先确定真实窗口和作用对象，再交共同约束管线处理实际执行。
function preview({ use, instance, facts, nameFor }) {
  const gameRound = use.payload.effectiveRound ?? use.payload.gameRound + 1;
  const next = facts.get('opponent.next', { playerId: instance.subject, gameRound });
  if (next.state !== 'known') return null;
  return { originalTargetId: next.value.opponentId, targetIds: [next.value.opponentId],
    awaitingActualOpponent: true, corpse: next.value.corpse === true,
    summary: next.value.corpse ? `第${gameRound}回合预告对手已出局（打尸体），不纳入魅惑违规判断`
      : `第${gameRound}回合，${nameFor(next.value.opponentId)}最多上场6个随从；等待战斗实际对位确认` };
}

export default defineAnimal({
  key: 'fox',
  status: 'released',
  archetype: 'timedCommand', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  records: { archiveEffectInput: archivedEffectInput, effectRound: archivedEffectRound,
    prepareEffect: archivedPrepareEffect, finishEffect: archivedFinishEffect,
    pendingState(need) { return need.query.kind === 'fox.opponent' ? 'target' : null; },
    executionState(state, { use, notice }) {
      return { foxWindow: { closed: state.windowClosed,
        state: state.windowClosed ? 'closed' : state.awaitingTarget ? 'awaiting_target' : 'active',
        effectRound: notice?.effectRound ?? use.payload.effectiveRound ?? use.payload.gameRound + 1,
        targetIds: state.windowClosed ? [] : state.targetIds } };
    } },
  execution: { rules: ['board.maxMinions'], mode: 'acknowledgement', audience: 'affected',
    notice: { targets: 'directed', resolutionKind: 'foxTarget', omitWhenClosed: true, preview } },
  // 按原规则建立能力窗口，不追溯窗口外事件。
  window: timedWindow,
  // 按真实事实绑定作用对象，缺证与冲突保留待补。
  resolve(activation, ctx) {
    const binding = opponentResolution(ctx.facts, ctx.players, activation.instance.subject, effectiveRound(activation),
      activation.use.id, ctx.timeline.finalRound());
    return binding.state === 'waiting' ? waiting(activation, binding.kind, binding.key, binding.observation) : binding;
  },
  // 只输出原有场内约束，实际违规与扣分由共同管线处理。
  emit(activation, _ctx, resolved) {
    const result = emitTargets(activation, 'board.maxMinions', [resolved.targetId], effectiveRound(activation), resolved.refs);
    return { ...result, effects: result.effects.map(effect => ({ ...effect, windowClosed: resolved.closed })) };
  },
  // 文案与演示：保留原有展示模板，不虚构额外演示与判定。
  present: { catalogKey: 'fox', formKey: 'timed_constraint', texts: {} },
  // 演示：保留原声明候选数与独立真实对手模拟，不推导正式房间事实。
  demo: {
    declarations({ others, start, times }) {
      return others.map(() => ({ gameRound: Math.max(2, start) + times,
        effectiveRound: Math.max(2, start) + times + 1 }));
    },
    plans({ purpose, room, request, choose, helpers }) {
      if (purpose !== 'fact') return null;
      const key = { playerId: request.playerId,
        gameRound: Number(request.payload?.effectiveRound ?? request.payload?.gameRound + 1) };
      if (!Number.isSafeInteger(key.gameRound) || helpers.hasFact('opponent.actual', key)) return null;
      const opponentId = choose(room.roster.players.filter(player => player.id !== request.playerId).map(player => player.id));
      return opponentId ? [helpers.factPlan('opponent.actual', key, { opponentId, corpse: false },
        `actual-opponent-${request.id}`)] : null;
    },
  },
});
