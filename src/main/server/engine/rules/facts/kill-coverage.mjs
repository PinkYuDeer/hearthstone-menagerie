/**
 * 取证约束：
 * 覆盖范围读取与共享范围查询位于 `facts/kill-coverage.mjs`，通用审计引用位于 `facts/support/record-refs.mjs`。输入适配器
 * 直接从时钟事实读取人工优先的时钟，避免单事实加载依赖整个事实目录。
 *
 * 战果、勇、实际损失和击杀范围按选手、类别与每个所选回合读取基础证据，缺回合不推零；人工不完整范围优先，已知对位/致死/损
 * 失矛盾不能闭合。首次击杀对所有来源检查1至候选回合的`kills`覆盖，窗口外候选和旧嵌入注记也不能跳过。旧技能范围确认缺少物
 * 理谓词方向，不升级为通用证明，审计原样保留。
 *
 * 幽灵战斗的损失/击杀范围只闭合真实本地主体：严格战果与下一回合完整原子榜须同来源、同区间且全跨度连续；不产生零事件或幽
 * 灵本人的范围。证明须匹配当前真实对手与战果，人工更正、独立反证及不完整范围优先，不能借旧对位证明闭合另一场战斗。
 */
/** Physical interval proofs. Missing observations never establish a zero. */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, playerField, roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { keyObject, known, unknown, conflict, integer, requestedBounds, uniqueRefs }
  from '#server/engine/rules/facts/support/common.mjs';
import { at, whole, contains } from '#server/engine/rules/shared/windows.mjs';
import battleResultFact from '#server/engine/rules/facts/battle-result.mjs';
import recruitBoardFact from '#server/engine/rules/facts/board-recruit-start.mjs';
import { intervalInterrupted } from '#server/ingest/storage/continuity.mjs';

const boundaries = { battles: 'combatResult', courage: 'combatResult', survival: 'combatResult',
  damage: 'recruitStart', kills: 'recruitStart' };
const complete = (noTrigger = false, notApplicable = false) => known({ noTrigger, notApplicable }, 'physical_facts');
const withRefs = (result, rows) => ({ ...result, refs: uniqueRefs(rows.flatMap(row => row.refs ?? [])) });

function automaticGhostCoverage(room, snapshot) {
  const boards = recruitBoardFact.automatic.extract(room, snapshot).filter(row => row.state === 'known');
  return battleResultFact.automatic.extract(room, snapshot)
    .filter(row => row.state === 'known' && row.value.ghost === true && row.outcome != null)
    .flatMap(battle => {
      const source = snapshot.sources.find(row => row.sourceId === battle.sourceId);
      const start = Math.min(battle.seq, ...battle.refs.flatMap(ref => ref.identity?.sourceId === battle.sourceId
        ? [ref.identity.seq] : []));
      return boards.filter(board => board.sourceId === battle.sourceId && board.intervalId === battle.intervalId
        && board.key.gameRound === battle.key.gameRound + 1 && board.seq > battle.seq
        && !intervalInterrupted(snapshot, source, start, board.seq, battle.intervalId,
          ['players', 'combatOpenings', 'combatResults'])).flatMap(board => {
        const dead = board.value.players.find(row => row.playerId === battle.value.opponentId)?.health <= 0;
        return ['damage', 'kills'].map(metric => ({ ...battle,
          key: { playerId: battle.key.playerId, metric, fromRound: battle.key.gameRound, throughRound: battle.key.gameRound },
          state: dead ? 'known' : 'conflict', value: dead ? { closed: true, complete: true, noTrigger: true } : null,
          refs: [...battle.refs, ...board.refs], ...(!dead ? { reason: 'ghost_next_recruit_player_alive' } : {}) }));
      });
    });
}

