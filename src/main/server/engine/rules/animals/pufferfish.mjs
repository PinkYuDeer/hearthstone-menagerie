import { eliminationValues } from '#server/engine/rules/shared/fact-records.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { sourcesOf } from '#server/engine/rules/shared/source-inputs.mjs';
import { effectiveCombatEvents } from '#server/ingest/combat/ingest-combat-state.mjs';
/** 河豚：真实死亡后按下一回合招募榜推导爆炸出局顺序；免疫和反弹保护者继续比赛。
 * 同回合自然死亡按死后榜名次更后者先爆炸，已被前次爆炸淘汰者不再触发。
 * 依据：图鉴「毒液飞溅」、发布计划 R1.5 第二部分第 6 条、用户确认；最后确认：2026-11-06。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { contains } from '#server/engine/rules/shared/windows.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { known, unknown, conflict, uniqueRefs } from '#server/engine/rules/facts/support/common.mjs';
import { GRANT_PRIORITY } from '#server/engine/rules/shared/rule-constants.mjs';

// 图鉴：执行后公开条目与照片署名逐字段保留，不改写说明。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 26, name: '河豚', emoji: '🐡', title: '爆裂终局', status: '新角色', skill: '毒液飞溅', effect: '跟你们爆了！',
  brief: '真实死亡后按下一回合招募榜引爆；反弹保护者与熊可幸存。', when: '进入对局自动生效',
  rules: '进入对局自动生效。真实死亡时，按死亡回合及死亡后下一回合招募开始的真实排行榜推导爆炸出局顺序，不依赖击杀归属；包括没有战斗的投降、自伤死亡。免疫者与受反弹保护者幸存，多名幸存者继续比赛，直至分出名次。',
  note: '自动采集或由裁判通过通用事实登记真实死亡回合，以及死亡后下一回合招募开始的完整八人排行榜与生命；不补造战斗或击杀，不用最终名次代替该时点的榜单。缺证或榜单与死亡、真实终局矛盾时待补证或更正，再重新推导；多名幸存者继续登记后续真实事实与名次。',
  position: '跟你们爆了！',
  interactions: [
    "爆炸不直接产生动物技能分；按死亡后下一回合招募榜的存活顺序推导本次出局者，已出局者保留顺序、不随反弹翻转或复活，幸存者按后续结果排名；同回合多个本技能主体自然死亡时，死后榜名次更靠后者"
      + "先爆炸，被先前爆炸淘汰者不再触发。",
    "先免疫后反弹，免疫者直接幸存、不再处理反弹；反弹作用于技能主体时将本次其余爆炸出局者倒序，作用于其他存活者时使其幸存，两者可同时生效，多名幸存者继续游戏；多层按既有顺序处理，奇数反转、"
      + "偶数恢复。复制或共生仍仅由实际主体在有效窗口内的真实死亡触发；首局共生不追溯第 9 回合前死亡。"
  ],
  changedVersion: '1013',
  photo: { id: 26, src: 'assets/animal-photos/pufferfish.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Pufferfish.jpg', author: 'Brocken Inaglory',
    license: 'CC BY-SA 3.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0', position: '50% 50%' },
};

// 参数：爆炸只重排名次，没有直接技能分参数。
/** @type {import('../declaration-types.js').AnimalDefinition['params']} */
const params = {};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', additionalProperties: false };

// 声明：被动真实死亡触发，不伪造发动申请。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
  crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：死亡与紧邻下一招募榜为爆炸依据，名次和终局用于核验幸存者后续结果。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 实际死亡回合与爆炸后的投影死亡回合，单位：游戏回合。
  'eliminationRound',
  // 死亡后下一回合的完整招募榜与生命，确定死亡后缀和存活顺序。
  'board.recruitStart',
  // 幸存者继续比赛后的真实最终名次。
  'placement.final',
  // 真实终局与推导终局边界，拒绝矛盾死亡时间。
  'game.terminal',
];

// 交互：熊先免疫，反弹改变爆炸去向；爆炸本身不产生动物技能分。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'constraint',
  armor: 'none', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：沿通用裁判事实入口登记真实死亡、完整榜和幸存者后续结果。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'death', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'eliminationRound' },
  { id: 'next-board', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'board.recruitStart' },
  { id: 'survivor-placement', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'placement.final' },
  { id: 'terminal', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'game.terminal' },
];

