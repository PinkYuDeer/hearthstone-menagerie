import { eliminationValues } from '#server/engine/rules/shared/fact-records.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { createHash } from 'node:crypto';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';
import { roomScope as lionScope } from '#server/engine/rules/facts/support/common.mjs';

/** Lion board evidence is bound to its exact canonical content. */
const lionEvidenceDigest = value => createHash('sha256').update(canonicalText(value)).digest('hex');
import { declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
/** 狮子：第 10 回合起声明一次，下一回合招募开始按仍存活者的真实榜单末位确定裁决对象。
 * 依据：原图鉴、已提交规则 1013；最后确认：2026-11-05（本次只整理，不改计分）。 */
import { objectFields, playerChoice, integerField, observationNote } from '#server/engine/rules/shared/observation-forms.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { CONSTRAINT_INTERACTIONS, integerParamsSchema, timedWindow,
  effectiveRound, emitTargets, waiting } from '#server/engine/rules/shared/constraint-animal.mjs';

// 图鉴：完整保留原公开条目与照片署名，文字、版本与身份不变。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  "id": 1,
  "name": "狮子",
  "title": "兽王威慑",
  "status": "",
  "skill": "裁决",
  "effect": "狮王出手，末位出局",
  "brief": "本回合发动，下回合仍存活者中的真实榜单末位接受裁决。",
  "when": "第10回合起用",
  "rules": "每局第 10 回合起可发动 1 次「裁决」。发动时只登记当前回合；下一回合招募开始时，在仍存活选手中按游戏真实榜单确定末位，作为裁决对象。发动者也可能成为对象，裁判核对后通知并确认实际淘汰。",
  "note": "发动时登记回合即可，无需自行指定目标。以生效回合招募开始时的完整真实榜和存活状态确定对象；熊免疫不改选其他人，反弹后继续核对实际作用人的免疫。",
  "position": "下一回合的榜单末位，面临狮王裁决。",
  "interactions": [
    "裁决反弹后仍按真实名次登记，并继续检查实际作用人的免疫。"
  ],
  "changedVersion": "1007",
  "photo": {
    "id": 1,
    "src": "assets/animal-photos/lion.webp",
    "source": "https://commons.wikimedia.org/wiki/File:Lion_(Panthera_leo)_male_6y.jpg",
    "author": "Charles J. Sharp",
    "license": "CC BY-SA 4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0",
    "position": "50% 28%"
  }
};

// 参数：保留原数值和边界，每项标明用途与单位。
const params = {
  // 允许声明的最早游戏回合，单位：回合。
  minimumRound: 10,
  // 允许声明的最晚游戏回合，单位：回合。
  maximumRound: 99,
  // 能力生效回合的上界，单位：回合。
  maximumEffectiveRound: 100,
  // 每局可合法发动的次数，单位：次。
  charges: 1,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = integerParamsSchema(params);

// 声明：沿用原发动阶段、次数、目标与校验函数。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['during'], charges: params.charges, acceptance: 'auto',
    targets: { count: 0, allowSelf: false, directed: false }, crossGame: { noRepeatTarget: false },
    schema: { type: 'object', required: ['gameRound'], additionalProperties: false, properties: {
      gameRound: { type: 'integer', minimum: params.minimumRound, maximum: params.maximumRound,
        title: '声明回合', description: '从第10回合起声明，下一回合生效。', placeholder: '请输入当前游戏回合（10–99）' },
      effectiveRound: { type: 'integer', minimum: params.minimumRound + 1, maximum: params.maximumEffectiveRound,
        title: '生效回合', description: '只能是声明回合的下一回合；不填时自动采用下一回合。', placeholder: '留空使用下一回合' },
    } },
    validate(payload, ctx) {
      const gameRound = payload.gameRound, effectiveRound = payload.effectiveRound ?? gameRound + 1;
      if (!Number.isSafeInteger(gameRound) || gameRound < ctx.params.minimumRound || gameRound > ctx.params.maximumRound
        || !Number.isSafeInteger(effectiveRound) || effectiveRound > ctx.params.maximumEffectiveRound || effectiveRound !== gameRound + 1)
        throw new TypeError('Lion requires a declaration from round 10 and effect in the next round');
      return { gameRound, effectiveRound };
    } };