function ghostCoverage(context, playerId, metric, gameRound, battle, observed) {
  const actual = context.get('opponent.actual', { playerId, gameRound });
  if (actual.state === 'conflict' || actual.source === 'human' && actual.state !== 'known') return actual;
  if (actual.state === 'known' && (actual.value.ghost !== true || actual.value.opponentId !== battle.value.opponentId))
    return withRefs(conflict('ghost_actual_opponent_disagrees'), [battle, actual]);
  const board = context.get('board.recruitStart', { gameRound: gameRound + 1 });
  if (board.state !== 'known') return withRefs(board, [battle, actual, board]);
  if (!(board.value.players.find(row => row.playerId === battle.value.opponentId)?.health <= 0))
    return withRefs(conflict('ghost_next_recruit_player_alive'), [battle, actual, board]);
  const damage = context.observe('damage', at(gameRound));
  const relatedDamage = damage.items.filter(row => [playerId, battle.value.opponentId].includes(row.value?.playerId)
    || [playerId, battle.value.opponentId].includes(row.value?.killerId)
    || row.refs.some(ref => [playerId, battle.value.opponentId].includes(ref.key?.playerId)
      || [playerId, battle.value.opponentId].includes(ref.key?.killerId)));
  const kills = context.observe('kill', at(gameRound));
  const related = kills.items.filter(row => [playerId, battle.value.opponentId].includes(row.value?.killerId)
    || [playerId, battle.value.opponentId].includes(row.value?.victimId)
    || row.refs.some(ref => [playerId, battle.value.opponentId].includes(ref.key?.killerId)
      || [playerId, battle.value.opponentId].includes(ref.key?.victimId)));
  const rows = [battle, actual, board, ...(observed ? [observed] : []), ...related, ...relatedDamage];
  const observations = [...related, ...relatedDamage];
  const disputed = observations.find(row => row.state === 'conflict') ?? observations.find(row => row.state !== 'known');
  if (disputed) return withRefs(disputed, rows);
  if (observations.length || observed?.items.some(row => row.state === 'known'))
    return withRefs(conflict('ghost_has_real_battle_observation'), rows);
  if (observed?.items.length) return withRefs(observed, rows);
  const proof = context.automatic?.('kill.coverage', { playerId, metric, fromRound: gameRound, throughRound: gameRound });
  const rawBattle = context.automatic?.('battle.result', { playerId, gameRound });
  if (proof?.state === 'known' && (rawBattle?.state !== 'known'
    || rawBattle.value.ghost !== true || rawBattle.value.opponentId !== battle.value.opponentId
    || rawBattle.value.outcome !== battle.value.outcome))
    return withRefs(unknown('ghost_automatic_battle_changed'), [...rows, proof, ...(rawBattle ? [rawBattle] : [])]);
  return withRefs(proof?.state === 'known' ? complete(true, true)
    : proof ?? unknown('ghost_next_recruit_confirmation_missing'),
  [...rows, ...(proof ? [proof] : []), ...(rawBattle ? [rawBattle] : [])]);
}

function turnKills(context, playerId, gameRound, battle) {
  if (typeof battle.lethal !== 'boolean') return unknown('battle_lethality_missing');
  // Even a nonlethal attack needs its same-source next-recruit confirmation.
  const damage = context.observe('damage', at(gameRound), { playerId });
  if (damage.state !== 'known') return damage;
  if (damage.items.length !== 1) return withRefs(unknown('physical_turn_incomplete'), [damage]);
  const loss = damage.items[0].value;
  if (loss.killerId !== battle.opponentId || loss.outcome !== battle.outcome
    || loss.outcome !== 'loss' && loss.damage !== 0)
    return withRefs(conflict('battle_damage_disagrees'), [damage]);
  const observed = context.observe('kill', at(gameRound));
  const relevant = observed.items.filter(row => [playerId, battle.opponentId].includes(row.value?.victimId)
    || [playerId, battle.opponentId].includes(row.value?.killerId)
    || row.refs.some(ref => [playerId, battle.opponentId].includes(ref.key?.victimId)
      || [playerId, battle.opponentId].includes(ref.key?.killerId)));
  const disputed = relevant.find(row => row.state === 'conflict') ?? relevant.find(row => row.state !== 'known');
  if (disputed) return withRefs(disputed, [damage, ...relevant]);
  if (!battle.lethal) return withRefs(relevant.length
    ? conflict('nonlethal_battle_has_kill') : complete(true), [damage, ...relevant]);
  const victimId = battle.outcome === 'win' ? battle.opponentId : playerId;
  const killerId = battle.outcome === 'win' ? playerId : battle.opponentId;
  if (relevant.some(row => row.value.killerId !== killerId || row.value.victimId !== victimId))
    return withRefs(conflict('battle_kill_disagrees'), [damage, ...relevant]);
  const victimDamage = context.observe('damage', at(gameRound), { playerId: victimId });
  // A confirmed kill may be usable on its own while the wider set of observed
  // facts still requires review. Absence is different from an unresolved row.
  if (victimDamage.items.length && victimDamage.state !== 'known')
    return withRefs(victimDamage, [damage, victimDamage, ...relevant]);
  if (victimDamage.items.length > 1)
    return withRefs(unknown('physical_turn_incomplete'), [damage, victimDamage, ...relevant]);
  if (victimDamage.items.some(row => row.state === 'known' && (row.value.damage <= 0
    || row.value.killerId !== killerId || row.value.outcome !== 'loss')))
    return withRefs(conflict('lethal_damage_disagrees'), [damage, victimDamage, ...relevant]);
  const kill = context.get('kill', { victimId, gameRound });
  const result = kill.state !== 'known' ? kill
    : kill.value.killerId !== killerId || kill.value.lethal !== true
      ? conflict('battle_kill_disagrees') : complete(battle.outcome !== 'win');
  return withRefs(result, [damage, victimDamage, kill, ...relevant]);
}