/** Unmodified flat signature/audit carriers only; business reads use F.triggerEvidence.
 * @typedef {import('#server/engine/room/records/observation-input-types.js').OriginalObservationValue} OriginalAuditValue */
/** @typedef {import('#server/engine/room/records/decision-record-types.js').CombatEventReview<{
 * ingestPufferfishManualTrigger?: OriginalAuditValue, ingestPufferfishTrigger?: OriginalAuditValue,
 * ingestPufferfish?: OriginalAuditValue
 * }>} PufferfishCombatEventReview */

// 归档读取：以下函数只解释确认过的原记录及trace，不重算或写入保存分数。
function archivedFinishedGameRound(room, ctx) {
  const { combatScope, roleForSkill, godStartRound, bearImmunityWindows,
    isArmorSkill, reflectionLayerLedger, eliminationRoundFor, assertArchivedRound, loadAnimal } = ctx;
  function pufferfishDeathEvents(room, { includeUnproven = false } = {}) {
    const requiresTrigger = sourcesOf(room, 'context')[0]?.data.roomRound === room.meta?.gameNumber;
    const deaths = effectiveCombatEvents(room).filter(event => {
      const evidence = event.triggerEvidence;
      return event.lethal !== false && event.killerId !== event.victimId
        && (includeUnproven || evidence?.manual || (evidence?.marker
          ? evidence.marker.state === 'active' && (evidence.marker.authority === 'human'
            || evidence.marker.scopeKey === JSON.stringify(combatScope(room)))
          : evidence?.trigger || !requiresTrigger && (!evidence?.combatMarker || evidence.combatMarker.authority === 'human')))
        && ctx.deriveGrants(room).some(instance => instance.state === 'active' && instance.animalKey === 'pufferfish'
          && instance.subject === event.victimId && contains(instance.grantWindow, event.gameRound));
    });
    const seen = new Set();
    return deaths.sort((a, b) => a.gameRound - b.gameRound
      || (triggerIncludes(a, b.victimId) ? -1 : triggerIncludes(b, a.victimId) ? 1 : 0)).filter(event => {
      if (seen.has(event.victimId)) return false;
      seen.add(event.victimId);
      return true;
    });
  }

  // Sorting uses nullish optional access, while survivor selection uses truthiness.
  // Keep unusable/falsy triggers lazy: an inactive marker may shield them entirely.
  function triggerAlive(event) {
    const trigger = event.triggerEvidence?.trigger;
    if (!trigger || trigger.kind === 'unusable') throw new TypeError('Archive pufferfish trigger evidence is unusable');
    return trigger.alivePlayerIds;
  }
  function triggerIncludes(event, playerId) {
    return event.triggerEvidence?.trigger == null ? false : triggerAlive(event).includes(playerId);
  }

  function pufferfishEndEvent(room) {
    return pufferfishDeathEvents(room)[0];
  }

  function pufferfishSurvivorIds(room) {
    const event = pufferfishEndEvent(room);
    if (!event) return [];
    if (event.triggerEvidence?.trigger) return [...triggerAlive(event)];
    const before = room.current.pufferfishPreviousRankings ?? room.current.rankings ?? [];
    const deaths = effectiveCombatEvents(room);
    // Frozen archive field (table B delete class). Only reached through the
    // archive-guarded pufferfish projection; the command layer never writes it.
    const confirmedRound = id => {
      const round = eliminationValues(room)[id];
      return round != null && room.current.pufferfishAutomaticEliminations?.[id] !== round ? round : null;
    };
    const rankedOut = new Set(before.every(Boolean) ? [] : before.filter((id, index) =>
      id && index > 0 && (confirmedRound(id) == null || confirmedRound(id) <= event.gameRound)));
    // The saved living list is derived and may include a now-suspended death.
    // Rebuild from the real snapshot or original ranks and current effective facts.
    const candidates = event.alivePlayerIds ?? (room.roster.players ?? []).map(player => player.id);
    return candidates.filter(id => id !== event.victimId && (event.alivePlayerIds || !rankedOut.has(id))
      && !deaths.some(death => death.lethal !== false && death.victimId === id && death.gameRound <= event.gameRound)
      && (confirmedRound(id) == null || confirmedRound(id) > event.gameRound));
  }

  /** Source reflection reverses the blast order; recipient reflection prevents
   * that recipient's blast elimination. Each target has its own ordered ledger. */
  function pufferfishExplosionState(room) {
    const event = pufferfishEndEvent(room);
    if (!event) return null;
    return pufferfishEffectForEvent(room, event, pufferfishSurvivorIds(room));
  }

  function pufferfishEffectForEvent(room, event, alivePlayerIds) {
    const endRound = event.gameRound;
    const bears = new Set(bearImmunityWindows(room).filter(window => endRound >= window.fromRound).map(window => window.playerId));
    const reflectors = declarationUses(room).filter(skill => declarationReview(room, skill)?.status === 'approved'
      && skill.kind !== 'copy'
      && loadAnimal(roleForSkill(room, skill)).intercept?.slot === 'reflection' && !isArmorSkill(room, skill)
      && (skill.actorType !== 'god' || room.current.god?.boundPlayerId && skill.playerId === room.current.god.boundPlayerId)
      && endRound >= godStartRound(room, skill));
    const layersFor = id => bears.has(id) ? [] : reflectionLayerLedger(reflectors.filter(skill => skill.payload.targetId === id), id, room);
    const sourceLayers = layersFor(event.victimId);
    const protectionLayers = alivePlayerIds.flatMap(id => layersFor(id).map(layer => ({ ...layer, targetId: id })));
    const protectedPlayerIds = alivePlayerIds.filter(id => bears.has(id)
      || protectionLayers.filter(layer => layer.targetId === id).length % 2 === 1);
    return { event, alivePlayerIds, protectedPlayerIds, reversed: sourceLayers.length % 2 === 1, sourceLayers, protectionLayers };
  }

  /** A copied pufferfish can survive an earlier blast, then trigger its own.
   * Reuse the first blast's survivors so later triggers never revive anyone.
   * Archive-only: reachable through finishedGameRoundFor's confirmed-round guard. */
  function pufferfishExplosions(room) {
    const first = pufferfishExplosionState(room);
    if (!first) return [];
    const result = [first];
    let survivors = first.protectedPlayerIds;
    for (const event of pufferfishDeathEvents(room).slice(1)) {
      if (!survivors.includes(event.victimId)) continue;
      const alive = event.triggerEvidence?.trigger ? survivors.filter(id => triggerAlive(event).includes(id))
        : survivors.filter(id => id !== event.victimId
          && !effectiveCombatEvents(room).some(death => death.lethal !== false && death.victimId === id
          && death.gameRound <= event.gameRound)
          && (eliminationRoundFor(room, id) == null || eliminationRoundFor(room, id) >= event.gameRound));
      const effect = pufferfishEffectForEvent(room, event, alive);
      result.push(effect);
      survivors = effect.protectedPlayerIds;
    }
    return result;
  }

  function finishedGameRoundFor(room) {
    assertArchivedRound(room, 'finishedGameRoundFor');
    const effect = pufferfishExplosions(room).at(-1);
    if (effect && effect.protectedPlayerIds.length <= 1) return effect.event.gameRound;
    const lastDeath = eliminationRoundFor(room, room.current?.rankings?.[1]);
    return effect && lastDeath <= effect.event.gameRound ? undefined : lastDeath;
  }

  return finishedGameRoundFor(room);
}