// 事实：每项只声明本能力读取的真实观察与执行依据。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 生效回合招募开始的真实存活榜，用于确定裁决对象。
  "board.recruitStart",
  // 真实或推导终局，限制能力有效窗口。
  "game.terminal",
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
  { id: 'survivor-board', kind: 'fact-record', actors: ['judge'],
    phases: ['playing', 'postgame', 'settlement'], command: 'record_lion_survivor_board', factKind: 'board.recruitStart',
    observe(payload, { fields, request, subject, effectRound, checkRound, fail }) {
      fields(['requestId', 'gameRound', 'players', 'confirmed', 'note']);
      if (payload.confirmed !== true || typeof payload.note !== 'string') fail('请明确确认真实招募开始的完整榜并填写说明');
      const use = request();
      subject(use);
      const gameRound = effectRound(use);
      if (payload.gameRound !== gameRound) fail('存活榜必须对应声明的下一回合', 409);
      checkRound(gameRound);
      return { fact: { key: { gameRound }, value: { players: structuredClone(payload.players) } },
        detail: { gameRound, players: payload.players } };
    },
    basis: ({ effectiveRound: gameRound, players }) => players.length === 8 ? [{ key: { gameRound }, fixed: { gameRound }, gameRound,
      recordValues: value => ({ players: value.players }) }] : [],
    form: ({ players }) => objectFields('登记招募开始时的完整存活榜', {
      players: { type: 'array', title: '同一时点的八名选手（选手、榜位均不重复）', minItems: 8, maxItems: 8,
        items: objectFields('榜单行', { playerId: playerChoice('选手', players), place: integerField('榜位', 1, 8),
          health: integerField('生命值', -1_000_000, 1_000_000) }) },
      confirmed: { type: 'boolean', title: '已核实完整榜单', enum: [true] }, note: observationNote }) },
  { id: 'survivor-board-review', kind: 'review', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'review_ingest_lion', reviewCategory: 'board', demoCompanionAction: true },
];

// 归档读取：只解释已确认记录的目标与执行展示，不运行规则重算已存分数。
export const CURRENT_LION_SELECTION = 'last_survivor_at_recruit_start';

/** Current declarations are recorded without a derived selection field; older
 * frozen archives stored one. Anything else predates the current selection. */
export const lionSelectionFor = (_declaration, review) => review?.lionSelection ?? CURRENT_LION_SELECTION;

/** A fixed eight-player round-start board, never a final-placement or latest-state fallback. */
export function evaluateLionSurvivorBoard({ room, gameRound, players } = {}) {
  if (!room || !Number.isSafeInteger(gameRound) || gameRound < 1 || gameRound > 100)
    return { state: 'conflict', reason: 'invalid_lion_effect_round' };
  const roster = (room.roster.players ?? []).map(player => player.id);
  if (roster.length !== 8 || new Set(roster).size !== 8)
    return { state: 'pending_evidence', reason: 'lion_eight_player_roster_required' };
  if (!Array.isArray(players) || players.length !== 8)
    return { state: 'pending_evidence', reason: 'lion_complete_eight_player_board_required' };
  if (players.some(row => !row || typeof row !== 'object' || Array.isArray(row)
    || Object.keys(row).some(key => !['playerId', 'place', 'health', 'dead'].includes(key))
    || !roster.includes(row.playerId) || !Number.isSafeInteger(row.place) || row.place < 1 || row.place > 8
    || !Number.isSafeInteger(row.health) || row.health < -1_000_000 || row.health > 1_000_000
    || row.dead !== undefined && row.dead !== (row.health <= 0))
    || new Set(players.map(row => row.playerId)).size !== 8 || new Set(players.map(row => row.place)).size !== 8)
    return { state: 'conflict', reason: 'lion_invalid_or_nonunique_round_start_board' };
  const normalized = players.map(({ playerId, place, health }) => ({ playerId, place, health }))
    .sort((a, b) => a.playerId.localeCompare(b.playerId));
  const living = normalized.filter(row => row.health > 0).sort((a, b) => a.place - b.place);
  if (!living.length) return { state: 'conflict', reason: 'lion_round_start_board_has_no_living_player' };
  const board = { gameRound, phase: 'recruit', boundary: 'round_start', players: normalized };
  return { state: 'satisfied', board, boardDigest: lionEvidenceDigest({ scope: lionScope(room), board }),
    targetId: living.at(-1).playerId, livingPlayerIds: living.map(row => row.playerId) };
}

export function currentLionBinding(room, request) {
  if (lionSelectionFor(request, declarationReview(room, request)) !== CURRENT_LION_SELECTION) return null;
  const gameRound = Number(request.payload?.effectiveRound ?? Number(request.payload?.gameRound) + 1);
  const observed = createRoomFacts(room, { uses: ['board.recruitStart'] }).get('board.recruitStart', { gameRound });
  if (observed.state !== 'known') return null;
  const proof = evaluateLionSurvivorBoard({ room, gameRound, players: observed.value.players });
  if (proof.state !== 'satisfied') return null;
  const { board, boardDigest, targetId } = proof;
  return { board, boardDigest, targetId };
}