function turnCoverage(context, playerId, metric, gameRound) {
  if (metric === 'survival') {
    const observed = context.observe('survival.killable', at(gameRound), { playerId });
    if (observed.state !== 'known') return observed;
    if (observed.items.length !== 1) return withRefs(unknown('physical_turn_incomplete'), [observed]);
    const value = observed.items[0].value;
    const noTrigger = value.ghost === true || value.survived === false
      || value.killable === false || value.hasIceBlock === true;
    const trigger = value.killable === true && value.survived === true && value.hasIceBlock === false;
    return withRefs(noTrigger || trigger ? complete(noTrigger, value.ghost === true)
      : unknown('survival_observation_incomplete'), [observed]);
  }
  const battle = context.get('battle.result', { playerId, gameRound });
  if (battle.state === 'conflict') return battle;
  if (metric === 'battles') return withRefs(battle.state === 'known'
    ? complete(battle.value.ghost === true, battle.value.ghost === true) : battle, [battle]);
  const observed = metric === 'kills' ? null
    : context.observe(metric === 'courage' ? 'battle.courage' : 'damage', at(gameRound), { playerId });
  if (observed?.state === 'conflict') return withRefs(observed, [battle, observed]);
  if (battle.state === 'known' && battle.value.ghost === true) {
    if (metric !== 'courage') return ghostCoverage(context, playerId, metric, gameRound, battle, observed);
    return withRefs(observed?.items.some(row => row.state === 'known')
      ? conflict('ghost_has_real_battle_observation') : complete(true, true), [battle, observed]);
  }
  if (battle.state !== 'known') return withRefs(battle, [battle, ...(observed ? [observed] : [])]);
  if (battle.value.ghost !== false) return withRefs(unknown('combat_opponent_ghost_unproven'), [battle]);
  if (metric === 'kills') {
    const proof = battle.state === 'known' ? turnKills(context, playerId, gameRound, battle.value) : battle;
    return withRefs(proof, [battle, proof]);
  }
  if (observed.state !== 'known') return withRefs(observed, [battle, observed]);
  if (observed.items.length !== 1) return withRefs(unknown('physical_turn_incomplete'), [battle, observed]);
  const value = observed.items[0].value;
  const opponentId = metric === 'courage' ? value.opponentId : value.killerId;
  if (battle.state === 'known' && (opponentId !== battle.value.opponentId
    || metric === 'damage' && (value.outcome !== battle.value.outcome || value.outcome !== 'loss' && value.damage !== 0)))
    return withRefs(conflict('battle_observation_disagrees'), [battle, observed]);
  return withRefs(complete(metric === 'damage' && value.damage === 0), [battle, observed]);
}

