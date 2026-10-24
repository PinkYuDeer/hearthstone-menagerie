import { createHash } from 'node:crypto';
import { roleForSkill, godSkillEffectState, runtimeSkillEffect, eliminationRoundFor } from './skills.mjs';
import { formalPlayerEvidenceStreams } from './formal-shared-player-evidence.mjs';

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const integer = (value, min = 1, max = 100) => Number.isSafeInteger(value) && value >= min && value <= max;
const unique = values => [...new Set(values)].sort();
const canonical = value => JSON.stringify(value, (_key, item) => object(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const distinct = values => [...new Map(values.map(value => [canonical(value), value])).entries()]
  .sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value);
const playerMap = (players, field) => Object.fromEntries(players.map(player => [player.id, player[field]])
  .sort(([a], [b]) => String(a).localeCompare(String(b))));

function rosterFrames(room, streams, gameRound, opening = false) {
  const roster = new Set(room.players.filter(player => !player.managed).map(player => player.id));
  const frames = [];
  if (roster.size !== 8) return frames;
  for (const stream of streams) for (const fact of stream.journal) {
    const event = fact.payload, data = event.data, players = data.players;
    if (fact.kind !== 'player_snapshot' || event.gameRound !== gameRound || event.phase !== 'recruit'
        || data.boundary !== 'round_start' || data.round !== undefined && data.round !== gameRound
        || data.quality === 'coverage_gap' || !Array.isArray(players) || players.length !== 8
        || players.some(player => !object(player) || !roster.has(stream.bindings[player.playerId])
          || !Number.isFinite(player.health))
        || new Set(players.map(player => stream.bindings[player.playerId])).size !== 8) continue;
    if (opening ? !stream.gameUuid || players.some(player => !integer(player.health, 1, 1000000)
        || !integer(player.armor, 0, 100)) : players.some(player => !integer(player.placement, 1, 8))
        || new Set(players.map(player => player.placement)).size !== 8) continue;
    frames.push({ factId: fact.factId, ownerPlayerId: stream.projection.ownerPlayerId, gameUuid: stream.gameUuid,
      players: players.map(player => ({ ...player, id: stream.bindings[player.playerId] })) });
  }
  return frames;
}

/** Recheck already registered target facts, including completed/closed requests.
 * This returns conflicts, never a replacement target or an execution receipt.
 * `streams` may reuse a caller's accepted streams; their projections are still
 * validated here. Derived sharedPlayerFacts are insufficient to reconstruct a
 * complete opening frame, so the full trusted journal remains the authority.
 * digest identifies only this exact boundary's evidence, independent of a
 * judge's corrected binding. Callers may compare formalTargetReview.digest.
 */
export function formalTargetEvidenceConflicts(room, projections = [], { streams } = {}) {
  if (!Array.isArray(room?.players) || !object(room.current)) return [];
  const accepted = formalPlayerEvidenceStreams(room, streams
    ? streams.map(stream => stream.projection).filter(Boolean) : projections);
  const roster = new Set(room.players.map(player => player.id)), conflicts = [];
  const add = (source, kind, gameRound, fields, reason, candidates, extra = {}) => {
    const scope = JSON.stringify([room.id, room.roundNumber, source.request.id, kind, gameRound, extra.targetRank ?? null]);
    const evidence = distinct(candidates.map(({ factId, ownerPlayerId, gameUuid, value }) => ({ factId, ownerPlayerId, gameUuid, value })));
    conflicts.push({ requestId: source.request.id, roleId: source.roleId, gameRound, scope, fields, reason,
      digest: createHash('sha256').update(canonical([scope, evidence])).digest('hex'),
      evidenceFactIds: unique(evidence.map(item => item.factId)),
      ownerPlayerIds: unique(evidence.map(item => item.ownerPlayerId)), ...extra });
  };
  for (const request of room.current.skills ?? []) {
    if (request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy'
        || request.effectStatus === 'ineffective') continue;
    let roleId, state, effect;
    try {
      roleId = roleForSkill(room, request);
      if (![1, 10, 13, 16].includes(roleId)) continue;
      state = godSkillEffectState(room, request);
      effect = runtimeSkillEffect(room, request);
    } catch { continue; }
    if (state.awaitingBinding || state.effectStatus === 'ineffective' || effect.immune || effect.ineffective) continue;
    const playerId = request.actorType === 'god' ? room.current.god?.boundPlayerId : request.playerId;
    if (!roster.has(playerId)) continue;
    const source = { request, roleId }, fromRound = state.effectStartRound ?? 1, data = request.payload ?? {};
    if (roleId === 1) {
      // Historical directed Lion declarations did not use the living-last rule.
      if (data.targetId != null || !integer(effect.effectRound) || effect.effectRound < fromRound) continue;
      const gameRound = effect.effectRound, record = room.current.formalLionTargets?.[gameRound]?.byRequestId?.[request.id];
      if (record?.requestId !== request.id || !['manual', 'companion'].includes(record.source)
          || record.selection !== 'last_survivor_at_recruit_start' || record.noElimination !== false
          || record.phase !== 'recruit' || record.boundary !== 'round_start' || record.gameRound !== gameRound
          || !roster.has(record.targetId)) continue;
      const candidates = rosterFrames(room, accepted, gameRound).map(frame => {
        const aliveRankings = frame.players.filter(player => player.health > 0)
          .sort((a, b) => a.placement - b.placement).map(player => player.id);
        const invalidPlayerIds = unique(frame.players.filter(player =>
          ['dead', 'isDead', 'eliminated', 'isEliminated'].some(field => typeof player[field] === 'boolean'
            && player[field] !== (player.health <= 0))
          || typeof player.alive === 'boolean' && player.alive !== (player.health > 0)
          || player.health > 0 && eliminationRoundFor(room, player.id) < gameRound).map(player => player.id));
        return { ...frame, value: { aliveRankings, invalidPlayerIds }, targetId: aliveRankings.at(-1) };
      });
      if (candidates.length && (candidates.some(item => item.value.invalidPlayerIds.length
          || item.targetId !== record.targetId) || distinct(candidates.map(item => item.value)).length > 1))
        add(source, 'lion_recruit_target', gameRound, ['targetId', 'aliveRankings'],
          '狮子已登记对象与生效回合招募开始的完整存活排序矛盾，请核对原始对象与执行结论。', candidates,
          { registeredTargetId: record.targetId, candidateTargetIds: unique(candidates.filter(item => !item.value.invalidPlayerIds.length)
            .map(item => item.targetId).filter(id => id != null)) });
    }
    if (roleId === 13) for (const hit of data.hits ?? [data]) {
      if (!integer(hit?.gameRound) || hit.gameRound < fromRound || !integer(hit.targetRank, 1, 8) || !roster.has(hit.targetId)) continue;
      const candidates = rosterFrames(room, accepted, hit.gameRound).flatMap(frame => {
        const target = frame.players.find(player => player.placement === hit.targetRank);
        return target.health > 0 ? [{ ...frame, value: { targetId: target.id } }] : [];
      });
      const targets = unique(candidates.map(item => item.value.targetId));
      if (targets.length && (targets.length > 1 || targets[0] !== hit.targetId))
        add(source, 'viper_round_rank', hit.gameRound, ['targetId'],
          '蝮蛇已确认目标与声明回合开始的完整榜位矛盾，请核对原声明数字与实际命中人。', candidates,
          { targetRank: hit.targetRank, registeredTargetId: hit.targetId, candidateTargetIds: targets });
    }
    if (roleId === 16 && object(data.initialArmorByPlayer)) {
      const candidates = rosterFrames(room, accepted, 1, true).map(frame => ({ ...frame,
        value: { initialArmorByPlayer: playerMap(frame.players, 'armor'), initialHealthByPlayer: playerMap(frame.players, 'health') } }));
      if (!candidates.length) continue;
      const armorChanges = [...roster].filter(id => candidates.some(item => item.value.initialArmorByPlayer[id] !== data.initialArmorByPlayer[id]));
      const healthChanges = [...roster].filter(id => unique(candidates.map(item => item.value.initialHealthByPlayer[id])).length > 1);
      if (armorChanges.length || healthChanges.length)
        add(source, 'hawk_opening_state', 1,
          [...(armorChanges.length ? ['initialArmorByPlayer'] : []), ...(healthChanges.length ? ['initialHealthByPlayer'] : [])],
          '苍鹰已登记初甲与全员选英雄后的第一回合完整血甲证据矛盾，请核对初甲、实际作用人及后续判定。', candidates,
          { effectStartRound: fromRound, changedPlayerIds: unique([...armorChanges, ...healthChanges]),
            registeredInitialArmorByPlayer: Object.fromEntries([...roster].sort().map(id => [id, data.initialArmorByPlayer[id]])),
            candidateInitialStates: distinct(candidates.map(item => item.value)),
            candidateTargetIds: unique(candidates.flatMap(item => [...roster]
              .filter(id => item.value.initialArmorByPlayer[id] > item.value.initialArmorByPlayer[playerId]))) });
    }
    if (roleId === 10 && roster.has(data.targetId) && integer(effect.effectRound) && effect.effectRound >= fromRound) {
      const candidates = [];
      for (const stream of accepted) for (const fact of stream.journal) {
        const event = fact.payload, observed = event.data;
        if (event.gameRound !== effect.effectRound || observed.round !== undefined && observed.round !== effect.effectRound
            || !['recruit', 'combat'].includes(event.phase)
            || !(fact.kind === 'combat_pairing' || fact.kind === 'board_snapshot' && event.phase === 'combat'
              && observed.trigger === 'combat_setup_complete')) continue;
        const a = stream.bindings[observed.playerId ?? observed.localPlayerId], b = stream.bindings[observed.opponentPlayerId];
        if (!a || !b || a === b || ![a, b].includes(playerId)) continue;
        candidates.push({ factId: fact.factId, ownerPlayerId: stream.projection.ownerPlayerId, gameUuid: stream.gameUuid,
          value: { targetId: a === playerId ? b : a } });
      }
      const targets = unique(candidates.map(item => item.value.targetId));
      if (targets.length && (targets.length > 1 || targets[0] !== data.targetId))
        add(source, 'fox_opponent', effect.effectRound, ['targetId', 'opponentId'],
          '狐狸已绑定对象与生效回合的可信配对或不可变开战对位矛盾，请核对实际对手及已发通知。', candidates,
          { registeredTargetId: data.targetId, candidateTargetIds: targets });
    }
  }
  return conflicts.sort((a, b) => a.scope.localeCompare(b.scope));
}