/** Legacy frozen archives may name the last actual elimination directly. */
function lionDeferredTarget(room, effectRound, { effectiveCombatEvents }) {
  const events = effectiveCombatEvents(room)
    .filter(event => Number(event.gameRound) === Number(effectRound) && event.lethal !== false && event.victimId != null)
    .map((event, index) => ({ id: event.victimId, index, createdAt: String(event.createdAt ?? ''), eventId: String(event.id ?? '') }));
  if (events.length) {
    return events.sort((a, b) => a.index - b.index
      || a.createdAt.localeCompare(b.createdAt) || a.eventId.localeCompare(b.eventId)).at(-1).id;
  }
  const registered = Object.entries(eliminationValues(room))
    .filter(([, round]) => Number(round) === Number(effectRound)).map(([id], index) => ({ id, index }));
  return registered.at(-1)?.id;
}


function archivedEffectRound(_room, _request, { data }) {
  return Number(data.gameRound ?? 10);
}
function archivedPrepareEffect(room, request, ctx) {
  const { base, state, originalTargetId, runtimeSkillEffect } = ctx;
  if (originalTargetId != null) return null;
  const data = request.payload ?? {};
  const effectRound = Number(data.effectiveRound ?? ctx.effectRound + 1);
  const selection = lionSelectionFor(request, declarationReview(room, request));
  const targetId = selection === CURRENT_LION_SELECTION
    ? currentLionBinding(room, request)?.targetId ?? null : lionDeferredTarget(room, effectRound, ctx) ?? null;
  if (targetId == null) return { ...base, ...state, originalTargetId: null, targetIds: [], effectRound,
    effectiveFromRound: effectRound, awaitingTarget: true, immune: false, ineffective: false,
    summary: selection === CURRENT_LION_SELECTION
      ? `狮子已发动，等待第 ${effectRound} 回合招募开始的完整真实榜，确定存活末位。`
      : `狮子已发动，等待第 ${effectRound} 回合最后一个真实出局者作为裁决对象。` };
  return runtimeSkillEffect(room, request, { targetId, effectRound });
}
function archivedFinishEffect(_room, _request, { effect, candidates, effectRound, name, actualId, reversed }) {
  if (!candidates.length || effect.ineffective) return effect;
  const instruction = `第 ${effectRound} 回合裁决实际淘汰 ${name(actualId)}${reversed ? '（狮子自身）' : ''}；目标停止游戏操作。`;
  return { ...effect, summary: `反弹 ${candidates.length} 次${reversed ? '，效果返回发动者' : '，恢复原效果'}：${instruction}` };
}