// 计分：以下名次投影函数保持原算法；只按事实与交互逐次推导爆炸，不登记新事实。
const result = (value, refs = [], extra = {}) => known(value, 'puffer_projection', { refs: uniqueRefs(refs), ...extra });
const unresolved = reason => unknown(reason, 'puffer_projection');
const compare = (left, right) => GRANT_PRIORITY[left.instance.origin] - GRANT_PRIORITY[right.instance.origin]
  || left.instance.instanceId.localeCompare(right.instance.instanceId);

/** Bear protection and reflection apply only as this animal declares them in `interactions`. */
function protections(activation, alive, round, runtime, sourceRefs) {
  const refs = [...sourceRefs], layers = [], protectedIds = [], triggered = [];
  for (const playerId of [activation.instance.subject, ...alive]) {
    const immune = interactions.immunity === 'none' ? result(false) : runtime.targetProtection(playerId, round);
    refs.push(...(immune.refs ?? []));
    if (immune.state !== 'known') return { outcome: immune };
    if (immune.value) {
      if (playerId !== activation.instance.subject) protectedIds.push(playerId);
      triggered.push(...(runtime.layers ?? []).filter(layer => layer.slot === 'immunity'
        && layer.targetId === playerId && contains(layer.window, round)).map(layer => layer.key));
      continue;
    }
    const reflection = interactions.reflection === 'none' ? result([]) : runtime.reflectionLayers(playerId, round);
    refs.push(...(reflection.refs ?? []));
    if (reflection.state !== 'known') return { outcome: reflection };
    layers.push(...reflection.value.map(layer => ({ ...layer, targetId: playerId })));
    triggered.push(...reflection.value.map(layer => layer.key).filter(key => key != null));
    if (playerId !== activation.instance.subject && reflection.value.length % 2) protectedIds.push(playerId);
  }
  return { outcome: result(null), refs, protectedIds, layers, triggered,
    reversed: layers.filter(layer => layer.targetId === activation.instance.subject).length % 2 === 1 };
}

