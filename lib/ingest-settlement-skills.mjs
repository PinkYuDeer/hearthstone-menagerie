import { godSkillEffectState, roleForSkill, viperHitInputs, eliminationRoundFor, viperHitPastGameEnd, isSkillAwaitingTarget } from './skills.mjs';
import { currentIngestGameClock } from './ingest-game-clock.mjs';

const ANIMALS = { '1013': { 13: 'viper', 20: 'panda', 28: 'koi' } };
export function settlementAnimalKey(room, request) {
  if (!request || (request.kind ?? request.payload?.mode) === 'copy') return null;
  try { return ANIMALS[room.current?.rulesVersion]?.[roleForSkill(room, request)] ?? null; } catch { return null; }
}
const sourceId = (room, request) => request.actorType === 'god' ? room.current.god.boundPlayerId : request.playerId;
const getRequest = (ctx, id) => ctx.room().current.skills.find(item => item.id === id);
const active = (room, request) => request.status === 'approved' && !godSkillEffectState(room, request).awaitingBinding
  && godSkillEffectState(room, request).effectStatus !== 'ineffective';

export function applySettlementVipers(ctx) {
  const requests = ctx.room().current.skills.filter(request => settlementAnimalKey(ctx.room(), request) === 'viper' && active(ctx.room(), request));
  for (const initial of requests) {
    const room = ctx.room(), from = godSkillEffectState(room, initial).effectStartRound ?? 1;
    const hits = viperHitInputs(initial.payload ?? {}), targets = hits.map(hit => hit.targetId ?? null), changed = [];
    for (const [hitIndex, hit] of hits.entries()) {
      if (Number(hit.gameRound) < from) continue;
      const key = `viper:${initial.id}:${hitIndex}`, saved = ctx.registration(key, { requirement: 'viper_target',
        playerId: sourceId(room, initial), requestId: initial.id, hitIndex, gameRound: hit.gameRound });
      const declaration = ctx.hash({ gameRound: hit.gameRound, targetRank: hit.targetRank });
      if (saved.declarationDigest && saved.declarationDigest !== declaration) {
        delete saved.appliedValue; delete saved.manual; delete saved.withdrawn;
      }
      saved.declarationDigest = declaration;
      // An existing ordinary binding predates the private ledger and belongs to its judge.
      if (!saved.appliedValue && hit.targetId && !saved.automatic) saved.manual = true;
      const board = ctx.board(hit.gameRound), target = board?.find(row => row.place === Number(hit.targetRank) && !row.dead);
      const value = target ? { requestId: initial.id, hitIndex, gameRound: hit.gameRound, targetRank: hit.targetRank, targetId: target.playerId } : null;
      const digest = ctx.hash({ declaration, board: ctx.boardRecord(hit.gameRound), value });
      saved.currentDigest = digest; saved.currentValue = value;
      if (hit.targetId) saved.retainedValue = { requestId: initial.id, hitIndex, gameRound: hit.gameRound, targetRank: hit.targetRank, targetId: hit.targetId };
      if (viperHitPastGameEnd(room, hit)) {
        saved.status = 'not_applicable'; ctx.resolve(key);
        const request = getRequest(ctx, initial.id);
        request.ingestViperSuspendedHits = (request.ingestViperSuspendedHits ?? []).filter(index => index !== hitIndex);
        if (!request.ingestViperSuspendedHits.length) delete request.ingestViperSuspendedHits;
        continue;
      }
      if (saved.manual || saved.withdrawn) {
        saved.status = saved.withdrawn ? 'withdrawn' : 'recorded';
        if (saved.reviewedDigest === digest) continue;
        if (saved.withdrawn || value?.targetId === hit.targetId) ctx.resolve(key);
        else if (value) ctx.review(key, saved, digest, '人工确认的毒液目标与当前完整初始榜不同', value, true, Boolean(hit.targetId));
        continue;
      }
      if (!value) {
        const clock = currentIngestGameClock(room);
        if (!saved.appliedValue && (!clock || clock.phase !== 'complete' && clock.gameRound < hit.gameRound)) {
          saved.status = 'awaiting_round'; ctx.resolve(key); continue;
        }
        if (saved.appliedValue) {
          saved.status = 'suspended';
          const request = getRequest(ctx, initial.id);
          request.ingestViperSuspendedHits = [...new Set([...(request.ingestViperSuspendedHits ?? []), hitIndex])];
          request.executionStatus = 'awaiting_target';
        }
        else saved.status = 'pending';
        ctx.review(key, saved, digest, '毒液指定回合缺少已接纳的完整初始榜，或榜位证据存在冲突', null, false, Boolean(saved.appliedValue));
      } else {
        targets[hitIndex] = value.targetId;
        if (hit.targetId !== value.targetId || getRequest(ctx, initial.id).ingestViperSuspendedHits?.includes(hitIndex)) changed.push({ key, saved, value, digest, hitIndex });
        else { saved.status = 'recorded'; ctx.resolve(key); }
      }
    }
    if (changed.length) {
      // The real action validates every declared hit together; no declaration numbers are rewritten.
      try {
        ctx.action({ type: 'confirm_viper_target', requestId: initial.id,
          payload: hits.length === 1 ? { targetId: targets[0] } : { hits: targets.map(targetId => ({ targetId })) } });
        for (const change of changed) {
          const saved = ctx.registration(change.key);
          Object.assign(saved, { automatic: true, status: 'recorded', appliedValue: change.value, appliedDigest: change.digest });
          const request = getRequest(ctx, initial.id);
          request.ingestViperSuspendedHits = (request.ingestViperSuspendedHits ?? []).filter(index => index !== change.hitIndex);
          if (!request.ingestViperSuspendedHits.length) delete request.ingestViperSuspendedHits;
          request.executionStatus = isSkillAwaitingTarget(ctx.room(), request) ? 'awaiting_target' : 'confirmed';
          ctx.resolve(change.key);
        }
      } catch (error) {
        if (!(error.status >= 400 && error.status < 500)) throw error;
        for (const change of changed) {
          ctx.registration(change.key).status = change.saved.appliedValue ? 'suspended' : 'pending';
          ctx.review(change.key, ctx.registration(change.key), change.digest,
            `毒液目标需要复核：${error.message}`, change.value, false, Boolean(change.saved.appliedValue));
        }
      }
    }
  }
}