export function coverageFor(room, window = whole(), key = {}, context = {}) {
  const query = keyObject(key), playerId = query.playerId ?? query.killerId ?? context.subjectId;
  const metric = query.metric ?? 'kills', boundary = boundaries[metric];
  if (!room.roster.players?.some(player => player.id === playerId)) return unknown('coverage_player_required');
  if (!boundary || !context.get || !context.observe || !context.recorded) return unknown('physical_coverage_unavailable');
  const { from, until } = requestedBounds(window);
  if (!integer(from) || !integer(until) || from > until) return unknown('coverage_window_invalid');
  const selected = Array.from({ length: until - from + 1 }, (_, index) => index + from)
    .filter(gameRound => contains(window, gameRound));
  if (selected.some(gameRound => !contains(window, gameRound, boundary))) return unknown('coverage_boundary_not_in_window');
  const proofs = selected.map(gameRound => turnCoverage(context, playerId, metric, gameRound));
  const disputed = proofs.find(row => row.state === 'conflict');
  if (disputed) return withRefs(disputed, proofs);
  const attested = context.recorded.coverage({ from, until }, { playerId, metric });
  if (attested) {
    const observed = context.observe(metric === 'kills' ? 'kill' : metric === 'damage' ? 'damage'
      : metric === 'battles' ? 'battle.result' : metric === 'courage' ? 'battle.courage' : 'survival.killable', window);
    const related = observed.items.filter(row => row.refs.some(ref => ref.key?.playerId === playerId
      || ref.key?.victimId === playerId || ref.key?.killerId === playerId) || row.value?.playerId === playerId
      || row.value?.killerId === playerId || row.value?.victimId === playerId);
    if (related.some(row => row.state === 'conflict')) return withRefs(conflict('attestation_has_conflicting_observations'), related);
    if (attested.value.noTrigger && related.some(row => row.state === 'known' && (metric === 'kills'
      ? row.value.lethal === true : metric === 'damage' ? row.value.damage > 0 : true)))
      return withRefs(conflict('attestation_trigger_disagrees'), [...proofs, observed]);
    return { ...attested, refs: uniqueRefs([...attested.refs, ...proofs.flatMap(row => row.refs ?? [])]) };
  }
  const unresolved = proofs.find(row => row.state !== 'known');
  if (unresolved) return withRefs(unresolved, proofs);
  return withRefs(known({ fromRound: from, throughRound: until, closed: true, complete: true,
    noTrigger: proofs.every(row => row.value.noTrigger), notApplicable: proofs.every(row => row.value.notApplicable) },
  'physical_facts'), proofs);
}

function killCoverage(room, key = {}, context = {}) {
  const query = keyObject(key);
  if (!integer(query.fromRound) || !integer(query.throughRound)) return unknown('coverage_range_required');
  return coverageFor(room, { from: query.fromRound, until: query.throughRound, rounds: null, boundaries: null }, query, context);
}

export function metricCoverage(metric) {
  return (room, window, key, context) => coverageFor(room, window, { ...keyObject(key), metric }, context);
}

export default defineFact({
  // Automatic range rows are raw closure proofs. Public get/coverage must still
  // run turnCoverage so corrections and independent contradictions take effect.
  automatic: { extract: automaticGhostCoverage, merge: read => read },
  manual: manualInput({ title: '基础战斗事实覆盖范围',
    key: { playerId: playerField('选手'), metric: field('enum', '事实类别', {
      options: ['kills', 'damage', 'battles', 'survival', 'courage', 'activities', 'selections'],
      optionLabels: { kills: '击杀', damage: '伤害', battles: '战斗结果', survival: '生还', courage: '生命与伤害',
        activities: '招募行为', selections: '主动选择' } }),
      fromRound: roundField('起始回合'), throughRound: roundField('已核对到回合') },
    value: { closed: field('boolean', '范围是否闭合'), complete: field('boolean', '该范围是否完整'),
      noTrigger: field('boolean', '该范围是否无记录') },
    check: (_room, key) => key.throughRound >= key.fromRound }),
  "kind":"kill.coverage","scope":"game","shape":{"closed":"boolean","complete":"boolean","noTrigger":"boolean"},"boundary":"effectWindow","coverage":"kills","visibility":"judge","sources":{"manual":{"formKey":"combat-complete","authority":"judge"},"ingest":{"claimKinds":["kill.actor","battle.result"],"sections":["battles","eliminations"]}},"merge":"humanOverAuto",
  read: killCoverage, keys: () => [], sourceModule: import.meta.url, readCoverage: coverageFor,
});