// 计分：先确定真实窗口和作用对象，再交共同约束管线处理实际执行。
export default defineAnimal({
  key: 'lion',
  status: 'released',
  archetype: 'timedCommand',
  draft: { firstGameDrawable: false }, catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  records: { effectRound: archivedEffectRound, prepareEffect: archivedPrepareEffect, finishEffect: archivedFinishEffect,
    pendingState(need) { return need.query.kind === 'lion.board' ? 'target' : null; },
    executionState(state, { needs, constraints }) {
      return { lionSelection: 'last_survivor_at_recruit_start',
        lionTargetState: state.ineffective ? 'not_applicable'
          : needs.some(row => row.query.kind === 'lion.board' && row.state === 'conflict')
            ? 'conflict' : constraints.length ? 'bound' : 'awaiting_board',
        ...(constraints.length ? { lionTargetId: constraints[0].originalRecipient ?? constraints[0].recipient } : {}) };
    } },
  execution: { rules: ['elimination.adjudicate'], mode: 'two_step', audience: 'affected',
    notice: { targets: 'directed', resolutionKind: 'lionTarget' } },
  // 按原规则建立能力窗口，不追溯窗口外事件。
  window: timedWindow,
  // 按真实事实绑定作用对象，缺证与冲突保留待补。
  resolve(activation, ctx) {
    const gameRound = effectiveRound(activation), key = { requestId: activation.use.id, gameRound };
    const terminal = ctx.timeline.finalRound();
    if (terminal.state === 'known' && terminal.value < gameRound) return { state: 'notApplicable' };
    const observed = ctx.facts.get('board.recruitStart', key);
    if (observed.state !== 'known') return waiting(activation, 'lion.board', key, observed);
    const living = observed.value.players.filter(player => player.health > 0).toSorted((a, b) => a.place - b.place);
    if (!living.length) return waiting(activation, 'lion.board', key,
      { state: 'conflict', source: observed.source, reason: 'living_board_empty' });
    return { state: 'bound', value: { targetId: living.at(-1).playerId, refs: observed.refs } };
  },
  // 只输出原有场内约束，实际违规与扣分由共同管线处理。
  emit: (activation, _ctx, resolved) => emitTargets(activation, 'elimination.adjudicate',
    [resolved.targetId], effectiveRound(activation), resolved.refs),
  // 成就：只读归档裁决对象、实际执行与决赛完整榜，不重算历史分数。
  achievements: {
    definitions: [
      { id: 'king_of_forest', title: '森林之王',
        description: '决赛仅剩两人时，狮子完成裁决淘汰第二名，并获得本局第一名。', order: 11 },
      { id: 'fallen_lion_king', title: '王者落幕', description: '狮子的裁决实际淘汰了自己。', order: 18 },
    ],
    forUse({ snapshot, results, declaration, instance, review, result, fromRound, finalRound, ownerName, helpers }) {
      const awards = [];
      const { runtimeSkillEffect, eliminationRoundFor } = helpers.readers;
      const confirmed = helpers.readers.archivedExecutionConfirmed(snapshot, declaration);
      if (Number.isInteger(result.rank) && result.rank >= 2 && result.rank <= 8 && confirmed) {
        try {
          const effect = runtimeSkillEffect(snapshot, declaration);
          if (!effect.immune && !effect.ineffective && !effect.awaitingTarget && effect.targetIds?.[0] === instance.subject &&
              effect.effectRound >= fromRound && effect.effectRound <= finalRound &&
              eliminationRoundFor(snapshot, instance.subject) === effect.effectRound) {
            awards.push({ name: ownerName, id: 'fallen_lion_king' });
          }
        } catch { /* Missing execution facts do not prove self-elimination. */ }
      }
      if (result.rank === 1 && confirmed) {
        if (snapshot.roster.players.length !== 8) return awards;
        let effect;
        try { effect = runtimeSkillEffect(snapshot, declaration); } catch { return awards; }
        const targetId = effect.targetIds?.[0];
        const effectRound = effect.effectRound;
        if (effect.immune || effect.ineffective || effect.awaitingTarget || results.get(targetId)?.rank !== 2) return awards;
        if (lionSelectionFor(declaration, review) === CURRENT_LION_SELECTION) {
          const binding = currentLionBinding(snapshot, declaration), board = binding?.board;
          if (board?.gameRound !== effectRound
            || board.phase !== 'recruit' || board.boundary !== 'round_start') return awards;
          const proof = evaluateLionSurvivorBoard({ room: snapshot, gameRound: effectRound, players: board.players });
          if (proof.state !== 'satisfied' || proof.boardDigest !== binding.boardDigest || proof.targetId !== binding.targetId
            || proof.livingPlayerIds.length !== 2 || !proof.livingPlayerIds.includes(instance.subject)
            || !proof.livingPlayerIds.includes(targetId)) return awards;
        }
        // 已知更晚死亡会否定决赛两人场景；旧归档缺失其他人的时点不补造。
        const laterDeath = [...results.values()]
          .some(other => other.rank >= 3 && eliminationRoundFor(snapshot, other.playerId) > effectRound);
        if (!laterDeath && results.size === 8 && eliminationRoundFor(snapshot, targetId) === effectRound) {
          awards.push({ name: ownerName, id: 'king_of_forest' });
        }
      }
      return awards;
    },
  },
  // 文案与演示：保留原有展示模板，不虚构额外演示与判定。
  present: { catalogKey: 'lion', formKey: 'lion_declaration', texts: {} },
  // 演示：声明顺序、独立招募榜与真实时钟都只在隔离教学中使用。
  demo: {
    opening: { declarationPriority: 1 },
    declarations({ start }) { return [{ gameRound: Math.max(10, start) }]; },
    plans({ purpose, room, request, helpers }) {
      if (purpose === 'clock') {
        const gameRound = Number(request.payload?.effectiveRound);
        return Number.isSafeInteger(gameRound) ? [helpers.factPlan('game.clock', {},
          { gameRound, phase: 'recruit' }, `clock-${gameRound}-physical`)] : null;
      }
      if (purpose !== 'board') return null;
      const projection = room.current.ruleProjection ?? {};
      const state = projection.executionStates?.[request.id];
      if (!state || state.lionTargetState !== 'awaiting_board') return null;
      const finalRound = projection.terminal?.state === 'known' ? Number(projection.terminal.value) : null;
      const gameRound = Number(request.payload?.effectiveRound ?? request.payload?.gameRound + 1);
      if (!Number.isSafeInteger(gameRound) || finalRound != null && finalRound < gameRound) return null;
      const order = [...room.roster.players].sort((left, right) => left.seat - right.seat).map(player => player.id);
      const players = helpers.demoBoardPlayers(room, gameRound, order);
      if (!players.some(player => player.health > 0)) return null;
      return [{ actor: 'judge', lesson: 'lion-survivor-board', payload: {
        type: 'record_lion_survivor_board', requestId: request.id, gameRound, players, confirmed: true,
        note: `独立演示：模拟第 ${gameRound} 回合招募开始的完整八人游戏榜；榜位与生命只属于本演示。`,
      } }];
    },
  },
});