export function applySettlementPandas(ctx, proof) {
  for (const initial of ctx.room().current.skills.filter(request => settlementAnimalKey(ctx.room(), request) === 'panda' && active(ctx.room(), request))) {
    const room = ctx.room(), pandaId = sourceId(room, initial), from = godSkillEffectState(room, initial).effectStartRound ?? 1;
    if (!pandaId) continue;
    const key = `panda:${initial.id}`, saved = ctx.registration(key, { requirement: 'panda_order', requestId: initial.id, playerId: pandaId });
    if (!saved.initialized) {
      saved.manualOverrides = structuredClone(initial.payload?.overrides ?? []);
      saved.manualSimultaneous = [...(initial.payload?.simultaneousPlayerIds ?? [])]; saved.initialized = true;
    }
    const deathRound = eliminationRoundFor(room, pandaId) ?? null, manual = saved.manualOverrides ?? [];
    const manualIds = new Set([...manual.map(item => item.playerId), ...(saved.manualSimultaneous ?? [])]);
    const peers = deathRound == null || deathRound < from ? [] : room.players.filter(player => !player.managed && player.id !== pandaId
      && eliminationRoundFor(room, player.id) === deathRound && !(initial.actorType === 'god' && from > 1
        && Array.isArray(room.current.god.alivePlayerIds) && !room.current.god.alivePlayerIds.includes(player.id))).map(player => player.id);
    const automatic = [], unresolved = [];
    for (const playerId of peers) {
      if (manualIds.has(playerId)) continue;
      const groups = (proof?.settledOrders ?? []).filter(group => group.players.some(member => member.playerId === pandaId)
        && group.players.some(member => member.playerId === playerId)
        && group.players.filter(member => [pandaId, playerId].includes(member.playerId)).every(member => member.eliminationRound === deathRound));
      const deltas = [...new Set(groups.map(group => group.players.find(member => member.playerId === playerId).rank
        > group.players.find(member => member.playerId === pandaId).rank ? 1 : -1))];
      if (deltas.length === 1) automatic.push({ playerId, delta: deltas[0], reason: '已接纳的同轮结算组证明与熊猫的真实先后' });
      else unresolved.push(playerId);
    }
    const value = { requestId: initial.id, overrides: automatic }, digest = ctx.hash({ proof: proof?.digest ?? null, deathRound, peers, automatic, unresolved });
    saved.currentDigest = digest; saved.currentValue = unresolved.length ? null : value;
    const overrides = [...manual, ...automatic.filter(item => !manualIds.has(item.playerId))];
    const current = getRequest(ctx, initial.id);
    if (JSON.stringify(current.payload?.overrides ?? []) !== JSON.stringify(overrides)) {
      const previousAutomatic = (current.payload?.overrides ?? []).filter(item => !manualIds.has(item.playerId));
      if (unresolved.length && previousAutomatic.length)
        saved.retainedValue = { requestId: initial.id, overrides: structuredClone(previousAutomatic) };
      ctx.action({ type: 'adjudicate_panda', requestId: initial.id, payload: { overrides }, note: '采集同轮结算证据自动登记' });
      Object.assign(ctx.registration(key), { automatic: true, appliedValue: value, appliedDigest: digest });
    }
    const retained = ctx.registration(key).retainedValue ?? ctx.registration(key).appliedValue;
    ctx.registration(key).status = unresolved.length ? 'pending' : 'recorded';
    if (unresolved.length) ctx.review(key, ctx.registration(key), digest,
      '与熊猫同回合淘汰的选手缺少包含双方的可信结算先后，请裁判逐人裁定', null, false,
      unresolved.every(playerId => retained?.overrides?.some(item => item.playerId === playerId)));
    else { delete ctx.registration(key).retainedValue; ctx.resolve(key); }
  }
}