function rewards(activation, event, layers, refs) {
  return layers.flatMap(layer => layer.selfReflection ? [] : [score(layer.activation, 'puffer.reflection',
    layer.subjectId, layer.nonScoreReward, { tags: ['derived'], round: event.gameRound,
      discriminator: { eventId: event.id, targetId: layer.targetId }, refs: uniqueRefs([...refs, ...(layer.refs ?? [])]),
      label: { key: 'reward', args: { delta: layer.nonScoreReward } },
      reflectionReward: true, nonScoreReflection: true, reflectedPlayerId: layer.targetId,
      reflectedRequestId: activation.use?.id ?? activation.instance.instanceId,
      combatEventId: event.id, reflectionLayerIndex: layers.filter(item => item.targetId === layer.targetId).indexOf(layer),
      backlash: layer.nonScoreReward < 0 })]);
}

/** All abilities on one physical subject share one explosion, in death-round order. */
export function applyPufferPlacement({ activations, placements, terminal, contextFor, interactions }) {
  const ordered = activations.toSorted(compare), first = ordered[0], ids = placements.map(row => row.playerId);
  const base = contextFor(first).facts, needs = [], effects = [], blasts = [], blastCandidates = [], triggered = [];
  const actualEnd = base.get('game.terminal', { kind: 'rules' });
  const observedEnd = actualEnd.state === 'known' && actualEnd.refs.some(ref =>
    ref.kind === 'game.terminal' && ['human', 'automatic'].includes(ref.source));
  const projectedDeaths = new Map(), fired = new Set(), excluded = new Set(), simultaneous = new Set();
  let remaining = [...ids], suffix = [], last = null;
  const ask = (activation, outcome, kind, key, slot) => needs.push(need(activation, outcome, { kind, key, slot }));
  const factsNow = () => base.withProjection({ eliminations: [...projectedDeaths].map(([playerId, outcome]) =>
    ({ playerId, outcome })), terminal: unresolved('physical_terminal_pending') });
  const timings = facts => ids.map(playerId => ({ playerId,
    outcome: projectedDeaths.get(playerId) ?? facts.get('eliminationRound', { playerId }) }));
  const unavailable = outcome => immutable({
    placements: ids.map(playerId => ({ playerId, outcome })), eliminations: timings(factsNow()),
    terminal: outcome, effects: [], needs, blasts: [], blastCandidates, triggered: [],
  });
  while (true) {
    const facts = factsNow(), candidates = new Map(), pending = [];
    for (const activation of ordered) {
      const subject = activation.instance.subject;
      if (fired.has(subject) || excluded.has(activation.instance.instanceId)) continue;
      // Natural deaths in the same round still fire in their observed order.
      // A living subject eliminated by an earlier blast cannot fire later.
      if (last && !remaining.includes(subject) && !simultaneous.has(subject)) {
        excluded.add(activation.instance.instanceId);
        continue;
      }
      const death = facts.get('eliminationRound', { playerId: subject });
      if (death.state !== 'known') {
        const rank = facts.get('placement.final', { playerId: subject });
        if (death.state === 'unknown' && rank.state === 'known' && rank.value === 1 && terminal.state === 'known') {
          excluded.add(activation.instance.instanceId);
          effects.push(note(activation, 'puffer.trigger', { refs: [...death.refs, ...rank.refs, ...(terminal.refs ?? [])],
            label: { key: 'notTriggered' } }));
        } else pending.push({ activation, death, subject });
        continue;
      }
      if (!contains(activation.window, death.value)) {
        excluded.add(activation.instance.instanceId);
        effects.push(note(activation, 'puffer.trigger', { refs: death.refs, label: { key: 'outsideWindow' } }));
        continue;
      }
      // A projected blast may shorten the game, but cannot move an observed end later.
      if (observedEnd && death.value > actualEnd.value) {
        const outcome = { ...conflict('puffer_death_after_game_end', 'game.terminal'),
          refs: uniqueRefs([...death.refs, ...actualEnd.refs]) };
        ask(activation, outcome, 'eliminationRound', { playerId: subject }, 'gameEnd');
        continue;
      }
      const previous = candidates.get(subject);
      if (previous) {
        previous.activations.push(activation);
        previous.refs.push(...death.refs);
      }
      else candidates.set(subject, { activation, activations: [activation], subject, round: death.value, refs: [...death.refs] });
    }
    if (needs.length) return unavailable(unresolved('puffer_death_unresolved'));
    if (!candidates.size) {
      for (const row of pending) ask(row.activation, row.death, 'eliminationRound', { playerId: row.subject }, 'death');
      if (needs.length) return unavailable(unresolved('puffer_death_unresolved'));
      break;
    }
    const nextRound = Math.min(...[...candidates.values()].map(row => row.round));
    const batch = [...candidates.values()].filter(row => row.round === nextRound);
    const key = { gameRound: nextRound + 1 };
    const board = facts.get('board.recruitStart', key);
    if (board.state !== 'known') {
      for (const row of batch) {
        blastCandidates.push({ event: { id: JSON.stringify(['death', row.subject, row.round]),
          victimId: row.subject, gameRound: row.round }, alivePlayerIds: [], protectedPlayerIds: [],
          awaitingRankings: board.state !== 'conflict', ...(board.state === 'conflict' ? { rankingsConflict: true } : {}) });
        ask(row.activation, board, 'board.recruitStart', key, 'nextRecruitBoard');
      }
      return unavailable(board);
    }
    const table = board.value.players.toSorted((a, b) => a.place - b.place);
    const firstDead = table.findIndex(player => player.health <= 0);
    const invalid = table.length !== ids.length || new Set(table.map(player => player.playerId)).size !== ids.length
      || table.some((player, index) => !ids.includes(player.playerId) || player.place !== index + 1)
      || batch.some(row => !table.some(player => player.playerId === row.subject && player.health <= 0)) || firstDead < 0
      || table.slice(firstDead).some(player => player.health > 0);
    if (invalid) {
      const outcome = conflict('puffer_next_board_invalid', 'board.recruitStart');
      for (const row of batch) {
        blastCandidates.push({ event: { id: JSON.stringify(['death', row.subject, row.round]),
          victimId: row.subject, gameRound: row.round }, alivePlayerIds: [], protectedPlayerIds: [],
          awaitingRankings: false, rankingsConflict: true });
        ask(row.activation, outcome, 'board.recruitStart', key, 'nextRecruitBoard');
      }
      return unavailable(outcome);
    }
    // User-confirmed order: larger place (worse rank) explodes first. The
    // complete board makes places unique; grant/record ordering is irrelevant.
    const places = new Map(table.map(player => [player.playerId, player.place]));
    const row = batch.toSorted((a, b) => places.get(b.subject) - places.get(a.subject))[0];
    for (const other of batch) simultaneous.add(other.subject);
    const event = { id: JSON.stringify(['death', row.subject, row.round]), victimId: row.subject, gameRound: row.round };
    const candidate = { event, alivePlayerIds: [], protectedPlayerIds: [], awaitingRankings: true };
    blastCandidates.push(candidate);
    const contradictions = table.filter(player => remaining.includes(player.playerId) && !projectedDeaths.has(player.playerId))
      .map(player => ({ player, death: facts.get('eliminationRound', { playerId: player.playerId }) }))
      .filter(({ player, death }) => death.state === 'conflict' || death.state === 'known'
        && (player.health > 0 ? death.value <= row.round : death.value > row.round));
    if (contradictions.length) {
      Object.assign(candidate, { awaitingRankings: false, rankingsConflict: true });
      const outcome = conflict('puffer_board_death_timing_conflict', 'board.recruitStart');
      ask(row.activation, { ...outcome, refs: uniqueRefs([...board.refs,
        ...contradictions.flatMap(item => item.death.refs)]) }, 'board.recruitStart', key, 'deathTiming');
      return unavailable(outcome);
    }
    const boardAlive = table.filter(player => player.health > 0).map(player => player.playerId);
    // Earlier casualties stay out even if a later physical board still shows them alive.
    const alive = boardAlive.filter(playerId => remaining.includes(playerId));
    const prior = table.filter(player => player.health <= 0 && remaining.includes(player.playerId))
      .map(player => player.playerId);
    for (const other of pending.filter(item => prior.includes(item.subject)))
      ask(other.activation, other.death, 'eliminationRound', { playerId: other.subject }, 'death');
    if (needs.length) return unavailable(unresolved('puffer_death_unresolved'));
    const missing = remaining.filter(playerId => !alive.includes(playerId) && !prior.includes(playerId));
    if (missing.length) {
      const outcome = conflict('puffer_population_missing', 'board.recruitStart');
      ask(row.activation, outcome, 'board.recruitStart', key, 'population');
      return unavailable(outcome);
    }
    const protectedState = protections(row.activation, alive, row.round, interactions, [...row.refs, ...board.refs]);
    if (protectedState.outcome.state !== 'known') {
      ask(row.activation, protectedState.outcome, 'board.recruitStart', key, 'interactions');
      return unavailable(protectedState.outcome);
    }
    const refs = protectedState.refs;
    const casualties = alive.filter(playerId => !protectedState.protectedIds.includes(playerId));
    const newDead = protectedState.reversed ? casualties.toReversed() : casualties;
    suffix = [...newDead, ...prior, ...suffix];
    for (const playerId of casualties) projectedDeaths.set(playerId, result(row.round, refs));
    // Ordinary deaths keep their actual timing; a board alone never invents it.
    projectedDeaths.set(row.subject, result(row.round, refs));
    Object.assign(candidate, { alivePlayerIds: alive, protectedPlayerIds: protectedState.protectedIds,
      reversed: protectedState.reversed, awaitingRankings: false });
    const publicLayers = protectedState.layers.map(({ source, instanceId, useId, origin, subjectId, targetId,
      selfReflection, nonScoreReward, rewardSign, refs }) => ({ source, instanceId, useId, origin, subjectId, targetId,
      selfReflection, nonScoreReward, rewardSign, refs }));
    blasts.push({ event, alivePlayerIds: alive, protectedPlayerIds: protectedState.protectedIds,
      reversed: protectedState.reversed, refs: uniqueRefs(refs), layers: publicLayers,
      sourceLayers: publicLayers.filter(layer => layer.targetId === row.subject),
      protectionLayers: publicLayers.filter(layer => layer.targetId !== row.subject) });
    effects.push(...rewards(row.activation, event, protectedState.layers, refs));
    for (const activation of row.activations) effects.push(note(activation, 'puffer.trigger', { round: row.round,
      label: { key: 'triggered', args: { gameRound: row.round } }, refs, combatEventId: event.id }));
    triggered.push(...protectedState.triggered);
    fired.add(row.subject);
    remaining = protectedState.protectedIds;
    last = row;
  }
  if (!last) return immutable({ placements, terminal, effects, needs, blasts, blastCandidates, triggered });
  const facts = factsNow(), refs = blasts.flatMap(blast => blast.refs);
  let survivors;
  if (remaining.length <= 1) survivors = remaining;
  else {
    const ranks = remaining.map(playerId => ({ playerId, outcome: facts.get('placement.final', { playerId }) }));
    const valid = ranks.every(row => row.outcome.state === 'known' && row.outcome.value <= remaining.length)
      && new Set(ranks.map(row => row.outcome.value)).size === remaining.length;
    survivors = valid ? ranks.toSorted((a, b) => a.outcome.value - b.outcome.value).map(row => row.playerId)
      : Array(remaining.length).fill(null);
    if (!valid) for (const row of ranks) ask(last.activation,
      row.outcome.state === 'known' ? unresolved('puffer_survivor_placement_missing') : row.outcome,
      'placement.final', { playerId: row.playerId }, 'survivorPlacement');
  }
  const rankings = [...survivors, ...suffix];
  let endpoint;
  if (remaining.length <= 1) endpoint = result(last.round, refs,
    remaining.length ? {} : { eliminatedWinnerId: rankings[0] });
  else {
    const second = survivors[1], death = second == null ? unresolved('puffer_survivor_terminal_missing')
      : facts.get('eliminationRound', { playerId: second });
    endpoint = death.state === 'known' && death.value > last.round ? death
      : death.state === 'conflict' ? death : unresolved('puffer_survivor_terminal_missing');
    if (endpoint.state === 'known' && observedEnd && endpoint.value > actualEnd.value)
      endpoint = { ...conflict('puffer_survivor_after_game_end', 'game.terminal'),
        refs: uniqueRefs([...endpoint.refs, ...actualEnd.refs]) };
    if (endpoint.state !== 'known') ask(last.activation, endpoint, 'eliminationRound',
      { playerId: second }, 'survivorTerminal');
  }
  return immutable({ placements: ids.map(playerId => ({ playerId, outcome: rankings.includes(playerId)
    ? result(rankings.indexOf(playerId) + 1, refs) : unresolved('puffer_survivor_placement_missing') })),
    eliminations: timings(facts), terminal: endpoint, effects, needs, blasts, blastCandidates,
    triggered: [...new Set(triggered)] });
}

export default defineAnimal({
  key: 'pufferfish', archetype: 'passivePlacement', status: 'released', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  records: { finishedGameRound: archivedFinishedGameRound,
    recordFields(site) {
      return site === 'combatReviewAudit' ? ['ingestPufferfishManualTrigger', 'ingestPufferfishTrigger', 'ingestPufferfish'] : [];
    } },
  placement: { slot: 'placement', apply: applyPufferPlacement },
  // 成就：冻结原真正击杀与未触发标签的归档证明，不按新爆炸事实重新发奖。
  achievements: {
    definitions: [{ id: 'bomb_defusal_expert', title: '拆弹专家',
      description: '河豚在同一局未引爆并最终夺冠。', order: 17 }],
    forUse({ instance, result, trace, fromRound, finalRound, ownerName, helpers }) {
      const exploded = helpers.combatEvents.some(event => event.victimId === instance.subject
        && event.killerId !== event.victimId && event.lethal !== false
        && event.gameRound >= fromRound && event.gameRound <= finalRound);
      return result.rank === 1 && !exploded && trace.some(entry => entry.delta === 0
        && /^(?:上帝共生 · )?河豚·毒液飞溅：未记录真正击杀，本项不触发$/.test(entry.label ?? '')) && ownerName
        ? [{ name: ownerName, id: 'bomb_defusal_expert' }] : [];
    },
  },
  // 文案与演示：保留原触发、缺证与爆炸提示，不新增专属脚本。
  present: { catalogKey: 'pufferfish', formKey: null, texts: {
    triggered: ({ gameRound }) => `毒液飞溅：第${gameRound}回合死亡，按下一回合排行榜引爆；受保护者继续比赛`,
    notTriggered: '毒液飞溅：已确认能力窗口内没有死亡，本项不触发',
    outsideWindow: '本次死亡不在能力有效窗口内',
    notice: ({ rankingsConflict, awaitingRankings, protectedCount }) => {
      const progress = rankingsConflict ? '排行榜存在冲突，请裁判核对'
        : awaitingRankings ? '请登记死亡后下一回合排行榜' : '已推导爆炸出局顺序';
      return awaitingRankings || rankingsConflict ? `河豚已死亡；${progress}`
        : `河豚已引爆；${progress}，${protectedCount}位受保护选手继续比赛`;
    },
  } },
  // 演示：原独立教学的候选与顺序，不参与真实计分或采集。
  demo: { opening: { skipOpeningGod: true } },
});
